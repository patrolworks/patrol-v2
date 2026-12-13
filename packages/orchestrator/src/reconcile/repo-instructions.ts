import { type InputRef, sha256Hex } from "@patrolworks/kernel";
import type { CardRow } from "../store/rows.ts";
import type { LoopContext } from "./context.ts";
import { readAt } from "./git.ts";

export type RepoInstruction = { ref: InputRef; path: string; data: Uint8Array };

/**
 * The repository instructions of the card base (`AGENTS.md`, then `CLAUDE.md`), pinned into the task as an input.
 * An absent file is not an instruction: it adds nothing, never an empty input.
 */
export function instructionsAt(ctx: LoopContext, card: CardRow): RepoInstruction | null {
  for (const filename of ["AGENTS.md", "CLAUDE.md"]) {
    const data = readAt(ctx.repo, card.base_sha, filename, ctx.home, ctx.clock.now());
    if (data !== null)
      return {
        ref: { kind: "instructions", id: filename, sha256: sha256Hex(data) },
        path: `.patrol/inputs/instructions/${filename}`,
        data,
      };
  }
  return null;
}
