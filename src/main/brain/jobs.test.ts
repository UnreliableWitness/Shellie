import { noCodexDeps } from '../test-helpers/codex';
import { rulesIn } from '../test-helpers/opencodeRules';
import { CLAUDE_UNATTENDED } from '../agents/claudeUnattended';
import { existsSync } from 'node:fs';
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BRAIN_JOB_KINDS } from '../../shared/brain';
import type { BudgetStop } from '../../shared/unattended';
import type { Command } from '../platform/Platform';
import { decide } from '../test-helpers/opencodeRules';
import { loadsGuard, withSettings } from '../test-helpers/writeGuard';
import { AGENT, unattendedEnv } from '../agents/opencodeUnattended';
import { ExitError } from '../agents/run';
import {
  BrainJobRunner,
  brainJobEnv,
  claudeSkillInput,
  opencodeJobArgs,
  sweepSettingsFolders,
  type BrainJobDeps,
  type JobRights,
} from './jobs';
import {
  claudeJobSettings,
  claudeServers,
  jobNote,
  opencodeJobConfig,
} from './jobTools';
import { acquireLock, readState } from './state';
import { opencodeAsk } from './templates';

const ok = (id: string) =>
  JSON.stringify({
    type: 'result',
    subtype: 'success',
    result: 'ok',
    session_id: id,
  });

let dirs: Record<string, string>;
let calls: {
  cmd: Command;
  cwd: string;
  input: string;
  env?: Record<string, string>;
}[];
let contexts: (string | null)[];
let tokens: number;
let commits: [string, string][];
let runners: BrainJobRunner[];
let run: (
  cmd: Command,
  o: { cwd: string; input: string; env?: Record<string, string> },
) => Promise<string>;

