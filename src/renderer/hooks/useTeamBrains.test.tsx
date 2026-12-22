import { act, render, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  DiscoveredBrain,
  TeamsBrain,
  TeamsLook,
} from '../../shared/brainShare';
import { defaultSettings } from '../../shared/usage';
import { listedBrain } from '../test-helpers/brainFixture';
import { installFakeApi } from '../test-helpers/fakeApi';
import { useStore } from '../store';
import { useTeamBrains } from './useTeamBrains';

const brain: DiscoveredBrain = {
  repositoryId: 'r1',
  name: 'Team brain',
  joinLink: 'https://example.test/join',
};

const git = { way: 'git', name: brain.name, joinLink: brain.joinLink };

beforeEach(() => useStore.setState({ settings: defaultSettings() }));

const discoverCalls = (calls: { channel: string }[]) =>
  calls.filter((c) => c.channel === 'brain:discover').length;

describe('useTeamBrains', () => {
  it('finds the team brain of each project, in order', async () => {
    installFakeApi({
      'brain:list': () => [],
      'brain:discover': (id: string) => (id === 'c2' ? [brain] : []),
    });
    const { result } = renderHook(() => useTeamBrains(['c1', 'c2']));
    await waitFor(() =>
      expect(result.current).toEqual([{ connectionId: 'c2', brain: git }]),
    );
  });

  it('offers the first of several: main puts the project’s own before one that may be', async () => {
    installFakeApi({
      'brain:list': () => [],
      'brain:discover': () => [brain, { ...brain, name: 'Maybe' }],
    });
    const { result } = renderHook(() => useTeamBrains(['c1']));
    await waitFor(() =>
      expect(result.current).toEqual([{ connectionId: 'c1', brain: git }]),
    );
  });

  it('leaves out a project with a local brain, archived too', async () => {
    const { calls } = installFakeApi({
      'brain:list': () => [listedBrain({ connectionId: 'c1', archived: true })],
      'brain:discover': () => [brain],
    });
    const { result } = renderHook(() => useTeamBrains(['c1']));
    await waitFor(() => expect(discoverCalls(calls)).toBe(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(result.current).toEqual([]);
  });

  it('a project that cannot be searched does not hide another', async () => {
    installFakeApi({
      'brain:list': () => [],
      'brain:discover': async (id: string) => {
        if (id === 'c1') throw new Error('no access');
        return [brain];
      },
    });
    const { result } = renderHook(() => useTeamBrains(['c1', 'c2']));
    await waitFor(() =>
      expect(result.current).toEqual([{ connectionId: 'c2', brain: git }]),
    );
  });

  it('asks once per project while the list is the same', async () => {
    const { calls } = installFakeApi({
      'brain:list': () => [],
      'brain:discover': () => [brain],
    });
    const { result, rerender } = renderHook(({ ids }) => useTeamBrains(ids), {
      initialProps: { ids: ['c1', 'c2'] },
    });
    await waitFor(() => expect(result.current).toHaveLength(2));
    rerender({ ids: ['c1', 'c2'] });
    await new Promise((r) => setTimeout(r, 20));
    expect(discoverCalls(calls)).toBe(2);
  });
});

describe('useTeamBrains, a brain shared or joined while it is offered', () => {
  it('asks again, and the offer stays until the answer', async () => {
    const mine = listedBrain({ connectionId: 'c1' });
    let local = [mine];
    let found = [brain];
    const fake = installFakeApi({
      'brain:list': () => local,
      'brain:discover': () => found,
    });
    const { result } = renderHook(() => useTeamBrains(['c2']));
    await waitFor(() => expect(result.current).toHaveLength(1));
    expect(discoverCalls(fake.calls)).toBe(1);
    local = [
      {
        ...mine,
        sharing: { remoteUrl: 'https://github.com/acme/b.git' } as never,
      },
    ];
    found = [];
    act(() => fake.emit('brain:changed', { brainId: mine.id }));
    await waitFor(() => expect(result.current).toEqual([]));
    expect(discoverCalls(fake.calls)).toBe(2);
    // Any other change of a brain asks nothing.
    local = [{ ...local[0], name: 'Renamed' }];
    act(() => fake.emit('brain:changed', { brainId: mine.id }));
    await new Promise((r) => setTimeout(r, 300));
    expect(discoverCalls(fake.calls)).toBe(2);
  });
});

describe('useTeamBrains, brains in Teams folders', () => {
  const teams = (over: Partial<TeamsBrain> = {}): TeamsBrain => ({
    path: '/od/Webshop - General/Shellie brain - Webshop',
    name: 'Webshop',
    project: 'Webshop',
    connectionId: 'c2',
    alreadyHave: false,
    ready: true,
    ...over,
  });
  const look = (...brains: TeamsBrain[]): TeamsLook => ({
    oneDrive: 'ok',
    git: 'ok',
    gitVersion: null,
    folders: [],
    brains,
  });
  const lookCalls = (calls: { channel: string }[]) =>
    calls.filter((c) => c.channel === 'brain:teams:look').length;
  const on = () =>
    useStore.setState({
      settings: { ...defaultSettings(), teamsSharing: true },
    });

  it('never looks while the setting is off, nor without a project', async () => {
    const { calls } = installFakeApi({ 'brain:discover': () => [brain] });
    const { result } = renderHook(() => useTeamBrains(['c1']));
    await waitFor(() => expect(result.current).toHaveLength(1));
    on();
    renderHook(() => useTeamBrains([]));
    await waitFor(() => expect(lookCalls(calls)).toBe(1));
  });
  it('finds one in a folder, with one look; git wins when both are there', async () => {
    on();
    const { calls } = installFakeApi({
      'brain:discover': (id: string) => (id === 'c1' ? [brain] : []),
      'brain:teams:look': () => look(teams(), teams({ connectionId: 'c1' })),
    });
    const { result, rerender } = renderHook(() => useTeamBrains(['c1', 'c2']));
    await waitFor(() =>
      expect(result.current).toEqual([
        { connectionId: 'c1', brain: git },
        {
          connectionId: 'c2',
          brain: { way: 'teams', name: 'Webshop', folder: teams().path },
        },
      ]),
    );
    rerender();
    expect(lookCalls(calls)).toBe(1);
  });
  it('a git brain does not wait for the look, and a look that fails hides nothing', async () => {
    on();
    installFakeApi({
      'brain:discover': () => [brain],
      'brain:teams:look': () => new Promise<TeamsLook>(() => undefined),
    });
    const waiting = renderHook(() => useTeamBrains(['c1']));
    await waitFor(() => expect(waiting.result.current).toHaveLength(1));
    waiting.unmount();
    installFakeApi({
      'brain:discover': () => [brain],
      'brain:teams:look': () => Promise.reject(new Error('no')),
    });
    const failed = renderHook(() => useTeamBrains(['c1']));
    await waitFor(() => expect(failed.result.current).toHaveLength(1));
  });
  it('a search that fails leaves the one in the folder', async () => {
    on();
    installFakeApi({
      'brain:discover': () => Promise.reject(new Error('offline')),
      'brain:teams:look': () => look(teams()),
    });
    const { result } = renderHook(() => useTeamBrains(['c2']));
    await waitFor(() => expect(result.current).toHaveLength(1));
  });
  it.each([
    ['not ready', { ready: false }],
    ['of no project here', { connectionId: null }],
    ['of a project with a brain', { alreadyHave: true }],
  ])('leaves out one that is %s', async (_, over) => {
    on();
    const { calls } = installFakeApi({
      'brain:teams:look': () => look(teams(over)),
    });
    const { result } = renderHook(() => useTeamBrains(['c2']));
    await waitFor(() => expect(lookCalls(calls)).toBe(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(result.current).toEqual([]);
  });

  describe('looks again', () => {
    let visible: DocumentVisibilityState;
    beforeEach(() => {
      visible = 'visible';
      vi.useFakeTimers();
      vi.spyOn(document, 'visibilityState', 'get').mockImplementation(
        () => visible,
      );
      on();
    });
    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });
    const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
    const show = (state: DocumentVisibilityState) =>
      act(async () => {
        visible = state;
        document.dispatchEvent(new Event('visibilitychange'));
      });
    const MINUTE = 60_000;

    it('once a minute while visible and when the window shows, until there is an offer', async () => {
      let l = look();
      const { calls } = installFakeApi({ 'brain:teams:look': () => l });
      const { result } = renderHook(() => useTeamBrains(['c2']));
      await wait(0);
      expect(lookCalls(calls)).toBe(1);
      await wait(MINUTE);
      expect(lookCalls(calls)).toBe(2);
      await show('hidden');
      await wait(5 * MINUTE);
      expect(lookCalls(calls)).toBe(2);
      l = look(teams());
      await show('visible');
      expect(lookCalls(calls)).toBe(3);
      expect(result.current).toHaveLength(1);
      await wait(5 * MINUTE);
      await show('visible');
      expect(lookCalls(calls)).toBe(3);
    });
    it('one look at a time, for all who use it', async () => {
      const answers: ((l: TeamsLook) => void)[] = [];
      const { calls } = installFakeApi({
        'brain:teams:look': () =>
          new Promise<TeamsLook>((r) => answers.push(r)),
      });
      const one = renderHook(() => useTeamBrains(['c2']));
      const two = renderHook(() => useTeamBrains(['c2']));
      await wait(3 * MINUTE);
      await show('visible');
      expect(lookCalls(calls)).toBe(1);
      await act(async () => answers[0](look(teams())));
      expect(one.result.current).toHaveLength(1);
      expect(two.result.current).toHaveLength(1);
      // one that comes later is told what is known
      const three = renderHook(() => useTeamBrains(['c2']));
      await wait(0);
      expect(three.result.current).toHaveLength(1);
      expect(lookCalls(calls)).toBe(1);
    });
    it('a page that takes the place of another starts no second look', async () => {
      const { calls } = installFakeApi({
        'brain:teams:look': () => new Promise<TeamsLook>(() => undefined),
      });
      const Offer = () => <>{useTeamBrains(['c2']).length}</>;
      const { rerender } = render(<Offer key="home" />);
      rerender(<Offer key="project" />);
      await wait(0);
      expect(lookCalls(calls)).toBe(1);
    });
    it('not for a project with a brain, nor once the setting is off', async () => {
      const { calls } = installFakeApi({
        'brain:list': () => [listedBrain({ connectionId: 'c2' })],
      });
      renderHook(() => useTeamBrains(['c2']));
      await wait(5 * MINUTE);
      expect(lookCalls(calls)).toBe(1);
      const other = renderHook(() => useTeamBrains(['c1']));
      await wait(MINUTE);
      const looks = lookCalls(calls);
      expect(looks).toBeGreaterThan(1);
      act(() => useStore.setState({ settings: defaultSettings() }));
      await wait(5 * MINUTE);
      await show('visible');
      expect(lookCalls(calls)).toBe(looks);
      expect(other.result.current).toEqual([]);
    });
    it('a look that fails keeps what was found, and is tried again', async () => {
      let fail = true;
      const { calls } = installFakeApi({
        'brain:teams:look': () => {
          if (fail) throw new Error('no');
          return look(teams());
        },
      });
      const { result } = renderHook(() => useTeamBrains(['c2']));
      await wait(0);
      expect(result.current).toEqual([]);
      fail = false;
      await wait(MINUTE);
      expect(lookCalls(calls)).toBe(2);
      expect(result.current).toHaveLength(1);
    });
  });
});
