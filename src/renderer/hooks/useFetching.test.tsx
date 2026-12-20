import { act, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { FetchState } from '../../shared/projectFetch';
import type { Connection } from '../../shared/types';
import { useStore } from '../store';
import { installFakeApi } from '../test-helpers/fakeApi';
import { useFetching } from './useFetching';

let shown: boolean | null = null;
function Probe() {
  shown = useFetching();
  return null;
}

afterEach(() => useStore.setState({ connections: [], repos: [] }));

describe('useFetching', () => {
  it('asks each connection once, then follows the states the events carry, one connection at a time', async () => {
    const states: Record<string, Record<string, FetchState>> = {
      c1: {},
      c2: { 'github.com/acme/api': { state: 'waiting' } },
    };
    const a = installFakeApi({
      'project:fetchStates': (id: string) => states[id] ?? {},
    });
    useStore.setState({
      repos: [],
      connections: [{ id: 'c1' }, { id: 'c2' }] as Connection[],
    });
    render(<Probe />);
    await waitFor(() => expect(shown).toBe(true));
    // c2's fetch ends; c1 still has none: nothing waits any more.
    act(() =>
      a.emit('project:fetchChanged', {
        connectionId: 'c2',
        states: {
          'github.com/acme/api': { state: 'done', repoId: 'r1' },
        },
      }),
    );
    expect(shown).toBe(false);
    act(() =>
      a.emit('project:fetchChanged', {
        connectionId: 'c1',
        states: { 'github.com/acme/web': { state: 'waiting' } },
      }),
    );
    expect(shown).toBe(true);
    // Before, every event asked every connection again: two at mount and two per event, six here.
    expect(
      a.calls.filter((c) => c.channel === 'project:fetchStates'),
    ).toHaveLength(2);
  });
});