async function mk(name: string) {
  const d = await mkdtemp(path.join(tmpdir(), `brain-jobs-${name}-`));
  await mkdir(path.join(d, 'brain'));
  await writeFile(path.join(d, 'brain', 'state.json'), '{"schemaVersion":1}');
  // As much of a git folder as tells that it is one: a sync asks for it.
  await mkdir(path.join(d, '.git', 'objects'), { recursive: true });
  await mkdir(path.join(d, '.git', 'refs'));
  await writeFile(path.join(d, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  return d;
}

function runner(over: Partial<BrainJobDeps> = {}) {
  const r = new BrainJobRunner({
    platform: {
      claudeCommand: (context, flags) => {
        contexts.push(context);
        return { command: 'claude', args: flags ?? [], env: {} };
      },
      codexCommand: noCodexDeps.codexCommand,
      opencodeCommand: (_b, args) => ({
        command: 'opencode',
        args: args ?? [],
        env: {},
      }),
    },
    run: loadsGuard((cmd, o) => {
      calls.push({ cmd, cwd: o.cwd, input: o.input, env: o.env });
      return run(cmd, o);
    }),
    env: (id) => ({ BRAIN: id }),
    usedToday: () => tokens,
    cap: () => 500_000,
    brainDir: (id) => dirs[id],
    model: () => 'sonnet',
    agent: () => 'claude',
    opencodeModel: () => null,
    ...noCodexDeps,
    ready: () => true,
    onChange: () => undefined,
    commit: async (id, message) => {
      commits.push([id, message]);
    },
    beforeJob: async () => undefined,
    lockRetryMs: 5000,
    ...over,
  });
  runners.push(r);
  return r;
}

/** What an ordinary job on Claude Code gets in its environment. */
const JOB_ENV = {
  BRAIN: 'b1',
  NO_PROXY: expect.stringContaining('127.0.0.1'),
  no_proxy: expect.stringContaining('127.0.0.1'),
  SHELLIE_TOOLS_TOKEN: expect.stringMatching(/^\S{20,}$/),
};

// More than waitFor's 1 s: 55 jobs in a row (each takes and frees the brain's lock) passed it on a loaded CI runner.
const idle = (r: BrainJobRunner, id: string) =>
  vi.waitFor(
    () => {
      expect(r.running(id)).toBe(false);
      expect(
        r
          .jobs(id)
          .every((j) => j.status !== 'queued' && j.status !== 'running'),
      ).toBe(true);
    },
    { timeout: 15_000 },
  );

beforeEach(async () => {
  dirs = { b1: await mk('1'), b2: await mk('2') };
  calls = [];
  contexts = [];
  commits = [];
  tokens = 0;
  runners = [];
  let n = 0;
  run = async () => ok(`sess-${++n}`);
});
afterEach(async () => {
  runners.forEach((r) => r.stop());
  vi.useRealTimers();
  await Promise.all(
    Object.values(dirs).map((d) => rm(d, { recursive: true, force: true })),
  );
});

describe('BrainJobRunner', () => {
  it('runs a capture then an auto lint, in order, with the right prompt and flags', async () => {
    const r = runner();
    r.enqueue('b1', 'capture', 'sources/a.md');
    r.enqueue('b1', 'sync');
    await vi.waitFor(() => expect(calls).toHaveLength(3));
    await idle(r, 'b1');
    expect(calls.map((c) => c.input)).toEqual([
      '/capture sources/a.md',
      '/lint',
      '/sync',
    ]);
    expect(calls[0].cmd.args).toEqual([
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      '--model',
      'sonnet',
      '--permission-mode',
      'acceptEdits',
      // The tools for files, not Claude Code's whole set, and Shellie's own from a file.
      '--tools',
      'Read,Glob,Grep,Write,Edit',
      '--strict-mcp-config',
      '--setting-sources',
      'user',
      '--settings',
      expect.stringMatching(/settings\.json$/),
      '--mcp-config',
      expect.stringMatching(/mcp-config\.json$/),
    ]);
    expect(contexts[0]).toBe(jobNote('claude'));
    expect(calls[0].cwd).toBe(dirs.b1);
    expect(calls[0].env).toEqual({ ...JOB_ENV, ...CLAUDE_UNATTENDED });
    expect(
      (await readState(dirs.b1)).state?.captured['sources/a.md']?.sessionId,
    ).toBe('sess-1');
    expect(r.jobs('b1').map((j) => j.kind)).toEqual([
      'lint',
      'sync',
      'capture',
    ]);
    expect(commits).toEqual([
      ['b1', 'Brain: capture sources/a.md'],
      ['b1', 'Brain: lint'],
      ['b1', 'Brain: sync'],
    ]);
  });

  it('commits outside edits before the skill runs, with the lock held', async () => {
    const seen: { calls: number; locked: boolean }[] = [];
    const r = runner({
      beforeJob: async (id) => {
        seen.push({
          calls: calls.length,
          locked: existsSync(path.join(dirs[id], 'brain', 'lock')),
        });
      },
    });
    r.enqueue('b1', 'sync');
    await idle(r, 'b1');
    expect(seen).toEqual([{ calls: 0, locked: true }]);
    expect(calls).toHaveLength(1);
  });

  it('holds the job, unrun, when the pull in beforeJob makes the brain not ready', async () => {
    let ready = true;
    let pulls = 0;
    const finished: string[] = [];
    const r = runner({
      ready: () => ready,
      // The first pull brings skills newer than this Shellie knows.
      beforeJob: async () => {
        if (++pulls === 1) ready = false;
      },
      afterJob: (j) => finished.push(j.status),
    });
    const job = r.enqueue('b1', 'sync');
    await vi.waitFor(() => expect(r.held('b1')).toBe(true));
    expect(r.running('b1')).toBe(false);
    expect(calls).toHaveLength(0);
    expect(job).toMatchObject({ status: 'queued', startedAt: null });
    expect(finished).toEqual([]);
    expect(existsSync(path.join(dirs.b1, 'brain', 'lock'))).toBe(false);
    // Once the brain is ready again a release runs it.
    ready = true;
    r.release('b1');
    await idle(r, 'b1');
    expect(calls).toHaveLength(1);
    expect(finished).toEqual(['done']);
  });

  it('fails the job when beforeJob throws, without running the skill', async () => {
    const r = runner({
      beforeJob: async () => {
        throw new Error('index.lock exists');
      },
    });
    r.enqueue('b1', 'sync');
    await idle(r, 'b1');
    expect(r.jobs('b1')[0]).toMatchObject({
      status: 'failed',
      error: 'index.lock exists',
      failedIn: 'start',
    });
    expect(calls).toHaveLength(0);
    expect(existsSync(path.join(dirs.b1, 'brain', 'lock'))).toBe(false);
  });

  it('fails the job when the commit throws and releases the lock', async () => {
    const r = runner({
      commit: async () => {
        throw new Error('index.lock exists');
      },
    });
    r.enqueue('b1', 'capture', 'sources/a.md');
    await idle(r, 'b1');
    expect(r.jobs('b1')).toHaveLength(1);
    expect(r.jobs('b1')[0]).toMatchObject({
      status: 'failed',
      error: 'index.lock exists',
      failedIn: 'output',
    });
    expect(existsSync(path.join(dirs.b1, 'brain', 'lock'))).toBe(false);
  });

  it('needs a source for a capture', () => {
    expect(() => runner().enqueue('b1', 'capture')).toThrow();
  });

  it('parses the last JSON line', async () => {
    run = async () => `profile noise\n${ok('s')}`;
    const r = runner();
    r.enqueue('b1', 'sync');
    await idle(r, 'b1');
    const j = r.jobs('b1')[0];
    expect([j.status, j.result, j.sessionId]).toEqual(['done', 'ok', 's']);
  });

  it('releases the lock when the job fails and carries on', async () => {
    run = async () => {
      throw new Error('exit 1: boom');
    };
    const r = runner();
    r.enqueue('b1', 'sync');
    await idle(r, 'b1');
    expect(r.jobs('b1')[0]).toMatchObject({
      status: 'failed',
      error: 'exit 1: boom',
      failedIn: 'agent',
    });
    expect(commits).toEqual([]);
    expect(existsSync(path.join(dirs.b1, 'brain', 'lock'))).toBe(false);
    run = async () => ok('x');
    r.enqueue('b1', 'lint');
    await idle(r, 'b1');
    expect(r.jobs('b1')[0].status).toBe('done');
  });

  it('pauses at the cap and resumes', async () => {
    tokens = 600_000;
    const r = runner();
    r.enqueue('b1', 'sync');
    await idle(r, 'b1');
    expect(r.jobs('b1')[0].status).toBe('paused');
    expect(calls).toHaveLength(0);
    tokens = 0;
    r.resume('b1');
    await vi.waitFor(() => expect(r.jobs('b1')[0].status).toBe('done'));
    expect(calls).toHaveLength(1);
  });

  describe('a used-up monthly budget', () => {
    it('holds what Shellie started by itself, runs what a person did, and goes on when it has room', async () => {
      let stop: BudgetStop | null = 'month';
      const r = runner({ budgetStops: () => stop });
      r.enqueue('b1', 'tidy', null, { background: true });
      r.enqueue('b1', 'sync', null, { cause: 'refresh' });
      r.enqueue('b1', 'digest');
      const mine = r.enqueue('b1', 'lint');
      await vi.waitFor(() => expect(mine.status).toBe('done'));
      await vi.waitFor(() => expect(r.running('b1')).toBe(false));
      const waiting = r.jobs('b1').filter((j) => j !== mine);
      expect(waiting.map((j) => [j.status, j.waitsFor])).toEqual([
        ['queued', 'budget'],
        ['queued', 'budget'],
        ['queued', 'budget'],
      ]);
      // The next period began, but today's share is used.
      stop = 'today';
      r.roomChanged();
      await vi.waitFor(() => expect(r.running('b1')).toBe(false));
      expect(waiting.map((j) => j.waitsFor)).toEqual([
        'today',
        'today',
        'today',
      ]);
      expect(calls).toHaveLength(1);
      stop = null;
      r.roomChanged();
      await vi.waitFor(() =>
        expect(waiting.map((j) => j.status)).toEqual(['done', 'done', 'done']),
      );
      expect(waiting.some((j) => j.waitsFor)).toBe(false);
    });

    it('goes to the second model, on its agent, and says why; not pictures, nor what a person asked for', async () => {
      const r = runner({
        budgetStops: () => 'today',
        second: () => ({ of: 'claude-code:sonnet', by: 'openai/gpt' }),
      });
      run = async (cmd) =>
        cmd.command === 'opencode'
          ? [
              {
                type: 'step_start',
                sessionID: 's',
                part: { type: 'step-start' },
              },
              {
                type: 'text',
                sessionID: 's',
                part: { type: 'text', text: 'done' },
              },
              {
                type: 'step_finish',
                sessionID: 's',
                part: { type: 'step-finish' },
              },
            ]
              .map((e) => JSON.stringify(e))
              .join('\n')
          : ok('done');
      const job = r.enqueue('b1', 'digest');
      await vi.waitFor(() => expect(job.status).toBe('done'));
      expect(job).toMatchObject({
        agent: 'opencode',
        ranOn: 'openai/gpt',
        instead: { of: 'claude-code:sonnet', by: 'openai/gpt', why: 'today' },
      });
      expect(calls[0].cmd.args).toEqual(
        expect.arrayContaining(['-m', 'openai/gpt']),
      );
      const mine = r.enqueue('b1', 'lint');
      await vi.waitFor(() => expect(mine.status).toBe('done'));
      expect(mine).toMatchObject({ agent: 'claude', ranOn: 'sonnet' });
      expect(mine.instead).toBeUndefined();
      const pictures = r.enqueue('b1', 'pictures', 'sources/a.md', {
        background: true,
      });
      expect(pictures.waitsFor).toBe('today');
    });

    it('waits while its agent is at the limit of the plan', async () => {
      let stop: BudgetStop | null = 'plan';
      const r = runner({ budgetStops: () => stop });
      const job = r.enqueue('b1', 'digest');
      expect(job.waitsFor).toBe('plan');
      stop = null;
      r.roomChanged();
      await vi.waitFor(() => expect(job.status).toBe('done'));
    });

    it('reads the usage when an agent is out of it, before the next job starts', async () => {
      let stop: BudgetStop | null = null;
      const r = runner({
        budgetStops: () => stop,
        outOfUsage: async () => {
          stop = 'plan';
        },
      });
      run = async () => {
        throw new Error("You've hit your 5-hour limit");
      };
      const first = r.enqueue('b1', 'digest');
      const next = r.enqueue('b1', 'sync', null, { cause: 'refresh' });
      await vi.waitFor(() => expect(first.status).toBe('failed'));
      await vi.waitFor(() => expect(next.waitsFor).toBe('plan'));
      expect(next.status).toBe('queued');
    });

    it('starts what waited once a second model is chosen', async () => {
      let second: { of: string; by: string } | null = null;
      const r = runner({ budgetStops: () => 'month', second: () => second });
      const job = r.enqueue('b1', 'digest');
      expect(job.waitsFor).toBe('budget');
      second = { of: 'claude-code:sonnet', by: 'claude-code:haiku' };
      r.roomChanged();
      await vi.waitFor(() => expect(job.status).toBe('done'));
      expect(job).toMatchObject({ agent: 'claude', ranOn: 'haiku' });
    });

    it('goes at once when a person asks for work that waits', async () => {
      const r = runner({ budgetStops: () => 'today' });
      const job = r.enqueue('b1', 'tidy', null, { background: true });
      expect(job.waitsFor).toBe('today');
      r.markByHand('b1', job.id);
      await vi.waitFor(() => expect(job.status).toBe('done'));
    });

    it('lets background work go that a person asked for', async () => {
      const r = runner({ budgetStops: () => 'today' });
      const job = r.enqueue('b1', 'tidy', null, {
        background: true,
        byHand: true,
      });
      await vi.waitFor(() => expect(job.status).toBe('done'));
    });
  });

  describe('the last fifth of the day', () => {
    it('is kept for what a person asks: Shellie’s own work waits for tomorrow', async () => {
      const waited: string[] = [];
      const r = runner({ waited: (j) => void waited.push(j.kind) });
      const cap = 500_000;
      tokens = cap * 0.8;
      const own = r.enqueue('b1', 'tidy', null, { background: true });
      const mine = r.enqueue('b1', 'lint');
      await vi.waitFor(() => expect(mine.status).toBe('done'));
      await vi.waitFor(() => expect(r.running('b1')).toBe(false));
      expect([own.status, own.waitsFor]).toEqual(['queued', 'limit']);
      expect(waited).toEqual(['tidy']);
      // The queue itself is not paused: a new day, or a raised limit, lets it go on.
      tokens = 0;
      r.resumeNewDay();
      await vi.waitFor(() => expect(own.status).toBe('done'));
      expect(own.waitsFor).toBeUndefined();
    });

    it('starts Shellie’s own work just below it', async () => {
      const r = runner();
      tokens = 500_000 * 0.8 - 1;
      const own = r.enqueue('b1', 'digest');
      await vi.waitFor(() => expect(own.status).toBe('done'));
    });
  });

  describe('a queue paused at the cap', () => {
    let day: Date;
    const paused = async (over: Partial<BrainJobDeps> = {}) => {
      day = new Date(2026, 11, 21, 17, 0);
      tokens = 600_000;
      const r = runner({ now: () => day, ...over });
      r.enqueue('b1', 'sync');
      await idle(r, 'b1');
      expect(r.jobs('b1')[0].status).toBe('paused');
      return r;
    };

    it('goes on by itself on the next local day', async () => {
      const r = await paused();
      tokens = 0;
      // Still the same day: Resume is the person's.
      day = new Date(2026, 11, 21, 23, 59);
      r.resumeNewDay();
      expect(r.jobs('b1')[0].status).toBe('paused');
      day = new Date(2026, 11, 22, 0, 5);
      r.resumeNewDay();
      await vi.waitFor(() => expect(r.jobs('b1')[0].status).toBe('done'));
      expect(calls).toHaveLength(1);
    });

    it('pauses again when the new day is over the cap already', async () => {
      const waited = vi.fn();
      const r = await paused({ waited });
      day = new Date(2026, 11, 22, 8, 0);
      r.resumeNewDay();
      await idle(r, 'b1');
      expect(r.jobs('b1')[0].status).toBe('paused');
      // Told once more, and not again on the same day.
      r.resumeNewDay();
      expect(waited).toHaveBeenCalledTimes(2);
      expect(calls).toHaveLength(0);
    });

    it('a job queued on a new day starts the queue without waiting for the tick', async () => {
      const r = await paused();
      tokens = 0;
      day = new Date(2026, 11, 22, 8, 0);
      r.enqueue('b1', 'lint');
      await vi.waitFor(() =>
        expect(r.jobs('b1').map((j) => j.status)).toEqual(['done', 'done']),
      );
    });

    it('stays paused while the brain is archived or gone, and goes on once it is back', async () => {
      let asleep = true;
      const r = await paused({ asleep: () => asleep });
      tokens = 0;
      day = new Date(2026, 11, 22, 8, 0);
      r.resumeNewDay();
      r.enqueue('b1', 'lint');
      expect(r.jobs('b1').map((j) => j.status)).toEqual(['queued', 'paused']);
      expect(calls).toHaveLength(0);
      asleep = false;
      r.resumeNewDay();
      await vi.waitFor(() =>
        expect(r.jobs('b1').map((j) => j.status)).toEqual(['done', 'done']),
      );
    });

    it('a job queued on the same day waits with the rest', async () => {
      const r = await paused();
      tokens = 0;
      r.enqueue('b1', 'lint');
      expect(r.jobs('b1').map((j) => j.status)).toEqual(['queued', 'paused']);
      expect(calls).toHaveLength(0);
    });
  });

  it('does not run two jobs of one brain at once but runs two brains in parallel', async () => {
    const gates: (() => void)[] = [];
    run = () => new Promise((res) => gates.push(() => res(ok('s'))));
    const r = runner();
    r.enqueue('b1', 'sync');
    r.enqueue('b1', 'lint');
    r.enqueue('b2', 'sync');
    await vi.waitFor(() => expect(gates).toHaveLength(2));
    expect(calls.map((c) => c.cwd).sort()).toEqual([dirs.b1, dirs.b2].sort());
    expect(r.running('b1')).toBe(true);
    gates[0]();
    gates[1]();
    await vi.waitFor(() => expect(gates).toHaveLength(3));
    gates[2]();
    await idle(r, 'b1');
    await idle(r, 'b2');
  });

  it('retries after 5 s when the lock is held', async () => {
    await acquireLock(dirs.b1);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let armed: () => void = () => undefined;
    const retryArmed = new Promise<void>((res) => (armed = res));
    const r = runner({ onLockRetry: () => armed() });
    r.enqueue('b1', 'sync');
    // The first lock attempt (real file I/O) fails and arms the retry timer.
    await retryArmed;
    await vi.advanceTimersByTimeAsync(4000);
    expect(calls).toHaveLength(0);
    const { releaseLock } = await import('./state');
    await releaseLock(dirs.b1);
    await vi.advanceTimersByTimeAsync(1000);
    vi.useRealTimers();
    await vi.waitFor(() => expect(r.jobs('b1')[0].status).toBe('done'));
    expect(calls).toHaveLength(1);
  });

  it('keeps at most 50 jobs, newest first', async () => {
    const r = runner();
    for (let i = 0; i < 55; i++) r.enqueue('b1', 'sync');
    await idle(r, 'b1');
    expect(r.jobs('b1')).toHaveLength(50);
  });

  it('survives an onChange that throws while running', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let thrown = false;
    const r = runner({
      onChange: (_id, jobs) => {
        if (!thrown && jobs[0]?.status === 'running') {
          thrown = true;
          throw new Error('window destroyed');
        }
      },
    });
    r.enqueue('b1', 'sync');
    r.enqueue('b1', 'lint');
    await idle(r, 'b1');
    expect(thrown).toBe(true);
    expect(r.jobs('b1').map((j) => j.status)).toEqual(['done', 'done']);
    expect(existsSync(path.join(dirs.b1, 'brain', 'lock'))).toBe(false);
    err.mockRestore();
  });

  it('fails a job when usedToday throws and still runs the next one', async () => {
    let boom = true;
    const r = runner({
      usedToday: () => {
        if (boom) {
          boom = false;
          throw new Error('ledger unavailable');
        }
        return 0;
      },
    });
    r.enqueue('b1', 'sync');
    r.enqueue('b1', 'lint');
    await idle(r, 'b1');
    const [lint, sync] = r.jobs('b1');
    expect(sync).toMatchObject({
      status: 'failed',
      error: 'ledger unavailable',
    });
    expect(lint.status).toBe('done');
    expect(calls.map((c) => c.input)).toEqual(['/lint']);
  });

  it('waits for what was used before a job starts', async () => {
    let used = 0;
    const r = runner({
      readUsed: async () => {
        await Promise.resolve();
        used = Number.MAX_SAFE_INTEGER;
      },
      usedToday: () => used,
    });
    r.enqueue('b1', 'sync');
    await vi.waitFor(() => expect(r.jobs('b1')[0].status).toBe('paused'));
    expect(calls).toHaveLength(0);
  });

  it('does not start jobs after stop', async () => {
    const r = runner();
    r.stop();
    r.enqueue('b1', 'sync');
    await new Promise((res) => setTimeout(res, 20));
    expect(calls).toHaveLength(0);
  });
});

describe('brainJobEnv', () => {
  it("adds the brain's pseudo task id and brain id to the telemetry env", () => {
    expect(brainJobEnv('b1', { OTEL: 'x' })).toEqual({
      OTEL: 'x',
      SHELLIE_TASK_ID: 'brain:b1',
      SHELLIE_BRAIN_ID: 'b1',
    });
  });
});

describe('retract and lessons jobs', () => {
  it('take a source, prompt the matching skill, and a lessons run records the capture', async () => {
    dirs = { b: await mk('b') };
    run = async () => ok('sess-1');
    const r = runner();
    expect(() => r.enqueue('b', 'retract')).toThrow(/needs a source/);
    expect(() => r.enqueue('b', 'lessons')).toThrow(/needs a source/);
    r.enqueue('b', 'retract', 'sources/gone.md');
    r.enqueue('b', 'lessons', 'sources/2026-11-04-task-session.md');
    await idle(r, 'b');
    expect(calls.map((c) => c.input)).toEqual([
      '/retract sources/gone.md',
      '/lessons sources/2026-11-04-task-session.md',
    ]);
    expect(commits.map(([, m]) => m)).toEqual([
      'Brain: retract sources/gone.md',
      'Brain: lessons sources/2026-11-04-task-session.md',
    ]);
    const { state } = await readState(dirs.b);
    expect(Object.keys(state?.captured ?? {})).toEqual([
      'sources/2026-11-04-task-session.md',
    ]);
    // No automatic lint after these, unlike a capture.
    expect(r.jobs('b').map((j) => j.kind)).toEqual(['lessons', 'retract']);
  });
});

describe('dropQueued', () => {
  it('forgets the queued jobs on a source, not a running one', async () => {
    dirs = { b: await mk('b') };
    // The first job waits until released; the ones after it finish at once.
    let release: () => void = () => undefined;
    let held = false;
    run = () => {
      if (held) return Promise.resolve(ok('s2'));
      held = true;
      return new Promise((resolve) => {
        release = () => resolve(ok('s'));
      });
    };
    const r = runner();
    r.enqueue('b', 'capture', 'sources/going.md');
    await vi.waitFor(() => expect(r.jobs('b')[0].status).toBe('running'));
    r.enqueue('b', 'capture', 'sources/going.md');
    r.enqueue('b', 'lessons', 'sources/going.md');
    r.enqueue('b', 'capture', 'sources/staying.md');
    expect(r.dropQueued('b', 'sources/going.md')).toBe(2);
    expect(r.jobs('b').map((j) => [j.kind, j.source, j.status])).toEqual([
      ['capture', 'sources/staying.md', 'queued'],
      ['capture', 'sources/going.md', 'running'],
    ]);
    expect(r.dropQueued('b', 'sources/none.md')).toBe(0);
    release();
    await idle(r, 'b');
  });
});

describe('dropQueued and paused jobs', () => {
  it('drops a job paused at the cap too', async () => {
    dirs = { b: await mk('b') };
    tokens = 1_000_000;
    const r = runner();
    r.enqueue('b', 'capture', 'sources/going.md');
    await vi.waitFor(() => expect(r.jobs('b')[0].status).toBe('paused'));
    expect(r.dropQueued('b', 'sources/going.md')).toBe(1);
    expect(r.jobs('b')).toEqual([]);
  });
});

describe('pictures jobs and the runner hooks', () => {
  it('runs a non-background job before queued background ones', async () => {
    dirs = { b: await mk('b') };
    let release: () => void = () => undefined;
    let held = false;
    run = () => {
      if (held) return Promise.resolve(ok('s2'));
      held = true;
      return new Promise((resolve) => {
        release = () => resolve(ok('s'));
      });
    };
    const r = runner();
    r.enqueue('b', 'sync');
    await vi.waitFor(() => expect(r.jobs('b')[0].status).toBe('running'));
    const bg = r.enqueue('b', 'pictures', 'sources/old.md', {
      background: true,
    });
    r.enqueue('b', 'pictures', 'sources/older.md', { background: true });
    const fg = r.enqueue('b', 'lint');
    expect([bg.background, fg.background]).toEqual([true, false]);
    release();
    await idle(r, 'b');
    expect(calls.map((c) => c.input)).toEqual([
      '/sync',
      '/lint',
      '/pictures sources/old.md',
      '/pictures sources/older.md',
    ]);
  });

  it('a pictures job queued by hand replaces a background one still queued for the same source', async () => {
    dirs = { b: await mk('b') };
    let release: () => void = () => undefined;
    let held = false;
    run = () => {
      if (held) return Promise.resolve(ok('s2'));
      held = true;
      return new Promise((resolve) => {
        release = () => resolve(ok('s'));
      });
    };
    const r = runner();
    r.enqueue('b', 'sync');
    await vi.waitFor(() => expect(r.jobs('b')[0].status).toBe('running'));
    r.enqueue('b', 'pictures', 'sources/old.md', { background: true });
    r.enqueue('b', 'pictures', 'sources/other.md', { background: true });
    const fg = r.enqueue('b', 'pictures', 'sources/old.md');
    expect(
      r
        .jobs('b')
        .filter((j) => j.kind === 'pictures')
        .map((j) => [j.source, j.background]),
    ).toEqual([
      ['sources/old.md', false],
      ['sources/other.md', true],
    ]);
    release();
    await idle(r, 'b');
    expect(calls.map((c) => c.input)).toEqual([
      '/sync',
      '/pictures sources/old.md',
      '/pictures sources/other.md',
    ]);
    expect(fg.status).toBe('done');
  });

  it('promptFor replaces the prompt', async () => {
    const seen: string[] = [];
    const r = runner({
      promptFor: async (job) => {
        seen.push(
          `${job.kind}:${existsSync(path.join(dirs[job.brainId], 'brain', 'lock'))}`,
        );
        return job.kind === 'pictures'
          ? `/pictures ${job.source} a.png b.png`
          : undefined;
      },
    });
    r.enqueue('b1', 'pictures', 'sources/a.md');
    r.enqueue('b1', 'sync');
    await idle(r, 'b1');
    expect(seen).toEqual(['pictures:true', 'sync:true']);
    expect(calls.map((c) => c.input)).toEqual([
      '/pictures sources/a.md a.png b.png',
      '/sync',
    ]);
  });

  it('a skip finishes the job with its text, without running claude', async () => {
    const r = runner({ promptFor: async () => ({ skip: 'Nothing here' }) });
    r.enqueue('b1', 'pictures', 'sources/a.md');
    await idle(r, 'b1');
    expect(calls.length).toBe(0);
    expect(commits).toHaveLength(0);
    expect(r.jobs('b1')[0]).toMatchObject({
      status: 'done',
      result: 'Nothing here',
    });
    expect(existsSync(path.join(dirs.b1, 'brain', 'lock'))).toBe(false);
  });

  it('fails the job when promptFor throws', async () => {
    const r = runner({
      promptFor: async () => {
        throw new Error('no statuses');
      },
    });
    r.enqueue('b1', 'pictures', 'sources/a.md');
    await idle(r, 'b1');
    expect(r.jobs('b1')[0]).toMatchObject({
      status: 'failed',
      error: 'no statuses',
      failedIn: 'start',
    });
    expect(calls).toHaveLength(0);
    expect(existsSync(path.join(dirs.b1, 'brain', 'lock'))).toBe(false);
  });

  it('afterJob sees each finished job once', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let n = 0;
    run = async () => {
      if (++n === 2) throw new Error('exit 1');
      return ok(`s${n}`);
    };
    const seen: string[] = [];
    const r = runner({
      afterJob: (job) => {
        seen.push(`${job.kind}:${job.status}`);
        throw new Error('listener broke');
      },
    });
    r.enqueue('b1', 'capture', 'sources/a.md');
    r.enqueue('b1', 'sync');
    await idle(r, 'b1');
    // capture ok, its auto lint fails, then sync ok.
    expect(seen).toEqual(['capture:done', 'lint:failed', 'sync:done']);
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });

  it('does not call afterJob for a job paused at the cap', async () => {
    tokens = 600_000;
    const seen: string[] = [];
    const r = runner({ afterJob: (job) => seen.push(job.status) });
    r.enqueue('b1', 'sync');
    await idle(r, 'b1');
    expect(r.jobs('b1')[0].status).toBe('paused');
    expect(seen).toEqual([]);
  });

  it('calls waited when the daily limit is reached, and not afterJob', async () => {
    tokens = 600_000;
    const waited: string[] = [];
    const ended: string[] = [];
    const r = runner({
      waited: (job) => waited.push(`${job.kind}:${job.status}`),
      afterJob: (job) => ended.push(job.status),
    });
    r.enqueue('b1', 'sync');
    await idle(r, 'b1');
    expect(waited).toEqual(['sync:paused']);
    expect(ended).toEqual([]);
    // Resumed while still over the budget: it waits again, and is told again.
    r.resume('b1');
    await idle(r, 'b1');
    expect(waited).toEqual(['sync:paused', 'sync:paused']);
    tokens = 0;
    r.resume('b1');
    await vi.waitFor(() => expect(ended).toEqual(['done']));
    expect(waited).toHaveLength(2);
  });

  it('a waited that throws does not break the queue', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    tokens = 600_000;
    const r = runner({
      waited: () => {
        throw new Error('listener broke');
      },
    });
    r.enqueue('b1', 'sync');
    await idle(r, 'b1');
    expect(r.jobs('b1')[0].status).toBe('paused');
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });

  it('does not call waited for a job held back for skills', async () => {
    const waited = vi.fn();
    const r = runner({ ready: () => false, waited });
    r.enqueue('b1', 'sync');
    expect(r.held('b1')).toBe(true);
    // Held during beforeJob too: the job goes back to the queue, not to the budget.
    let checks = 0;
    const r2 = runner({
      ready: () => ++checks < 2,
      waited,
    });
    r2.enqueue('b2', 'sync');
    await vi.waitFor(() => expect(r2.held('b2')).toBe(true));
    expect(r2.jobs('b2')[0].status).toBe('queued');
    expect(waited).not.toHaveBeenCalled();
  });

  it('a pictures job needs a source', async () => {
    const r = runner();
    expect(() => r.enqueue('b1', 'pictures')).toThrow(/needs a source/);
    r.enqueue('b1', 'pictures', 'sources/a.md');
    await idle(r, 'b1');
    expect(calls.map((c) => c.input)).toEqual(['/pictures sources/a.md']);
    expect(commits).toEqual([['b1', 'Brain: pictures sources/a.md']]);
    // No automatic lint after a pictures job, and it does not mark the source captured.
    expect(r.jobs('b1').map((j) => j.kind)).toEqual(['pictures']);
    expect((await readState(dirs.b1)).state?.captured).toEqual({});
  });
});

