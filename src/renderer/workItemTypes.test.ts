import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Connection } from '../shared/types';
import { useStore } from './store';
import { installFakeApi } from './test-helpers/fakeApi';
import { useWorkItemTypes } from './workItemTypes';

const connection = (status: Connection['status']) =>
  ({ id: 'c1', status }) as Connection;

const settle = () => new Promise((r) => setTimeout(r, 0));

describe('useWorkItemTypes', () => {
  let fake: ReturnType<typeof installFakeApi>;
  const typeCalls = () =>
    fake.calls.filter((c) => c.channel === 'workItems:types').length;

  beforeEach(() => {
    useStore.setState({ connections: [connection('ok')] });
    fake = installFakeApi({
      'workItems:types': () => Promise.reject(new Error('rejected the token')),
    });
  });

  afterEach(() => vi.useRealTimers());

  it('keeps a failed load of a connection that still exists, so the wait holds', async () => {
    const { load, prune } = useWorkItemTypes.getState();
    load('c1');
    await settle();
    expect(useWorkItemTypes.getState().byConnection.c1?.status).toBe('failed');
    prune(['c1']);
    load('c1');
    expect(typeCalls()).toBe(1);
    prune([]);
    expect(useWorkItemTypes.getState().byConnection.c1).toBeUndefined();
  });

  it('loads again after forget', async () => {
    const { load, forget } = useWorkItemTypes.getState();
    load('c1');
    await settle();
    forget('c1');
    load('c1');
    expect(typeCalls()).toBe(2);
  });

  it('does not retry after the wait while the token is rejected, and does when it is not', async () => {
    useStore.setState({ connections: [connection('unauthorized')] });
    const { load } = useWorkItemTypes.getState();
    load('c1');
    await settle();
    const now = Date.now();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now + 120_000);
    load('c1');
    expect(typeCalls()).toBe(1);
    useStore.setState({ connections: [connection('unreachable')] });
    load('c1');
    expect(typeCalls()).toBe(2);
  });
});
