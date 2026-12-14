import { afterAll, beforeAll, expect, jest, test } from "bun:test";
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  type ApiServerHandle,
  ApiServerRefused,
  createApiServer,
  ensureApiToken,
  parseHostHeader,
} from "@patrolworks/patrol";

const SYNTHETIC = "a".repeat(64);
const WRONG = "b".repeat(64);
const MAIN_TS = resolve(import.meta.dir, "../../apps/patrol/src/main.ts");
const REPO_ROOT = resolve(import.meta.dir, "../..");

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

function rawRequest(port: number, raw: string): Promise<string> {
  return new Promise((resolveRaw, rejectRaw) => {
    const socket = connect(port, "127.0.0.1", () => socket.write(raw));
    const chunks: Buffer[] = [];
    const guard = setTimeout(() => {
      socket.destroy();
      resolveRaw(Buffer.concat(chunks).toString("utf8"));
    }, 5_000);
    socket.on("data", (chunk: Buffer) => chunks.push(chunk));
    socket.on("end", () => {
      clearTimeout(guard);
      resolveRaw(Buffer.concat(chunks).toString("utf8"));
    });
    socket.on("error", (error) => {
      clearTimeout(guard);
      rejectRaw(error);
    });
  });
}

let handle: ApiServerHandle;
let origin: string;

beforeAll(async () => {
  handle = await createApiServer({ token: SYNTHETIC });
  origin = `http://127.0.0.1:${handle.port}`;
});

afterAll(async () => {
  await handle.stop();
});

const bearer = (token: string): Record<string, string> => ({ authorization: `Bearer ${token}` });

test("the strict Host parse: one optional port, default 80, nothing else (M2)", () => {
  expect(parseHostHeader(null, 39211)).toBe(false);
  expect(parseHostHeader("", 39211)).toBe(false);
  expect(parseHostHeader("127.0.0.1:39211", 39211)).toBe(true);
  expect(parseHostHeader("127.0.0.1", 39211)).toBe(false);
  expect(parseHostHeader("127.0.0.1", 80)).toBe(true);
  expect(parseHostHeader("127.0.0.1:80", 80)).toBe(true);
  expect(parseHostHeader("127.0.0.1:80", 39211)).toBe(false);
  expect(parseHostHeader("127.0.0.1:039211", 39211)).toBe(false);
  expect(parseHostHeader("127.0.0.1:65536", 65536)).toBe(false);
  expect(parseHostHeader("127.0.0.1:39211:80", 39211)).toBe(false);
  expect(parseHostHeader("user@127.0.0.1:39211", 39211)).toBe(false);
  expect(parseHostHeader("127.0.0.1.:39211", 39211)).toBe(false);
  expect(parseHostHeader("localhost:39211", 39211)).toBe(false);
  expect(parseHostHeader("[::1]:39211", 39211)).toBe(false);
});

test("/health passes Host+Origin and waives only the token (M5, M5b)", async () => {
  const ok = await call(handle.port, { path: "/health" });
  expect(ok.status).toBe(200);
  expect(ok.body).toBe(JSON.stringify({ status: "ok" }));

  const exactOrigin = await call(handle.port, { path: "/health", headers: { origin } });
  expect(exactOrigin.status).toBe(200);

  const foreignOrigin = await call(handle.port, {
    path: "/health",
    headers: { origin: "http://evil.example" },
  });
  expect(foreignOrigin.status).toBe(403);
  expect(foreignOrigin.body).toBe(JSON.stringify({ error: "forbidden origin" }));
});

test("foreign Host in every form is 421 before anything runs (M2)", async () => {
  const foreignHosts = [
    "evil.example",
    `evil.example:${handle.port}`,
    `127.0.0.1.:${handle.port}`,
    `user@127.0.0.1:${handle.port}`,
    `127.0.0.1:${handle.port}:80`,
    "127.0.0.1:1",
    `localhost:${handle.port}`,
    `[::1]:${handle.port}`,
  ];
  for (const host of foreignHosts) {
    const reply = await call(handle.port, { path: "/health", headers: { host } });
    expect(`${host} -> ${reply.status}`).toBe(`${host} -> 421`);
    expect(reply.body).toBe(JSON.stringify({ error: "misdirected request" }));
    expect(reply.headers["set-cookie"]).toBeUndefined();
  }
});

