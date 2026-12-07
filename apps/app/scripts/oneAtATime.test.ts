import { describe, expect, it, vi } from 'vitest';

import { oneAtATime } from './oneAtATime.ts';

describe('oneAtATime', () => {
  it('runs once more after the current run, however many calls came meanwhile', async () => {
    const runs: number[] = [];
    let release: () => void = () => undefined;
    const run = oneAtATime(async () => {
      runs.push(runs.length);
      if (runs.length === 1) {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
    });
    const first = run();
    await vi.waitFor(() => {
      expect(runs).toHaveLength(1);
    });
    const second = run();
    const third = run();
    expect(third).toBe(second);
    release();
    await Promise.all([first, second, third]);
    expect(runs).toStrictEqual([0, 1]);
  });

  it('runs again after a run that failed', async () => {
    let calls = 0;
    const run = oneAtATime(() => {
      calls += 1;
      return calls === 1 ? Promise.reject(new Error('syntax')) : Promise.resolve();
    });
    await expect(run()).rejects.toThrow('syntax');
    await expect(run()).resolves.toBeUndefined();
    expect(calls).toBe(2);
  });
});
