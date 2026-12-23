import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { useBotTeam } from './useBots';

let seen: DocumentVisibilityState = 'visible';
const show = (state: DocumentVisibilityState) => {
  seen = state;
  document.dispatchEvent(new Event('visibilitychange'));
};

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  seen = 'visible';
});

describe('useBotTeam', () => {
  it('asks every minute while the window is seen, and once when it shows again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => seen);
    const team = { claims: [], triaged: [], waiting: 2 };
    const { calls } = installFakeApi({ 'bot:team': () => team });
    const { result, unmount } = renderHook(() => useBotTeam('c1'));
    await waitFor(() => expect(result.current.team).toEqual(team));
    const minutes = (n: number) =>
      act(() => vi.advanceTimersByTimeAsync(n * 60_000));
    await minutes(1);
    expect(calls).toHaveLength(2);
    // Nothing was missed: showing again asks nothing.
    act(() => show('hidden'));
    act(() => show('visible'));
    expect(calls).toHaveLength(2);
    act(() => show('hidden'));
    await minutes(10);
    expect(calls).toHaveLength(2);
    expect(result.current.team).toEqual(team);
    act(() => show('visible'));
    expect(calls).toHaveLength(3);
    unmount();
    act(() => show('hidden'));
    await minutes(5);
    expect(calls).toHaveLength(3);
  });
});
