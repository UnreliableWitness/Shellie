import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeApi } from '../test-helpers/fakeApi';
import { hideWindow } from '../test-helpers/windowHidden';
import { createSharedRead } from './createSharedRead';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const pass = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

function setup(everyMs?: number) {
  const { emit } = installFakeApi();
  let n = 0;
  const load = vi.fn(async () => ++n);
  const useIt = createSharedRead<number>({
    load,
    changed: ['budget:changed', 'ledger:changed'],
    everyMs,
  });
  return { emit, load, useIt };
}

describe('createSharedRead', () => {
  it('reads once for all who show it, on mount and per change', async () => {
    const { emit, load, useIt } = setup();
    const a = renderHook(() => [useIt(), useIt()]);
    const b = renderHook(() => useIt());
    await pass();
    expect(load).toHaveBeenCalledTimes(1);
    expect(a.result.current).toEqual([1, 1]);
    emit('budget:changed', {});
    await pass();
    expect(load).toHaveBeenCalledTimes(2);
    expect(b.result.current).toBe(2);
  });

  it('reads the first change at once and a burst after it once', async () => {
    const { emit, load, useIt } = setup(1_000);
    const { result } = renderHook(() => useIt());
    await pass(5_000);
    emit('budget:changed', {});
    await pass();
    expect(result.current).toBe(2);
    for (let i = 0; i < 5; i++) emit('ledger:changed', {});
    await pass(999);
    expect(load).toHaveBeenCalledTimes(2);
    await pass(1);
    expect(load).toHaveBeenCalledTimes(3);
  });

  it('a change during a read is one more read after it', async () => {
    const { emit, load, useIt } = setup();
    const { result } = renderHook(() => useIt());
    emit('budget:changed', {});
    emit('budget:changed', {});
    expect(load).toHaveBeenCalledTimes(1);
    await pass();
    expect(load).toHaveBeenCalledTimes(2);
    expect(result.current).toBe(2);
  });

  it('keeps what was shown when a read fails', async () => {
    const { emit, load, useIt } = setup();
    const { result } = renderHook(() => useIt());
    await pass();
    load.mockRejectedValueOnce(new Error('x'));
    emit('budget:changed', {});
    await pass();
    expect(result.current).toBe(1);
    emit('budget:changed', {});
    await pass();
    expect(result.current).toBe(2);
  });

  it('waits while the window is hidden, and starts afresh for a new consumer', async () => {
    const { emit, load, useIt } = setup();
    const { unmount } = renderHook(() => useIt());
    await pass();
    hideWindow(true);
    emit('budget:changed', {});
    emit('ledger:changed', {});
    await pass(60_000);
    expect(load).toHaveBeenCalledTimes(1);
    hideWindow(false);
    await pass();
    expect(load).toHaveBeenCalledTimes(2);
    unmount();
    emit('budget:changed', {});
    await pass();
    expect(load).toHaveBeenCalledTimes(2);
    const next = renderHook(() => useIt());
    expect(next.result.current).toBeNull();
    await pass();
    expect(next.result.current).toBe(3);
  });
});
