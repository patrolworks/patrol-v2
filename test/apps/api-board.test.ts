import { afterAll, beforeAll, expect, test } from "bun:test";
import { request } from "node:http";
import type { BoardReader, CardSummary } from "@patrolworks/orchestrator";
import { type ApiServerHandle, createApiServer } from "@patrolworks/patrol";
import { FakeBoardReader } from "@patrolworks/testing";

const TOKEN = "a".repeat(64);
const WRONG = "b".repeat(64);

const card = (overrides: Partial<CardSummary>): CardSummary => ({
  id: "card-1",
  repo: "patrolworks/patrol",
  title: "Card one",
  state: "idle",
  stage: "spec",
  round: 0,
  updatedAtMs: 1000,
  ...overrides,
});

interface Reply {
  status: number;
  body: string;
  headers: Record<string, string | string[] | undefined>;
}

function call(
  port: number,
  options: { method?: string; path: string; headers?: Record<string, string> },
): Promise<Reply> {
  return new Promise((resolveCall, rejectCall) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        method: options.method ?? "GET",
        path: options.path,
        headers: options.headers ?? {},
        agent: false,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () =>
          resolveCall({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
            headers: res.headers,
          }),
        );
      },
    );
    req.on("error", rejectCall);
    req.end();
  });
}

const bearer = (token: string): Record<string, string> => ({ authorization: `Bearer ${token}` });

let handle: ApiServerHandle;
let fake: FakeBoardReader;
let origin: string;

beforeAll(async () => {
  fake = new FakeBoardReader([
    card({
      id: "card-2",
      title: "Second",
      state: "running",
      stage: "build",
      round: 1,
      updatedAtMs: 2000,
    }),
    card({ id: "card-1", title: "First", updatedAtMs: 2000 }),
    card({
      id: "a/b",
      title: "Slash id",
      state: "blocked",
      stage: "plan-review",
      round: 2,
      updatedAtMs: 3000,
    }),
  ]);
  handle = await createApiServer({
    token: TOKEN,
    board: fake,
    doctor: async () => [{ name: "config", status: "yes" as const }],
  });
  origin = `http://127.0.0.1:${handle.port}`;
});

afterAll(async () => {
  await handle.stop();
});

test("GET /board sits behind the token gate and returns the port order (updatedAtMs desc, id asc)", async () => {
  expect((await call(handle.port, { path: "/board" })).status).toBe(401);
  expect(
    (
      await call(handle.port, {
        path: "/board",
        headers: { origin: "http://evil.example", ...bearer(TOKEN) },
      })
    ).status,
  ).toBe(403);

  const reply = await call(handle.port, { path: "/board", headers: bearer(TOKEN) });
  expect(reply.status).toBe(200);
  const body = JSON.parse(reply.body) as { cards: CardSummary[] };
  expect(body.cards.map((item) => item.id)).toEqual(["a/b", "card-1", "card-2"]);
  expect(body.cards[1]).toEqual(card({ id: "card-1", title: "First", updatedAtMs: 2000 }));
});

test("GET /cards/:id resolves the exact id (encoded slash included) and 404s absence", async () => {
  const hit = await call(handle.port, { path: "/cards/card-1", headers: bearer(TOKEN) });
  expect(hit.status).toBe(200);
  expect((JSON.parse(hit.body) as CardSummary).title).toBe("First");

  const slash = await call(handle.port, { path: "/cards/a%2Fb", headers: bearer(TOKEN) });
  expect(slash.status).toBe(200);
  expect((JSON.parse(slash.body) as CardSummary).id).toBe("a/b");

  const miss = await call(handle.port, { path: "/cards/nope", headers: bearer(TOKEN) });
  expect(miss.status).toBe(404);
  expect(miss.body).toBe(JSON.stringify({ error: "not found" }));

  const nested = await call(handle.port, { path: "/cards/a/b", headers: bearer(TOKEN) });
  expect(nested.status).toBe(404);
});

test("board routes without a wired reader answer 503 explicitly, never fake data", async () => {
  const bare = await createApiServer({ token: TOKEN });
  try {
    expect((await call(bare.port, { path: "/board", headers: bearer(TOKEN) })).status).toBe(503);
    expect((await call(bare.port, { path: "/cards/x", headers: bearer(TOKEN) })).body).toBe(
      JSON.stringify({ error: "board unavailable" }),
    );
    expect((await call(bare.port, { path: "/doctor", headers: bearer(TOKEN) })).status).toBe(503);
    expect((await call(bare.port, { path: "/events", headers: bearer(TOKEN) })).status).toBe(503);
    expect((await call(bare.port, { path: "/health" })).status).toBe(200);
  } finally {
    await bare.stop();
  }
});

