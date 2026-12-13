import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseConfig, readConfig } from "@patrolworks/platform";

const VALID = `version: 1
instance: example-host
owner: patrolworks
deploy:
  operators: [alice]
  required_checks: []
repositories:
  patrolworks/patrol:
    operators: [alice]
    required_checks: []
`;

const errorsOf = (text: string) => {
  const result = parseConfig(text);
  return result.ok ? [] : result.errors;
};

test("the documented example is valid", () => {
  const example = readFileSync(join(import.meta.dir, "..", "..", "examples/patrol.yaml"), "utf8");
  expect(parseConfig(example).ok).toBe(true);
});

test("a valid document parses", () => {
  const result = parseConfig(VALID);
  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.config.owner).toBe("patrolworks");
    expect(result.config.repositories["patrolworks/patrol"]?.operators).toEqual(["alice"]);
  }
});

test("missing, wrong type and unknown keys name the full path", () => {
  const cases: { text: string; path: string }[] = [
    { text: VALID.replace("owner: patrolworks\n", ""), path: "owner" },
    { text: VALID.replace("version: 1", 'version: "1"'), path: "version" },
    {
      text: VALID.replace("  operators: [alice]\n", "  operators: [alice]\n  extra: true\n"),
      path: "deploy.extra",
    },
    {
      text: VALID.replace("    required_checks: []\n", "    required_checks: [ok, 3]\n"),
      path: "repositories.patrolworks/patrol.required_checks[1]",
    },
    {
      text: VALID.replace("    operators: [alice]\n", "    operators: [alice]\n    unknown: x\n"),
      path: "repositories.patrolworks/patrol.unknown",
    },
    { text: `${VALID}extra: true\n`, path: "extra" },
  ];
  for (const { text, path } of cases) {
    expect(errorsOf(text).map((error) => error.path)).toContain(path);
  }
});

test("duplicate keys are rejected at every level with the path", () => {
  const duplicateDeploy = VALID.replace(
    "  operators: [alice]\n",
    "  operators: [alice]\n  operators: [bob]\n",
  );
  expect(errorsOf(duplicateDeploy)).toContainEqual({
    path: "deploy.operators",
    message: "duplicate key",
  });

  const duplicateRepo = VALID.replace(
    "    operators: [alice]\n",
    "    operators: [alice]\n    operators: [bob]\n",
  );
  expect(errorsOf(duplicateRepo)).toContainEqual({
    path: "repositories.patrolworks/patrol.operators",
    message: "duplicate key",
  });
});

test("a second document, invalid YAML and a non-object root are file errors with no value", () => {
  expect(errorsOf(`${VALID}---\n${VALID}`)).toEqual([
    { path: "config", message: "must contain exactly one YAML document" },
  ]);
  expect(errorsOf("version: [")).toEqual([{ path: "config", message: "invalid YAML" }]);
  expect(errorsOf("- one\n- two\n")).toEqual([{ path: "config", message: "must be an object" }]);
});

test("errors never include the submitted value and come in deterministic path order", () => {
  const secret = "sk-live-do-not-echo";
  const text = VALID.replace("owner: patrolworks\n", `owner: ${secret}\n`)
    .replace("instance: example-host\n", "")
    .concat("zzz: true\n");
  const errors = errorsOf(text);
  expect(errors.length).toBeGreaterThan(1);
  expect(errors.map((error) => error.path)).toEqual([...errors.map((error) => error.path)].sort());
  for (const error of errors) expect(error.message).not.toContain(secret);
  expect(JSON.stringify(errors)).not.toContain(secret);
});

test("readConfig distinguishes missing from unreadable", async () => {
  const home = mkdtempSync(join(tmpdir(), "patrol-config-read-"));
  try {
    expect(await readConfig(join(home, "absent.yaml"))).toEqual({ kind: "missing" });
    expect(await readConfig(home)).toEqual({ kind: "unreadable" });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("only the keys of features present are accepted: engine and ports are unknown (O1)", () => {
  expect(errorsOf(`${VALID}\nengine: apple\n`).map((error) => error.path)).toEqual(["engine"]);
  expect(errorsOf(`${VALID}\nports:\n  postgres: 5432\n`).map((error) => error.path)).toEqual([
    "ports",
  ]);
});
