import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { afterNextPaint } from './afterNextPaint.ts';

describe('afterNextPaint', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'] });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('runs the task in a task of its own after the next frame, not in the frame, and once', () => {
    const order: string[] = [];
    afterNextPaint(() => order.push('task'));
    requestAnimationFrame(() => order.push('frame'));
    expect(order).toStrictEqual([]);
    vi.advanceTimersToNextFrame();
    expect(order).toStrictEqual(['frame']);
    vi.advanceTimersByTime(1);
    expect(order).toStrictEqual(['frame', 'task']);
    vi.advanceTimersByTime(1_000);
    expect(order).toStrictEqual(['frame', 'task']);
  });

  it('runs nothing once cancelled', () => {
    const task = vi.fn();
    afterNextPaint(task).cancel();
    vi.advanceTimersByTime(1_000);
    expect(task).not.toHaveBeenCalled();
  });

  it('runs the task at once when flushed, then no more', () => {
    const task = vi.fn();
    const pending = afterNextPaint(task);
    pending.flush();
    expect(task).toHaveBeenCalledOnce();
    pending.flush();
    vi.advanceTimersByTime(1_000);
    expect(task).toHaveBeenCalledOnce();
  });

  it('flushes nothing once run or cancelled', () => {
    const task = vi.fn();
    afterNextPaint(task).cancel();
    const ran = afterNextPaint(task);
    vi.advanceTimersByTime(1_000);
    ran.flush();
    expect(task).toHaveBeenCalledOnce();
  });

  it('runs the task without a frame, as on a hidden page', () => {
    vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation(() => 1);
    const task = vi.fn();
    afterNextPaint(task);
    vi.advanceTimersByTime(199);
    expect(task).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(task).toHaveBeenCalledOnce();
  });
});
