import { expect } from "bun:test";
import type { SandboxSpec, TurnRuntime } from "@patrolworks/orchestrator";

/** The same runtime-port assertions run against the fake and `local-worktree` (T3). */
export async function assertRuntimeContract(
  runtime: TurnRuntime,
  spec: SandboxSpec,
  options: { output: string },
): Promise<void> {
  await runtime.create(spec);
  try {
    const task = new TextEncoder().encode("task");
    await runtime.putFile(spec.name, "task.txt", task);
    expect(new TextDecoder().decode(await runtime.getFile(spec.name, "task.txt", 1024))).toBe(
      "task",
    );
    await runtime.startTurn(
      spec.name,
      "t1",
      {
        argv: [
          process.execPath,
          "-e",
          `Bun.write(".patrol/turn.log", ${JSON.stringify(`${options.output}\n`)}); setTimeout(() => {}, 60000)`,
        ],
        env: {},
      },
      5_000,
    );
    expect(runtime.workspace(spec.name).length).toBeGreaterThan(0);
    const running = await runtime.turnState(spec.name, "t1");
    expect(running.state).toBe("running");
    expect(running.started).not.toBeNull();
    expect(running.group_alive).toBe(true);
    const seen = await collect(runtime.follow(spec.name, ".patrol/turn.log", 0), options.output);
    expect(seen).toContain(options.output);
    expect(await runtime.stopTurn(spec.name, "t1")).toBe(true);
    const exited = await runtime.turnState(spec.name, "t1");
    expect(exited.state).toBe("exited");
    expect(exited.group_alive).toBe(false);
    expect(await runtime.stopTurn(spec.name, "t1")).toBe(false);
  } finally {
    await runtime.destroy(spec.name);
  }
  expect((await runtime.turnState(spec.name, "t1")).state).toBe("missing");
  expect(() => runtime.workspace(spec.name)).toThrow();
  // The destroy released the name: a second sandbox with the same name is possible.
  await runtime.create(spec);
  await runtime.destroy(spec.name);
}

async function collect(iterable: AsyncIterable<Uint8Array>, expected: string): Promise<string> {
  let text = "";
  const deadline = performance.now() + 10_000;
  for await (const chunk of iterable) {
    text += new TextDecoder().decode(chunk);
    if (text.includes(expected)) break;
    if (performance.now() > deadline) break;
  }
  return text;
}
