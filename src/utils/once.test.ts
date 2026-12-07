import { describe, expect, it } from 'vitest';
import { once } from './once';

describe('once', () => {
  it('runs the function once and hands every caller the same promise', async () => {
    let runs = 0;
    const run = once(async () => ++runs);
    const first = run();
    const second = run();
    expect(second).toBe(first);
    expect(await first).toBe(1);
    expect(await run()).toBe(1);
    expect(runs).toBe(1);
  });

  it('returns a rejection to every caller and does not retry it', async () => {
    let runs = 0;
    const run = once(async () => {
      runs++;
      throw new Error('boom');
    });
    const first = run();
    const second = run();
    await expect(first).rejects.toThrow('boom');
    await expect(second).rejects.toThrow('boom');
    await expect(run()).rejects.toThrow('boom');
    expect(runs).toBe(1);
  });
});
