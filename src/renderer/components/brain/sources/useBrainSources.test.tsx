import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { brainView } from '../../../test-helpers/brainFixture';
import { installFakeApi } from '../../../test-helpers/fakeApi';
import { projectOf } from '../../../test-helpers/project';
import { useStore } from '../../../store';
import { useBots } from '../../bots/useBots';
import { useBrainSources } from './useBrainSources';

const RUNS = { since: null, runs: [] };
const SOURCE_CHANNELS = [
  'brain:runs',
  'dream:get',
  'bot:get',
  'brain:azure:status',
];

function start(over: Parameters<typeof installFakeApi>[0] = {}) {
  const fake = installFakeApi({
    'brain:runs': () => RUNS,
    ...over,
  });
  const fetched = () =>
    fake.calls.filter((c) => SOURCE_CHANNELS.includes(c.channel));
  /** What the hook asks itself: the bots come from the window's one view of them. */
  const own = () => fetched().filter((c) => c.channel !== 'bot:get');
  return { ...fake, fetched, own };
}

const flush = () => act(() => vi.advanceTimersByTimeAsync(300));

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('useBrainSources', () => {
  it('fetches nothing while not active', async () => {
    const { fetched } = start();
    const { result } = renderHook(() =>
      useBrainSources(brainView({ id: 'b1' }), false),
    );
    await flush();
    expect(fetched()).toHaveLength(0);
    expect(result.current.runs).toBeNull();
    expect(result.current.azure).toBeNull();
  });

  it('fetches nothing without a brain', async () => {
    const { fetched } = start();
    const { result } = renderHook(() => useBrainSources(null, true));
    await flush();
    expect(fetched()).toHaveLength(0);
    expect(result.current.dreams).toBeNull();
  });

  it('asks a GitHub project’s bots like any project’s', async () => {
    useStore.setState({
      connections: [{ ...projectOf('g1'), provider: 'github' }],
    });
    const { fetched } = start();
    const brain = brainView({ id: 'b1', connectionId: 'g1' });
    const { result } = renderHook(() => useBrainSources(brain, true));
    await flush();
    expect(fetched().map((c) => c.channel)).toContain('bot:get');
    expect(result.current.bots?.ok).toBe(true);
    useStore.setState({ connections: [] });
  });

  it('fetches the four inputs together when active', async () => {
    const { fetched } = start();
    const brain = brainView({ id: 'b1', connectionId: 'c1' });
    const { result } = renderHook(() => useBrainSources(brain, true));
    await flush();
    expect(
      fetched()
        .map((c) => c.channel)
        .sort(),
    ).toEqual([...SOURCE_CHANNELS].sort());
    expect(result.current.runs).toEqual({ ok: true, value: RUNS });
    expect(result.current.dreams?.ok).toBe(true);
    expect(result.current.bots?.ok).toBe(true);
    expect(result.current.azure?.ok).toBe(true);
    const by = (ch: string) => fetched().find((c) => c.channel === ch)?.args;
    expect(by('brain:runs')).toEqual(['b1']);
    expect(by('dream:get')).toEqual(['c1']);
    expect(by('bot:get')).toEqual(['c1']);
  });

  it('asks Azure without asking az', async () => {
    const { fetched } = start();
    renderHook(() => useBrainSources(brainView({ id: 'b1' }), true));
    await flush();
    const call = fetched().find((c) => c.channel === 'brain:azure:status');
    expect(call?.args).toEqual(['b1', false]);
  });

  it('a rejecting call gives { ok: false } for that input only', async () => {
    start({
      'dream:get': () => {
        throw new Error('no dreams');
      },
    });
    const { result } = renderHook(() =>
      useBrainSources(brainView({ id: 'b1' }), true),
    );
    await flush();
    expect(result.current.dreams).toEqual({ ok: false });
    expect(result.current.runs?.ok).toBe(true);
    expect(result.current.bots?.ok).toBe(true);
    expect(result.current.azure?.ok).toBe(true);
  });

  it('refetches on brain:changed for this brain and not for another', async () => {
    const { own, emit } = start();
    renderHook(() => useBrainSources(brainView({ id: 'b1' }), true));
    await flush();
    expect(own()).toHaveLength(3);
    emit('brain:changed', { brainId: 'other' });
    await flush();
    expect(own()).toHaveLength(3);
    emit('brain:changed', { brainId: 'b1' });
    await flush();
    expect(own()).toHaveLength(6);
  });

  it('shares the bots with who shows them already: one bot:get per change', async () => {
    const { fetched, emit } = start();
    const gets = () => fetched().filter((c) => c.channel === 'bot:get').length;
    renderHook(() => {
      useBots('c1');
      return useBrainSources(brainView({ id: 'b1', connectionId: 'c1' }), true);
    });
    await flush();
    expect(gets()).toBe(1);
    emit('brain:changed', { brainId: 'b1' });
    await flush();
    expect(gets()).toBe(2);
  });

  it('refetches once when an Azure read starts and again when it ends', async () => {
    const { own, emit } = start();
    renderHook(() => useBrainSources(brainView({ id: 'b1' }), true));
    await flush();
    const step = { id: 'b1', progress: { step: 'x' } as never };
    emit('brain:azure:progress', step);
    await flush();
    expect(own()).toHaveLength(6);
    emit('brain:azure:progress', step);
    emit('brain:azure:progress', { ...step, id: 'other' });
    await flush();
    expect(own()).toHaveLength(6);
    emit('brain:azure:progress', { id: 'other', progress: null });
    await flush();
    expect(own()).toHaveLength(6);
    emit('brain:azure:progress', { id: 'b1', progress: null });
    await flush();
    expect(own()).toHaveLength(9);
    // The next read is a new read: its first progress refetches again.
    emit('brain:azure:progress', step);
    await flush();
    expect(own()).toHaveLength(12);
  });

  it('does nothing on brain:changed while not active', async () => {
    const { fetched, emit } = start();
    renderHook(() => useBrainSources(brainView({ id: 'b1' }), false));
    emit('brain:changed', { brainId: 'b1' });
    emit('brain:changed', { brainId: 'other' });
    await flush();
    expect(fetched()).toHaveLength(0);
  });

  it('a slow answer of an earlier fetch does not overwrite a newer one', async () => {
    let n = 0;
    const slow = { since: 'old', runs: [] };
    const fresh = { since: 'new', runs: [] };
    const { emit } = start({
      'brain:runs': () => {
        n += 1;
        if (n === 1)
          return new Promise((res) => setTimeout(() => res(slow), 1000));
        return fresh;
      },
    });
    const { result } = renderHook(() =>
      useBrainSources(brainView({ id: 'b1' }), true),
    );
    await act(() => vi.advanceTimersByTimeAsync(10));
    emit('brain:changed', { brainId: 'b1' });
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(result.current.runs).toEqual({ ok: true, value: fresh });
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(result.current.runs).toEqual({ ok: true, value: fresh });
  });

  it('drops earlier answers when the brain changes', async () => {
    start();
    let brain = brainView({ id: 'b1' });
    const { result, rerender } = renderHook(() => useBrainSources(brain, true));
    await flush();
    expect(result.current.runs).not.toBeNull();
    brain = brainView({ id: 'b2' });
    rerender();
    expect(result.current.runs).toBeNull();
    await flush();
    expect(result.current.runs).not.toBeNull();
  });
});
