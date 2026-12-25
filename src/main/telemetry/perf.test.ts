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
      // Both held folders, as git says it and as the fs code does: one line.
      { op: 'worktree remove', outcome: 'failed', errorClass: 'ebusy' },
      { op: 'fetch', outcome: 'timeout', errorClass: 'timeout' },
      { op: 'status', outcome: 'failed', errorClass: 'not-a-repo' },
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
      { op: 'show', outcome: 'failed', errorClass: 'bad-revision' },
      { op: 'status', outcome: 'failed', errorClass: 'no-remote' },
    ]);
  });

  /** A GitError as GitClient makes it: git's exit code, and its stderr (its cause's message when git wrote none). */
  const exited = (code: number, stderr: string) =>
    Object.assign(
      new Error('git failed', {
        cause: Object.assign(new Error('Command failed: git'), { stderr }),
      }),
      { code, stderr: stderr.trim() || 'Command failed: git' },
    );

  it("counts git's silent 1 as an answer where it is one: an unset key, a missing ref, a difference", async () => {
    const p = new PerfStats();
    const fail = (op: string, e: Error) =>
      p
        .time('git.ms', op, async () => {
          throw e;
        })
        .catch(() => undefined);
    for (const op of ['rev-parse', 'config', 'diff', 'merge-base'])
      await fail(op, exited(1, ''));
    // Elsewhere it is a failure (a merge that stopped at a conflict), and so is any other exit or word of git's.
    await fail('merge', exited(1, ''));
    await fail('config', exited(5, ''));
    await fail(
      'rev-parse',
      exited(
        128,
        'fatal: not a git repository (or any of the parent directories): .git',
      ),
    );
    await fail('config', exited(1, 'error: key does not contain a section: x'));
    const { t, metric } = fake();
    p.report(t);
    expect(metric.mock.calls.map((c) => c[2])).toEqual([
      { op: 'rev-parse', outcome: 'expected', errorClass: 'no' },
      { op: 'config', outcome: 'expected', errorClass: 'no' },
      { op: 'diff', outcome: 'expected', errorClass: 'no' },
      { op: 'merge-base', outcome: 'expected', errorClass: 'no' },
      { op: 'merge', outcome: 'failed', errorClass: 'no' },
      { op: 'config', outcome: 'failed', errorClass: 'other' },
      { op: 'rev-parse', outcome: 'failed', errorClass: 'not-a-repo' },
    ]);
  });

  it('counts a file that went away before hash-object as an answer, one it may not read as a failure', async () => {
    const p = new PerfStats();
    const fail = (stderr: string) =>
      p
        .time('git.ms', 'hash-object', async () => {
          throw exited(128, stderr);
        })
        .catch(() => undefined);
    await fail(
      "fatal: could not open 'a.txt' for reading: No such file or directory",
    );
    await fail("fatal: could not open 'a.txt' for reading: Permission denied");
    await fail('fatal: Unable to hash a');
    const { t, metric } = fake();
    p.report(t);
    expect(metric.mock.calls.map((c) => c[2])).toEqual([
      { op: 'hash-object', outcome: 'expected', errorClass: 'not-found' },
      { op: 'hash-object', outcome: 'failed', errorClass: 'permission' },
      { op: 'hash-object', outcome: 'failed', errorClass: 'other' },
    ]);
  });

  it('takes the classes one call names as answers too, for that call only', async () => {
    const p = new PerfStats();
    const outside = () =>
      Promise.reject(
        exited(
          128,
          'fatal: not a git repository (or any of the parent directories): .git',
        ),
      );
    await p
      .time('git.ms', 'rev-parse', outside, ['not-a-repo'])
      .catch(() => undefined);
    await p.time('git.ms', 'rev-parse', outside).catch(() => undefined);
    const { t, metric } = fake();
    p.report(t);
    expect(metric.mock.calls.map((c) => c[2])).toEqual([
      { op: 'rev-parse', outcome: 'expected', errorClass: 'not-a-repo' },
      { op: 'rev-parse', outcome: 'failed', errorClass: 'not-a-repo' },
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

  it("tells why by git's own words, never by a path or a name", () => {
    const gitError = (stderr: string) =>
      Object.assign(new Error('git failed'), { stderr });
    const classes = (texts: string[]) =>
      texts.map((x) => gitErrorClass(gitError(x)));
    // A folder Windows still holds, as `worktree remove` says it; then what git says of that folder ever after.
    expect(
      classes([
        "error: failed to delete 'C:/w/task': Permission denied",
        "error: failed to delete 'C:/w/task': Directory not empty",
        'The process cannot access the file because it is being used by another process.',
      ]),
    ).toEqual(['ebusy', 'ebusy', 'ebusy']);
    expect(
      classes([
        "fatal: 'C:/w/task' is not a working tree",
        "fatal: validation failed, cannot remove working tree: 'C:/w/task/.git' does not exist",
      ]),
    ).toEqual(['not-a-worktree', 'not-a-worktree']);
    expect(
      classes([
        'fatal: not a git repository (or any of the parent directories): .git',
        'fatal: not a git repository: (null)',
        'warning: Not a git repository. Use --no-index to compare two paths outside a working tree\nusage: git diff --no-index [<options>] <path> <path>',
      ]),
    ).toEqual(['not-a-repo', 'not-a-repo', 'not-a-repo']);
    expect(
      classes([
        'The folder C:\\repos\\gone does not exist.',
        "fatal: cannot change to 'C:/repos/gone': No such file or directory",
      ]),
    ).toEqual(['no-folder', 'not-found']);
    expect(
      classes([
        "fatal: bad revision 'abc..HEAD'",
        'fatal: bad object 1234567890123456789012345678901234567890',
        "fatal: ambiguous argument 'nope..HEAD': unknown revision or path not in the working tree.",
        'fatal: Needed a single revision',
        'fatal: Not a valid object name main',
      ]),
    ).toEqual(Array(5).fill('bad-revision'));
    expect(
      classes([
        "fatal: could not open 'a.db' for reading: Permission denied",
        'git@github.com: Permission denied (publickey).',
        'error: branch is used by worktree at C:/w/task',
      ]),
    ).toEqual(['permission', 'other', 'branch-in-use']);
  });

  it("knows git's silent 1 by its exit code and its empty stderr", () => {
    const exited = (code: number | null, stderr: string | undefined) =>
      Object.assign(
        new Error('git failed', {
          cause: Object.assign(new Error('Command failed: git x'), { stderr }),
        }),
        { code, stderr: stderr?.trim() || 'Command failed: git x' },
      );
    expect(gitErrorClass(exited(1, ''))).toBe('no');
    expect(gitErrorClass(exited(1, '\n'))).toBe('no');
    expect(gitErrorClass(exited(1, 'error: no'))).toBe('other');
    expect(gitErrorClass(exited(128, ''))).toBe('other');
    expect(gitErrorClass(exited(null, ''))).toBe('other');
    expect(gitErrorClass(exited(1, undefined))).toBe('other');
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
