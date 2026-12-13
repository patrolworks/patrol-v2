import { test } from "bun:test";
import { assertRuntimeContract, FakeTurnRuntime } from "@patrolworks/testing";

test("the fake runtime follows the shared runtime contract", async () => {
  const runtime = new FakeTurnRuntime("hello");
  await assertRuntimeContract(
    runtime,
    { name: "s1", repo: "/tmp/fake-repo", baseSha: "a".repeat(40) },
    { output: "hello" },
  );
});
