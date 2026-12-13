/** The probe result is tri-state: a soft or unknown answer never passes (O2). */
export type Probe = "yes" | "no" | "unknown";

export type Check = {
  name: string;
  status: Probe;
  detail?: string;
};

/** A pure renderer: it never decides the exit code and never reads the environment. */
export function renderDoctor(checks: readonly Check[]): string[] {
  return checks.map(
    (check) =>
      `${check.status} ${check.name}${check.detail === undefined ? "" : `: ${check.detail}`}`,
  );
}

/** Exit code from the probe alone: only `yes` passes; `no` and `unknown` fail. */
export function doctorExit(checks: readonly Check[]): 0 | 1 {
  return checks.every((check) => check.status === "yes") ? 0 : 1;
}
