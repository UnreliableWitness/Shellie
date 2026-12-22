import {
  act,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { brainJobKey, NO_PROGRESS } from '../../shared/askProgress';
import type { BrainView } from '../../shared/brain';
import { useStore } from '../store';
import { brainJob, brainView } from '../test-helpers/brainFixture';
import { installFakeApi } from '../test-helpers/fakeApi';
import {
  useActiveBrainsLoaded,
  useBrainChanged,
  useBrainQuery,
  useBrainState,
  useBrains,
  useTaskBrain,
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

describe('useBrainChanged', () => {
  function Reader({ run, shown }: { run: () => unknown; shown?: boolean }) {
    useBrainChanged('b1', run, shown);
    return null;
  }
  const wait = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  let hidden = false;
  const setHidden = (next: boolean) => {
    hidden = next;
    document.dispatchEvent(new Event('visibilitychange'));
  };
  beforeEach(() => {
    hidden = false;
    vi.useFakeTimers();
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('changes during a slow read are one more read when it is done', async () => {
    const { emit } = installFakeApi();
    const ends: (() => void)[] = [];
    const run = vi.fn(() => new Promise<void>((done) => ends.push(done)));
    render(<Reader run={run} />);
    for (let i = 0; i < 5; i++) {
      emit('brain:changed', { brainId: 'b1' });
      await wait(300);
    }
    expect(run).toHaveBeenCalledTimes(1);
    ends[0]();
    await wait(0);
    expect(run).toHaveBeenCalledTimes(2);
    ends[1]();
    await wait(1000);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('a failed read does not stop the next', async () => {
    const { emit } = installFakeApi();
    const run = vi.fn(() => Promise.reject(new Error('no')));
    render(<Reader run={run} />);
    for (let i = 1; i <= 2; i++) {
      emit('brain:changed', { brainId: 'b1' });
      await wait(300);
      expect(run).toHaveBeenCalledTimes(i);
    }
  });

  it('what is only looked at waits for its view and the window, then reads once', async () => {
    const { emit } = installFakeApi();
    const run = vi.fn();
    const { rerender } = render(<Reader run={run} shown={false} />);
    const change = async () => {
      emit('brain:changed', { brainId: 'b1' });
      await wait(300);
    };
    await change();
    await change();
    expect(run).not.toHaveBeenCalled();
    rerender(<Reader run={run} shown />);
    expect(run).toHaveBeenCalledTimes(1);
    setHidden(true);
    await change();
    await change();
    expect(run).toHaveBeenCalledTimes(1);
    setHidden(false);
    expect(run).toHaveBeenCalledTimes(2);
    setHidden(false);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('without `shown` it reads also while the window is away', async () => {
    const { emit } = installFakeApi();
    const run = vi.fn();
    render(<Reader run={run} />);
    setHidden(true);
    emit('brain:changed', { brainId: 'b1' });
    await wait(300);
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe('useTaskBrain', () => {
  it('a change during the first read is not lost when the task is hidden by then', async () => {
    const answers: ((v: unknown) => void)[] = [];
    const { emit } = installFakeApi({
      'brain:forTask': () => new Promise((r) => answers.push(r)) as never,
    });
    const { result, rerender } = renderHook(
      ({ shown }) => useTaskBrain('t1', shown),
      { initialProps: { shown: true } },
    );
    rerender({ shown: false });
    act(() => emit('brain:changed', { brainId: 'b1' }));
    await act(() => new Promise((r) => setTimeout(r, 260)));
    await act(async () => answers[0]!(brainView({ id: 'b1', name: 'old' })));
    expect(answers).toHaveLength(1);
    rerender({ shown: true });
    await waitFor(() => expect(answers).toHaveLength(2));
    await act(async () => answers[1]!(brainView({ id: 'b1', name: 'new' })));
    expect(result.current?.name).toBe('new');
  });

  it('reads a change once when its task shows again, and the same answer renders nothing', async () => {
    let name = 'Docs';
    const { calls, emit } = installFakeApi({
      'brain:forTask': () => brainView({ id: 'b1', name }),
    });
    let renders = 0;
    function TaskBrain({ shown }: { shown: boolean }) {
      renders++;
      return <p data-testid="of">{useTaskBrain('t1', shown)?.name ?? '-'}</p>;
    }
    const asks = () =>
      calls.filter((c) => c.channel === 'brain:forTask').length;
    const changed = async () => {
      emit('brain:changed', { brainId: 'b1' } as never);
      await act(() => new Promise((r) => setTimeout(r, 260)));
    };
    const { rerender } = render(<TaskBrain shown />);
    await waitFor(() =>
      expect(screen.getByTestId('of')).toHaveTextContent('Docs'),
    );
    const before = renders;
    await changed();
    expect(asks()).toBe(2);
    expect(renders).toBe(before);

    rerender(<TaskBrain shown={false} />);
    name = 'Handbook';
    await changed();
    await changed();
    expect(asks()).toBe(2);
    rerender(<TaskBrain shown />);
    await waitFor(() =>
      expect(screen.getByTestId('of')).toHaveTextContent('Handbook'),
    );
    expect(asks()).toBe(3);
  });
});
