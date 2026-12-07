/**
 * Runs an async job for the newest input only, one at a time (spec 2026-12-06 F: the projection
 * follows a slider without queueing a backend call per pixel, and saves never overtake each other).
 * A push while a run is in flight waits; a later push replaces the waiting one. Every result is
 * delivered in order, so a drag shows intermediate frames. `reset()` drops the waiting input and
 * the result of the run in flight (stale after the inputs changed meaning).
 */
export interface LatestRunner<I> {
  push(input: I): void;
  reset(): void;
}

export function createLatestRunner<I, O>(
  run: (input: I) => Promise<O>,
  handlers: { onResult: (output: O, input: I) => void; onError: (error: unknown, input: I) => void }
): LatestRunner<I> {
  let busy = false;
  let waiting: { input: I } | null = null;
  let generation = 0;

  const start = (input: I) => {
    busy = true;
    const started = generation;
    Promise.resolve()
      .then(() => run(input))
      .then(
        (output) => {
          if (started === generation) handlers.onResult(output, input);
        },
        (error: unknown) => {
          if (started === generation) handlers.onError(error, input);
        }
      )
      .finally(() => {
        busy = false;
        const next = waiting;
        waiting = null;
        if (next) start(next.input);
      });
  };

  return {
    push(input) {
      if (busy) waiting = { input };
      else start(input);
    },
    reset() {
      generation += 1;
      waiting = null;
    },
  };
}