const oc = (text: string, id = 'ses_1') =>
  [
    { type: 'step_start', sessionID: id, part: { type: 'step-start' } },
    { type: 'text', sessionID: id, part: { type: 'text', text } },
    { type: 'step_finish', sessionID: id, part: { type: 'step-finish' } },
  ]
    .map((e) => JSON.stringify(e))
    .join('\n');
/** What an ordinary job on OpenCode is asked. */
const asked = (kind: string, argument: string) =>
  `${jobNote('opencode')}\n\n${opencodeAsk(kind, argument)}`;

describe('opencodeJobArgs', () => {
  it('runs headless with json events, a job title, and the model only when one is set', () => {
    expect(opencodeJobArgs('capture', 'opencode/big-pickle')).toEqual([
      'run',
      '--format',
      'json',
      '--agent',
      AGENT,
      '--title',
      'Shellie brain job: capture',
      '-m',
      'opencode/big-pickle',
    ]);
    expect(opencodeJobArgs('lint', null)).toEqual([
      'run',
      '--format',
      'json',
      '--agent',
      AGENT,
      '--title',
      'Shellie brain job: lint',
    ]);
    // A typed model that is not a plain provider/model never reaches the command line.
    expect(opencodeJobArgs('lint', 'a/b" & calc')).toEqual(
      opencodeJobArgs('lint', null),
    );
  });
});

