import { hideWindow } from '../test-helpers/windowHidden';
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useLiveQuery } from './useLiveQuery';

describe('useLiveQuery', () => {
  it('Try again keeps the last value while it reads again, and when that read fails too', async () => {
    let fail = false;
    let refetch: () => void = () => undefined;
    const { result } = renderHook(() =>
      useLiveQuery(
        () => (fail ? Promise.reject(new Error('x')) : Promise.resolve('v1')),
        (r) => {
          refetch = r;
          return () => undefined;
        },
        [],
      ),
    );
    await waitFor(() => expect(result.current.value).toBe('v1'));
    fail = true;
    act(() => refetch());
    await waitFor(() => expect(result.current.error).toBe(true));
    act(() => result.current.reload());
    expect(result.current.value).toBe('v1');
    await waitFor(() => expect(result.current.error).toBe(true));
    expect(result.current.value).toBe('v1');
  });

  it('ignores an older read that lands after a newer one', async () => {
    const pending: ((v: string) => void)[] = [];
    const { result } = renderHook(() =>
      useLiveQuery(
        () => new Promise<string>((resolve) => pending.push(resolve)),
        () => () => undefined,
        [],
      ),
    );
    act(() => result.current.reload());
    expect(pending).toHaveLength(2);
    await act(async () => pending[1]('new'));
    await act(async () => pending[0]('old'));
    expect(result.current.value).toBe('new');
  });

  it('changes during a slow read give one more read after it, not one each', async () => {
    const pending: ((v: string) => void)[] = [];
    let changed: () => void = () => undefined;
    const { result } = renderHook(() =>
      useLiveQuery(
        () => new Promise<string>((resolve) => pending.push(resolve)),
        (r) => {
          changed = r;
          return () => undefined;
        },
        [],
      ),
    );
    act(() => {
      changed();
      changed();
      changed();
    });
    expect(pending).toHaveLength(1);
    await act(async () => pending[0]('before'));
    expect(pending).toHaveLength(2);
    await act(async () => pending[1]('after'));
    expect(result.current.value).toBe('after');
    expect(pending).toHaveLength(2);
  });

  it('a change reported before a read starts is covered by it; one reported during it is not', async () => {
    vi.useFakeTimers();
    try {
      let reads = 0;
      let changed: () => void = () => undefined;
      const { result } = renderHook(() =>
        useLiveQuery(
          async () => ++reads,
          (r) => {
            changed = r;
            return () => undefined;
          },
          [],
          { throttleMs: 200 },
        ),
      );
      await act(() => vi.advanceTimersByTimeAsync(0));
      changed();
      await act(() => result.current.reread());
      await act(() => vi.advanceTimersByTimeAsync(1000));
      expect(reads).toBe(2);
      act(() => {
        result.current.reload();
        changed();
      });
      await act(() => vi.advanceTimersByTimeAsync(1000));
      expect(reads).toBe(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a read that took the place of a waiting one and fails is followed by one more', async () => {
    vi.useFakeTimers();
    try {
      let reads = 0;
      let failing = 0;
      let changed: () => void = () => undefined;
      const { result } = renderHook(() =>
        useLiveQuery(
          async () => {
            reads++;
            if (failing > 0) {
              failing--;
              throw new Error('x');
            }
            return reads;
          },
          (r) => {
            changed = r;
            return () => undefined;
          },
          [],
          { throttleMs: 200 },
        ),
      );
      await act(() => vi.advanceTimersByTimeAsync(0));
      failing = 1;
      changed();
      await act(() => result.current.reread());
      expect(result.current).toMatchObject({ value: 1, error: true });
      await act(() => vi.advanceTimersByTimeAsync(1000));
      expect(result.current).toMatchObject({ value: 3, error: false });
      // One more, not one after each that fails; and none when no change was waiting.
      failing = 5;
      changed();
      await act(() => result.current.reread());
      await act(() => vi.advanceTimersByTimeAsync(1000));
      expect(reads).toBe(5);
      await act(() => result.current.reread());
      await act(() => vi.advanceTimersByTimeAsync(1000));
      expect(reads).toBe(6);
    } finally {
      vi.useRealTimers();
    }
  });

  it('changes while the window is hidden are one read when it shows again', async () => {
    let changed: () => void = () => undefined;
    const load = vi.fn(async () => 'v');
    renderHook(() =>
      useLiveQuery(
        load,
        (r) => {
          changed = r;
          return () => undefined;
        },
        [],
      ),
    );
    await act(async () => undefined);
    try {
      hideWindow(true);
      for (let i = 0; i < 3; i++) await act(async () => changed());
      expect(load).toHaveBeenCalledTimes(1);
      hideWindow(false);
      await act(async () => undefined);
      expect(load).toHaveBeenCalledTimes(2);
      // Shown again with nothing new.
      hideWindow(false);
      expect(load).toHaveBeenCalledTimes(2);
    } finally {
      vi.restoreAllMocks();
    }
  });
});
