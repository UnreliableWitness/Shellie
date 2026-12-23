import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  GitAbortedError,
  GitClient,
  GitError,
  GitTimeoutError,
} from '../services/GitClient';
import { runGitHere, setGitRun } from '../services/gitRun';
import { loopbackGitHost } from '../test-helpers/gitHost';
import { GitHostClient } from './client';
import { NoopTelemetry } from '../telemetry/AppInsightsClient';
import { PerfStats } from '../telemetry/perf';
import type { FromGitHost, ToGitHost } from './protocol';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const job = (name = 'status') => ({
  command: 'git',
  args: [name],
  cwd: '/r',
  env: { A: '1', B: undefined },
});

function fakeHosts(
  readyTimeoutMs?: number,
  timing: { stats?: PerfStats; now?: () => number } = {},
) {
  const hosts: {
    posted: ToGitHost[];
    killed: boolean;
    answer(m: FromGitHost): void;
    crash(): void;
  }[] = [];
  const here: string[] = [];
  const slow: [string[], number][] = [];
  const client = new GitHostClient({
    start: (on) => {
      const h = {
        posted: [] as ToGitHost[],
        killed: false,
        answer: on.message,
        crash: on.exit,
      };
      hosts.push(h);
      return {
        post: (m) => h.posted.push(m),
        kill: () => {
          h.killed = true;
        },
      };
    },
    onSlowStart: (args, ms) => slow.push([args, ms]),
    runHere: async (j) => {
      here.push(j.args[0]);
      return `here ${j.args[0]}`;
    },
    readyTimeoutMs,
    ...timing,
  });
  return { client, hosts, here, slow };
}

describe('GitHostClient', () => {
  it('records how long a command waited for its start, and how long the start took', async () => {
    const stats = new PerfStats();
    const metric = vi.fn();
    let clock = 1000;
    const { client, hosts } = fakeHosts(undefined, {
      stats,
      now: () => clock,
    });
    const a = client.run(job('status'));
    hosts[0].answer({ t: 'ready' });
    clock += 3000;
    hosts[0].answer({ t: 'started', n: 1, ms: 40 });
    hosts[0].answer({ t: 'done', n: 1, stdout: 'A' });
    expect(await a).toBe('A');
    stats.report({ ...NoopTelemetry, metric });
    expect(metric).toHaveBeenCalledWith(
      'git.wait.ms',
      3000,
      { op: 'status', outcome: 'ok' },
      { count: 1, min: 3000, max: 3000 },
    );
    expect(metric).toHaveBeenCalledWith(
      'git.start.ms',
      40,
      { op: 'status', outcome: 'ok' },
      { count: 1, min: 40, max: 40 },
    );
  });

  it('holds commands until the host has loaded, then sends them in order', async () => {
    const { client, hosts, slow } = fakeHosts();
    const a = client.run(job('a'));
    const b = client.run(job('b'));
    expect(hosts).toHaveLength(1);
    expect(hosts[0].posted).toEqual([]);
    hosts[0].answer({ t: 'ready' });
    expect(hosts[0].posted).toMatchObject([
      { t: 'run', n: 1, job: { args: ['a'] } },
      { t: 'run', n: 2, job: { args: ['b'] } },
    ]);
    const [first] = hosts[0].posted;
    expect(first.t === 'run' && first.job.env).toEqual({ A: '1' });
    hosts[0].answer({ t: 'slowStart', n: 1, ms: 5000 });
    hosts[0].answer({ t: 'done', n: 2, stdout: 'B' });
    hosts[0].answer({ t: 'done', n: 1, stdout: 'A' });
    expect(await Promise.all([a, b])).toEqual(['A', 'B']);
    expect(slow).toEqual([[['a'], 5000]]);
  });

  it('runs everything in main when the host ends before it loaded', async () => {
    const { client, hosts, here } = fakeHosts();
    const a = client.run(job('a'));
    hosts[0].crash();
    expect(await a).toBe('here a');
    expect(await client.run(job('b'))).toBe('here b');
    expect(here).toEqual(['a', 'b']);
    expect(hosts).toHaveLength(1);
  });

  it('gives up on a host that does not load in time', async () => {
    const { client, hosts } = fakeHosts(10);
    expect(await client.run(job('a'))).toBe('here a');
    expect(hosts[0].killed).toBe(true);
    // Too late: it is ignored.
    hosts[0].answer({ t: 'ready' });
    expect(client.inHost).toBe(false);
  });

  it('fails the commands of a loaded host that goes away, without running them again', async () => {
    const { client, hosts, here } = fakeHosts();
    const a = client.run(job('a'));
    hosts[0].answer({ t: 'ready' });
    hosts[0].crash();
    await expect(a).rejects.toThrow('The git helper stopped');
    expect(here).toEqual([]);
    void client.run(job('b'));
    expect(hosts).toHaveLength(2);
  });

  it('lets main run git after three lost hosts', async () => {
    const { client, hosts } = fakeHosts();
    for (let i = 0; i < 3; i++) {
      client.warm();
      hosts[i].answer({ t: 'ready' });
      hosts[i].crash();
    }
    expect(await client.run(job('a'))).toBe('here a');
    expect(hosts).toHaveLength(3);
  });

  it('never sends a command stopped before the host loaded', async () => {
    const { client, hosts } = fakeHosts();
    const stop = new AbortController();
    const a = client.run(job('a'), { signal: stop.signal });
    stop.abort();
    await expect(a).rejects.toBeInstanceOf(GitAbortedError);
    hosts[0].answer({ t: 'ready' });
    expect(hosts[0].posted).toEqual([]);
  });
});

