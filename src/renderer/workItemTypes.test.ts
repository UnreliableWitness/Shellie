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

  describe('the types of the last launch', () => {
    const bug = (color: string) => ({
      name: 'Bug',
      color,
      icon: 'data:image/svg+xml;base64,PHN2Zy8+',
      states: [{ name: 'New', color: null, category: 'todo' as const }],
    });
    const place = (project: string) =>
      useStore.setState({
        connections: [{ ...connection('ok'), project } as Connection],
      });
    const entry = () => useWorkItemTypes.getState().byConnection.c1;
    const color = () => {
      const e = entry();
      return e?.status === 'ok' ? e.types.get('bug')?.color : undefined;
    };
    const load = () => useWorkItemTypes.getState().load('c1');
    /** What a launch before this one read and left. */
    const launched = async () => {
      localStorage.clear();
      useWorkItemTypes.getState().reset();
      place('Shop');
      installFakeApi({ 'workItems:types': () => [bug('#111')] });
      load();
      expect(color()).toBeUndefined();
      await settle();
      expect(color()).toBe('#111');
      useWorkItemTypes.getState().reset();
    };
    beforeEach(() => localStorage.clear());

    it('show at once, and make way for the ones read now', async () => {
      await launched();
      fake = installFakeApi({ 'workItems:types': () => [bug('#222')] });
      load();
      expect(color()).toBe('#111');
      load();
      await settle();
      expect(color()).toBe('#222');
      load();
      expect(typeCalls()).toBe(1);
    });

    it('stay when the read fails, which is tried again after the wait or forget', async () => {
      await launched();
      fake = installFakeApi({
        'workItems:types': () => Promise.reject(new Error('offline')),
      });
      load();
      await settle();
      expect(color()).toBe('#111');
      load();
      expect(typeCalls()).toBe(1);
      useWorkItemTypes.getState().forget('c1');
      expect(color()).toBe('#111');
      load();
      expect(typeCalls()).toBe(2);
    });

    it('are not used for another project, a broken record or a connection that is gone', async () => {
      await launched();
      place('Other');
      load();
      expect(entry()?.status).toBe('loading');
      await settle();
      await launched();
      localStorage.setItem('shellie.workItemTypes.c1', '{"types":3');
      load();
      expect(entry()?.status).toBe('loading');
      await settle();
      useWorkItemTypes.getState().prune([]);
      expect(localStorage.length).toBe(0);
    });
  });
});
