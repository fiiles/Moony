import { describe, expect, it } from 'vitest';
import { createLatestRunner } from './latest-runner';

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

function setup() {
  const calls: { input: number; d: ReturnType<typeof deferred<string>> }[] = [];
  const results: [string, number][] = [];
  const errors: [unknown, number][] = [];
  const runner = createLatestRunner<number, string>(
    (input) => {
      const d = deferred<string>();
      calls.push({ input, d });
      return d.promise;
    },
    { onResult: (o, i) => results.push([o, i]), onError: (e, i) => errors.push([e, i]) }
  );
  return { runner, calls, results, errors };
}

describe('createLatestRunner', () => {
  it('runs the first input at once and keeps one run in flight', async () => {
    const { runner, calls } = setup();
    runner.push(1);
    runner.push(2);
    runner.push(3);
    await flush();
    expect(calls.map((c) => c.input)).toEqual([1]);
  });

  it('runs only the newest waiting input next and delivers every result in order', async () => {
    const { runner, calls, results } = setup();
    runner.push(1);
    runner.push(2);
    runner.push(3);
    await flush();
    calls[0].d.resolve('one');
    await flush();
    expect(calls.map((c) => c.input)).toEqual([1, 3]);
    calls[1].d.resolve('three');
    await flush();
    expect(results).toEqual([
      ['one', 1],
      ['three', 3],
    ]);
  });

  it('drops the result in flight and the waiting input on reset', async () => {
    const { runner, calls, results } = setup();
    runner.push(1);
    runner.push(2);
    await flush();
    runner.reset();
    calls[0].d.resolve('one');
    await flush();
    expect(results).toEqual([]);
    expect(calls).toHaveLength(1);
    runner.push(4);
    await flush();
    calls[1].d.resolve('four');
    await flush();
    expect(results).toEqual([['four', 4]]);
  });

  it('reports a failure and still runs what waits', async () => {
    const { runner, calls, errors, results } = setup();
    runner.push(1);
    runner.push(2);
    await flush();
    calls[0].d.reject(new Error('busy'));
    await flush();
    expect(errors).toEqual([[new Error('busy'), 1]]);
    calls[1].d.resolve('two');
    await flush();
    expect(results).toEqual([['two', 2]]);
  });

  it('never starts a later run beside a slow earlier one: the slow result lands first, the later one after', async () => {
    const { runner, calls, results } = setup();
    runner.push(1);
    await flush();
    runner.push(2);
    await flush();
    expect(calls.map((c) => c.input)).toEqual([1]);
    calls[0].d.resolve('slow one');
    await flush();
    calls[1].d.resolve('fast two');
    await flush();
    expect(results).toEqual([
      ['slow one', 1],
      ['fast two', 2],
    ]);
  });

  it('drops the late result of a run that a reset made stale, even after a newer run resolved', async () => {
    const { runner, calls, results } = setup();
    runner.push(1);
    await flush();
    runner.reset();
    runner.push(2);
    await flush();
    calls[0].d.resolve('stale one');
    await flush();
    calls[1].d.resolve('two');
    await flush();
    expect(results).toEqual([['two', 2]]);
  });

  it('surfaces no error from a run that a reset made stale', async () => {
    const { runner, calls, errors, results } = setup();
    runner.push(1);
    await flush();
    runner.reset();
    runner.push(2);
    await flush();
    calls[0].d.reject(new Error('stale'));
    await flush();
    calls[1].d.resolve('two');
    await flush();
    expect(errors).toEqual([]);
    expect(results).toEqual([['two', 2]]);
  });

  it('surfaces the error of the latest run', async () => {
    const { runner, calls, errors, results } = setup();
    runner.push(1);
    await flush();
    calls[0].d.resolve('one');
    runner.push(2);
    await flush();
    calls[1].d.reject(new Error('latest failed'));
    await flush();
    expect(results).toEqual([['one', 1]]);
    expect(errors).toEqual([[new Error('latest failed'), 2]]);
  });
});
