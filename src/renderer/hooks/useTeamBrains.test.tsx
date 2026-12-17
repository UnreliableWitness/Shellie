import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { DiscoveredBrain } from '../../shared/brainShare';
import { listedBrain } from '../test-helpers/brainFixture';
import { installFakeApi } from '../test-helpers/fakeApi';
import { useTeamBrains } from './useTeamBrains';

const brain: DiscoveredBrain = {
  repositoryId: 'r1',
  name: 'Team brain',
  joinLink: 'https://example.test/join',
};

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
      expect(result.current).toEqual([{ connectionId: 'c2', brain }]),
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
      expect(result.current).toEqual([{ connectionId: 'c2', brain }]),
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