test("a failing reader or doctor provider is a fixed 500 with no leaked cause text", async () => {
  const throwing: BoardReader = {
    board: async () => {
      throw new Error(`store exploded ${WRONG}`);
    },
    show: async () => null,
    eventsSince: async () => [],
  };
  const server = await createApiServer({
    token: TOKEN,
    board: throwing,
    doctor: async () => {
      throw new Error(`doctor exploded ${WRONG}`);
    },
  });
  try {
    const boardReply = await call(server.port, { path: "/board", headers: bearer(TOKEN) });
    expect(boardReply.status).toBe(500);
    expect(boardReply.body).toBe(JSON.stringify({ error: "internal error" }));
    expect(boardReply.body).not.toContain(WRONG);
    const doctorReply = await call(server.port, { path: "/doctor", headers: bearer(TOKEN) });
    expect(doctorReply.status).toBe(500);
    expect(doctorReply.body).not.toContain(WRONG);
  } finally {
    await server.stop();
  }
});

test("GET /doctor returns the typed checks from the provider", async () => {
  const reply = await call(handle.port, { path: "/doctor", headers: bearer(TOKEN) });
  expect(reply.status).toBe(200);
  expect(JSON.parse(reply.body)).toEqual({ checks: [{ name: "config", status: "yes" }] });
  expect((await call(handle.port, { path: "/doctor" })).status).toBe(401);
  expect(
    (
      await call(handle.port, {
        method: "POST",
        path: "/doctor",
        headers: { origin, ...bearer(TOKEN) },
      })
    ).status,
  ).toBe(405);
});

type ChunkReader = { read(): Promise<{ done: boolean; value: Uint8Array | undefined }> };

async function readUntil(reader: ChunkReader, needle: string, timeoutMs = 5_000): Promise<string> {
  const decoder = new TextDecoder();
  let text = "";
  const deadline = Date.now() + timeoutMs;
  while (!text.includes(needle)) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${needle} in: ${text}`);
    const next = await Promise.race([
      reader.read(),
      new Promise<never>((_resolve, reject) =>
        setTimeout(
          () => reject(new Error(`timed out waiting for ${needle}`)),
          Math.max(1, deadline - Date.now()),
        ),
      ),
    ]);
    if (next.done) break;
    text += decoder.decode(next.value, { stream: true });
  }
  return text;
}

test("GET /events replays from the cursor, then tails live events until disconnect", async () => {
  const first = fake.addEvent("card-1", "card.state", 5000);
  const second = fake.addEvent("card-2", "turn.started", 6000);
  const controller = new AbortController();
  try {
    const res = await fetch(`http://127.0.0.1:${handle.port}/events?cursor=${first.cursor}`, {
      headers: { authorization: `Bearer ${TOKEN}`, origin },
      signal: controller.signal,
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const reader = res.body?.getReader();
    if (reader === undefined || reader === null) throw new Error("no stream body");
    const replayed = await readUntil(reader, `"kind":"turn.started"`);
    expect(replayed).toContain(`"cursor":${second.cursor}`);
    expect(replayed).not.toContain(`"cursor":${first.cursor}`);

    const third = fake.addEvent("card-1", "decision.made", 7000);
    const live = await readUntil(reader, `"kind":"decision.made"`);
    expect(live).toContain(`"cursor":${third.cursor}`);

    controller.abort();
    await reader.cancel().catch(() => undefined);
    // The server survives the disconnect and keeps serving the gated routes.
    expect((await call(handle.port, { path: "/board", headers: bearer(TOKEN) })).status).toBe(200);
  } finally {
    controller.abort();
  }
});

test("GET /events refuses bad cursors and stays behind every gate", async () => {
  for (const cursor of ["abc", "-1", "1.5", ""]) {
    const reply = await call(handle.port, {
      path: `/events?cursor=${cursor}`,
      headers: bearer(TOKEN),
    });
    expect(`${cursor} -> ${reply.status}`).toBe(`${cursor} -> 400`);
  }
  expect((await call(handle.port, { path: "/events" })).status).toBe(401);
  expect(
    (
      await call(handle.port, {
        path: "/events",
        headers: { origin: "http://evil.example", ...bearer(TOKEN) },
      })
    ).status,
  ).toBe(403);
});
