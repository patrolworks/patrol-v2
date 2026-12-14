import { expect, test } from "bun:test";
import { type ChildProcess, spawn } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { request } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { loadApiToken, startApiServer } from "@patrolworks/patrol";

const SYNTHETIC = "a".repeat(64);
const MAIN_TS = resolve(import.meta.dir, "../../apps/patrol/src/main.ts");
const REPO_ROOT = resolve(import.meta.dir, "../..");

function rig() {
  const home = mkdtempSync(join(tmpdir(), "patrol-api-start-"));
  const file = join(home, ".config/patrol/api-token");
  return {
    home,
    file,
    cleanup: () => rmSync(home, { recursive: true, force: true }),
  };
}

function writeToken(file: string, token: string): void {
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, token);
  chmodSync(file, 0o600);
}

interface Reply {
  status: number;
  body: string;
}

function call(port: number, path: string, headers?: Record<string, string>): Promise<Reply> {
  return new Promise((resolveReply, rejectReply) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        path,
        method: "GET",
        headers: { host: `127.0.0.1:${port}`, ...headers },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () =>
          resolveReply({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    req.once("error", rejectReply);
    req.end();
  });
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

test("startApiServer refuses the environment before any socket: no token file, bad port shapes", async () => {
  const r = rig();
  try {
    writeToken(r.file, SYNTHETIC);
    const cases: Array<[string | undefined, string | undefined]> = [
      [undefined, "0"],
      ["", "0"],
      [r.file, "abc"],
      [r.file, "-1"],
      [r.file, "99999"],
      [r.file, "65536"],
    ];
    for (const [tokenFile, portText] of cases) {
      expect(await startApiServer(tokenFile, portText)).toEqual({ kind: "refused-environment" });
    }
    // Ordering: a refused environment creates no token file (validation precedes ensure).
    const absent = join(r.home, "no-token-yet/api-token");
    expect(await startApiServer(absent, "99999")).toEqual({ kind: "refused-environment" });
    expect(existsSync(absent)).toBe(false);
  } finally {
    r.cleanup();
  }
});

test("startApiServer refuses typed on the token: malformed and failure, never a socket", async () => {
  const r = rig();
  try {
    writeToken(r.file, "not-a-token");
    expect(await startApiServer(r.file, "0")).toEqual({
      kind: "refused-token",
      tokenKind: "malformed",
    });

    const dangling = join(r.home, "dangling");
    symlinkSync(join(r.home, "no-such-target"), dangling);
    expect(await startApiServer(join(dangling, "api-token"), "0")).toEqual({
      kind: "refused-token",
      tokenKind: "failure",
    });
  } finally {
    r.cleanup();
  }
});

test("startApiServer listens on loopback with the loaded token and stops cleanly", async () => {
  const r = rig();
  try {
    writeToken(r.file, SYNTHETIC);
    const started = await startApiServer(r.file, "0");
    expect(started.kind).toBe("listening");
    if (started.kind !== "listening") return;
    const { handle } = started;
    expect(handle.port).toBeGreaterThan(0);

    const health = await call(handle.port, "/health");
    expect(health.status).toBe(200);
    expect(JSON.parse(health.body)).toEqual({ status: "ok" });

    const unauthenticated = await call(handle.port, "/board");
    expect(unauthenticated.status).toBe(401);

    const authenticated = await call(handle.port, "/board", {
      authorization: `Bearer ${SYNTHETIC}`,
    });
    expect(authenticated.status).toBe(503);

    await handle.stop();
    expect(await connectRefused(handle.port)).toBe(true);
  } finally {
    r.cleanup();
  }
});

test("startApiServer creates a missing token file (0600) and listens with it", async () => {
  const r = rig();
  try {
    const started = await startApiServer(r.file, "0");
    expect(started.kind).toBe("listening");
    if (started.kind !== "listening") return;
    expect(existsSync(r.file)).toBe(true);
    expect(statSync(r.file).mode & 0o777).toBe(0o600);
    const loaded = await loadApiToken(r.file);
    expect(loaded.kind).toBe("ok");
    const health = await call(started.handle.port, "/health");
    expect(health.status).toBe(200);
    await started.handle.stop();
    expect(await connectRefused(started.handle.port)).toBe(true);
  } finally {
    r.cleanup();
  }
});

test("serve creates the token and serves the wired real board", async () => {
  const r = rig();
  let child: ChildProcess | undefined;
  try {
    const closed = spawnServe(r.file, join(r.home, "patrol.db")).then((spawned) => spawned);
    const spawned = await closed;
    child = spawned.child;
    const port = await spawned.port;

    expect(existsSync(r.file)).toBe(true);
    expect(statSync(r.file).mode & 0o777).toBe(0o600);
    const loaded = await loadApiToken(r.file);
    expect(loaded.kind).toBe("ok");
    if (loaded.kind !== "ok") return;

    const health = await call(port, "/health");
    expect(health.status).toBe(200);
    const board = await call(port, "/board");
    expect(board.status).toBe(401);
    const authed = await call(port, "/board", { authorization: `Bearer ${loaded.token}` });
    expect(authed.status).toBe(200);
    expect(JSON.parse(authed.body)).toEqual({ cards: [] });

    child.kill("SIGTERM");
    expect((await spawned.closed).code).toBe(0);
    expect(await connectRefused(port)).toBe(true);
  } finally {
    child?.kill("SIGKILL");
    r.cleanup();
  }
}, 60_000);

function spawnServe(
  tokenFile: string,
  database: string,
): Promise<{
  child: ChildProcess;
  port: Promise<number>;
  closed: Promise<{ code: number | null }>;
}> {
  const child = spawn(process.execPath, [MAIN_TS, "serve"], {
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      PATROL_API_TOKEN_FILE: tokenFile,
      PATROL_API_PORT: "0",
      PATROL_DB: database,
    },
    stdio: ["ignore", "pipe", "pipe"],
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
    // Same leak as #64: a spawn awaited only on close must not leave the guard armed.
    child.once("close", () => clearTimeout(guard));
  });
  const closed = new Promise<{ code: number | null }>((resolveClosed) => {
    child.once("close", (code) => resolveClosed({ code }));
  });
  return Promise.resolve({ child, port, closed });
}
