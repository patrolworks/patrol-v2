import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { insertCard, openStore, record, StoreBoard, StoreRefusal } from "@patrolworks/orchestrator";
import { createApiServer, ensureApiToken, startApiServer } from "@patrolworks/patrol";

const TOKEN = "d".repeat(64);
const bearer = { authorization: `Bearer ${TOKEN}` };

test("the daemon serves the real board through a read-only handle (B5, C6, T11)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "patrol-api-live-"));
  const path = join(dir, "patrol.db");
  try {
    const writer = openStore(path, { nowMs: 1 });
    writer.tx(() => {
      insertCard(writer.q, {
        id: "c1",
        repo: "/repo",
        title: "Live card",
        brief: "brief",
        base_sha: "a".repeat(40),
        state: "blocked",
        stage: "plan-review",
        created_at_ms: 1,
      });
      record(writer.q, "c1", ["card.state", "decision.made"], 2);
    });
    writer.close();

    const reader = openStore(path, { readonly: true });
    expect(reader.readonly).toBe(true);
    const handle = await createApiServer({ token: TOKEN, board: new StoreBoard(reader.q) });
    const origin = `http://127.0.0.1:${handle.port}`;
    try {
      const board = await fetch(`${origin}/board`, { headers: bearer });
      expect(board.status).toBe(200);
      expect((await board.json()) as { cards: { id: string }[] }).toMatchObject({
        cards: [{ id: "c1", state: "blocked", stage: "plan-review" }],
      });

      expect((await fetch(`${origin}/cards/c1`, { headers: bearer })).status).toBe(200);
      expect((await fetch(`${origin}/cards/missing`, { headers: bearer })).status).toBe(404);

      const controller = new AbortController();
      const events = await fetch(`${origin}/events?cursor=0`, {
        headers: bearer,
        signal: controller.signal,
      });
      expect(events.status).toBe(200);
      const readerStream = events.body;
      if (readerStream === null) throw new Error("the events stream has no body");
      const chunk = await readerStream.getReader().read();
      controller.abort();
      expect(new TextDecoder().decode(chunk.value)).toContain('"kind":"card.state"');

      // The daemon start path threads the same reader; a live token and /board answer 200.
      const tokenPath = join(dir, "api-token");
      const ensured = await ensureApiToken(tokenPath);
      if (ensured.kind !== "ok") throw new Error(`token ${ensured.kind}`);
      const started = await startApiServer(tokenPath, "0", {
        board: new StoreBoard(reader.q),
      });
      if (started.kind !== "listening") throw new Error(`start ${started.kind}`);
      try {
        const live = await fetch(`http://127.0.0.1:${started.handle.port}/board`, {
          headers: { authorization: `Bearer ${ensured.token}` },
        });
        expect(live.status).toBe(200);
      } finally {
        await started.handle.stop();
      }

      // The board's handle is read-only: a write through it is refused, not silently ignored.
      expect(() => reader.q.run("update cards set title = 'x' where id = 'c1'")).toThrow(
        StoreRefusal,
      );
    } finally {
      await handle.stop();
      reader.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);