test("a request without a Host header is refused, never resolved from the URL (M2)", async () => {
  // HTTP/1.0 carries no Host; the handler gate sees the absence and refuses (421).
  const http10 = await rawRequest(handle.port, "GET /health HTTP/1.0\r\n\r\n");
  expect(http10.split("\r\n")[0]).toContain("421");
  expect(http10).toContain("misdirected request");
  expect(http10.toLowerCase()).not.toContain("set-cookie");

  // An empty Host header value reaches the same gate.
  const empty = await rawRequest(
    handle.port,
    "GET /health HTTP/1.1\r\nHost:\r\nConnection: close\r\n\r\n",
  );
  expect(empty.split("\r\n")[0]).toContain("421");
  expect(empty).toContain("misdirected request");
});

test("Origin: foreign on any method is 403; missing only on GET (M3)", async () => {
  // Order proof: foreign Origin + no token still answers 403, not 401.
  const foreignNoToken = await call(handle.port, {
    path: "/unknown",
    headers: { origin: "http://evil.example" },
  });
  expect(foreignNoToken.status).toBe(403);

  const foreignPost = await call(handle.port, {
    method: "POST",
    path: "/unknown",
    headers: { origin, ...bearer(SYNTHETIC) },
  });
  // Exact Origin on POST passes the Origin gate and reaches the token+handler stage (404 sentinel).
  expect(foreignPost.status).toBe(404);

  const missingPost = await call(handle.port, {
    method: "POST",
    path: "/unknown",
    headers: bearer(SYNTHETIC),
  });
  expect(missingPost.status).toBe(403);

  const missingGet = await call(handle.port, { path: "/unknown", headers: bearer(SYNTHETIC) });
  expect(missingGet.status).toBe(404);

  for (const bad of [
    `${origin}/`,
    `http://127.0.0.1:1`,
    `https://127.0.0.1:${handle.port}`,
    "null",
  ]) {
    const reply = await call(handle.port, { path: "/health", headers: { origin: bad } });
    expect(`${bad} -> ${reply.status}`).toBe(`${bad} -> 403`);
  }
});

test("Bearer token: missing, wrong, malformed headers are 401; the right token reaches the handler (M4)", async () => {
  expect((await call(handle.port, { path: "/unknown" })).status).toBe(401);
  expect((await call(handle.port, { path: "/unknown", headers: bearer(WRONG) })).status).toBe(401);
  expect((await call(handle.port, { path: "/unknown", headers: bearer("short") })).status).toBe(
    401,
  );
  expect((await call(handle.port, { path: "/unknown", headers: bearer(SYNTHETIC) })).status).toBe(
    404,
  );
  expect(
    (
      await call(handle.port, {
        path: "/unknown",
        headers: { authorization: `bearer ${SYNTHETIC}` },
      })
    ).status,
  ).toBe(404);
  expect(
    (await call(handle.port, { path: "/unknown", headers: { authorization: "Bearer" } })).status,
  ).toBe(401);
  expect(
    (
      await call(handle.port, {
        path: "/unknown",
        headers: { authorization: `Token ${SYNTHETIC}` },
      })
    ).status,
  ).toBe(401);
  expect(
    (
      await call(handle.port, {
        path: "/unknown",
        headers: { authorization: `Bearer ${SYNTHETIC} extra` },
      })
    ).status,
  ).toBe(401);
  expect(
    (
      await call(handle.port, {
        path: "/unknown",
        headers: { authorization: `Bearer  ${SYNTHETIC}` },
      })
    ).status,
  ).toBe(401);

  const refused = await call(handle.port, { path: "/unknown" });
  expect(refused.body).toBe(JSON.stringify({ error: "unauthorized" }));
  expect(refused.headers["set-cookie"]).toBeUndefined();
});

