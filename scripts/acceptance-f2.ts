/**
 * F2 acceptance stub (A0, first PR of the phase): one named step per matrix line, every step red until
 * its increment lands. Each step names its demo command, the expected observable result, the negative
 * proof and the prerequisites. A step turns green only when its check returns observable result evidence
 * AND negative-proof evidence: a bare `ok: true` with empty evidence stays red, so a no-op can never
 * flip a line to green.
 *
 * The stub itself never runs in CI (`bun run check` only runs `test/`): the unit test
 * `test/apps/acceptance-f2.test.ts` asserts the red contract instead.
 *
 * Usage: bun scripts/acceptance-f2.ts [--step ID]
 * Exit: 0 when every (selected) step is green, 1 when any step is red, 2 on invalid arguments.
 */

import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Manifest, negotiate, parseManifest } from "@patrolworks/contract";
import { parseResult } from "@patrolworks/kernel";
import {
  buildRunWiring,
  computePersonaDigest,
  DisabledRuntime,
  harnessFor,
  improvementCards,
  insertCard,
  LocalWorktree,
  loadPersonaBundle,
  loadRubric,
  openStore,
  problemsOfClass,
  readPersonaBundle,
  recordOccurrence,
  recordProblem,
  rubricRules,
  runCard,
  runReferenceCycle,
  StoreBoard,
  verifyPersonaBundle,
} from "@patrolworks/orchestrator";
import {
  createApiServer,
  ensureApiToken,
  neutralizeControlChars,
  run as runCli,
} from "@patrolworks/patrol";
import {
  checkoutGitEnv,
  RealProcessPort,
  recordOptIn,
  resolveStorePath,
  systemClock,
} from "@patrolworks/platform";
import { assertNoChildProcessNamespace, FakeEngine, StaticHarness } from "@patrolworks/testing";
import { teardownGate } from "./acceptance/harness.ts";

export type StepVerdict = {
  ok: boolean;
  /** What the demo run observably produced; empty until the increment implements the check. */
  observed: string;
  /** What the negative fixture observably produced; empty until the increment implements the check. */
  negative: string;
  /** One line: the current color and why, naming the missing piece. */
  reason: string;
};

export type F2Step = {
  id: string;
  title: string;
  demo: string;
  expected: string;
  negativeProof: string;
  prerequisites: string;
  check: () => Promise<StepVerdict>;
};

const red = (reason: string): Promise<StepVerdict> =>
  Promise.resolve({ ok: false, observed: "", negative: "", reason });

/** Counts the loop's turns, so C2 observes the repair budget instead of inferring it from the card state. */
class C2TurnCounter extends LocalWorktree {
  turns = 0;

  override async startTurn(...args: Parameters<LocalWorktree["startTurn"]>): Promise<void> {
    this.turns += 1;
    await super.startTurn(...args);
  }
}

/**
 * C2's demo: the real `patrol run` entry with the composition root's repair budget, against a permanent spec gate
 * refusal. The fake harness omits the spec output on every turn, so no repair can succeed and the only bound on the
 * turns is `maxRepairs`; the value is handed to the CLI exactly as `main.ts` hands it (`deps.run.rules`).
 */
