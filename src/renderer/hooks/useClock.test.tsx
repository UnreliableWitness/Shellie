import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useNow } from './useClock';

beforeEach(() => void vi.useFakeTimers({ now: 1_000 }));
afterEach(() => void vi.useRealTimers());

it('useNow follows the clock only while it ticks', () => {
  const { result, rerender } = renderHook(({ on }) => useNow(on, 1000), {
    initialProps: { on: false },
  });
  act(() => void vi.advanceTimersByTime(3000));
  expect(result.current).toBe(1_000);
  rerender({ on: true });
  expect(result.current).toBe(4_000);
  act(() => void vi.advanceTimersByTime(2000));
  expect(result.current).toBe(6_000);
});
