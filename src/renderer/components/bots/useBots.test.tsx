import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { buildingView } from '../../test-helpers/buildFixtures';
import { useBots, useBotTeam } from './useBots';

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

it('shows what a followed build does as its lines arrive, without asking again', async () => {
  const { calls, emit } = installFakeApi({
    'bot:get': () => buildingView('building'),
  });
  const { result } = renderHook(() => useBots('c1'));
  await waitFor(() => expect(result.current?.builds).toHaveLength(1));
  const [{ id }] = result.current!.builds;
  const doing = { says: 'Running npm test', before: [] };
  act(() => {
    emit('build:line', { project: 'c1', buildId: 'other', doing });
  });
  expect(result.current?.builds[0].doing).not.toEqual(doing);
  act(() => {
    emit('build:line', { project: 'c1', buildId: id, doing });
  });
  expect(result.current?.builds[0].doing).toEqual(doing);
  expect(calls).toHaveLength(1);
});
