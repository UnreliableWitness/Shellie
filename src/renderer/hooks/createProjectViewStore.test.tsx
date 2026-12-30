import { hideWindow } from '../test-helpers/windowHidden';
import {
  act,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { DreamView } from '../../shared/dreams';
import { viewOf } from '../test-helpers/dreamFixtures';
import { installFakeApi } from '../test-helpers/fakeApi';
import {
  createProjectViewStore,
  type PatchView,
} from './createProjectViewStore';

const withTokens = (tokens: number): DreamView =>
  viewOf({ usage: { day: 'd', tokens, eur: 0 } });

const deferred = () => {
  let resolve!: (v: DreamView) => void;
  const promise = new Promise<DreamView>((r) => (resolve = r));
  return { promise, resolve };
};

const getCalls = (calls: { channel: string }[]) =>
  calls.filter((c) => c.channel === 'dream:get').length;

/** The fake api, with a count of the listeners on each event. */
function install(handlers: Parameters<typeof installFakeApi>[0]) {
  const fake = installFakeApi(handlers);
  const listening = new Map<string, number>();
  const on = window.shellie.on;
  window.shellie.on = (event, listener) => {
    listening.set(event, (listening.get(event) ?? 0) + 1);
    const off = on(event, listener);
    return () => {
      listening.set(event, (listening.get(event) ?? 0) - 1);
      off();
    };
  };
  return { ...fake, listening };
}

function setup(onFirstConsumer?: (patch: PatchView<DreamView>) => () => void) {
  const useView = createProjectViewStore<DreamView>({
    get: 'dream:get',
    changed: ['dream:changed'],
    onFirstConsumer,
  });
  function Probe({ name, project }: { name: string; project: string }) {
    const { view, failed } = useView(project);
    return (
      <span data-testid={name}>
        {failed ? 'failed' : view ? `tokens ${view.usage.tokens}` : 'loading'}
      </span>
    );
  }
  return Probe;
}

describe('createProjectViewStore', () => {
  it('makes one get for consumers that mount together', async () => {
    const { calls } = install({ 'dream:get': () => withTokens(1) });
    const Probe = setup();
    render(
      <>
        <Probe name="a" project="p1" />
        <Probe name="b" project="p1" />
      </>,
    );
    await waitFor(() =>
      expect(screen.getByTestId('b')).toHaveTextContent('tokens 1'),
    );
    expect(getCalls(calls)).toBe(1);
  });

  it('a burst of changes gives one refetch', async () => {
    const { calls, emit } = install({ 'dream:get': () => withTokens(1) });
    const Probe = setup();
    render(<Probe name="a" project="p1" />);
    await waitFor(() => expect(getCalls(calls)).toBe(1));
    act(() => {
      emit('dream:changed', {});
      emit('dream:changed', {});
      emit('dream:changed', {});
    });
    await waitFor(() => expect(getCalls(calls)).toBe(2));
    await new Promise((r) => setTimeout(r, 150));
    expect(getCalls(calls)).toBe(2);
  });

  it('changes during a slow read give one more read after it, not one each', async () => {
    const first = deferred();
    const { calls, emit } = install({
      'dream:get': () =>
        getCalls(calls) === 1 ? first.promise : withTokens(2),
    });
    const Probe = setup();
    render(<Probe name="a" project="p1" />);
    await waitFor(() => expect(getCalls(calls)).toBe(1));
    for (let i = 0; i < 3; i++) {
      emit('dream:changed', {});
      await new Promise((r) => setTimeout(r, 130));
    }
    expect(getCalls(calls)).toBe(1);
    await act(async () => first.resolve(withTokens(1)));
    await screen.findByText('tokens 2');
    expect(getCalls(calls)).toBe(2);
  });

  it('ignores an older answer that arrives after a newer one', async () => {
    const first = deferred();
    const second = deferred();
    const queue = [first, second];
    const { calls } = install({
      'dream:get': () => queue.shift()!.promise,
    });
    const useView = createProjectViewStore<DreamView>({
      get: 'dream:get',
      changed: ['dream:changed'],
    });
    const { result } = renderHook(() => useView('p1'));
    act(() => result.current.retry());
    expect(getCalls(calls)).toBe(2);
    await act(async () => second.resolve(withTokens(2)));
    await act(async () => first.resolve(withTokens(1)));
    expect(result.current.view?.usage.tokens).toBe(2);
  });

  it('installs the listeners with the first consumer and removes them with the last', async () => {
    const { listening } = install({ 'dream:get': () => withTokens(1) });
    let installed = 0;
    let removed = 0;
    const Probe = setup(() => {
      installed++;
      return () => removed++;
    });
    const { rerender, unmount } = render(
      <>
        <Probe key="a" name="a" project="p1" />
        <Probe key="b" name="b" project="p2" />
      </>,
    );
    await screen.findByText('tokens 1', { selector: '[data-testid=b]' });
    expect(listening.get('dream:changed')).toBe(1);
    expect(installed).toBe(1);
    rerender(
      <>
        <Probe key="b" name="b" project="p2" />
      </>,
    );
    expect(listening.get('dream:changed')).toBe(1);
    expect(removed).toBe(0);
    unmount();
    expect(listening.get('dream:changed')).toBe(0);
    expect(removed).toBe(1);
  });

  it('a patch replaces a shown view at once', async () => {
    install({ 'dream:get': () => withTokens(1) });
    let patch: PatchView<DreamView> | undefined;
    const Probe = setup((p) => {
      patch = p;
      return () => undefined;
    });
    render(<Probe name="a" project="p1" />);
    await screen.findByText('tokens 1');
    act(() =>
      patch!('p1', (v) => ({ ...v, usage: { ...v.usage, tokens: 9 } })),
    );
    expect(screen.getByTestId('a')).toHaveTextContent('tokens 9');
    // A project nobody shows is left alone.
    act(() => patch!('p2', () => withTokens(3)));
    expect(screen.getByTestId('a')).toHaveTextContent('tokens 9');
  });

  it('reads a view again when asked, keeping what is shown until then', async () => {
    const second = deferred();
    let n = 0;
    const { calls } = install({
      'dream:get': () => (++n === 1 ? withTokens(1) : second.promise),
    });
    const useView = createProjectViewStore<DreamView>({
      get: 'dream:get',
      changed: ['dream:changed'],
    });
    const { result } = renderHook(() => useView('p1'));
    await waitFor(() => expect(result.current.view?.usage.tokens).toBe(1));
    // A project nobody shows is not read.
    act(() => useView.reread('p2'));
    act(() => useView.reread('p1'));
    expect(getCalls(calls)).toBe(2);
    expect(result.current.view?.usage.tokens).toBe(1);
    await act(async () => second.resolve(withTokens(2)));
    expect(result.current.view?.usage.tokens).toBe(2);
  });

  it('changes while the window is hidden are one get when it shows again', async () => {
    const { calls, emit } = install({ 'dream:get': () => withTokens(1) });
    const Probe = setup();
    render(<Probe name="a" project="p1" />);
    await screen.findByText('tokens 1');
    try {
      hideWindow(true);
      for (let i = 0; i < 3; i++) {
        emit('dream:changed', {} as never);
        await act(() => new Promise((r) => setTimeout(r, 120)));
      }
      expect(getCalls(calls)).toBe(1);
      hideWindow(false);
      await waitFor(() => expect(getCalls(calls)).toBe(2));
    } finally {
      vi.restoreAllMocks();
    }
  });
});
