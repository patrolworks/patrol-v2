/** The fixed PATH a unit receives: declared, not inherited. */
export const UNIT_PATH = [
  "/opt/homebrew/bin",
  "/usr/local/bin",
  "/usr/bin",
  "/bin",
  "/usr/sbin",
  "/sbin",
].join(":");

export type RestartPolicy = { throttleMs: number };

export type Unit = {
  name: string;
  argv: readonly string[];
  /** Explicit environment; nothing from the supervisor process is inherited. */
  env: Readonly<Record<string, string>>;
  cwd: string;
  ports: readonly number[];
  stopBudgetMs: number;
  restart?: RestartPolicy;
};

/** The child's environment: exactly the unit's values plus the declared PATH. */
export function unitEnv(unit: Unit): Record<string, string> {
  return { ...unit.env, PATH: UNIT_PATH };
}
