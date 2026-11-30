import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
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
});