test("a ?token= query string is never accepted, with or without the header (M4b)", async () => {
  expect((await call(handle.port, { path: `/unknown?token=${SYNTHETIC}` })).status).toBe(401);
  expect(
    (await call(handle.port, { path: `/unknown?token=${SYNTHETIC}`, headers: bearer(SYNTHETIC) }))
      .status,
  ).toBe(401);
  expect((await call(handle.port, { path: "/health?token=x" })).status).toBe(401);
  expect(
    (await call(handle.port, { path: "/unknown?cursor=1", headers: bearer(SYNTHETIC) })).status,
  ).toBe(404);
});

test("the factory refuses a non-loopback bind and an empty token before any socket (A7)", async () => {
  for (const hostname of ["0.0.0.0", "localhost", "::", "192.168.0.1"]) {
    let caught: unknown = null;
    try {
      await createApiServer({ token: SYNTHETIC, hostname });
    } catch (error) {
      caught = error;
    }
    expect(
      `${hostname}: ${caught instanceof ApiServerRefused} ${(caught as ApiServerRefused)?.kind}`,
    ).toBe(`${hostname}: true bind-refused`);
    expect(String((caught as Error).message)).not.toContain(SYNTHETIC);
  }
  let caught: unknown = null;
  try {
    await createApiServer({ token: "" });
  } catch (error) {
    caught = error;
  }
  expect(caught instanceof ApiServerRefused && caught.kind).toBe("token-refused");
});

test("no gate response echoes a presented secret (A9, T5)", async () => {
  const replies = [
    await call(handle.port, { path: "/unknown", headers: bearer(WRONG) }),
    await call(handle.port, { path: `/unknown?token=${WRONG}` }),
    await call(handle.port, { path: "/health", headers: { host: `evil-${WRONG}.example` } }),
    await call(handle.port, {
      path: "/health",
      headers: { origin: `http://evil.example/${WRONG}` },
    }),
  ];
  for (const reply of replies) {
    expect(reply.body).not.toContain(WRONG);
    expect(reply.body).not.toContain(SYNTHETIC);
    expect(JSON.stringify(reply.headers)).not.toContain(WRONG);
    expect(JSON.stringify(reply.headers)).not.toContain(SYNTHETIC);
  }
});

interface SpawnedApi {
  child: ChildProcess;
  port: Promise<number>;
  stderr: () => string;
  closed: Promise<{ code: number | null }>;
}

