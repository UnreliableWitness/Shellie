import { afterEach, describe, expect, it, vi } from 'vitest';
import { abortable, runReason, settledWithin } from './endRun';
import { UnguardedRun } from './opencodeWriteGuard';
import { ExitError } from './run';

afterEach(() => vi.useRealTimers());

const never = () => new Promise<string>(() => undefined);

describe('abortable', () => {
  it('passes the result through, and rejects at once on abort', async () => {
    const ac = new AbortController();
    expect(await abortable(Promise.resolve('x'), ac.signal)).toBe('x');
    const p = abortable(never(), ac.signal);
    ac.abort();
    await expect(p).rejects.toThrow('stopped');
  });
});

describe('settledWithin', () => {
  it('ends when the promise settles, or after the time when it does not', async () => {
    vi.useFakeTimers();
    let done = false;
    void settledWithin(Promise.reject(new Error('x')), 10_000).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(true);
    done = false;
    void settledWithin(never(), 10_000).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(9_999);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
  });
});

describe('runReason', () => {
  it('says missing, timed out or stopped, never the output', () => {
    const enoent = Object.assign(new Error('spawn opencode ENOENT'), {
      code: 'ENOENT',
    });
    expect(runReason(enoent, 1_800_000, 'OpenCode')).toBe(
      'OpenCode (opencode) was not found',
    );
    expect(runReason(new UnguardedRun(), 1_800_000, 'OpenCode')).toBe(
      'OpenCode ran without Shellie’s guard, so it was ended',
    );
    expect(runReason(new ExitError('x', 127, ''), 1_800_000, 'OpenCode')).toBe(
      'OpenCode (opencode) was not found',
    );
    expect(
      runReason(new Error('timed out after 1800 s'), 1_800_000, 'OpenCode'),
    ).toBe('timed out after 30 min');
    expect(
      runReason(
        new ExitError('secret session text', 1, 'secret'),
        1_800_000,
        'OpenCode',
      ),
    ).toBe('OpenCode stopped');
  });
});
