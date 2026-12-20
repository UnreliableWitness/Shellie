import { render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { brainJobKey, NO_PROGRESS } from '../../shared/askProgress';
import type { BrainView } from '../../shared/brain';
import { useStore } from '../store';
import { brainJob, brainView } from '../test-helpers/brainFixture';
import { installFakeApi } from '../test-helpers/fakeApi';
import {
  useActiveBrainsLoaded,
  useBrainQuery,
  useBrainState,
  useBrains,
  watchBrainList,
} from './useBrains';

function Names({ name }: { name: string }) {
  const brains = useBrains();
  return <span data-testid={name}>{brains.map((b) => b.name).join(',')}</span>;
}

function Active() {
  const { brains, loaded } = useActiveBrainsLoaded();
  return (
    <span data-testid="active">
      {loaded ? brains.map((b) => b.name).join(',') : 'loading'}
    </span>
  );
}

const brain = (name: string, archived = false) =>
  ({ id: name, name, archived }) as unknown as BrainView;

const listCalls = (calls: { channel: string }[]) =>
  calls.filter((c) => c.channel === 'brain:list').length;

describe('useBrains', () => {
  it('makes one brain:list for consumers that mount together, and one per change', async () => {
    let brains = [brain('a'), brain('old', true)];
    const { calls, emit } = installFakeApi({ 'brain:list': () => brains });
    render(
      <>
        <Names name="x" />
        <Names name="y" />
        <Active />
      </>,
    );
    await waitFor(() =>
      expect(screen.getByTestId('active')).toHaveTextContent('a'),
    );
    expect(screen.getByTestId('x')).toHaveTextContent('a,old');
    expect(screen.getByTestId('y')).toHaveTextContent('a,old');
    expect(listCalls(calls)).toBe(1);
    brains = [brain('a'), brain('b')];
    emit('brain:changed', { brainId: 'b' } as never);
    emit('brain:changed', { brainId: 'a' } as never);
    await waitFor(() =>
      expect(screen.getByTestId('x')).toHaveTextContent('a,b'),
    );
    expect(screen.getByTestId('active')).toHaveTextContent('a,b');
    expect(listCalls(calls)).toBe(2);
  });

  it('watchBrainList shares the debounced list, and its last watcher stops listening', async () => {
    let brains = [brain('a')];
    const { calls, emit } = installFakeApi({ 'brain:list': () => brains });
    const x = vi.fn();
    const y = vi.fn();
    const offX = watchBrainList(x);
    const offY = watchBrainList(y);
    await waitFor(() => expect(x).toHaveBeenCalledTimes(1));
    expect(y).toHaveBeenCalledWith(brains, expect.any(Number));
    brains = [brain('a'), brain('b')];
    for (let i = 0; i < 5; i++)
      emit('brain:changed', { brainId: 'a' } as never);
    await waitFor(() => expect(x).toHaveBeenCalledTimes(2));
    expect(x).toHaveBeenLastCalledWith(brains, expect.any(Number));
    expect(y).toHaveBeenCalledTimes(2);
    expect(listCalls(calls)).toBe(2);
    offX();
    offY();
    emit('brain:changed', { brainId: 'a' } as never);
    await new Promise((r) => setTimeout(r, 250));
    expect(listCalls(calls)).toBe(2);
  });

  it('watchBrainList skips a failed answer', async () => {
    installFakeApi({ 'brain:list': () => Promise.reject(new Error('no')) });
    const fn = vi.fn();
    const off = watchBrainList(fn);
    await new Promise((r) => setTimeout(r, 0));
    expect(fn).not.toHaveBeenCalled();
    off();
  });

  it('counts a failed first answer as loaded', async () => {
    installFakeApi({
      'brain:list': () => Promise.reject(new Error('no')),
    });
    render(<Active />);
    await waitFor(() =>
      expect(screen.getByTestId('active')).not.toHaveTextContent('loading'),
    );
  });
});

function One() {
  const { brain } = useBrainState('b1');
  return <span data-testid="one">{brain?.name ?? 'none'}</span>;
}

describe('useBrainState', () => {
  it("forgets the steps of the brain's jobs that ended", async () => {
    useStore.setState({ askProgress: {} });
    useStore.getState().setAskProgress(brainJobKey('done'), NO_PROGRESS);
    useStore.getState().setAskProgress(brainJobKey('run'), NO_PROGRESS);
    const b1 = brainView({
      jobs: [
        brainJob({ id: 'done', status: 'done' }),
        brainJob({ id: 'run', status: 'running' }),
      ],
    });
    installFakeApi({ 'brain:list': () => [b1], 'brain:get': () => b1 });
    render(<One />);
    await waitFor(() =>
      expect(Object.keys(useStore.getState().askProgress)).toEqual([
        brainJobKey('run'),
      ]),
    );
  });
});

describe('useBrainQuery', () => {
  function Log({ brainId, enabled }: { brainId: string; enabled: boolean }) {
    const { value, error } = useBrainQuery(
      enabled
        ? () =>
            window.shellie
              .invoke('brain:read', brainId, 'log.md')
              .then((r) => r.text)
        : null,
      brainId,
    );
    return (
      <span data-testid="log">{error ? 'failed' : (value ?? 'none')}</span>
    );
  }
  const reads = (calls: { channel: string }[]) =>
    calls.filter((c) => c.channel === 'brain:read').length;

  it('reads on mount and once more for a burst of changes to its brain, not for another brain', async () => {
    let text = 'one';
    const { calls, emit } = installFakeApi({
      'brain:read': () => ({ text }) as never,
    });
    render(<Log brainId="b1" enabled />);
    await waitFor(() =>
      expect(screen.getByTestId('log')).toHaveTextContent('one'),
    );
    emit('brain:changed', { brainId: 'b2' } as never);
    text = 'two';
    emit('brain:changed', { brainId: 'b1' } as never);
    emit('brain:changed', { brainId: 'b1' } as never);
    await waitFor(() =>
      expect(screen.getByTestId('log')).toHaveTextContent('two'),
    );
    expect(reads(calls)).toBe(2);
  });

  it('reads nothing while disabled and reads once enabled', async () => {
    const { calls, emit } = installFakeApi({
      'brain:read': () => ({ text: 'one' }) as never,
    });
    const { rerender } = render(<Log brainId="b1" enabled={false} />);
    emit('brain:changed', { brainId: 'b1' } as never);
    await new Promise((r) => setTimeout(r, 250));
    expect(reads(calls)).toBe(0);
    expect(screen.getByTestId('log')).toHaveTextContent('none');
    rerender(<Log brainId="b1" enabled />);
    await waitFor(() =>
      expect(screen.getByTestId('log')).toHaveTextContent('one'),
    );
  });
});
