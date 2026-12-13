export interface Clock {
  /** Monotonic milliseconds, used by deadlines. */
  now(): number;
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
}

export const systemClock: Clock = {
  now: () => performance.now(),
  sleep: (ms, signal) =>
    new Promise((resolve) => {
      if (signal?.aborted) {
        resolve();
        return;
      }
      const done = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        resolve();
      };
      const onAbort = () => done();
      const timer = setTimeout(done, ms);
      signal?.addEventListener("abort", onAbort, { once: true });
    }),
};
