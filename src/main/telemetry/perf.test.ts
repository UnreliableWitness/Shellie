import { describe, expect, it, vi } from 'vitest';
import { NoopTelemetry, type Telemetry } from './AppInsightsClient';
import { gitErrorClass, gitOperation, PerfStats } from './perf';

function fake() {
  const metric = vi.fn();
  const t: Telemetry = { ...NoopTelemetry, metric };
  return { t, metric };
}

describe('PerfStats', () => {
  it('tells what runs and what started last', async () => {
    const p = new PerfStats();
    const end = p.begin('home:stats');
    p.begin('home:stats');
    let finish = () => {};
    const log = p.time(
      'git.ms',
      'log',
      () => new Promise<void>((r) => (finish = r)),
    );
    expect(p.activity()).toEqual({
      running: 'home:stats, git log',
      recent: 'git log, home:stats, home:stats',
    });
    finish();
    await log;
    await p
      .time('git.ms', 'show', () => Promise.reject(new Error('x')))
      .catch(() => undefined);
    end();
    expect(p.activity().running).toBe('home:stats');
  });

  it('sends one summary per operation and outcome, then starts over', () => {
    const p = new PerfStats();
    p.record('ipc.ms', 'tasks:list', 10);
    p.record('ipc.ms', 'tasks:list', 30.4);
    p.record('ipc.ms', 'tasks:list', 5, 'failed');
    const { t, metric } = fake();
    p.report(t);
    expect(metric.mock.calls).toEqual([
      [
        'ipc.ms',
        40,
        { op: 'tasks:list', outcome: 'ok' },
        { count: 2, min: 10, max: 30 },
      ],
      [
        'ipc.ms',
        5,
        { op: 'tasks:list', outcome: 'failed' },
        { count: 1, min: 5, max: 5 },
      ],
    ]);
    metric.mockClear();
    p.report(t);
    expect(metric).not.toHaveBeenCalled();
  });

  it('keeps at most maxKeys operations per report', () => {
    const p = new PerfStats(2);
    p.record('git.ms', 'a', 1);
    p.record('git.ms', 'b', 1);
    p.record('git.ms', 'c', 1);
    p.record('git.ms', 'a', 1);
    const { t, metric } = fake();
    p.report(t);
    expect(metric.mock.calls.map((c) => [c[2].op, c[3].count])).toEqual([
      ['a', 2],
      ['b', 1],
    ]);
  });

  it('times a promise and records a rejection as failed or timeout', async () => {
    const p = new PerfStats();
    await expect(p.time('git.ms', 'fetch', async () => 7)).resolves.toBe(7);
    await expect(
      p.time('git.ms', 'fetch', async () => {
        throw new Error('nope');
      }),
    ).rejects.toThrow('nope');
    await expect(
      p.time('git.ms', 'push', async () => {
        throw new Error('git push timed out');
      }),
    ).rejects.toThrow();
    const { t, metric } = fake();
    p.report(t);
    expect(metric.mock.calls.map((c) => `${c[2].op}:${c[2].outcome}`)).toEqual([
      'fetch:ok',
      'fetch:failed',
      'push:timeout',
    ]);
  });

  it('gives a failed git sample its error class, and a refused branch -D the outcome expected', async () => {
    const p = new PerfStats();
    const gitError = (stderr: string) =>
      Object.assign(new Error(`git failed: ${stderr}`), { stderr });
    const fail = (op: string, e: unknown) =>
      p
        .time('git.ms', op, async () => {
          throw e;
        })
        .catch(() => undefined);
    await fail(
      'branch',
      gitError(
        "error: cannot delete branch 'feat/x' used by worktree at '/w/x'",
      ),
    );
    await fail('branch', gitError("error: branch 'feat/x' not found."));
    await fail(
      'worktree remove',
      gitError("error: failed to delete '/w/x': Directory not empty"),
    );
    await fail(
      'worktree remove',
      Object.assign(new Error('Could not delete /w/x'), { code: 'EBUSY' }),
    );
    await fail('fetch', new Error('git fetch timed out'));
    await fail('status', gitError('fatal: not a git repository'));
    await fail('branch', gitError('fatal: something else'));
    await p
      .time('ipc.ms', 'tasks:list', async () => {
        throw new Error('not found');
      })
      .catch(() => undefined);
    const { t, metric } = fake();
    p.report(t);
    expect(metric.mock.calls.map((c) => c[2])).toEqual([
      { op: 'branch', outcome: 'expected', errorClass: 'branch-in-use' },
      { op: 'branch', outcome: 'expected', errorClass: 'not-found' },
      { op: 'worktree remove', outcome: 'failed', errorClass: 'other' },
      { op: 'worktree remove', outcome: 'failed', errorClass: 'ebusy' },
      { op: 'fetch', outcome: 'timeout', errorClass: 'timeout' },
      { op: 'status', outcome: 'failed', errorClass: 'other' },
      { op: 'branch', outcome: 'failed', errorClass: 'other' },
      { op: 'tasks:list', outcome: 'failed' },
    ]);
  });

  it('counts a show of a path not in the revision and a missing remote as expected', async () => {
    const p = new PerfStats();
    const gitError = (stderr: string) =>
      Object.assign(new Error(`git failed: ${stderr}`), { stderr });
    const fail = (op: string, e: unknown) =>
      p
        .time('git.ms', op, async () => {
          throw e;
        })
        .catch(() => undefined);
    await fail('show', gitError("fatal: path 'a.md' does not exist in 'HEAD'"));
    await fail('remote get-url', gitError('error: No such remote origin'));
    await fail('show', gitError('fatal: bad object HEAD'));
    await fail('status', gitError("error: No such remote 'origin'"));
    const { t, metric } = fake();
    p.report(t);
    expect(metric.mock.calls.map((c) => c[2])).toEqual([
      { op: 'show', outcome: 'expected', errorClass: 'not-found' },
      { op: 'remote get-url', outcome: 'expected', errorClass: 'no-remote' },
      { op: 'show', outcome: 'failed', errorClass: 'other' },
      { op: 'status', outcome: 'failed', errorClass: 'no-remote' },
    ]);
  });
});