describe('jobs on the brain agent', () => {
  it('gives Claude Code the text of the skill, then the argument', async () => {
    const at = path.join(dirs.b1, '.claude', 'skills', 'capture');
    await mkdir(at, { recursive: true });
    await writeFile(
      path.join(at, 'SKILL.md'),
      '---\nname: capture\n---\nRead the source.\n',
    );
    const r = runner();
    r.enqueue('b1', 'capture', 'sources/x.md');
    await idle(r, 'b1');
    expect(calls[0].input).toBe(
      `Follow the \`capture\` skill of this brain exactly. Base directory for this skill: ${at}\n\nRead the source.\n\nARGUMENTS: sources/x.md`,
    );
    expect(calls[1].input).toBe('/lint');
  });

  it('puts the argument where a skill asks for it', async () => {
    const at = path.join(dirs.b1, '.claude', 'skills', 'capture');
    await mkdir(at, { recursive: true });
    await writeFile(
      path.join(at, 'SKILL.md'),
      '---\nname: capture\n---\nRead $ARGUMENTS, then list $ARGUMENTS.\n',
    );
    const given = async (argument: string) =>
      (await claudeSkillInput(dirs.b1, `/capture${argument}`)).split('\n\n')[1];
    expect(await given(' a $& b')).toBe('Read a $& b, then list a $& b.');
    expect(await given(' $ARGUMENTS')).toBe(
      'Read $ARGUMENTS, then list $ARGUMENTS.',
    );
    expect(await given('')).toBe('Read , then list .');
    expect(await claudeSkillInput(dirs.b1, '/capture x')).not.toContain(
      'ARGUMENTS:',
    );
  });

  it('closes the files of the agents themselves, on both agents', async () => {
    const names = [
      '.opencode',
      '.claude',
      '.mcp.json',
      'opencode.json',
      'CLAUDE.md',
      'CLAUDE.local.md',
      'AGENTS.md',
      'AGENTS.override.md',
      'CONTEXT.md',
      '.gitattributes',
      '.gitignore',
    ];
    let settings = '';
    run = async (cmd) => {
      const at = cmd.args[cmd.args.indexOf('--settings') + 1];
      settings = await readFile(at, 'utf8');
      return ok('DONE');
    };
    const r = runner();
    r.enqueue('b1', 'sync');
    await idle(r, 'b1');
    const { deny } = JSON.parse(settings).permissions;
    for (const n of names)
      // `Edit` is the rule for every tool that changes a file.
      for (const at of [`**/${n}`, `**/${n}/**`])
        expect(deny).toContain(`Edit(${at})`);
    const { edit } = rulesIn(JSON.stringify(opencodeJobConfig(null)));
    // OpenCode looks at the case, where a disk may not.
    for (const p of [
      '.opencode/plugin/x.js',
      '.claude/x.md',
      '.mcp.json',
      'opencode.json',
      'opencode.jsonc',
      '.OpenCode/plugin/x.js',
      'a/.CLAUDE/x.md',
      'OpenCode.JSON',
      '.MCP.json',
      'CLAUDE.md',
      'wiki/CLAUDE.local.md',
      'wiki/a/AGENTS.md',
      'AGENTS.override.md',
      'reads/CONTEXT.md',
      'SCHEMA.md',
      'wiki/.gitattributes',
      '.gitignore',
    ])
      expect(decide({ edit }, 'edit', p), p).toBe('deny');
    // Each refused write puts all of them in the conversation.
    expect(Object.keys(edit).length).toBeLessThan(95);
    // A page about one stays a page.
    for (const p of [
      'wiki/opencode.md',
      'wiki/claude-code.md',
      'wiki/our-agents.md',
      'wiki/system-context.md',
      'wiki/SCHEMA.md',
    ])
      expect(decide({ edit }, 'edit', p), p).toBe('allow');
  });

  it('says that OpenCode does not have the chosen model', async () => {
    let list = 'lab/m1\n';
    run = async (cmd) => {
      if (cmd.args.includes('models')) return list;
      throw new ExitError(
        'exit 1',
        1,
        '{"type":"error","error":{"data":{"message":"Unexpected server error. Check server logs for details."}}}',
      );
    };
    const r = runner({
      agent: () => 'opencode',
      opencodeModel: () => 'lab/gone',
    });
    const job = r.enqueue('b1', 'sync');
    await idle(r, 'b1');
    expect(job.error).toContain('Model not found: lab/gone.');
    expect(job.reason).toBe('model-not-offered');
    // The model is there, or the list is not: what OpenCode said stands.
    for (list of ['lab/gone', '']) {
      const other = r.enqueue('b1', 'sync');
      await idle(r, 'b1');
      expect(other.error).toContain('Unexpected server error');
    }
  });

  it('a Claude brain runs as before and the job says claude', async () => {
    const r = runner();
    const job = r.enqueue('b1', 'capture', 'sources/x.md');
    expect(job.agent).toBe('claude');
    await idle(r, 'b1');
    expect(calls[0].cmd.command).toBe('claude');
    expect(calls[0].input).toBe('/capture sources/x.md');
    expect(calls[0].env).toEqual({ ...JOB_ENV, ...CLAUDE_UNATTENDED });
  });

  it('an OpenCode brain runs opencode with a plain message on stdin and its rules in the env', async () => {
    run = async () => oc('DONE');
    const r = runner({
      agent: () => 'opencode',
      opencodeModel: () => 'opencode/big-pickle',
      env: (id) => ({
        BRAIN: id,
        OPENCODE_CONFIG_CONTENT: '{"permission":{"edit":"allow"}}',
      }),
    });
    const job = r.enqueue('b1', 'capture', 'sources/x.md');
    expect(job.agent).toBe('opencode');
    await idle(r, 'b1');
    expect(calls).toHaveLength(2);
    expect(calls[0].cmd).toMatchObject({
      command: 'opencode',
      args: opencodeJobArgs('capture', 'opencode/big-pickle'),
    });
    expect(calls[0].input).toBe(asked('capture', 'sources/x.md'));
    // Shellie's guard holds it to the same rules (`opencodeWriteGuard.ts`).
    const { plugin, ...config } = JSON.parse(
      calls[0].cmd.env!.OPENCODE_CONFIG_CONTENT,
    ) as {
      plugin: string[];
      mcp: Record<string, { url: string; headers: { authorization: string } }>;
    };
    expect(plugin).toHaveLength(1);
    const { url, headers } = config.mcp[AGENT]!;
    expect(config).toEqual(
      opencodeJobConfig({
        url,
        token: headers.authorization.replace('Bearer ', ''),
      }),
    );
    // Its config holds the secret of the tools, so no variable of its own does.
    const { SHELLIE_TOOLS_TOKEN: _, ...rest } = JOB_ENV;
    expect(calls[0].env).toEqual({
      ...unattendedEnv(dirs.b1),
      ...rest,
      OPENCODE_CONFIG_CONTENT: expect.any(String),
    });
    // The auto lint takes no argument.
    expect(calls[1].cmd.args).toEqual(
      opencodeJobArgs('lint', 'opencode/big-pickle'),
    );
    expect(calls[1].input).toBe(asked('lint', ''));
    const capture = r.jobs('b1').find((j) => j.kind === 'capture');
    expect(capture).toMatchObject({
      status: 'done',
      result: 'DONE',
      sessionId: 'ses_1',
      agent: 'opencode',
    });
    expect(
      (await readState(dirs.b1)).state?.captured['sources/x.md']?.sessionId,
    ).toBe('ses_1');
  });

  it.each(BRAIN_JOB_KINDS)(
    'a %s job on OpenCode is a plain message, with its input as it is',
    async (kind) => {
      run = async () => oc('ok');
      const argument = `{"a": "one  two"}\n  three\\n é “four” \n${'long '.repeat(40_000)}`;
      const r = runner({
        agent: () => 'opencode',
        promptFor: async () => `/${kind} ${argument}`,
        rights: () => ({
          claudeTools: '',
          claudeFlags: [],
          opencodePermission: { edit: 'deny' },
        }),
      });
      r.enqueue('b1', kind, 'sources/a.md');
      await idle(r, 'b1');
      const { cmd, input } = calls[0];
      expect(cmd.args).toEqual(opencodeJobArgs(kind, null));
      expect(cmd.args).not.toContain('--command');
      const readOnly = ['relate', 'link', 'ways', 'steps'].includes(kind)
        ? '\nRead only: never write, edit or run anything.'
        : '';
      expect(input).toBe(
        `Load the \`${kind}\` skill and follow it exactly. The argument is: ${argument}${readOnly}`,
      );
    },
  );

  it('a background sync runs as /sync book, a normal one as /sync', async () => {
    run = async () => ok('s');
    const r = runner();
    r.enqueue('b1', 'sync');
    await idle(r, 'b1');
    r.enqueue('b1', 'sync', null, { background: true });
    await idle(r, 'b1');
    expect(calls.map((c) => c.input)).toEqual(['/sync', '/sync book']);
    expect(commits.at(-1)?.[1]).toBe('Brain: sync');
  });

  it('tells the steps of a running job as its agent streams them, and takes the result from the stream', async () => {
    const said: { jobId: string; labels: string[] }[] = [];
    run = (async (
      _cmd: unknown,
      o: { onLine?: (l: string) => void; cwd: string },
    ) => {
      const call = (name: string, input: object) =>
        JSON.stringify({
          type: 'assistant',
          message: { content: [{ type: 'tool_use', name, input }] },
        });
      const lines = [
        call('Read', { file_path: `${o.cwd}/sources/wiki/Setup.md` }),
        call('Edit', { file_path: `${o.cwd}/wiki/setup.md` }),
        ok('s9'),
      ];
      for (const l of lines) o.onLine?.(l);
      // The collected output may be cut short on a long run: the result line seen in the stream counts.
      return lines.slice(0, 2).join('\n');
    }) as never;
    const r = runner({
      progress: (_b, jobId, p) =>
        said.push({ jobId, labels: p.steps.map((x) => x.label) }),
    });
    const job = r.enqueue('b1', 'sync');
    await idle(r, 'b1');
    expect(r.jobs('b1')[0]).toMatchObject({ status: 'done', sessionId: 's9' });
    expect(said[0]).toEqual({
      jobId: job.id,
      labels: ['Read sources/wiki/Setup.md'],
    });
  });

  it('a write job keeps its target, runs on the prompt it is handed, gets twice the time, and its commit gets the job', async () => {
    const timeouts: (number | undefined)[] = [];
    run = (async (_cmd: unknown, o: { timeoutMs?: number }) => {
      timeouts.push(o.timeoutMs);
      return ok('s');
    }) as never;
    const committed: (string | undefined)[] = [];
    const r = runner({
      timeoutMs: undefined,
      promptFor: async (j) =>
        j.kind === 'write' ? `/write ${j.target}` : undefined,
      commit: async (_id, message, j) => {
        committed.push(`${message} <- ${j.target}`);
      },
    });
    const job = r.enqueue('b1', 'write', 'ignored.md', {
      target: 'chapter:Orders',
    });
    expect(job).toMatchObject({ source: null, target: 'chapter:Orders' });
    r.enqueue('b1', 'sync');
    await idle(r, 'b1');
    expect(calls.map((c) => c.input)).toEqual([
      '/write chapter:Orders',
      '/sync',
    ]);
    // A sync gets an hour: the first over a whole wiki runs long.
    expect(timeouts).toEqual([1_200_000, 3_600_000]);
    expect(committed).toEqual([
      'Brain: write chapter:Orders <- chapter:Orders',
      'Brain: sync <- undefined',
    ]);
  });

  it('a settle job names its conflict id in its commit', async () => {
    const committed: string[] = [];
    const r = runner({
      promptFor: async () => '/settle c1',
      commit: async (_id, message) => {
        committed.push(message);
      },
    });
    r.enqueue('b1', 'settle', null, { conflict: 'c1' });
    await idle(r, 'b1');
    expect(committed).toEqual(['Brain: settle c1']);
  });

  it('an OpenCode write job gets its prompt without the command as its arguments', async () => {
    run = async () => oc('ok');
    const r = runner({
      agent: () => 'opencode',
      promptFor: async () => '/write chapter Orders',
    });
    r.enqueue('b1', 'write', null, { target: 'chapter:Orders' });
    await idle(r, 'b1');
    expect(calls.map((c) => c.input)).toEqual([
      asked('write', 'chapter Orders'),
    ]);
    expect(calls[0].cmd.args).toEqual(opencodeJobArgs('write', null));
  });

  it('an OpenCode background sync gets book as its arguments, a normal one none', async () => {
    run = async () => oc('ok');
    const r = runner({ agent: () => 'opencode' });
    r.enqueue('b1', 'sync');
    await idle(r, 'b1');
    r.enqueue('b1', 'sync', null, { background: true });
    await idle(r, 'b1');
    expect(calls.map((c) => c.input)).toEqual([
      asked('sync', ''),
      asked('sync', 'book'),
    ]);
  });

  it('a sync queued by hand leaves a background book job waiting, and goes first', async () => {
    let release: () => void = () => undefined;
    run = () => new Promise<string>((res) => (release = () => res(ok('s'))));
    const r = runner();
    r.enqueue('b1', 'lint');
    const book = r.enqueue('b1', 'sync', null, { background: true });
    const hand = r.enqueue('b1', 'sync');
    expect(r.jobs('b1')).toContain(book);
    expect(r.jobs('b1')).toContain(hand);
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    release();
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    release();
    await vi.waitFor(() => expect(calls).toHaveLength(3));
    release();
    await idle(r, 'b1');
    expect(calls.map((c) => c.input)).toEqual(['/lint', '/sync', '/sync book']);
  });

  it('a pictures job on OpenCode gets exactly the argument after /pictures', async () => {
    run = async () => oc('ok');
    const arg = 'sources/a b.md ["sources/a b-assets/x \\"1\\".png"]';
    const r = runner({
      agent: () => 'opencode',
      promptFor: async (j) =>
        j.kind === 'pictures' ? `/pictures ${arg}` : undefined,
    });
    r.enqueue('b1', 'pictures', 'sources/a b.md');
    await idle(r, 'b1');
    expect(calls).toHaveLength(1);
    expect(calls[0].cmd.args).toEqual(opencodeJobArgs('pictures', null));
    expect(calls[0].input).toBe(asked('pictures', arg));
  });

  it('holds the queue of an OpenCode brain on old skills: no run, no timer, no failure, until release', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let ready = false;
    const finished: string[] = [];
    const retries = vi.fn();
    run = async () => oc('DONE');
    const r = runner({
      agent: () => 'opencode',
      ready: () => ready,
      afterJob: (j) => finished.push(j.status),
      onLockRetry: retries,
    });
    const job = r.enqueue('b1', 'capture', 'sources/x.md');
    r.enqueue('b1', 'sync');
    expect(r.held('b1')).toBe(true);
    expect(r.held('b2')).toBe(false);
    expect(r.running('b1')).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    // Releasing while the skills are still old keeps holding.
    r.release('b1');
    expect(r.held('b1')).toBe(true);
    expect(calls).toHaveLength(0);
    expect(job.status).toBe('queued');
    expect(finished).toEqual([]);
    expect(retries).not.toHaveBeenCalled();
    vi.useRealTimers();
    ready = true;
    r.release('b1');
    expect(r.held('b1')).toBe(false);
    await idle(r, 'b1');
    expect(calls.map((c) => c.cmd.args.at(-1))).toEqual(
      ['capture', 'lint', 'sync'].map((k) => `Shellie brain job: ${k}`),
    );
    expect(finished).toEqual(['done', 'done', 'done']);
    // A release with nothing held runs nothing.
    r.release('b1');
    await new Promise((res) => setTimeout(res, 20));
    expect(calls).toHaveLength(3);
  });

  it('stops holding once dropQueued removes every held job, and when the brain becomes ready', async () => {
    let ready = false;
    const changes: boolean[] = [];
    const r = runner({
      agent: () => 'opencode',
      ready: () => ready,
      onChange: (id) => changes.push(r.held(id)),
    });
    r.enqueue('b1', 'capture', 'sources/x.md');
    r.enqueue('b1', 'capture', 'sources/y.md');
    expect(r.held('b1')).toBe(true);
    r.dropQueued('b1', 'sources/x.md');
    // One held job is left: still held.
    expect(r.held('b1')).toBe(true);
    r.dropQueued('b1', 'sources/y.md');
    expect(r.held('b1')).toBe(false);
    // The change sent with the drop already says not held.
    expect(changes.at(-1)).toBe(false);
    // Held again, then ready on the next pump (an enqueue), without a release.
    r.enqueue('b1', 'sync');
    expect(r.held('b1')).toBe(true);
    ready = true;
    r.enqueue('b1', 'lint');
    expect(r.held('b1')).toBe(false);
    await idle(r, 'b1');
    expect(calls).toHaveLength(2);
  });

  it('a held job runs on the agent the brain has when it starts', async () => {
    let agent: 'claude' | 'opencode' = 'opencode';
    const r = runner({
      agent: () => agent,
      ready: () => agent === 'claude',
    });
    const job = r.enqueue('b1', 'sync');
    expect(r.held('b1')).toBe(true);
    agent = 'claude';
    r.release('b1');
    await idle(r, 'b1');
    expect(calls).toHaveLength(1);
    expect(calls[0].input).toBe('/sync');
    expect(job.agent).toBe('claude');
  });

  it('a missing opencode fails the job once, naming OpenCode, and the queue moves on', async () => {
    let n = 0;
    run = async () => {
      if (++n === 1)
        throw Object.assign(new Error('spawn opencode ENOENT'), {
          code: 'ENOENT',
        });
      if (n === 2)
        throw new ExitError('Claude Code (claude) was not found', 127, '');
      return oc('ok');
    };
    const r = runner({ agent: () => 'opencode' });
    r.enqueue('b1', 'capture', 'sources/a.md');
    r.enqueue('b1', 'capture', 'sources/b.md');
    r.enqueue('b1', 'sync');
    await idle(r, 'b1');
    expect(calls).toHaveLength(3);
    const byKind = r.jobs('b1').reverse();
    expect(byKind.map((j) => [j.kind, j.status])).toEqual([
      ['capture', 'failed'],
      ['capture', 'failed'],
      ['sync', 'done'],
    ]);
    expect(byKind[0].error).toBe('OpenCode (opencode) was not found');
    expect(byKind[1].error).toBe('OpenCode (opencode) was not found');
  });

  it("a failed opencode run carries the error event's message", async () => {
    const event = JSON.stringify({
      type: 'error',
      sessionID: 'ses_e',
      error: {
        name: 'UnknownError',
        data: { message: 'Model not found: nope/nope.' },
      },
    });
    let n = 0;
    run = async () => {
      if (++n === 1) throw new ExitError('exited with code 1', 1, event);
      throw new ExitError('boom on stderr', 1, '');
    };
    const r = runner({ agent: () => 'opencode' });
    r.enqueue('b1', 'sync');
    r.enqueue('b1', 'lint');
    await idle(r, 'b1');
    const [lint, sync] = r.jobs('b1');
    expect(sync.error).toBe('OpenCode stopped (Model not found: nope/nope.)');
    expect(lint.error).toBe('OpenCode stopped (boom on stderr)');
    expect(calls).toHaveLength(2);
  });

  it('a failed claude run keeps its message', async () => {
    run = async () => {
      throw new ExitError('boom', 1, 'out');
    };
    const r = runner();
    r.enqueue('b1', 'sync');
    await idle(r, 'b1');
    expect(r.jobs('b1')[0].error).toBe('boom');
  });
});

