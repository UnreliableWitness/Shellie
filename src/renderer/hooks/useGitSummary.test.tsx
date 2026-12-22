import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeApi } from '../test-helpers/fakeApi';
import { useGitSummary } from './useGitSummary';

function Summary({ missing }: { missing: boolean }) {
  useGitSummary('t1', missing);
  return null;
}

function start(missing: boolean) {
  const a = installFakeApi({
    'tasks:gitSummary': () => ({
      branch: 'b',
      ahead: 0,
      behind: 0,
      hasUpstream: false,
      files: [],
    }),
  });
  render(<Summary missing={missing} />);
  return () => a.calls.filter((c) => c.channel === 'tasks:gitSummary').length;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useGitSummary', () => {
  it('polls the git summary while the window has focus', async () => {
    const summaries = start(false);
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(summaries()).toBe(4);
  });

  it('does not draw again for an unchanged summary, nor ask while one is under way', async () => {
    const answer = () => ({
      branch: 'b',
      ahead: 0,
      behind: 0,
      hasUpstream: false,
      files: [{ status: 'M', path: 'a.txt' }],
    });
    let draws = 0;
    let slow: (() => void) | null = null;
    let stuck = false;
    const a = installFakeApi({
      'tasks:gitSummary': () =>
        stuck
          ? new Promise((r) => {
              slow = () => r(answer());
            })
          : answer(),
    });
    function Counted() {
      useGitSummary('t1', false);
      draws++;
      return null;
    }
    render(<Counted />);
    const asked = () =>
      a.calls.filter((c) => c.channel === 'tasks:gitSummary').length;
    const before = draws;
    await act(() => vi.advanceTimersByTimeAsync(50_000));
    expect(asked()).toBe(11);
    // React may draw once more before it sees that nothing changed.
    expect(draws).toBeLessThanOrEqual(before + 1);
    stuck = true;
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(asked()).toBe(12);
    stuck = false;
    slow!();
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(asked()).toBe(13);
  });

  it('never asks for a summary of a task whose worktree is missing (#332)', async () => {
    const summaries = start(true);
    await act(() => vi.advanceTimersByTimeAsync(15_000));
    window.dispatchEvent(new Event('focus'));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(summaries()).toBe(0);
  });
});