async function c2Run(
  maxRepairs: number,
): Promise<{ turns: number; blocked: boolean; line: string }> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "patrol-c2-")));
  try {
    const gitEnv = {
      ...checkoutGitEnv(join(dir, "git-home")),
      GIT_AUTHOR_NAME: "acceptance",
      GIT_AUTHOR_EMAIL: "acceptance@example.invalid",
      GIT_COMMITTER_NAME: "acceptance",
      GIT_COMMITTER_EMAIL: "acceptance@example.invalid",
    };
    const git = (...argv: string[]): string => {
      const done = Bun.spawnSync(["git", ...argv], {
        stdout: "pipe",
        stderr: "pipe",
        env: gitEnv,
      });
      if (done.exitCode !== 0) throw new Error(`git ${argv[0] ?? "?"} failed`);
      return done.stdout.toString().trim();
    };
    const repo = join(dir, "repo");
    git("init", "-q", "-b", "main", repo);
    writeFileSync(join(repo, "a.txt"), "a\n");
    git("-C", repo, "add", "a.txt");
    git("-C", repo, "commit", "-qm", "base");
    const home = join(dir, "home");
    recordOptIn(home, repo, git("-C", repo, "rev-list", "--max-parents=0", "HEAD"));
    const harness = new StaticHarness(
      "fake",
      [process.execPath, join(import.meta.dir, "..", "test", "support", "fake-harness.ts")],
      { PATROL_FAKE_MODE: "missing-output" },
    );
    const runtime = new C2TurnCounter({
      home,
      repo,
      baseSha: git("-C", repo, "rev-parse", "HEAD"),
      harness,
      clock: systemClock,
      process: new RealProcessPort(),
      rootDir: join(dir, "worktrees"),
      stopBudgetMs: 2_000,
    });
    const brief = join(dir, "brief.md");
    writeFileSync(brief, "# Brief\n\nThe card must run end to end.\n");
    const lines: string[] = [];
    await runCli(["run", "c2", "--brief", brief], {
      home,
      cwd: repo,
      version: "acceptance",
      mode: "local-trusted",
      sink: {
        write(_stream: "stdout" | "stderr", text: string) {
          lines.push(text);
        },
      },
      run: {
        harness,
        runtime,
        personaDir: join(import.meta.dir, "..", "content", "personas", "developer"),
        storePath: join(dir, "state.db"),
        forgeDir: join(dir, "forge.git"),
        rubric: { categories: ["correctness"], sha256: "c".repeat(64) },
        rules: { max_review_attempts: 2, maxRepairs },
      },
    });
    return {
      turns: runtime.turns,
      blocked: lines.join("").includes("the card settled at blocked"),
      line: lines.join("").trim().split("\n").at(-1) ?? "",
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export const F2_STEPS: readonly F2Step[] = [
  {
    id: "A1a",
    title: "plugin loader and validator (richer plugin.json)",
    demo: "bun scripts/acceptance-f2.ts --step A1a",
    expected:
      "`patrol run` refuses an invalid bundle in personaDir before the turn: no worktree, no row, no evidence (zero effect)",
    negativeProof:
      "near-miss: digest ok but an unknown key, or an agent path outside the bundle — must also refuse",
    prerequisites: "A0",
    check: async () => {
      const root = join(import.meta.dir, "..", "test", "support", "persona-a1a");
      const fail = (reason: string): StepVerdict => ({
        ok: false,
        observed: "",
        negative: "",
        reason,
      });
      // The observable result: the valid fixture loads and its computed digest is the declared one.
      const valid = await loadPersonaBundle(join(root, "valid"));
      if (valid.kind !== "ok") return fail(`red: the valid fixture did not load (${valid.kind})`);
      const declared = (
        JSON.parse(readFileSync(join(root, "valid", "plugin.json"), "utf8")) as {
          digest?: unknown;
        }
      ).digest;
      if (valid.digest !== declared)
        return fail("red: the valid fixture loaded but the digest is not the declared one");
      // The negative proof: an unknown key, a digest-ok near-miss, and an outside-bundle
      // agent path are all refused.
      for (const name of ["invalid-unknown-key", "near-miss", "outside-path"]) {
        const probed = await loadPersonaBundle(join(root, name));
        if (probed.kind !== "invalid-bundle")
          return fail(`red: refusal failed (${name} ${probed.kind})`);
      }
      // The run entry: wiring and runCard refuse an invalid bundle in a temp HOME with zero effect.
      const tempRoot = mkdtempSync(join(tmpdir(), "patrol-a1a-acceptance-"));
      try {
        const homeW = join(tempRoot, "home-wiring");
        const homeC = join(tempRoot, "home-card");
        const tokenW = join(tempRoot, "token");
        writeFileSync(tokenW, `${"a".repeat(64)}\n`, { mode: 0o600 });
        const workRootDir = join(homeW, "w");
        const wiring = await buildRunWiring({
          home: homeW,
          repo: homeW,
          personaDir: join(root, "invalid-unknown-key"),
          rubricDir: join(import.meta.dir, "..", "content", "rubrics", "review"),
          clock: systemClock,
          env: { claudeBinary: process.execPath, claudeTokenFile: tokenW },
          workRootDir,
        });
        if (wiring.kind !== "refused" || !wiring.reason.includes("persona"))
          return fail("red: the wiring did not refuse the invalid bundle with a persona reason");
        if (existsSync(workRootDir)) return fail("red: the refused wiring left a work root behind");
        // runCard needs a checkout the operator opted into; the persona gate still fires first.
        const repo = join(tempRoot, "repo");
        const gitEnv = {
          ...checkoutGitEnv(homeC),
          GIT_AUTHOR_NAME: "acceptance",
          GIT_AUTHOR_EMAIL: "acceptance@example.invalid",
          GIT_COMMITTER_NAME: "acceptance",
          GIT_COMMITTER_EMAIL: "acceptance@example.invalid",
        };
        const git = (...argv: string[]): string => {
          const done = Bun.spawnSync(["git", ...argv], {
            stdout: "pipe",
            stderr: "pipe",
            env: gitEnv,
          });
          if (done.exitCode !== 0) throw new Error(`git ${argv[0] ?? "?"} failed`);
          return done.stdout.toString().trim();
        };
        git("init", repo);
        writeFileSync(join(repo, "probe.txt"), "probe\n");
        git("-C", repo, "add", "probe.txt");
        git(
          "-C",
          repo,
          "-c",
          "user.name=acceptance",
          "-c",
          "user.email=acceptance@example.invalid",
          "commit",
          "-m",
          "probe",
        );
        const topLevel = git("-C", repo, "rev-parse", "--show-toplevel");
        recordOptIn(homeC, topLevel, git("-C", repo, "rev-parse", "HEAD"));
        const storePath = join(homeC, "state.db");
        const evidencePath = join(homeC, "evidence.json");
        const forgeDir = join(homeC, "forge.git");
        const report = await runCard({
          card: { id: "a1a-probe", title: "probe", brief: "probe", baseSha: "0".repeat(40) },
          home: homeC,
          repo,
          storePath,
          forgeDir,
          evidencePath,
          personaDir: join(root, "invalid-unknown-key"),
          harness: harnessFor("disabled", {}),
          runtime: new DisabledRuntime(),
          clock: systemClock,
          rubric: { categories: ["correctness"], sha256: "0".repeat(64) },
        });
        if (!report.refusal?.includes("persona"))
          return fail("red: runCard did not refuse the invalid bundle with a persona reason");
        if (existsSync(storePath) || existsSync(evidencePath) || existsSync(forgeDir))
          return fail("red: the refused run left a store, evidence or forge behind");
      } catch (error) {
        return fail(`red: the run-entry proof setup failed (${String(error)})`);
      } finally {
        rmSync(tempRoot, { recursive: true, force: true });
      }
      return {
        ok: true,
        observed:
          "valid fixture loads pinned; wiring and runCard refuse the invalid bundle with a persona reason and leave no work root, store, evidence or forge",
        negative: "unknown-key, digest-ok near-miss and outside-bundle path all invalid-bundle",
        reason: "green: the run entry refuses an invalid bundle with zero effect",
      };
    },
  },
  {
    id: "A1b",
    title: "persona content (v0 reviewer + omni set, digests)",
    demo: "bun scripts/acceptance-f2.ts --step A1b",
    expected: "every bundle digest equals computePersonaDigest (sorted paths, LF, digest excluded)",
    negativeProof: "flip one byte of a bundle: the digest check must fail",
    prerequisites: "A0",
    check: async () => {
      const fail = (reason: string): StepVerdict => ({
        ok: false,
        observed: "",
        negative: "",
        reason,
      });
      const dir = join(import.meta.dir, "..", "content", "personas");
      try {
        const names = ["developer", "patrol-workflow", "reviewer"];
        const digests: string[] = [];
        for (const name of names) {
          const verified = await verifyPersonaBundle(join(dir, name));
          if (verified.kind !== "ok") return fail(`red: the ${name} bundle is ${verified.kind}`);
          const read = await readPersonaBundle(join(dir, name));
          if (read.kind !== "ok") return fail(`red: the ${name} bundle cannot be read`);
          if (verified.digest !== computePersonaDigest(read.files))
            return fail(`red: the ${name} digest is not canonical`);
          digests.push(`${name}=${verified.digest.slice(0, 19)}…`);
        }
        const temp = mkdtempSync(join(tmpdir(), "patrol-a1b-"));
        try {
          cpSync(join(dir, "reviewer"), join(temp, "reviewer"), { recursive: true });
          const file = join(temp, "reviewer", "agents", "reviewer.md");
          writeFileSync(file, `${readFileSync(file, "utf8")}flip\n`);
          if ((await verifyPersonaBundle(join(temp, "reviewer"))).kind !== "digest-mismatch")
            return fail("red: a flipped byte did not change the digest");
        } finally {
          rmSync(temp, { recursive: true, force: true });
        }
        return {
          ok: true,
          observed: digests.join(", "),
          negative: "one flipped byte of the reviewer bundle is a digest mismatch",
          reason: "green: every initial persona digest is canonical; tamper is refused",
        };
      } catch (error) {
        return fail(`red: the persona digest demo failed (${String(error)})`);
      }
    },
  },
  {
    id: "R",
    title:
      "review rubric: the four keys, the 0-4 scale, the canonical digest, the seeded candidate",
    demo: "bun scripts/acceptance-f2.ts --step R",
    expected:
      "the reviewer reads the full rubric; a score with correctness/tests/scope/safety and the digest is accepted",
    negativeProof:
      "a score missing safety, or carrying the old zero digest, is refused; a tampered rubric is a digest mismatch",
    prerequisites: "A1a (the load-refusal pattern); it is A5's prerequisite",
    check: async () => {
      const fail = (reason: string): StepVerdict => ({
        ok: false,
        observed: "",
        negative: "",
        reason,
      });
      const dir = join(import.meta.dir, "..", "content", "rubrics", "review");
      try {
        const read = await loadRubric(dir);
        if (read.kind !== "ok") return fail(`red: the review rubric is ${read.kind}`);
        const keys = Object.keys(read.rubric.document.categories).sort();
        if (keys.join(",") !== "correctness,safety,scope,tests")
          return fail(`red: the keys are ${keys.join(",")}`);
        const rules = rubricRules(read.rubric);
        const task = {
          schema_version: 1 as const,
          execution_id: "e-rubric-acceptance",
          card_id: "c-rubric",
          generation: 1,
          stage: "build-review" as const,
          attempt: 1,
          candidate: "B" as const,
          issue: { number: 0, snapshot_sha256: "a".repeat(64) },
          repository: { base_sha: "b".repeat(40), expected_head_sha: "b".repeat(40) },
          profile: { name: "reviewer", sha256: "c".repeat(64) },
          inputs: [],
          feedback: [],
          limits: { deadline_seconds: 60 },
        };
        const categories = Object.fromEntries(
          [...rules.categories].map((key) => [key, { score: 4, evidence: "checked: path:1" }]),
        );
        const raw = (over: Record<string, unknown>): string =>
          JSON.stringify({
            schema_version: 1,
            execution_id: task.execution_id,
            stage: task.stage,
            summary: "the rubric is readable",
            observed_head_sha: task.repository.expected_head_sha,
            inputs: [],
            status: "scored",
            candidate: "B",
            rubric_sha256: rules.rubric_sha256,
            categories,
            findings: [],
            ...over,
          });
        const parsed = parseResult(raw({}), task, rules);
        if (parsed.status !== "scored") return fail("red: the full score was refused");
        const fewer = { ...categories } as Record<string, unknown>;
        delete fewer.safety;
        let refused = false;
        try {
          parseResult(raw({ categories: fewer }), task, rules);
        } catch {
          refused = true;
        }
        if (!refused) return fail("red: a score missing safety was accepted");
        let stale = false;
        try {
          parseResult(raw({ rubric_sha256: "0".repeat(64) }), task, rules);
        } catch {
          stale = true;
        }
        if (!stale) return fail("red: a score with the old zero digest was accepted");
        const temp = mkdtempSync(join(tmpdir(), "patrol-rubric-acceptance-"));
        try {
          cpSync(dir, temp, { recursive: true });
          const file = join(temp, "rubric.json");
          writeFileSync(
            file,
            readFileSync(file, "utf8").replace(
              "the code does what the plan says",
              "the code does what the plans says",
            ),
          );
          if ((await loadRubric(temp)).kind !== "digest-mismatch")
            return fail("red: a tampered rubric was not a digest mismatch");
        } finally {
          rmSync(temp, { recursive: true, force: true });
        }
        return {
          ok: true,
          observed: `${keys.join(", ")} at ${read.rubric.digest.slice(0, 19)}…`,
          negative:
            "missing safety and the zero digest are refused; one flipped char is a digest mismatch",
          reason: "green: the reviewer reads the four keys and the canonical digest",
        };
      } catch (error) {
        return fail(`red: the rubric demo failed (${String(error)})`);
      }
    },
  },
  {
    id: "A5",
    title: "personas (reviewer, implementer, spec, plan) with digests + A/B",
    demo: "bun scripts/acceptance-f2.ts --step A5",
    expected:
      "4 personas digest-pinned; the 30-call decision report (the 4 held-out cases and the control x 2 arms x 3 runs) shows B pre-empting at least 2 more held-out cases than A, each in 2 of 3 runs, with false positives not above A and inside the token cap",
    negativeProof:
      "one more held-out case is not the margin; a false positive on the control, an invalid arm or a token overrun is not-promote; the control's clean runs stay clean",
    prerequisites:
      "A1a, A1b, R and the persona bundle (all green); the operator's claude binary and token file for the real report (`bun scripts/ab-report.ts --held-out --model haiku --out report.json`); the pre-flight passes (the four outputs per case, a clean leak rule, the cap); the learned five are memory, out of the decision",
    check: () =>
      red(
        "red: the real A/B report is missing (run scripts/ab-report.ts with the operator's harness)",
      ),
  },
  {
    id: "A2",
    title: "problems + not_delivered on repeat",
    demo: "bun scripts/acceptance-f2.ts --step A2",
    expected: "first occurrence recorded; a distinct repeat is marked not_delivered",
    negativeProof: "replay the repeat: it must add no occurrence, or the step fails",
    prerequisites: "A0",
    check: async () => {
      // The demo: a card that fails writes the structured record; a distinct repeat is `not_delivered`; a replay adds
      // no occurrence and answers the row it already had.
      const dir = mkdtempSync(join(tmpdir(), "patrol-a2-"));
      const store = openStore(join(dir, "patrol.db"), { nowMs: 1 });
      try {
        const record = (replayKey: string) =>
          store.tx(() =>
            recordProblem(store.q, {
              failure_class: "13",
              card_id: "a2-demo",
              sha: null,
              source: "build-review",
              replay_key: replayKey,
              occurred_at: "2026-12-14T00:00:00.000Z",
            }),
          );
        const first = record("a2-demo:build-review:1");
        const repeat = record("a2-demo:build-review:2");
        // The frozen line: replay the **repeat**, not the first occurrence.
        const replay = record("a2-demo:build-review:2");
        const rows = problemsOfClass(store.q, "13");
        const ok =
          first.outcome === "new" &&
          first.cause === "absent" &&
          repeat.outcome === "new" &&
          repeat.cause === "not_delivered" &&
          replay.outcome === "replay" &&
          replay.cause === "not_delivered" &&
          rows.length === 2;
        const observed = `first=${first.cause} repeat=${repeat.cause} replay=${replay.outcome} rows=${rows.length}`;
        const negative = "the replayed repeat added no occurrence (2 rows, not 3)";
        // The runner prefixes the verdict, so the reason itself must not start with "green:".
        const reason = ok
          ? "first occurrence recorded, a distinct repeat marked not_delivered, the replay of the repeat added nothing"
          : `red: rows=${rows.length} first=${first.cause} repeat=${repeat.cause}`;
        return { ok, observed, negative, reason };
      } catch (error) {
        return {
          ok: false,
          observed: "",
          negative: "",
          reason: `red: the problems demo failed (${String(error)})`,
        };
      } finally {
        store.close();
        rmSync(dir, { recursive: true, force: true });
      }
    },
  },
  {
    id: "A3",
    title: "improvement card stub in the queue",
    demo: "bun scripts/acceptance-f2.ts --step A3",
    expected: "the repeat produces exactly one stub card",
    negativeProof: "deliver twice: two cards fail the step (duplicate-delivery proof)",
    prerequisites: "A2 (the second occurrence triggers the card)",
    check: async () => {
      // The frozen line: the repeat produces exactly one stub card, and delivering it twice adds none.
      const dir = mkdtempSync(join(tmpdir(), "patrol-a3-step-"));
      const store = openStore(join(dir, "patrol.db"), { nowMs: 1 });
      try {
        const deliver = (replayKey: string) =>
          store.tx(() =>
            recordOccurrence(store.q, {
              failure_class: "21",
              card_id: "a3-demo",
              sha: null,
              source: "build-review",
              replay_key: replayKey,
              occurred_at: "2026-12-14T00:00:00.000Z",
            }),
          );
        deliver("a3-demo:1");
        const first = improvementCards(store.q).length;
        deliver("a3-demo:2");
        const afterRepeat = improvementCards(store.q).length;
        deliver("a3-demo:2");
        const afterReplay = improvementCards(store.q).length;
        const card = improvementCards(store.q)[0] ?? null;
        const ok = first === 0 && afterRepeat === 1 && afterReplay === 1 && card !== null;
        const observed = `cards first=${first} repeat=${afterRepeat} replay=${afterReplay} ${JSON.stringify(card)}`;
        const negative = "the same repeat delivered twice added no card (1, not 2)";
        const reason = ok
          ? "the repeat produced exactly one queued stub, and the second delivery added none"
          : `red: cards ${first} -> ${afterRepeat} -> ${afterReplay}`;
        return { ok, observed, negative, reason };
      } catch (error) {
        return {
          ok: false,
          observed: "",
          negative: "",
          reason: `red: the A3 demo failed (${String(error)})`,
        };
      } finally {
        store.close();
        rmSync(dir, { recursive: true, force: true });
      }
    },
  },
  {
    id: "A4a",
    title: "extension manifest: parse, negotiate, check (no runtime)",
    demo: "bun scripts/acceptance-f2.ts --step A4a",
    expected:
      "negotiation table holds: 0/1/multiple providers, explicit choice, wrong major, invalid kind",
    negativeProof: "two providers with no explicit choice must refuse, never select silently",
    prerequisites: "A0 and the #56 decision (ADR 0005 supersedes)",
    check: async () => {
      const fail = (reason: string): StepVerdict => ({
        ok: false,
        observed: "",
        negative: "",
        reason,
      });
      const dir = join(import.meta.dir, "..", "packages", "contract", "fixtures");
      try {
        const consumer = parseManifest(readFileSync(join(dir, "consumer.json"), "utf8"));
        const scoped = parseManifest(readFileSync(join(dir, "provider-scoped.json"), "utf8"));
        const stat = parseManifest(readFileSync(join(dir, "provider-static.json"), "utf8"));
        if (consumer.kind !== "ok" || scoped.kind !== "ok" || stat.kind !== "ok")
          return fail("red: a contract fixture does not parse");
        const offers = [scoped, stat].flatMap((item) =>
          item.manifest.offers.map((offer) => ({ extension: item.manifest.name, offer })),
        );
        const none = negotiate({ offers: [], uses: consumer.manifest.uses, selection: [] });
        if (none.ok || none.uses[0]?.status !== "refused")
          return fail("red: an empty provider set did not refuse the required use");
        const silent = negotiate({ offers, uses: consumer.manifest.uses, selection: [] });
        if (silent.ok) return fail("red: two providers were selected without an explicit choice");
        const chosen = negotiate({
          offers: offers.filter((item) => item.extension === "@example/claude"),
          uses: consumer.manifest.uses,
          selection: [{ kind: "harness", name: "primary", extension: "@example/claude" }],
        });
        if (!chosen.ok) return fail("red: the explicit compatible choice was refused");
        const wrong = negotiate({
          offers: offers.filter((item) => item.extension === "@example/claude-static"),
          uses: consumer.manifest.uses,
          selection: [{ kind: "harness", name: "primary", extension: "@example/claude-static" }],
        });
        const first = wrong.uses[0];
        if (first?.status !== "refused" || first.code !== "major-mismatch")
          return fail("red: the incompatible major was not refused");
        const invalid = parseManifest(
          readFileSync(
            join(import.meta.dir, "..", "packages", "contract", "invalid.example.json"),
            "utf8",
          ),
        );
        if (invalid.kind !== "invalid") return fail("red: an extension id in a use was accepted");
        return {
          ok: true,
          observed:
            "0 providers refuse the required use; 1 provider needs the explicit choice; the explicit choice selects; the 2.0.0 provider is a major mismatch; the invalid fixture refuses",
          negative: "two providers with no explicit choice refuse; the extension id is invalid",
          reason: "green: the negotiation table holds over the contract fixtures",
        };
      } catch (error) {
        return fail(`red: the contract demo failed (${String(error)})`);
      }
    },
  },
  {
    id: "A4b",
    title: "local OCI reference: install, health, run, remove with zero pull",
    demo: "bun scripts/acceptance-f2.ts --step A4b",
    expected:
      "digest-pinned install, private 0600 endpoint file, health proof, zero residue after remove",
    negativeProof: "a pull attempt or any residue after remove fails the step",
    prerequisites: "approach gate and A4a",
    check: async () => {
      const fail = (reason: string): StepVerdict => ({
        ok: false,
        observed: "",
        negative: "",
        reason,
      });
      const dir = mkdtempSync(join(tmpdir(), "patrol-acceptance-a4b-"));
      try {
        const layout = join(dir, "layout.bin");
        writeFileSync(layout, "the reference OCI layout\n");
        const digest = `sha256:${createHash("sha256").update("the reference OCI layout\n").digest("hex")}`;
        const envFile = join(dir, "env");
        writeFileSync(envFile, "REFERENCE_TOKEN=synthetic\n", { mode: 0o600 });
        const manifest = JSON.parse(
          readFileSync(
            join(import.meta.dir, "..", "test", "support", "reference-extension", "manifest.json"),
            "utf8",
          ),
        ) as Manifest;
        const cycle = await runReferenceCycle({
          engine: new FakeEngine(),
          layout,
          digest,
          manifest,
          envFile,
          endpointPath: join(dir, "endpoints.json"),
          namespace: "acceptance",
          clock: systemClock,
          healthTimeoutMs: 2_000,
          pollMs: 5,
        });
        if (cycle.kind !== "ok")
          return fail(`red: the reference cycle refused (${cycle.code}: ${cycle.reason})`);
        const registry = await runReferenceCycle({
          engine: new FakeEngine(),
          layout: "docker.io/library/alpine:latest",
          digest,
          manifest,
          envFile,
          endpointPath: join(dir, "registry.json"),
          namespace: "acceptance",
          clock: systemClock,
        });
        if (registry.kind !== "refused" || registry.code !== "registry-ref")
          return fail("red: a registry reference was not refused");
        const residueEngine = new FakeEngine();
        residueEngine.residue = true;
        const residue = await runReferenceCycle({
          engine: residueEngine,
          layout,
          digest,
          manifest,
          envFile,
          endpointPath: join(dir, "residue.json"),
          namespace: "acceptance",
          clock: systemClock,
          healthTimeoutMs: 2_000,
          pollMs: 5,
        });
        if (residue.kind !== "refused" || residue.code !== "residue")
          return fail("red: a residue after remove was not refused");
        return {
          ok: true,
          observed: `digest-pinned install (${cycle.evidence.digest.slice(0, 19)}…), ${cycle.evidence.healthPolls} health poll(s), 0600 endpoint, run, zero residue`,
          negative:
            "the registry layout is refused before create; a residue after remove fails the step",
          reason: "green: the local OCI reference cycle holds on the fake engine",
        };
      } catch (error) {
        return fail(`red: the reference cycle demo failed (${String(error)})`);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  },
  {
    id: "A6",
    title: "F1 debt (#74, #60, #48, #46, #42, #41)",
    demo: "bun scripts/acceptance-f2.ts --step A6",
    expected: "one test per debt item, all green",
    negativeProof: "revert any single fix: its test must go red",
    prerequisites: "none (filler, anytime)",
    check: async () => {
      // One in-process check per debt item; no network, no harness, no model call, and everything under a temporary
      // directory. Each item names what it observed and what its negative case proves.
      const fail = (reason: string): StepVerdict => ({
        ok: false,
        observed: "",
        negative: "",
        reason,
      });
      const dir = mkdtempSync(join(tmpdir(), "patrol-f2-a6-"));
      const items: string[] = [];
      try {
        // 1. #74 — the configured maxRepairs reaches runCard through the CLI.
        const cli = readFileSync(join(import.meta.dir, "..", "apps/patrol/src/cli.ts"), "utf8");
        if (!/maxRepairs: deps\.run\.rules\.maxRepairs/.test(cli))
          return fail("red: #74 — the CLI does not forward rules.maxRepairs to runCard");
        items.push("#74 maxRepairs forwarded");

        // 2. #60 — the child_process namespace import is refused, and the live tree carries none.
        const product = join(dir, "packages/kernel");
        mkdirSync(join(product, "src"), { recursive: true });
        writeFileSync(
          join(product, "package.json"),
          JSON.stringify({ name: "@patrolworks/kernel" }),
        );
        writeFileSync(join(product, "src/index.ts"), 'import * as cp from "node:child_process";\n');
        if (assertNoChildProcessNamespace(dir).length === 0)
          return fail("red: #60 — the namespace import was not refused");
        if (assertNoChildProcessNamespace(join(import.meta.dir, "..")).length !== 0)
          return fail("red: #60 — the live tree carries a namespace import");
        items.push("#60 namespace refused");

        // 3. #42 — the acceptance instrument imports the public surface, never a path into packages/ or apps/.
        const harness = readFileSync(join(import.meta.dir, "acceptance/harness.ts"), "utf8");
        const relative = [
          ...harness.matchAll(/from\s+["'](\.{1,2}\/[^"']*\/(?:packages|apps)\/[^"']*)["']/g),
        ];
        if (relative.length !== 0)
          return fail(`red: #42 — the harness imports ${relative[0]?.[1]} by relative path`);
        items.push("#42 public surface only");

        // 4. #41 — a failed teardown that leaves the sandbox records a gate with the redacted reason; one with the
        // sandbox gone records nothing.
        mkdirSync(join(dir, "leftover"));
        const leaked = join(dir, "leftover", "secret-place");
        const gate = teardownGate(dir, "leftover", new Error(`rm failed under ${leaked}`), (text) =>
          String(text).split(leaked).join("<path>"),
        );
        if (gate === null || gate.verdict !== "fail" || gate.reason?.includes(leaked) !== false)
          return fail("red: #41 — the teardown failure did not produce a redacted fail gate");
        if (teardownGate(dir, "gone", new Error("second destroy"), String) !== null)
          return fail("red: #41 — a teardown with the sandbox gone recorded a gate");
        items.push("#41 teardown gate");

        // 5. #46 — an existing token is a no-op create, with no temp beside it.
        const tokenFile = join(dir, "api-token");
        const first = await ensureApiToken(tokenFile);
        const again = await ensureApiToken(tokenFile);
        const temps = readdirSync(dir).filter((name) => name.startsWith(".api-token.create-"));
        if (first.kind !== "ok" || again.kind !== "ok" || again.created || temps.length !== 0)
          return fail("red: #46 — the existing token was not a no-op create, or a temp was left");
        items.push("#46 EEXIST no-op");

        // 6. #48 part 1 — a group whose members are all exiting is signalable-quiet, never a typed refusal.
        const calls: number[] = [];
        const port = new RealProcessPort({
          probe: () => ({ kind: "identity", identity: "Sun Dec 14 00:00:00 2026" }),
          groupStats: () => ["Z", "?NE"],
          kill: (pid: number) => {
            calls.push(pid);
            throw Object.assign(new Error("kill() failed: EPERM"), { code: "EPERM" });
          },
        });
        port.signalGroup(
          { pid: 4242, identity: "Sun Dec 14 00:00:00 2026", exited: Promise.resolve(0) },
          "SIGTERM",
        );
        if (calls.length !== 1)
          return fail("red: #48 — the all-exiting group signalled more than once");
        items.push("#48 all-exiting quiet");

        // 7. #48 part 2 — a blocked card's reason is redacted and bounded before it leaves the API, a card that is not
        // blocked carries no reason, and a secret source that fails closes the route instead of serving it raw.
        const token = "a".repeat(64);
        const secret = "plain-operator-value-7f3a";
        const longReason = `Bearer ${token} ${secret} ${"x".repeat(600)}`;
        const blockedCard = {
          id: "a6-blocked",
          repo: "/repo",
          title: "blocked",
          state: "blocked" as const,
          stage: "build" as const,
          round: 1,
          updatedAtMs: 1000,
          blockedReason: longReason,
        };
        const { blockedReason: _dropped, ...openBase } = blockedCard;
        const openCard = { ...openBase, id: "a6-open", state: "ready" as const };
        const board = {
          board: async () => [blockedCard, openCard],
          show: async () => null,
          eventsSince: async () => [],
        };
        const handle = await createApiServer({
          token,
          board,
          reasonSecrets: { read: async () => ({ kind: "values" as const, values: [secret] }) },
        });
        let answer: Response;
        try {
          answer = await fetch(`http://127.0.0.1:${handle.port}/board`, {
            headers: { Host: `127.0.0.1:${handle.port}`, Authorization: `Bearer ${token}` },
          });
        } finally {
          await handle.stop();
        }
        const body = (await answer.json()) as { cards: { id: string; blockedReason?: string }[] };
        const projected = body.cards.find((card) => card.id === "a6-blocked")?.blockedReason ?? "";
        const open = body.cards.find((card) => card.id === "a6-open");
        if (answer.status !== 200) return fail(`red: #48 — the board answered ${answer.status}`);
        if (projected.includes(token) || projected.includes(secret))
          return fail("red: #48 — the blocked reason reached the operator unredacted");
        if (projected.length > 512) return fail("red: #48 — the blocked reason was not bounded");
        if (open === undefined || open.blockedReason !== undefined)
          return fail("red: #48 — a card that is not blocked carries a reason");
        // The fail-closed half: a secret source that cannot be read closes the route rather than serving the reason raw.
        const failing = await createApiServer({
          token,
          board,
          reasonSecrets: { read: async () => ({ kind: "failure" as const, reason: "unreadable" }) },
        });
        let closed: Response;
        try {
          closed = await fetch(`http://127.0.0.1:${failing.port}/board`, {
            headers: { Host: `127.0.0.1:${failing.port}`, Authorization: `Bearer ${token}` },
          });
        } finally {
          await failing.stop();
        }
        if (closed.status === 200)
          return fail("red: #48 — an unreadable secret source still served the blocked reason");
        // And the CLI escapes what a terminal would execute.
        if (neutralizeControlChars("a\u001b[31mb") !== "a\\x1b[31mb")
          return fail("red: #48 — the CLI does not escape control characters");
        items.push("#48 part 2 redacted, bounded, projected and fail-closed");

        return {
          ok: true,
          observed: items.join("; "),
          negative:
            "each item's own negative was exercised: a namespace import refused, a relative harness import absent, a teardown with a leftover gated and with none silent, a second ensure with no temp, an EPERM group with no refusal, a blocked reason redacted and capped at 512 with no reason on an unblocked card and a closed route when the secret source fails",
          reason: `green: ${items.length} debt items checked in process, over the real API and CLI`,
        };
      } catch (error) {
        return fail(`red: the A6 demo failed (${String(error)})`);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  },
  {
    id: "C1",
    title: "carry-over #65: api-token temp unlink + failed-cleanup surface (issue #46)",
    demo: "bun scripts/acceptance-f2.ts --step C1",
    expected:
      "a failed temp write unlinks the temp (never a foreign EEXIST); a failed cleanup is a typed failure",
    negativeProof: "fail the write (RLIMIT_FSIZE=0): a temp left behind fails the step",
    prerequisites: "A0 (fix landed as #65, squash 00d40e3)",
    check: async () => {
      const fail = (reason: string): StepVerdict => ({
        ok: false,
        observed: "",
        negative: "",
        reason,
      });
      const dir = mkdtempSync(join(tmpdir(), "patrol-f2-c1-"));
      try {
        const temps = () =>
          readdirSync(dir).filter((name) => name.startsWith(".api-token.create-"));
        const file = join(dir, "api-token");
        const first = await ensureApiToken(file);
        if (first.kind !== "ok" || !first.created || !/^[0-9a-f]{64}$/.test(first.token))
          return fail(`red: the first ensure did not create one token (${first.kind})`);
        const second = await ensureApiToken(file);
        if (second.kind !== "ok" || second.created || second.token !== first.token)
          return fail(
            `red: the second ensure did not converge on the first token (${second.kind})`,
          );
        if (temps().length !== 0) return fail("red: the converged ensures left a temp behind");
        const observed = "ensure converged twice on one token with no temp left behind";
        // Negative: the temp write fails after creating the file (RLIMIT_FSIZE=0 with SIGXFSZ
        // ignored, as in test/apps/api-token.test.ts): the failure path unlinks our temp and
        // publishes nothing.
        const probe = join(dir, "probe.ts");
        const apiToken = join(import.meta.dir, "../apps/patrol/src/api-token.ts");
        writeFileSync(
          probe,
          `import { ensureApiToken } from ${JSON.stringify(apiToken)};\nconst result = await ensureApiToken(${JSON.stringify(join(dir, "clamped-token"))});\nconsole.log("kind=" + result.kind);\n`,
        );
        const done = Bun.spawnSync(
          ["bash", "-c", `trap "" XFSZ; ulimit -f 0; exec bun ${JSON.stringify(probe)}`],
          { stdout: "pipe", stderr: "pipe" },
        );
        const out = done.stdout.toString();
        if (!out.includes("kind=failure"))
          return fail(`red: the clamped write did not fail (${JSON.stringify(out.slice(-80))})`);
        if (temps().length !== 0) return fail("red: the failed write left a temp behind");
        if (existsSync(join(dir, "clamped-token")))
          return fail("red: the failed write published a token file");
        return {
          ok: true,
          observed,
          negative: "RLIMIT_FSIZE=0 write failed with no temp and no token file",
          reason: "green: a failed temp write unlinks the temp and publishes nothing",
        };
      } catch (error) {
        return fail(`red: the C1 demo failed (${String(error)})`);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  },
  {
    id: "C2",
    title: "carry-over maxRepairs: the configured limit reaches runCard (issue #74)",
    demo: "bun scripts/acceptance-f2.ts --step C2",
    expected: "`patrol run` with maxRepairs: 0 from the config performs 0 repair turns",
    negativeProof:
      "near-miss maxRepairs 2: exactly 2 repair turns and the card blocks; a third repair turn fails the step",
    prerequisites:
      "A0 (the fix lands in this PR; `apps/patrol/src/cli.ts` forwards `deps.run.rules.maxRepairs`)",
    check: async () => {
      const fail = (reason: string): StepVerdict => ({
        ok: false,
        observed: "",
        negative: "",
        reason,
      });
      try {
        const zero = await c2Run(0);
        if (zero.turns !== 1)
          return fail(`red: maxRepairs 0 ran ${zero.turns} spec turn(s), 1 expected`);
        if (!zero.blocked)
          return fail("red: maxRepairs 0 did not block the card on the gate's refusal");
        const two = await c2Run(2);
        if (two.turns !== 3)
          return fail(
            `red: maxRepairs 2 ran ${two.turns} spec turn(s), 3 expected (1 + 2 repairs)`,
          );
        if (!two.blocked) return fail("red: the near-miss did not block after its two repairs");
        return {
          ok: true,
          observed: `maxRepairs 0: ${zero.turns} spec turn, zero repairs, the card blocks (${zero.line})`,
          negative: `near-miss maxRepairs 2: ${two.turns} turns, exactly 2 repairs, a third repair turn is refused and the card blocks`,
          reason: "green: the configured repair budget reaches the loop through `patrol run`",
        };
      } catch (error) {
        return fail(`red: the C2 demo failed (${String(error)})`);
      }
    },
  },
  {
    id: "C3",
    title: "carry-over state.db vs patrol.db: board inspects run state",
    demo: "bun scripts/acceptance-f2.ts --step C3",
    expected:
      "with PATROL_DB unset, `patrol board` shows what `patrol run` wrote (one store, not two paths)",
    negativeProof:
      "board empty while the run wrote state fails the step (apps/patrol/src/main.ts:84 masks an unset PATROL_DB)",
    prerequisites: "A0 (fix lands in its own PR; apps/patrol/src/main.ts:65 vs :84)",
    check: async () => {
      // The line's own statement: with `PATROL_DB` unset, the board reads what the run wrote. The demo writes a card
      // through the default store path and reads it back through the read-only handle the daemon opens, which is the
      // pair the two compositions now name.
      const dir = mkdtempSync(join(tmpdir(), "patrol-c3-"));
      try {
        // Both sides of the line go through the one resolver: the run's writer and the daemon's reader.
        const path = resolveStorePath(dir, {});
        const writer = openStore(path, { nowMs: 1 });
        writer.tx(() =>
          insertCard(writer.q, {
            id: "c3-demo",
            repo: "/repo",
            title: "written by the run",
            brief: "brief",
            base_sha: "a".repeat(40),
            state: "awaiting_ci",
            stage: "build",
            created_at_ms: 1,
          }),
        );
        writer.close();
        const reader = openStore(path, { readonly: true });
        let cards: readonly { id: string }[] = [];
        try {
          cards = await new StoreBoard(reader.q).board();
        } finally {
          reader.close();
        }
        // The negative: the old daemon path, which is a second store, does not show it.
        const oldPath = join(dir, ".local", "share", "patrol", "patrol-old.db");
        const oldWriter = openStore(oldPath, { nowMs: 1 });
        oldWriter.close();
        const oldReader = openStore(oldPath, { readonly: true });
        let oldCards: readonly { id: string }[] = [];
        try {
          oldCards = await new StoreBoard(oldReader.q).board();
        } finally {
          oldReader.close();
        }
        // And the override: with `PATROL_DB` set, the run and the board must still name the same file.
        const overridePath = resolveStorePath(dir, { PATROL_DB: join(dir, "override.db") });
        const overrideWriter = openStore(overridePath, { nowMs: 1 });
        overrideWriter.close();
        const overrideAgrees =
          overridePath === join(dir, "override.db") &&
          resolveStorePath(dir, { PATROL_DB: join(dir, "override.db") }) === overridePath;
        // The composition root must use the resolver twice and name no store file: this is what makes the step fail if
        // the run goes back to a literal, or ignores the override.
        const main = readFileSync(join(import.meta.dir, "..", "apps/patrol/src/main.ts"), "utf8");
        const wiringIsOne =
          (main.match(/resolveStorePath\(/g) ?? []).length === 2 &&
          !main.includes("state.db") &&
          !main.includes('"patrol.db"');
        const ok =
          cards.map((card) => card.id).includes("c3-demo") &&
          oldCards.length === 0 &&
          overrideAgrees &&
          wiringIsOne;
        const observed = `default store ${path.split("/").pop()} shows ${cards.length} card(s): ${cards.map((card) => card.id).join(", ")}`;
        const negative =
          `a second store path shows ${oldCards.length} card(s); the override agrees=${overrideAgrees}; ` +
          `the composition root uses one resolver=${wiringIsOne}`;
        const reason = ok
          ? "with PATROL_DB unset, the board reads what the run wrote: one store, not two paths"
          : `red: the board shows ${cards.length} card(s) of the run's store`;
        return { ok, observed, negative, reason };
      } catch (error) {
        return {
          ok: false,
          observed: "",
          negative: "",
          reason: `red: the C3 demo failed (${String(error)})`,
        };
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  },
];

export type StepResult = { id: string; green: boolean; reason: string };

export async function runF2Acceptance(steps: readonly F2Step[] = F2_STEPS): Promise<{
  ok: boolean;
  results: StepResult[];
}> {
  const results: StepResult[] = [];
  for (const step of steps) {
    const verdict = await step.check();
    // A green verdict without both evidences is a no-op claiming success: keep it red.
    const green = verdict.ok && verdict.observed !== "" && verdict.negative !== "";
    const reason =
      verdict.ok && !green
        ? "red: green claimed without result and negative-proof evidence"
        : verdict.reason;
    results.push({ id: step.id, green, reason });
  }
  return { ok: results.every((result) => result.green), results };
}

const KNOWN = new Set(F2_STEPS.map((step) => step.id));

function usage(): never {
  process.stderr.write("usage: acceptance-f2 [--step ID]\n");
  process.exit(2);
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  let only: string | null = null;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--step" && args[i + 1] !== undefined && KNOWN.has(args[i + 1] as string)) {
      only = args[++i] as string;
    } else {
      usage();
    }
  }

  const selected = only === null ? F2_STEPS : F2_STEPS.filter((step) => step.id === only);
  const report = await runF2Acceptance(selected);
  for (const result of report.results) {
    process.stdout.write(`step ${result.id} ${result.green ? "green" : "red"}: ${result.reason}\n`);
  }
  process.stdout.write(`verdict ${report.ok ? "pass" : "fail"}\n`);
  process.exit(report.ok ? 0 : 1);
}
