import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeApi } from '../test-helpers/fakeApi';
import { hideWindow } from '../test-helpers/windowHidden';
import { useTaskCost, useTaskCosts } from './useTaskCosts';

const renders: Record<string, number> = {};
function One({ id }: { id: string }) {
  const cost = useTaskCost(id);
  renders[id] = (renders[id] ?? 0) + 1;
  return <span data-testid={id}>{cost ?? 'unknown'}</span>;
}
function List({
  ids,
  range,
}: {
  ids: string[];
  range?: { from: string; to: string };
}) {
  const costs = useTaskCosts(ids, range);
  return <span data-testid="list">{JSON.stringify(costs)}</span>;
}

const reads = (calls: { channel: string; args: unknown[] }[]) =>
  calls.filter((c) => c.channel === 'usage:costs').map((c) => c.args);
const pass = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

describe('useTaskCosts', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    for (const k of Object.keys(renders)) delete renders[k];
  });
  afterEach(() => vi.useRealTimers());

  it('waits while the window is hidden, and then reads once', async () => {
    const { calls, emit } = installFakeApi({ 'usage:costs': () => ({}) });
    render(<One id="a" />);
    await pass();
    try {
      hideWindow(true);
      for (let i = 0; i < 3; i++) {
        act(() => emit('ledger:changed', {}));
        await pass(2_000);
      }
      expect(reads(calls)).toHaveLength(1);
      hideWindow(false);
      await pass();
      expect(reads(calls)).toHaveLength(2);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('reads once for everything that shows costs, on mount and per ledger change', async () => {
    let costs: Record<string, number> = { a: 1, b: 2 };
    const { calls, emit } = installFakeApi({ 'usage:costs': () => costs });
    render(
      <>
        <One id="a" />
        <One id="b" />
        <One id="c" />
        <List ids={['a', 'b']} />
      </>,
    );
    expect(screen.getByTestId('a')).toHaveTextContent('unknown');
    await pass();
    expect(screen.getByTestId('b')).toHaveTextContent('2');
    // Main leaves a task without cost out.
    expect(screen.getByTestId('c')).toHaveTextContent('0');
    expect(screen.getByTestId('list')).toHaveTextContent('{"a":1,"b":2}');
    expect(reads(calls)).toEqual([[['a', 'b', 'c'], undefined]]);

    const before = { ...renders };
    costs = { a: 5, b: 2 };
    for (let i = 0; i < 4; i++) act(() => emit('ledger:changed', {}));
    await pass(2_000);
    expect(reads(calls)).toHaveLength(2);
    expect(screen.getByTestId('a')).toHaveTextContent('5');
    // Only the task whose cost changed renders again.
    expect(renders.a).toBe(before.a! + 1);
    expect(renders.b).toBe(before.b);
    expect(renders.c).toBe(before.c);
  });

  it('reads the days of a range on their own', async () => {
    const range = { from: '2026-12-01', to: '2026-12-15' };
    const { calls } = installFakeApi({
      'usage:costs': (_ids: string[], r?: unknown) => ({ a: r ? 1 : 9 }),
    } as never);
    render(
      <>
        <One id="a" />
        <List ids={['a']} range={range} />
      </>,
    );
    await pass();
    expect(screen.getByTestId('a')).toHaveTextContent('9');
    expect(screen.getByTestId('list')).toHaveTextContent('{"a":1}');
    expect(reads(calls)).toEqual([
      [['a'], undefined],
      [['a'], range],
    ]);
  });

  it('keeps what it shows when a read fails, and stops listening with its last reader', async () => {
    let fail = false;
    const { calls, emit } = installFakeApi({
      'usage:costs': () => (fail ? Promise.reject(new Error('no')) : { a: 1 }),
    });
    const { unmount } = render(<One id="a" />);
    await pass();
    fail = true;
    act(() => emit('ledger:changed', {}));
    await pass(2_000);
    expect(screen.getByTestId('a')).toHaveTextContent('1');
    expect(reads(calls)).toHaveLength(2);
    act(() => emit('ledger:changed', {}));
    unmount();
    act(() => emit('ledger:changed', {}));
    await pass(5_000);
    expect(reads(calls)).toHaveLength(2);
  });
});
