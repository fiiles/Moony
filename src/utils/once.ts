/**
 * Single-flight: the first call starts `fn`, every later call (while it runs or after it settled,
 * resolved or rejected) gets that same promise and starts nothing. A rejection is not retried.
 */
export function once<T>(fn: () => Promise<T>): () => Promise<T> {
  let promise: Promise<T> | null = null;
  return () => (promise ??= fn());
}