describe('GitClient through the git host', () => {
  const dirs: string[] = [];
  afterEach(() => {
    setGitRun(runGitHere);
    for (const d of dirs.splice(0))
      rmSync(d, { recursive: true, force: true, maxRetries: 5 });
  });
  const setup = () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'shellie-git-host-'));
    dirs.push(dir);
    execFileSync('git', ['init', '-q', dir]);
    setGitRun(loopbackGitHost().run);
    return { dir, git: new GitClient() };
  };

  it('gives output, takes input and keeps bytes', async () => {
    const { dir, git } = setup();
    const bytes = 'caf\xe9\xff\0end';
    const id = (
      await git.run(dir, ['hash-object', '-w', '--stdin'], {
        input: bytes,
        encoding: 'latin1',
      })
    ).trim();
    expect(
      await git.run(dir, ['cat-file', 'blob', id], { encoding: 'latin1' }),
    ).toBe(bytes);
  });

  it('keeps the exit code and stderr of a failure', async () => {
    const { dir, git } = setup();
    for (const opts of [{}, { timeoutMs: 20_000 }]) {
      const e = await git
        .run(dir, ['show', 'nope:file'], opts)
        .catch((x: unknown) => x);
      expect(e).toBeInstanceOf(GitError);
      expect((e as GitError).code).toBe(128);
      expect((e as GitError).stderr).toMatch(/nope/);
    }
  });

  it('says a folder is gone', async () => {
    const { dir, git } = setup();
    await expect(git.run(path.join(dir, 'gone'), ['status'])).rejects.toThrow(
      /does not exist/,
    );
  });

  it('keeps the time limit, the stop and stderr as it comes', async () => {
    const { dir, git } = setup();
    const hang = ['-c', 'alias.hang=!echo going >&2; sleep 30', 'hang'];
    await expect(
      git.run(dir, hang, { timeoutMs: 500, ownGroup: true }),
    ).rejects.toBeInstanceOf(GitTimeoutError);
    const stop = new AbortController();
    let heard = '';
    await expect(
      git.run(dir, hang, {
        timeoutMs: 20_000,
        ownGroup: true,
        signal: stop.signal,
        onStderr: (text) => {
          heard += text;
          stop.abort();
        },
      }),
    ).rejects.toBeInstanceOf(GitAbortedError);
    expect(heard).toContain('going');
  });
});
