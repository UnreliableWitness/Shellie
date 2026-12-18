import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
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
});
