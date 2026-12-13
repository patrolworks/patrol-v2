import {
  EXPECTED_OUTPUTS,
  type InputRef,
  isReview,
  type ReviewRules,
  type Slot,
  type Stage,
  sha256Hex,
  type TaskEnvelope,
} from "@patrolworks/kernel";
import type { CardRow } from "../store/rows.ts";
import type { LoopContext } from "./context.ts";
import { ReconcileError } from "./errors.ts";
import { headOf as committedHead, readAt } from "./git.ts";

export type Handoff = {
  task: TaskEnvelope;
  inputs: { ref: InputRef; path: string; data: Uint8Array }[];
  baseSha: string;
  expectedHeadSha: string;
};

/** The one review rubric F1 uses; F3 replaces it with the persona's. */
export const reviewRules = (ctx: LoopContext): ReviewRules => ({
  categories: new Set(ctx.rubric.categories),
  rubric_sha256: ctx.rubric.sha256,
});

const headOf = (ctx: LoopContext, card: CardRow, stage: Stage): string => {
  const head = committedHead(ctx.repo, card.id, stage, ctx.home, ctx.clock.now());
  if (head === null)
    throw new ReconcileError(`card ${card.id} has no ${stage} head to hand off from`, "order");
  return head;
};

const at = (
  ctx: LoopContext,
  card: CardRow,
  head: string,
  kind: string,
  filename: string,
): { ref: InputRef; path: string; data: Uint8Array } => {
  const data = readAt(ctx.repo, head, filename, ctx.home, ctx.clock.now());
  if (data === null)
    throw new ReconcileError(`card ${card.id} is missing ${filename} at ${head}`, "order");
  return {
    ref: { kind, id: filename, sha256: sha256Hex(data) },
    path: `.patrol/inputs/${kind}/${filename}`,
    data,
  };
};

const brief = (card: CardRow): { ref: InputRef; path: string; data: Uint8Array } => ({
  ref: { kind: "brief", id: "brief.md", sha256: sha256Hex(new TextEncoder().encode(card.brief)) },
  path: ".patrol/inputs/brief/brief.md",
  data: new TextEncoder().encode(card.brief),
});

/** The base a turn starts from: the card base, or the head of the phase it hand offs from. */
export function baseFor(ctx: LoopContext, card: CardRow, stage: Stage): string {
  switch (stage) {
    case "spec":
      return card.base_sha;
    case "spec-review":
      return headOf(ctx, card, "spec");
    case "plan":
      return headOf(ctx, card, "spec");
    case "plan-review":
      return headOf(ctx, card, "plan");
    case "build":
      return headOf(ctx, card, "plan");
    case "build-review":
      return headOf(ctx, card, "build");
  }
}

/** The exact files a stage reads, in the deterministic order the task carries. */
function inputsFor(ctx: LoopContext, card: CardRow, stage: Stage) {
  const spec = () => at(ctx, card, headOf(ctx, card, "spec"), "spec", "spec.md");
  const plan = () => at(ctx, card, headOf(ctx, card, "plan"), "plan", "plan.md");
  const build = () => {
    const head = headOf(ctx, card, "build");
    return Object.entries(EXPECTED_OUTPUTS.build).map(([kind, filename]) =>
      at(ctx, card, head, kind, filename),
    );
  };
  switch (stage) {
    case "spec":
      return [brief(card)];
    case "spec-review":
      return [brief(card), spec()];
    case "plan":
      return [brief(card), spec()];
    case "plan-review":
      return [brief(card), spec(), plan()];
    case "build":
      return [brief(card), spec(), plan()];
    case "build-review":
      return [brief(card), spec(), plan(), ...build()];
  }
}

/**
 * Assembles the task envelope and the input files. The brief and the base are required: an empty one is a typed
 * refusal before any worktree (class 13), never a run on the empty string.
 */
export function handoff(
  ctx: LoopContext,
  card: CardRow,
  options: {
    stage: Stage;
    attempt: number;
    candidate: Slot;
    infraRetry: number;
    feedback: string[];
  },
): Handoff {
  if (card.brief.trim() === "")
    throw new ReconcileError(`card ${card.id} has no brief`, "empty-brief");
  if (card.base_sha.trim() === "")
    throw new ReconcileError(`card ${card.id} has no base SHA`, "empty-brief");
  if (card.repo !== ctx.repo)
    throw new ReconcileError(`card ${card.id} names a repository this loop does not own`, "repo");
  const inputs = inputsFor(ctx, card, options.stage);
  const baseSha = baseFor(ctx, card, options.stage);
  const expectedHeadSha = baseSha;
  const task: TaskEnvelope = {
    schema_version: 1,
    execution_id: dispatchKey(card.id, options.stage, options.attempt, options.infraRetry),
    card_id: card.id,
    generation: 1,
    stage: options.stage,
    attempt: options.attempt,
    candidate: options.candidate,
    issue: { number: 0, snapshot_sha256: sha256Hex(new TextEncoder().encode(card.brief)) },
    repository: { base_sha: baseSha, expected_head_sha: expectedHeadSha },
    profile: ctx.profile,
    inputs: inputs.map((input) => input.ref),
    feedback: options.feedback,
    limits: { deadline_seconds: Math.ceil(ctx.deadlineMs / 1000) },
  };
  return { task, inputs, baseSha, expectedHeadSha };
}

/** The one dispatch key: the retry is part of it, so an infra retry is a new turn without a second effect (C3). */
export const dispatchKey = (
  cardId: string,
  stage: Stage,
  attempt: number,
  infraRetry: number,
): string => `${cardId}:${stage}:${attempt}:${infraRetry}:A`;

/** The outputs a producer stage must write; a review writes none. */
export const outputsOf = (stage: Stage): Record<string, string> =>
  isReview(stage) ? {} : EXPECTED_OUTPUTS[stage];