describe('gitErrorClass', () => {
  it('tells a missing remote apart from a missing path', () => {
    const gitError = (stderr: string) =>
      Object.assign(new Error('git failed'), { stderr });
    expect(gitErrorClass(gitError("error: No such remote 'origin'"))).toBe(
      'no-remote',
    );
    expect(
      gitErrorClass(gitError("fatal: path 'a.md' does not exist in 'HEAD'")),
    ).toBe('not-found');
  });
});

describe('gitOperation', () => {
  it('keeps the subcommand and its action, never paths, refs or options', () => {
    expect(gitOperation(['status', '--porcelain'])).toBe('status');
    expect(
      gitOperation(['worktree', 'add', '-b', 'feat/x', '/Users/me/repo']),
    ).toBe('worktree add');
    expect(gitOperation(['-c', 'core.quotepath=off', 'diff', 'HEAD'])).toBe(
      'diff',
    );
    expect(gitOperation(['-C', '/tmp/x', 'rev-parse', 'HEAD'])).toBe(
      'rev-parse',
    );
    expect(gitOperation(['stash', 'push', '-u'])).toBe('stash push');
    expect(gitOperation(['branch', '-D', 'customer-x'])).toBe('branch');
    expect(gitOperation(['branch', '--show-current'])).toBe(
      'branch show-current',
    );
    expect(gitOperation(['/weird/path'])).toBe('other');
    expect(gitOperation([])).toBe('other');
  });

  it('reports all its operations together, so what must be scrubbed is gathered once', () => {
    const p = new PerfStats();
    p.record('ipc.ms', 'a', 1);
    p.record('ipc.ms', 'b', 1);
    const { t, metric } = fake();
    const together = vi.fn((send: () => void) => {
      expect(metric).not.toHaveBeenCalled();
      send();
    });
    p.report({ ...t, together });
    expect(together).toHaveBeenCalledTimes(1);
    expect(metric).toHaveBeenCalledTimes(2);
  });
});
