import { expect, test } from "bun:test";
import type { CardSummary } from "@patrolworks/orchestrator";
import { FakeBoardReader } from "@patrolworks/testing";

const card = (id: string, updatedAtMs: number): CardSummary => ({
  id,
  repo: "patrolworks/patrol",
  title: id,
  state: "idle",
  stage: "spec",
  round: 0,
  updatedAtMs,
});

test("the fake board orders by updatedAtMs desc, ties by id asc", async () => {
  const board = new FakeBoardReader([card("b", 10), card("c", 20), card("a", 20)]);
  expect((await board.board()).map((item) => item.id)).toEqual(["a", "c", "b"]);
});

test("show is null for an unknown id and the exact card otherwise", async () => {
  const board = new FakeBoardReader([card("a", 1)]);
  expect(await board.show("a")).toEqual(card("a", 1));
  expect(await board.show("missing")).toBeNull();
});

test("eventsSince is exclusive, ascending and carries the cursor", async () => {
  const board = new FakeBoardReader();
  const first = board.addEvent("a", "card.state", 10);
  const second = board.addEvent("b", "turn.started", 20);
  expect(await board.eventsSince(0)).toEqual([first, second]);
  expect(await board.eventsSince(first.cursor)).toEqual([second]);
  expect(await board.eventsSince(second.cursor)).toEqual([]);
});
