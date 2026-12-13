/** The bound of one turn: the run deadline plus the stop budget the runtime may need after it. */
export const turnBoundMs = (deadlineMs: number, stopBudgetMs = 5_000): number =>
  deadlineMs + stopBudgetMs;

export const expired = (startedMs: number, boundMs: number, nowMs: number): boolean =>
  nowMs > startedMs + boundMs;