function spawnApi(tokenFile: string): SpawnedApi {
  const child = spawn(process.execPath, [MAIN_TS, "serve"], {
    cwd: REPO_ROOT,
    env: { ...process.env, PATROL_API_TOKEN_FILE: tokenFile, PATROL_API_PORT: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderrText = "";
  child.stderr?.on("data", (chunk: Buffer) => {
    stderrText += chunk.toString("utf8");
  });
  let stdoutText = "";
  const port = new Promise<number>((resolvePort, rejectPort) => {
    const guard = setTimeout(
      () => rejectPort(new Error("api server did not announce a port")),
      15_000,
    );
    child.stdout?.on("data", (chunk: Buffer) => {
      stdoutText += chunk.toString("utf8");
      const match = /^listening 127\.0\.0\.1:(\d+)\n/m.exec(stdoutText);
      if (match?.[1] !== undefined) {
        clearTimeout(guard);
        resolvePort(Number(match[1]));
      }
    });
    child.once("error", (error) => {
      clearTimeout(guard);
      rejectPort(error);
    });
    // A case that awaits only `closed` (the malformed-token refusal) must not leave the guard armed:
    // 15 s later it would reject unhandled and Bun would blame whatever test is running then (#64).
    child.once("close", () => clearTimeout(guard));
  });
  const closed = new Promise<{ code: number | null }>((resolveClosed) => {
    child.once("close", (code) => resolveClosed({ code }));
  });
  return { child, port, stderr: () => stderrText, closed };
}

function connectRefused(port: number): Promise<boolean> {
  return new Promise((resolveRefused) => {
    const socket = connect(port, "127.0.0.1");
    const guard = setTimeout(() => {
      socket.destroy();
      resolveRefused(false);
    }, 5_000);
    socket.once("connect", () => {
      clearTimeout(guard);
      socket.destroy();
      resolveRefused(false);
    });
    socket.once("error", () => {
      clearTimeout(guard);
      resolveRefused(true);
    });
  });
}

test("T11: authentication survives a real process restart on the same token file, with no orphan (M4)", async () => {
  const home = mkdtempSync(join(tmpdir(), "patrol-api-restart-"));
  const tokenFile = join(home, ".config/patrol/api-token");
  const children: ChildProcess[] = [];
  try {
    const ensured = await ensureApiToken(tokenFile);
    expect(ensured.kind).toBe("ok");
    if (ensured.kind !== "ok") return;
    const token = ensured.token;
    const fileBytes = readFileSync(tokenFile, "utf8");

    const first = spawnApi(tokenFile);
    children.push(first.child);
    const port1 = await first.port;
    expect((await call(port1, { path: "/health" })).status).toBe(200);
    expect((await call(port1, { path: "/unknown", headers: bearer(token) })).status).toBe(404);
    expect((await call(port1, { path: "/unknown" })).status).toBe(401);
    first.child.kill("SIGTERM");
    expect((await first.closed).code).toBe(0);
    expect(await connectRefused(port1)).toBe(true);
    expect(readFileSync(tokenFile, "utf8")).toBe(fileBytes);

    const second = spawnApi(tokenFile);
    children.push(second.child);
    const port2 = await second.port;
    expect((await call(port2, { path: "/health" })).status).toBe(200);
    expect((await call(port2, { path: "/unknown", headers: bearer(token) })).status).toBe(404);
    expect((await call(port2, { path: "/unknown", headers: bearer(WRONG) })).status).toBe(401);
    second.child.kill("SIGINT");
    expect((await second.closed).code).toBe(0);
    expect(await connectRefused(port2)).toBe(true);
    expect(readFileSync(tokenFile, "utf8")).toBe(fileBytes);
  } finally {
    for (const child of children) {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    }
    rmSync(home, { recursive: true, force: true });
  }
}, 30_000);

test("the daemon entrypoint creates a missing token and refuses a malformed one before listening (M4)", async () => {
  const home = mkdtempSync(join(tmpdir(), "patrol-api-refuse-"));
  const children: ChildProcess[] = [];
  try {
    // Audit #30 wired the caller: `serve` ensures the token (O_EXCL, 0600) on first start instead of
    // refusing a missing file, so the missing leg now listens; the malformed leg below still refuses.
    const missingPath = join(home, ".config/patrol/api-token");
    const missing = spawnApi(missingPath);
    children.push(missing.child);
    const missingPort = await missing.port;
    expect(existsSync(missingPath)).toBe(true);
    expect((await call(missingPort, { path: "/health" })).status).toBe(200);
    missing.child.kill("SIGTERM");
    expect((await missing.closed).code).toBe(0);

    const malformedPath = join(home, "bad-token");
    writeFileSync(malformedPath, "abc\n");
    const malformed = spawnApi(malformedPath);
    children.push(malformed.child);
    expect((await malformed.closed).code).toBe(1);
    expect(malformed.stderr()).toContain("refused: api token malformed");
  } finally {
    for (const child of children) {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    }
    rmSync(home, { recursive: true, force: true });
  }
}, 30_000);

test("a spawn awaited only on close leaves no armed port guard behind (#64)", async () => {
  const home = mkdtempSync(join(tmpdir(), "patrol-api-guard-"));
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown): void => {
    unhandled.push(reason);
  };
  process.on("unhandledRejection", onUnhandled);
  let spawned: ReturnType<typeof spawnApi> | undefined;
  try {
    const badPath = join(home, "bad-token");
    writeFileSync(badPath, "abc\n");
    jest.useFakeTimers();
    spawned = spawnApi(badPath);
    expect((await spawned.closed).code).toBe(1);
    // Past the 15 s guard horizon: the port promise must have been disarmed by the close, so no
    // rejection is delivered at all (before the fix this fired and Bun blamed a later test).
    jest.advanceTimersByTime(16_000);
    jest.useRealTimers();
    await Bun.sleep(50);
    expect(unhandled).toEqual([]);
  } finally {
    jest.useRealTimers();
    process.off("unhandledRejection", onUnhandled);
    spawned?.port.catch(() => undefined);
    spawned?.child.kill("SIGKILL");
    rmSync(home, { recursive: true, force: true });
  }
}, 30_000);
