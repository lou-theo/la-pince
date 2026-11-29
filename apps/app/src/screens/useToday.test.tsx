import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useToday } from './useToday.ts';

describe('useToday', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('turns to the next day at midnight of the phone, and again the night after', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(new Date(2026, 11, 31, 23, 59, 58));
    const { result, unmount } = renderHook(() => useToday());
    expect(result.current).toBe('2026-12-31');
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(result.current).toBe('2026-12-31');
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(result.current).toBe('2027-01-01');
    act(() => {
      vi.advanceTimersByTime(24 * 3_600_000);
    });
    expect(result.current).toBe('2027-01-02');
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