describe('a failed job’s reason', () => {
  /** Claude Code 2.1.352 not signed in (2026-12-21): exit code 1, nothing on stderr, this result line last. */
  const notLoggedIn = JSON.stringify({
    type: 'result',
    subtype: 'success',
    is_error: true,
    result: 'Not logged in · Please run /login',
    session_id: 's-x',
  });

  it('Claude Code not signed in: the reason, and the result line as the raw error for Activity', async () => {
    run = (async (_cmd, o: { onLine?: (l: string) => void }) => {
      o.onLine?.(notLoggedIn);
      throw new ExitError('exited with code 1', 1, `${notLoggedIn}\n`);
    }) as typeof run;
    const r = runner();
    r.enqueue('b1', 'sync');
    await idle(r, 'b1');
    const [job] = r.jobs('b1');
    expect(job).toMatchObject({
      status: 'failed',
      failedIn: 'agent',
      reason: 'not-signed-in',
      error: 'Claude Code stopped (success): Not logged in · Please run /login',
    });
  });

  it('an OpenCode program that is missing, a run out of time, and any other failure', async () => {
    let n = 0;
    run = async () => {
      n++;
      if (n === 1)
        throw Object.assign(new Error('spawn opencode ENOENT'), {
          code: 'ENOENT',
          syscall: 'spawn opencode',
        });
      if (n === 2) throw new Error('timed out after 600 s');
      throw new ExitError('boom', 1, '');
    };
    const r = runner({ agent: () => 'opencode' });
    r.enqueue('b1', 'sync');
    r.enqueue('b1', 'lint');
    r.enqueue('b1', 'tidy');
    await idle(r, 'b1');
    expect(r.jobs('b1').map((j) => j.reason)).toEqual([
      'other',
      'timed-out',
      'not-installed',
    ]);
  });

  it('a failure before the agent ran, or of its output, is other', async () => {
    const r = runner({
      beforeJob: async () => {
        throw new Error('Not logged in');
      },
    });
    r.enqueue('b1', 'sync');
    await idle(r, 'b1');
    expect(r.jobs('b1')[0]).toMatchObject({
      failedIn: 'start',
      reason: 'other',
    });
    const out = runner({
      commit: async () => {
        throw new Error('usage limit reached in a page');
      },
    });
    out.enqueue('b2', 'sync');
    await idle(out, 'b2');
    expect(out.jobs('b2')[0]).toMatchObject({
      failedIn: 'output',
      reason: 'other',
    });
  });

  it('a done or stopped job has no reason', async () => {
    const r = runner();
    r.enqueue('b1', 'sync');
    await idle(r, 'b1');
    expect(r.jobs('b1')[0].reason).toBeUndefined();
  });
});

