import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOME_POLL_MS, type HomeSnapshot } from '../../shared/home';
import type { Connection } from '../../shared/types';
import { useStore } from '../store';
import { installFakeApi } from '../test-helpers/fakeApi';
import { useHome } from './useHome';

const fresh = () => ({ builtAt: new Date().toISOString() }) as HomeSnapshot;
const connection = (id: string, status: Connection['status']) =>
  ({ id, status }) as Connection;

describe('useHome', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const refreshesAfterPoll = async () => {
    const fake = installFakeApi({
      'home:get': () => fresh(),
      'home:refresh': () => fresh(),
    });
    renderHook(() => useHome());
    await act(async () => undefined);
    await act(async () => vi.advanceTimersByTime(HOME_POLL_MS));
    return fake.calls.filter((c) => c.channel === 'home:refresh').length;
  };

  it('does not poll while every connection’s token is rejected', async () => {
    useStore.setState({
      connections: [
        connection('c1', 'unauthorized'),
        connection('c2', 'unauthorized'),
      ],
    });
    expect(await refreshesAfterPoll()).toBe(0);
  });

  it('polls while one connection still works', async () => {
    useStore.setState({
      connections: [connection('c1', 'unauthorized'), connection('c2', 'ok')],
    });
    expect(await refreshesAfterPoll()).toBe(1);
  });
});
