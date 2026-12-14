import { expect, test } from "bun:test";
import { DisabledRuntime, type SandboxSpec } from "@patrolworks/orchestrator";

const spec: SandboxSpec = { name: "s1", repo: "repo", baseSha: "a".repeat(40) };

test("the off switch refuses every operation with its typed code, and declares its own mode (#32)", async () => {
  const runtime = new DisabledRuntime();
  // A runtime that refuses everything never claims the trusted mode it does not provide.
  expect(runtime.mode).toBe("disabled");

  const operations: (() => Promise<unknown> | AsyncIterable<Uint8Array>)[] = [
    () => runtime.create(spec),
    () => runtime.putFile("s1", "a.txt", new Uint8Array()),
    () => runtime.getFile("s1", "a.txt", 1024),
    () => runtime.startTurn("s1", "t1", { argv: [process.execPath], env: {} }, 1000),
    () => runtime.turnState("s1", "t1"),
    () => runtime.stopTurn("s1", "t1"),
    () => runtime.destroy("s1"),
  ];
  for (const call of operations)
    await expect(call()).rejects.toMatchObject({ name: "RuntimeRefusal", code: "no-opt-in" });

  // The stream refuses on its first read instead of ending silently.
  const stream = runtime.follow("s1", "a.txt", 0)[Symbol.asyncIterator]();
  await expect(stream.next()).rejects.toMatchObject({ code: "no-opt-in" });
  expect(await stream.return?.()).toEqual({ done: true, value: undefined });
});