describe('a job’s own rights', () => {
  const rights = (over: Partial<JobRights> = {}): JobRights => ({
    claudeTools: 'Read,Glob,Grep',
    claudeFlags: ['--add-dir', '/work/api'],
    opencodePermission: { edit: 'deny' },
    ...over,
  });

  it('runs on the model of its kind of work, or the one asked for, and says which', async () => {
    const r = runner({
      model: (_id, work) => (work === 'connections' ? 'haiku' : 'opus'),
      rights: () => rights(),
    });
    const lastModel = () => {
      const { args } = calls.at(-1)!.cmd;
      return args[args.indexOf('--model') + 1];
    };
    const link = r.enqueue('b1', 'link');
    await idle(r, 'b1');
    expect([lastModel(), link.ranOn]).toEqual(['haiku', 'haiku']);
    const capture = r.enqueue('b1', 'capture', 'sources/a.md');
    await idle(r, 'b1');
    expect([lastModel(), capture.ranOn]).toEqual(['opus', 'opus']);
    const asked = r.enqueue('b1', 'sync', null, { model: 'sonnet' });
    await idle(r, 'b1');
    expect([lastModel(), asked.ranOn]).toEqual(['sonnet', 'sonnet']);
  });

  it('gives no tools at all as one argument, `--tools=`, never the default set', async () => {
    const r = runner({ rights: () => rights({ claudeTools: '' }) });
    r.enqueue('b1', 'sync');
    await idle(r, 'b1');
    const args = calls[0].cmd.args;
    expect(args).toContain('--tools=');
    expect(args).not.toContain('--tools');
    expect(args).not.toContain('');
  });

  it('OpenCode keeps the brain’s own OpenCode model', async () => {
    run = async () => oc('DONE');
    const r = runner({
      agent: () => 'opencode',
      opencodeModel: () => 'opencode/big-pickle',
      rights: () => rights(),
    });
    r.enqueue('b1', 'sync');
    await idle(r, 'b1');
    expect(calls[0].cmd.args).toEqual(
      opencodeJobArgs('sync', 'opencode/big-pickle'),
    );
    expect(r.jobs('b1')[0].model).toBeNull();
  });

  it('hands Claude Code its settings in a file of its own, gone after the run', async () => {
    const settings = { permissions: { deny: ['Read(//work/api/**/.env)'] } };
    let file = '';
    let seen: unknown = null;
    run = async (cmd) => {
      file = cmd.args[cmd.args.indexOf('--settings') + 1];
      seen = JSON.parse(await readFile(file, 'utf8'));
      return ok('s1');
    };
    const r = runner({ rights: () => rights({ claudeSettings: settings }) });
    r.enqueue('b1', 'sync');
    await idle(r, 'b1');
    // And no skill of any job runs something as it is loaded.
    expect(seen).toEqual({
      ...(await claudeJobSettings(dirs.b1, settings)),
      env: CLAUDE_UNATTENDED,
    });
    expect((seen as typeof settings).permissions.deny).toEqual(
      expect.arrayContaining(settings.permissions.deny),
    );
    expect(path.dirname(path.dirname(file))).toBe(path.resolve(tmpdir()));
    expect(existsSync(path.dirname(file))).toBe(false);
  });

  it('removes settings folders an earlier run left that are older than a day, and no other', async () => {
    const base = await mkdtemp(path.join(tmpdir(), 'brain-jobs-sweep-'));
    try {
      for (const n of ['shellie-job-old', 'shellie-job-new', 'other-old'])
        await mkdir(path.join(base, n));
      const old = new Date(Date.now() - 2 * 86_400_000);
      await utimes(path.join(base, 'shellie-job-old'), old, old);
      await utimes(path.join(base, 'other-old'), old, old);
      await sweepSettingsFolders(base);
      expect(existsSync(path.join(base, 'shellie-job-old'))).toBe(false);
      expect(existsSync(path.join(base, 'shellie-job-new'))).toBe(true);
      expect(existsSync(path.join(base, 'other-old'))).toBe(true);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  it('removes the settings file after a failed run too', async () => {
    let file = '';
    run = async (cmd) => {
      file = cmd.args[cmd.args.indexOf('--settings') + 1];
      throw new ExitError('boom', 1, '');
    };
    const r = runner({
      rights: () => rights({ claudeSettings: { permissions: { deny: [] } } }),
    });
    r.enqueue('b1', 'sync');
    await idle(r, 'b1');
    expect(file).not.toBe('');
    expect(existsSync(path.dirname(file))).toBe(false);
  });
});

describe('a model of its own', () => {
  it("runs a capture on the model it was queued with, and the lint after it on the brain's", async () => {
    const r = runner();
    r.enqueue('b1', 'capture', 'sources/a.md', { model: 'opus' });
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    await idle(r, 'b1');
    expect(calls[0].cmd.args).toContain('opus');
    expect(calls[0].cmd.args).not.toContain('sonnet');
    expect(calls[1].cmd.args).toContain('sonnet');
    const jobs = r.jobs('b1');
    expect(jobs.find((j) => j.kind === 'capture')?.model).toBe('opus');
    expect(jobs.find((j) => j.kind === 'lint')?.model).toBeNull();
  });

  it('drops a model meant for the other agent', async () => {
    const claude = runner();
    claude.enqueue('b1', 'capture', 'sources/a.md', { model: 'openai/gpt-5' });
    await idle(claude, 'b1');
    expect(calls[0].cmd.args).toContain('sonnet');
    calls = [];
    run = async () => oc('DONE');
    const open = runner({
      agent: () => 'opencode',
      opencodeModel: () => 'opencode/big-pickle',
    });
    open.enqueue('b2', 'capture', 'sources/a.md', { model: 'opus' });
    await idle(open, 'b2');
    expect(calls[0].cmd.args).toEqual(
      opencodeJobArgs('capture', 'opencode/big-pickle'),
    );
    calls = [];
    open.enqueue('b2', 'capture', 'sources/b.md', {
      model: 'anthropic/claude-opus',
    });
    await idle(open, 'b2');
    expect(calls[0].cmd.args).toEqual(
      opencodeJobArgs('capture', 'anthropic/claude-opus'),
    );
  });

  it('puts a job queued at the front before older queued ones, with its replays', async () => {
    dirs = { b: await mk('b') };
    let release: () => void = () => undefined;
    let held = false;
    run = () => {
      if (held) return Promise.resolve(ok('s2'));
      held = true;
      return new Promise((resolve) => {
        release = () => resolve(ok('s'));
      });
    };
    const r = runner();
    r.enqueue('b', 'sync');
    await vi.waitFor(() => expect(r.jobs('b')[0].status).toBe('running'));
    const older = r.enqueue('b', 'digest');
    const again = r.enqueue('b', 'write', null, {
      front: true,
      target: 'reads/x.md',
      replays: 1,
    });
    expect([older.replays, again.replays]).toEqual([0, 1]);
    release();
    await idle(r, 'b');
    expect(calls.map((c) => c.input)).toEqual(['/sync', '/write', '/digest']);
  });

  it('fails a finished job with a message', async () => {
    const changes: string[] = [];
    const ended: string[] = [];
    const r = runner({
      onChange: (_id, jobs) => changes.push(jobs[0]?.status ?? ''),
      afterJob: (j) => ended.push(j.status),
    });
    const job = r.enqueue('b1', 'sync');
    await idle(r, 'b1');
    expect(r.fail('b1', job.id, 'Ran again')).toBe(true);
    const rec = r.jobs('b1').find((j) => j.id === job.id);
    expect(rec).toMatchObject({ status: 'failed', error: 'Ran again' });
    expect(changes.at(-1)).toBe('failed');
    expect(ended).toEqual(['done']);
    expect(r.fail('b1', 'gone', 'x')).toBe(false);
  });

  it('tells failedAfter once when a finished job is turned to failed', async () => {
    const later: string[] = [];
    const r = runner({ failedAfter: (j) => later.push(`${j.id}:${j.status}`) });
    const job = r.enqueue('b1', 'sync');
    await idle(r, 'b1');
    expect(later).toEqual([]);
    expect(r.fail('b1', job.id, 'Ran again')).toBe(true);
    expect(later).toEqual([`${job.id}:failed`]);
    expect(r.fail('b1', 'gone', 'x')).toBe(false);
    expect(later).toHaveLength(1);
  });

  it('a failedAfter that throws does not break fail', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const r = runner({
      failedAfter: () => {
        throw new Error('listener broke');
      },
    });
    const job = r.enqueue('b1', 'sync');
    await idle(r, 'b1');
    expect(r.fail('b1', job.id, 'Ran again')).toBe(true);
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });

  it('keeps why a job was queued', async () => {
    const r = runner();
    const refresh = r.enqueue('b1', 'sync', null, { cause: 'refresh' });
    const plain = r.enqueue('b1', 'sync');
    expect(refresh.cause).toBe('refresh');
    expect(plain.cause).toBeUndefined();
    await idle(r, 'b1');
    // The prompt does not change.
    expect(calls.map((c) => c.input)).toEqual(['/sync', '/sync']);
  });

  it('a job is by hand only when queued so, whatever its lane', async () => {
    const r = runner();
    // The scheduler's digest: queued without the flag, not by hand.
    const digest = r.enqueue('b1', 'digest');
    // Run now's book job: a person's action in the background lane.
    const book = r.enqueue('b1', 'sync', null, {
      background: true,
      byHand: true,
    });
    expect(digest.byHand).toBeUndefined();
    expect(book.byHand).toBe(true);
    expect(book.background).toBe(true);
    await idle(r, 'b1');
  });

  it('markByHand marks a waiting or running job by hand, never one that ended', async () => {
    const r = runner();
    const first = r.enqueue('b1', 'digest');
    const waiting = r.enqueue('b1', 'tidy');
    expect(r.markByHand('b1', waiting.id)).toBe(true);
    expect(waiting.byHand).toBe(true);
    await idle(r, 'b1');
    expect(first.status).toBe('done');
    expect(r.markByHand('b1', first.id)).toBe(false);
    expect(first.byHand).toBeUndefined();
    expect(r.markByHand('b1', 'nope')).toBe(false);
  });
});

describe('stopJob', () => {
  it('takes a waiting job out of the queue as stopped; it never runs', async () => {
    dirs = { b: await mk('b') };
    let release: () => void = () => undefined;
    let first = true;
    run = () => {
      if (!first) return Promise.resolve(ok('s2'));
      first = false;
      return new Promise((resolve) => {
        release = () => resolve(ok('s'));
      });
    };
    const r = runner();
    r.enqueue('b', 'capture', 'sources/a.md');
    await vi.waitFor(() => expect(r.jobs('b')[0].status).toBe('running'));
    const waiting = r.enqueue('b', 'capture', 'sources/b.md');
    expect(r.stopJob('b', waiting.id)).toBe(true);
    expect(r.jobs('b').find((j) => j.id === waiting.id)).toMatchObject({
      status: 'stopped',
      endedAt: expect.any(String),
    });
    release();
    await idle(r, 'b');
    expect(
      calls.map((c) => c.input).some((i) => i.includes('sources/b.md')),
    ).toBe(false);
    // Stopped already, or done: nothing more to stop.
    expect(r.stopJob('b', waiting.id)).toBe(false);
    expect(r.stopJob('b', 'no such job')).toBe(false);
  });

  it('a tidy that fails leaves nothing behind: its folder is put back; a failed capture keeps its work', async () => {
    dirs = { b: await mk('b') };
    const discarded: string[] = [];
    run = () => Promise.reject(new Error('timed out'));
    const r = runner({
      discard: async (id) => {
        discarded.push(id);
      },
      unattended: (j) => j.kind === 'tidy',
      promptFor: async (j) => (j.kind === 'tidy' ? '/tidy []' : undefined),
    });
    r.enqueue('b', 'capture', 'sources/a.md');
    await idle(r, 'b');
    expect(discarded).toEqual([]);
    const tidy = r.enqueue('b', 'tidy', null);
    await idle(r, 'b');
    expect(r.jobs('b').find((j) => j.id === tidy.id)?.status).toBe('failed');
    expect(discarded).toEqual(['b']);
  });

  it('a failed job is put back only when unattended says so', async () => {
    dirs = { b: await mk('b') };
    const discarded: string[] = [];
    run = () => Promise.reject(new Error('timed out'));
    const r = runner({
      discard: async (id) => {
        discarded.push(id);
      },
    });
    const tidy = r.enqueue('b', 'tidy', null);
    await idle(r, 'b');
    expect(r.jobs('b').find((j) => j.id === tidy.id)?.status).toBe('failed');
    expect(discarded).toEqual([]);
  });

  it('runs an ontology job with its mode and input, under its own commit subject', async () => {
    const r = runner();
    r.enqueue('b1', 'ontology', null, { background: true, target: 'propose' });
    const apply = r.enqueue('b1', 'ontology', null, {
      background: true,
      target: 'apply',
      input: '["wiki/a.md","wiki/b c.md"]',
    });
    expect(apply).toMatchObject({
      target: 'apply',
      input: '["wiki/a.md","wiki/b c.md"]',
      source: null,
    });
    await idle(r, 'b1');
    expect(calls.map((c) => c.input)).toEqual([
      '/ontology propose',
      '/ontology apply ["wiki/a.md","wiki/b c.md"]',
    ]);
    expect(commits.map((c) => c[1])).toEqual([
      'Brain: ontology proposal',
      'Brain: ontology apply (2 pages)',
    ]);
  });

  it('an ontology job on OpenCode gets its mode and input as the skill’s argument', async () => {
    const r = runner({ agent: () => 'opencode' });
    run = async () =>
      JSON.stringify({
        type: 'text',
        sessionID: 's1',
        part: { type: 'text', text: 'done' },
      });
    r.enqueue('b1', 'ontology', null, {
      target: 'apply',
      input: '["wiki/a.md"]',
    });
    await idle(r, 'b1');
    expect(calls[0].cmd.args).toEqual(
      expect.arrayContaining(['Shellie brain job: ontology']),
    );
    expect(calls[0].input).toBe(asked('ontology', 'apply ["wiki/a.md"]'));
  });

  it('an ontology job that fails after its agent started is put back, as a tidy is', async () => {
    dirs = { b: await mk('b') };
    const discarded: string[] = [];
    const r = runner({
      discard: async (id) => {
        discarded.push(id);
      },
      unattended: (j) => j.kind === 'ontology',
      commit: () =>
        Promise.reject(
          new Error(
            'The ontology run changed the text of wiki/a.md; nothing was kept.',
          ),
        ),
    });
    const j = r.enqueue('b', 'ontology', null, { target: 'propose' });
    await idle(r, 'b');
    expect(r.jobs('b').find((x) => x.id === j.id)).toMatchObject({
      status: 'failed',
      error:
        'The ontology run changed the text of wiki/a.md; nothing was kept.',
    });
    expect(discarded).toEqual(['b']);
  });

  it('a tidy that fails before its agent started puts nothing back: a hand edit not yet committed stays', async () => {
    dirs = { b: await mk('b') };
    const discarded: string[] = [];
    const r = runner({
      discard: async (id) => {
        discarded.push(id);
      },
      unattended: (j) => j.kind === 'tidy',
      beforeJob: () => Promise.reject(new Error('no network')),
    });
    const tidy = r.enqueue('b', 'tidy', null);
    await idle(r, 'b');
    expect(r.jobs('b').find((j) => j.id === tidy.id)?.status).toBe('failed');
    expect(discarded).toEqual([]);
  });

  it('stops a running job: its run ends, nothing is committed, its folder is put back, the next job runs', async () => {
    dirs = { b: await mk('b') };
    const discarded: string[] = [];
    let n = 0;
    run = (_cmd, o) => {
      n++;
      if (n > 1) return Promise.resolve(ok('s2'));
      return new Promise((_resolve, reject) => {
        (o as { signal?: AbortSignal }).signal?.addEventListener('abort', () =>
          reject(new Error('stopped')),
        );
      });
    };
    const r = runner({
      discard: async (id) => {
        discarded.push(id);
      },
    });
    const job = r.enqueue('b', 'capture', 'sources/a.md');
    await vi.waitFor(() => expect(r.jobs('b')[0].status).toBe('running'));
    const next = r.enqueue('b', 'capture', 'sources/b.md');
    expect(r.stopJob('b', job.id)).toBe(true);
    await idle(r, 'b');
    const stopped = r.jobs('b').find((j) => j.id === job.id);
    expect(stopped).toMatchObject({ status: 'stopped', error: null });
    expect(discarded).toEqual(['b']);
    expect(commits.map((c) => c[1]).some((m) => m.includes('a.md'))).toBe(
      false,
    );
    // No lint after a stopped capture; the next one ran.
    expect(r.jobs('b').find((j) => j.id === next.id)?.status).toBe('done');
  });

  describe('as the app quits', () => {
    /** Runs until it is stopped. */
    const untilStopped: typeof run = (_cmd, o) =>
      new Promise((_resolve, reject) => {
        (o as { signal?: AbortSignal }).signal?.addEventListener('abort', () =>
          reject(new Error('stopped')),
        );
      });
    /** A runner that says what it did, in order. */
    const told = (over: Partial<BrainJobDeps> = {}) => {
      const said: string[] = [];
      const say = (what: string) => async () => void said.push(what);
      const r = runner({
        began: say('began'),
        ended: say('ended'),
        leftBehind: say('left behind'),
        discard: say('put back'),
        afterJob: (j) => void said.push(`told ${j.status}`),
        ...over,
      });
      return { r, said };
    };

    it('ends the running job and puts its work back; nothing else starts', async () => {
      run = untilStopped;
      const { r, said } = told();
      r.enqueue('b1', 'capture', 'sources/a.md');
      await vi.waitFor(() => expect(calls).toHaveLength(1));
      r.enqueue('b1', 'sync');
      await r.quit();
      expect(said).toEqual(['began', 'put back', 'ended']);
      expect(commits).toEqual([]);
      expect(calls).toHaveLength(1);
      expect(await acquireLock(dirs.b1)).toBe(true);
    });

    it('keeps a job whose result is being kept', async () => {
      let keep!: () => void;
      const { r, said } = told({
        commit: () => new Promise<void>((done) => (keep = done)),
      });
      r.enqueue('b1', 'sync', null);
      await vi.waitFor(() => expect(keep).toBeTypeOf('function'));
      const quit = r.quit();
      keep();
      await quit;
      expect(said).toEqual(['began', 'ended', 'told done']);
    });

    it('has nothing to wait for when nothing runs', () => {
      expect(told().r.quit()).toBeNull();
    });

    it('says so of a job whose work could not be put back', async () => {
      run = untilStopped;
      const { r, said } = told({
        discard: () => Promise.reject(new Error('index.lock')),
      });
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      r.enqueue('b1', 'capture', 'sources/a.md');
      await vi.waitFor(() => expect(calls).toHaveLength(1));
      await r.quit();
      expect(said).toEqual(['began', 'left behind']);
    });
  });

  it('stops a job that is about to start, before its lock is taken: it never runs', async () => {
    dirs = { b: await mk('b') };
    const r = runner();
    const job = r.enqueue('b', 'capture', 'sources/a.md');
    expect(r.stopJob('b', job.id)).toBe(true);
    await idle(r, 'b');
    expect(r.jobs('b').find((j) => j.id === job.id)?.status).toBe('stopped');
    expect(calls).toEqual([]);
  });

  it('cannot stop a job whose result is being kept: it ends done', async () => {
    dirs = { b: await mk('b') };
    let stopAnswer: boolean | null = null;
    let r: BrainJobRunner;
    const id: { job: string } = { job: '' };
    r = runner({
      commit: async (brainId, message) => {
        stopAnswer = r.stopJob(brainId, id.job);
        commits.push([brainId, message]);
      },
    });
    id.job = r.enqueue('b', 'lint').id;
    await idle(r, 'b');
    expect(stopAnswer).toBe(false);
    expect(r.jobs('b').find((j) => j.id === id.job)?.status).toBe('done');
  });

  it('stops a job held back during beforeJob for good: it does not come back', async () => {
    dirs = { b: await mk('b') };
    let ready = true;
    let r: BrainJobRunner;
    const id: { job: string } = { job: '' };
    r = runner({
      ready: () => ready,
      beforeJob: async (brainId) => {
        r.stopJob(brainId, id.job);
        ready = false;
      },
    });
    id.job = r.enqueue('b', 'lint').id;
    await idle(r, 'b');
    expect(r.jobs('b').find((j) => j.id === id.job)?.status).toBe('stopped');
    ready = true;
    r.release('b');
    await idle(r, 'b');
    expect(calls).toEqual([]);
  });

  it('lets the queue go on when the last job paused at the cap is stopped', async () => {
    dirs = { b: await mk('b') };
    tokens = 600_000;
    const r = runner();
    const paused = r.enqueue('b', 'lint');
    await vi.waitFor(() => expect(r.jobs('b')[0].status).toBe('paused'));
    tokens = 0;
    expect(r.stopJob('b', paused.id)).toBe(true);
    const next = r.enqueue('b', 'lint');
    await idle(r, 'b');
    expect(r.jobs('b').find((j) => j.id === next.id)?.status).toBe('done');
  });

  it('lets stopped jobs go from the list like finished ones', async () => {
    dirs = { b: await mk('b') };
    tokens = 600_000;
    const r = runner();
    for (let i = 0; i < 60; i++) {
      const j = r.enqueue('b', 'lint');
      r.stopJob('b', j.id);
    }
    expect(r.jobs('b').length).toBeLessThanOrEqual(50);
  });
});

describe('what a job has', () => {
  const OWN = ['relate', 'link', 'ways', 'steps'] as const;
  const ORDINARY = BRAIN_JOB_KINDS.filter(
    (k) => !(OWN as readonly string[]).includes(k),
  );
  /** The tools of the server while a job runs, and whether it still answers after. */
  let found: { tools: string[]; url: string; files: string[] }[];
  const look = async (cmd: Command, env: Record<string, string>) => {
    const at = cmd.args.indexOf('--mcp-config');
    const files = ['--settings', '--mcp-config'].flatMap((f) =>
      cmd.args.includes(f) ? [cmd.args[cmd.args.indexOf(f) + 1]] : [],
    );
    const said =
      cmd.command === 'claude'
        ? at < 0
          ? null
          : (
              JSON.parse(await readFile(cmd.args[at + 1], 'utf8')) as {
                mcpServers: { shellie: { url: string } };
              }
            ).mcpServers.shellie
        : (
            JSON.parse(env.OPENCODE_CONFIG_CONTENT) as {
              mcp?: Record<
                string,
                { url: string; headers: Record<string, string> }
              >;
            }
          ).mcp?.[AGENT];
    if (!said) return void found.push({ tools: [], url: '', files });
    const headers =
      'headers' in said && cmd.command === 'opencode'
        ? (said.headers as Record<string, string>)
        : { authorization: `Bearer ${env.SHELLIE_TOOLS_TOKEN}` };
    const res = await fetch(said.url, {
      method: 'POST',
      headers,
      body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}',
    });
    const { result } = (await res.json()) as {
      result: { tools: { name: string }[] };
    };
    found.push({
      tools: result.tools.map((t) => t.name),
      url: said.url,
      files,
    });
  };
  beforeEach(() => {
    found = [];
  });

  it.each([
    ...ORDINARY.map((k) => [k, 'claude'] as const),
    ...ORDINARY.map((k) => [k, 'opencode'] as const),
    ...OWN.map((k) => [k, 'claude'] as const),
    ...OWN.map((k) => [k, 'opencode'] as const),
  ])('%s on %s', async (kind, agent) => {
    const isOwn = (OWN as readonly string[]).includes(kind);
    run = async (cmd, o) => {
      await look(cmd, o.env!);
      return agent === 'claude' ? ok('s') : oc('ok');
    };
    const r = runner({
      agent: () => agent,
      rights: (j) =>
        (OWN as readonly string[]).includes(j.kind)
          ? {
              claudeTools: 'Read,Glob,Grep',
              claudeFlags: [],
              opencodePermission: { read: 'allow', edit: { '*': 'deny' } },
            }
          : undefined,
    });
    r.enqueue(
      'b1',
      kind,
      ['capture', 'retract', 'pictures', 'lessons'].includes(kind)
        ? 'sources/a.md'
        : null,
    );
    await idle(r, 'b1');
    expect(r.jobs('b1').at(-1)).toMatchObject({ status: 'done' });
    expect(found[0].tools).toEqual(isOwn ? [] : ['git_read', 'remove_file']);
    if (agent === 'claude') {
      const { args } = calls[0].cmd;
      expect(args[args.indexOf('--tools') + 1]).toBe(
        isOwn ? 'Read,Glob,Grep' : 'Read,Glob,Grep,Write,Edit',
      );
      expect(contexts[0]).toBe(isOwn ? null : jobNote('claude'));
    } else {
      const permission: Record<string, unknown> = rulesIn(
        calls[0].env!.OPENCODE_CONFIG_CONTENT,
      );
      expect(Object.keys(permission)[0]).toBe('*');
      const open = Object.keys(permission).filter(
        (k) => permission[k] !== 'deny',
      );
      expect(open.sort()).toEqual(
        isOwn
          ? ['glob', 'grep', 'list', 'read', 'skill', 'todowrite']
          : [
              'edit',
              'glob',
              'grep',
              'list',
              'read',
              `${AGENT}_git_read`,
              `${AGENT}_remove_file`,
              'skill',
              'todowrite',
            ],
      );
    }
    // Gone with the run: the server, and the files that name it.
    if (found[0].url) await expect(fetch(found[0].url)).rejects.toThrow();
    expect(found[0].files.filter((f) => existsSync(f))).toEqual([]);
  });

  it('removes nothing the person closes on OpenCode, in a brain below the top of a repository', async () => {
    const brain = path.join(dirs.b1, 'notes', 'brain');
    for (const d of ['brain', 'hr', 'wiki'])
      await mkdir(path.join(brain, d), { recursive: true });
    await writeFile(
      path.join(brain, 'brain', 'state.json'),
      '{"schemaVersion":1}',
    );
    const pages = ['hr/a.md', 'wiki/a.md'].map((p) => path.join(brain, p));
    for (const p of pages) await writeFile(p, 'x');
    const r = runner({
      agent: () => 'opencode',
      brainDir: () => brain,
      run: withSettings(
        loadsGuard(async (cmd, o) => {
          const { mcp } = JSON.parse(
            { ...o.env, ...cmd.env }.OPENCODE_CONFIG_CONTENT,
          ) as {
            mcp: Record<
              string,
              { url: string; headers: Record<string, string> }
            >;
          };
          for (const p of ['hr/a.md', 'wiki/a.md'])
            await fetch(mcp[AGENT].url, {
              method: 'POST',
              headers: mcp[AGENT].headers,
              body: JSON.stringify({
                jsonrpc: '2.0',
                id: 1,
                method: 'tools/call',
                params: { name: 'remove_file', arguments: { path: p } },
              }),
            });
          return oc('ok');
        }),
        { permission: { edit: { 'notes/brain/hr/**': 'deny' } } },
      ),
    });
    r.enqueue('b1', 'lint');
    await idle(r, 'b1');
    expect(r.jobs('b1').at(-1)).toMatchObject({ status: 'done' });
    expect(pages.map((p) => existsSync(p))).toEqual([true, false]);
  });

  it('keeps the secret of the tools out of the arguments and the files', async () => {
    let text = '';
    run = async (cmd) => {
      for (const f of ['--settings', '--mcp-config'])
        text += await readFile(cmd.args[cmd.args.indexOf(f) + 1], 'utf8');
      return ok('s');
    };
    const r = runner();
    r.enqueue('b1', 'digest');
    await idle(r, 'b1');
    const secret = calls[0].env!.SHELLIE_TOOLS_TOKEN;
    expect(secret).toBeTruthy();
    expect(text).not.toContain(secret);
    expect(calls[0].cmd.args.join(' ')).not.toContain(secret);
    const url = /"url":"([^"]+)"/.exec(text)![1];
    expect(text).toBe(
      JSON.stringify({
        ...(await claudeJobSettings(dirs.b1)),
        env: CLAUDE_UNATTENDED,
      }) + JSON.stringify(claudeServers({ url })),
    );
  });

  it('closes the tools when the run fails or is stopped', async () => {
    const urls: string[] = [];
    run = async (cmd) => {
      const f = cmd.args[cmd.args.indexOf('--mcp-config') + 1];
      urls.push(/"url":"([^"]+)"/.exec(await readFile(f, 'utf8'))![1]);
      throw new Error('boom');
    };
    const r = runner();
    r.enqueue('b1', 'digest');
    await idle(r, 'b1');
    expect(r.jobs('b1')[0].error).toBe('boom');
    await expect(fetch(urls[0])).rejects.toThrow();
  });

  it.each([
    [
      'claude',
      JSON.stringify({
        type: 'system',
        subtype: 'init',
        mcp_servers: [{ name: 'shellie', status: 'failed' }],
      }),
    ],
    ['opencode', JSON.stringify({ type: 'step_start' })],
  ] as const)(
    'fails on %s when the agent begins without the tools, and puts back what it wrote',
    async (agent, line) => {
      run = ((
        _cmd: unknown,
        o: { onLine: (l: string) => void; signal: AbortSignal },
      ) => {
        o.onLine(line);
        return o.signal.aborted
          ? Promise.reject(new Error('aborted'))
          : Promise.resolve(ok('s'));
      }) as never;
      const discard = vi.fn(async () => undefined);
      const r = runner({ agent: () => agent, discard });
      r.enqueue('b1', 'digest');
      await idle(r, 'b1');
      expect(r.jobs('b1')[0]).toMatchObject({
        status: 'failed',
        error:
          'The agent could not reach Shellie’s tools for this job, so nothing was kept.',
      });
      expect(discard).toHaveBeenCalledOnce();
      expect(commits).toEqual([]);
    },
  );

  it.each(['sync', 'write'] as const)(
    'does not begin a %s about what changed when the history cannot be read',
    async (kind) => {
      await rm(path.join(dirs.b1, '.git'), { recursive: true });
      const prompts = { sync: '/sync', write: '/write update wiki/a.md' };
      const r = runner({ promptFor: async () => prompts[kind] });
      r.enqueue('b1', kind);
      await idle(r, 'b1');
      expect(calls).toEqual([]);
      expect(r.jobs('b1')[0]).toMatchObject({
        status: 'failed',
        failedIn: 'start',
        error: expect.stringMatching(/\.$/),
      });
    },
  );

  it('still writes a new page and fills the book without a history', async () => {
    await rm(path.join(dirs.b1, '.git'), { recursive: true });
    const r = runner({
      promptFor: async (j) =>
        j.kind === 'write' ? '/write chapter A' : undefined,
    });
    r.enqueue('b1', 'write');
    r.enqueue('b1', 'sync', null, { background: true });
    await idle(r, 'b1');
    expect(r.jobs('b1').map((j) => j.status)).toEqual(['done', 'done']);
  });

  it('keeps no sync that moved on without having looked at what changed', async () => {
    run = async (_c, o) => {
      await writeFile(
        path.join(o.cwd, 'brain', 'state.json'),
        '{"schemaVersion":1,"lastSyncCommit":"abc"}',
      );
      return ok('s');
    };
    const discard = vi.fn(async () => undefined);
    const r = runner({ discard });
    r.enqueue('b1', 'sync');
    await idle(r, 'b1');
    expect(r.jobs('b1')[0]).toMatchObject({
      status: 'failed',
      error: 'The agent did not look at what changed, so nothing was kept.',
    });
    expect(discard).toHaveBeenCalledOnce();
  });

  it('holds up a writing job for a link that leads outside, and no job that only reads', async () => {
    const out = await mk('out');
    dirs.out = out;
    await symlink(out, path.join(dirs.b1, 'notes'), 'junction');
    const r = runner({
      rights: (j) =>
        j.kind === 'relate'
          ? {
              claudeTools: 'Read',
              claudeFlags: [],
              opencodePermission: {},
            }
          : undefined,
    });
    r.enqueue('b1', 'digest');
    r.enqueue('b1', 'relate');
    await idle(r, 'b1');
    const [relate, digest] = r.jobs('b1');
    expect(relate.status).toBe('done');
    expect(digest).toMatchObject({
      status: 'failed',
      failedIn: 'start',
      error:
        'This brain has a link that leads outside it: notes. Remove it, and the job can run.',
    });
    expect(calls).toHaveLength(1);
  });
});
