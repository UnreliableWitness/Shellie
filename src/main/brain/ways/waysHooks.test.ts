import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrainJob } from '../../../shared/brain';
import { LeakMatcher } from '../../secrets/LeakMatcher';
import { GitClient } from '../../services/GitClient';
import type { WorkTurn } from '../../sessions/workDigest';
import { cleanupTempRepos, makeRepo } from '../../test-helpers/gitRepo';
import { WAYS_LEARNED_MESSAGE } from '../brainCommits';
import { discardJobOutput } from '../brainHandlers';
import { BrainJobRunner, type BrainJobDeps, WAYS_RUN_FAILED } from '../jobs';
import { readSightings, readWays, setWay } from './store';
import { createWaysHooks, WAYS_NO_ANSWER } from './waysHooks';
import { WaysQueue, type WorkToLearn } from './WaysQueue';

// real git, many subprocesses per test: slow under load and on the Windows runner
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const git = new GitClient();
const NOW = new Date('2026-12-24T12:00:00.000Z');
const SAID = 'call it first and look at what comes back';
let dir: string;
let data: string;
let runners: BrainJobRunner[];

beforeEach(async () => {
  dir = await makeRepo();
  data = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-ways-'));
  runners = [];
});
afterEach(async () => {
  runners.forEach((r) => r.stop());
  await cleanupTempRepos();
  await fs.rm(data, { recursive: true, force: true });
});

const dev = (text: string): WorkTurn => ({ who: 'Developer', text, at: null });
const SESSION: WorkTurn[] = [
  dev(`Before you write the client, ${SAID}.`),
  { who: 'Ran', text: 'Bash: curl https://example.test/orders', at: null },
  dev('Good, now write it.'),
  dev('Run the tests too.'),
];
const way = (over: Record<string, unknown> = {}) => ({
  known: null,
  title: 'Ask the API',
  when: 'An API is not in the repository.',
  ends: 'The client works on a real answer.',
  steps: [
    {
      do: 'Ask it once, then write the code.',
      needs: 'The API: `curl https://example.test/{what}`',
      outside: true,
      lines: [2],
    },
  ],
  quote: SAID,
  ...over,
});
const answer = (ways: unknown[]) =>
  `\`\`\`json\n${JSON.stringify({ ways })}\n\`\`\``;
const work = (over: Partial<WorkToLearn> = {}): WorkToLearn => ({
  brainId: 'b1',
  work: 'item-7',
  title: 'Orders import',
  from: 'finish',
  sessions: [{ agent: 'claude', id: 's1' }],
  repoIds: ['r1'],
  ...over,
});
const count = async () =>
  Number((await git.run(dir, ['rev-list', '--count', 'HEAD'])).trim());
const status = async () =>
  (await git.run(dir, ['status', '--porcelain'])).trim();
/** All the text of the brain's folder and of the queue's file. */
const kept = async () => {
  const names = await fs.readdir(dir, { recursive: true, withFileTypes: true });
  const texts = names
    .filter((e) => e.isFile() && !e.parentPath.includes('.git'))
    .map((e) => fs.readFile(path.join(e.parentPath, e.name), 'utf8'));
  texts.push(fs.readFile(path.join(data, 'ways.json'), 'utf8'));
  return (await Promise.all(texts)).join('\n');
};

function setup(
  agent: (input: string) => string | Promise<string>,
  o: {
    session?: WorkTurn[];
    deps?: Partial<BrainJobDeps>;
    hooks?: Partial<Parameters<typeof createWaysHooks>[0]>;
  } = {},
) {
  let runner: BrainJobRunner;
  const queue = new WaysQueue(path.join(data, 'ways.json'));
  const changed: string[] = [];
  const hooks = createWaysHooks({
    git,
    brainDir: () => dir,
    runner: () => runner,
    queue,
    turns: async () => [o.session ?? SESSION],
    matcher: () => null,
    installId: async () => 'aaaaaaaa-1111',
    now: () => NOW,
    changed: (id) => changed.push(id),
    opencodeConfigs: () => [],
    ...o.hooks,
  });
  const calls: {
    args: string[];
    input: string;
    env?: Record<string, string>;
  }[] = [];
  const ended: BrainJob[] = [];
  /** Every result a window could have been sent. */
  const seen: (string | null)[] = [];
  runner = new BrainJobRunner({
    platform: {
      claudeCommand: (_c, flags) => ({
        command: 'claude',
        args: flags ?? [],
        env: {},
      }),
      opencodeCommand: (_b, args) => ({
        command: 'opencode',
        args: args ?? [],
        env: {},
      }),
    },
    run: (async (cmd, r) => {
      calls.push({ args: cmd.args, input: r.input, env: r.env });
      return JSON.stringify({
        type: 'result',
        subtype: 'success',
        result: await agent(r.input),
        session_id: 'x1',
      });
    }) as BrainJobDeps['run'],
    env: () => ({}),
    tokensToday: () => 0,
    cap: () => 500_000,
    brainDir: () => dir,
    model: () => 'opus',
    agent: () => 'claude',
    opencodeModel: () => null,
    ready: () => true,
    onChange: (_id, jobs) => seen.push(...jobs.map((j) => j.result)),
    commit: (_id, _message, job) => {
      const p = hooks.commit(job);
      seen.push(job.result);
      return p;
    },
    beforeJob: async () => undefined,
    promptFor: (j) => hooks.promptFor(j),
    rights: (j) => hooks.rights(j),
    unattended: (j) => j.kind === 'ways',
    discard: () => discardJobOutput(git, dir),
    afterJob: (j) => {
      hooks.afterJob(j);
      ended.push(j);
    },
    ...o.deps,
  });
  runners.push(runner);
  const done = (n: number) =>
    vi.waitFor(() => expect(ended).toHaveLength(n), { timeout: 30_000 });
  return { runner, hooks, queue, calls, ended, seen, changed, done };
}

/** The JSON the agent was given. */
const given = (input: string) =>
  JSON.parse(input.slice('/ways '.length)) as {
    work: { title: string };
    known: {
      page: string;
      when: string;
      steps: { do: string; needs: string }[];
    }[];
    session: string;
  };

describe('the ways job', () => {
  it('keeps what a finished task showed: a page and where it was seen, never the quote', async () => {
    const t = setup(() =>
      answer([way(), way({ quote: 'nobody ever said this' })]),
    );
    await t.hooks.learn(work());
    await t.done(1);
    expect(t.ended[0]).toMatchObject({
      status: 'done',
      background: true,
      input: '{"work":"item-7"}',
      result: 'Learned 1 new way of working.',
    });
    expect(await readWays(dir)).toMatchObject([
      {
        page: 'wiki/way-ask-the-api.md',
        when: 'An API is not in the repository.',
        ends: 'The client works on a real answer.',
        steps: [
          {
            do: 'Ask it once, then write the code.',
            needs: 'The API: `curl https://example.test/{what}`',
            outside: true,
          },
        ],
        seenIn: [{ work: 'item-7', title: 'Orders import' }],
      },
    ]);
    expect(await readSightings(dir)).toMatchObject([
      { from: 'finish', install: 'aaaaaaaa', at: NOW.toISOString() },
    ]);
    expect((await git.run(dir, ['log', '-1', '--format=%s'])).trim()).toBe(
      WAYS_LEARNED_MESSAGE,
    );
    expect(await status()).toBe('');
    expect(await kept()).toContain('Ask it once');
    expect(await kept()).not.toContain(SAID);
    expect(t.seen.join('\n')).not.toContain(SAID);
    expect(t.queue.pending()).toEqual([]);
    expect(t.queue.wasRead('b1', 's1')).toBe(true);
    expect(t.changed).toEqual(['b1']);
  });

  it('runs without any tool, on the brain’s own model; OpenCode with everything denied', async () => {
    const t = setup(() => answer([]));
    await t.hooks.learn(work());
    await t.done(1);
    const { args } = t.calls[0];
    expect(args).toContain('--tools=');
    expect(args[args.indexOf('--model') + 1]).toBe('opus');
    expect(t.ended[0].result).toBe('No way of working was found in this work.');

    const oc = setup(() => answer([]), { deps: { agent: () => 'opencode' } });
    await oc.hooks.learn(work({ work: 'item-8' }));
    await oc.done(1);
    const config = Object.values(oc.calls[0].env ?? {}).find((v) =>
      v.includes('"permission"'),
    );
    expect(config).toMatch(/"read":"deny"/);
    expect(config).toMatch(/"external_directory":"deny"/);
  });

  it('gives the ways the brain has and those that wait for a look, never one a person removed', async () => {
    let next = [way(), way({ title: 'Old habit' })];
    const t = setup(() => answer(next));
    await t.hooks.learn(work());
    await t.done(1);
    expect(t.ended[0].result).toBe('Learned 2 ways of working, 2 of them new.');
    await setWay(git, dir, 'wiki/way-old-habit.md', 'removed');
    await t.queue.stageDone(
      'b1',
      {
        work: 'item-1',
        title: 'Earlier',
        ways: [
          {
            known: null,
            title: 'T',
            when: 'W',
            steps: [{ do: 'D', needs: 'N', outside: true }],
            ends: 'E',
          },
        ],
      },
      [],
    );
    const staged = `staged:${t.queue.staged('b1')[0].ways[0].id}`;
    next = [
      way({ known: 'wiki/way-ask-the-api.md' }),
      way({ title: 'Look twice' }),
    ];
    await t.hooks.learn(work({ work: 'item-8', title: 'Other work' }));
    await t.done(2);
    expect(given(t.calls[1].input).known.map((k) => k.page)).toEqual([
      'wiki/way-ask-the-api.md',
    ]);
    expect(t.ended[1].result).toBe('Learned 2 ways of working, 1 of them new.');
    expect((await readWays(dir))[0].seenIn).toHaveLength(2);
    // Only the training is told what waits for a look.
    next = [way({ known: staged })];
    await t.hooks.learn(work({ work: 'item-9', from: 'training' }));
    await t.done(3);
    expect(given(t.calls[2].input).known.map((k) => k.page)).toEqual([
      'wiki/way-ask-the-api.md',
      'wiki/way-look-twice.md',
      staged,
    ]);
    expect(given(t.calls[2].input).known[0].steps).toEqual([
      {
        do: 'Ask it once, then write the code.',
        needs: "The API: 'curl https://example.test/{what}'",
      },
    ]);
    expect(given(t.calls[2].input).known[2]).toEqual({
      page: staged,
      when: 'W',
      steps: [{ do: 'D', needs: 'N' }],
    });
    // Seen again: in the words it had, not in those of this answer.
    expect(t.queue.staged('b1')[1].ways[0]).toMatchObject({
      known: staged,
      title: 'T',
      when: 'W',
      ends: 'E',
      steps: [],
    });
  });

  it('puts what the training found aside for a look and writes nothing in the brain', async () => {
    const t = setup(() => answer([way()]));
    const before = await count();
    await t.hooks.learn(work({ from: 'training' }));
    await t.done(1);
    expect(t.ended[0].result).toBe('Found 1 new way of working.');
    expect(await count()).toBe(before);
    expect(await status()).toBe('');
    expect(t.queue.staged('b1')).toMatchObject([
      { work: 'item-7', ways: [{ known: null, title: 'Ask the API' }] },
    ]);
    expect(await kept()).not.toContain(SAID);
    expect(t.queue.pending()).toEqual([]);
  });

  it('keeps nothing of an answer that holds a key, or that cannot be read', async () => {
    const key = `ghp_${'a1B2'.repeat(9)}`;
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let next = answer([way(), way({ ends: `Use ${key} for it.` })]);
    const t = setup(() => next);
    const before = await count();
    await t.hooks.learn(work());
    await t.done(1);
    expect(t.ended[0]).toMatchObject({ status: 'failed', result: null });
    expect(t.ended[0].error).toContain('nothing of it was kept or shown');
    expect(t.ended[0].error).not.toContain(key);
    next = `They said: ${SAID}`;
    await t.hooks.learn(work());
    await t.done(2);
    expect(t.ended[1]).toMatchObject({
      status: 'failed',
      error: WAYS_NO_ANSWER,
      result: null,
    });
    expect(await count()).toBe(before);
    // Two tries: given up, but not read.
    await vi.waitFor(() => expect(t.queue.givenUp('b1')).toHaveLength(1));
    expect(t.queue.pending()).toEqual([]);
    expect(t.queue.wasRead('b1', 's1')).toBe(false);
    expect(t.seen.join('\n')).not.toContain(SAID);
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it('hands session text over as plain text: no backtick, no @path, stored secrets masked', async () => {
    const t = setup(
      () => answer([way({ quote: "never run 'rm -rf x' on @\u200Bsrc/a.ts" })]),
      {
        session: [
          dev('Please never run `rm -rf x` on @src/a.ts again.'),
          dev('@src/b.ts\n(@src/c.ts) and me@example.test'),
          dev('The password is winter-orders-42.'),
        ],
        hooks: {
          matcher: () =>
            LeakMatcher.from([
              { name: 'DB', value: 'winter-orders-42', env: 'test' },
            ]),
        },
      },
    );
    await t.hooks.learn(work({ title: 'Fix `x` in @src/d.ts' }));
    await t.done(1);
    const { input } = t.calls[0];
    expect(input).not.toContain('`');
    expect(input).not.toMatch(/@src/);
    expect(input).toContain('me@example.test');
    expect(input).not.toContain('winter-orders-42');
    expect(given(input).session).toContain("never run 'rm -rf x' on");
    expect(t.ended[0].result).toBe('Learned 1 new way of working.');
  });

  it('runs nothing for work that is gone or too short, and does not ask again', async () => {
    const t = setup(() => answer([]), { session: [dev('Hi'), dev('Thanks')] });
    await t.hooks.learn(work());
    await t.done(1);
    expect(t.ended[0].status).toBe('done');
    expect(t.queue.wasRead('b1', 's1')).toBe(true);
    t.runner.enqueue('b1', 'ways', null, { input: '{"work":"item-7"}' });
    t.runner.enqueue('b1', 'ways');
    await t.done(3);
    expect(t.calls).toHaveLength(0);
    expect(t.queue.pending()).toEqual([]);
  });

  it('a session added while the job ran is read by the next one', async () => {
    let t: ReturnType<typeof setup>;
    let first = true;
    // eslint-disable-next-line prefer-const -- the agent below needs it
    t = setup(async () => {
      if (first) {
        first = false;
        await t.hooks.learn(
          work({ sessions: [{ agent: 'opencode', id: 's2' }] }),
        );
      }
      return answer([]);
    });
    await t.hooks.learn(work());
    await t.done(2);
    expect(t.calls).toHaveLength(2);
    expect(t.queue.pending()).toEqual([]);
    expect(t.queue.wasRead('b1', 's2')).toBe(true);
  });

  it('resume queues what still waits, once, and not for a brain that cannot run it', async () => {
    const old = new WaysQueue(path.join(data, 'ways.json'));
    await old.add(work());
    await old.add(work({ work: 'item-8' }));
    await old.add(work({ brainId: 'gone' }));
    const t = setup(() => answer([]), {
      hooks: { canRun: (id) => id !== 'gone' },
    });
    await t.queue.load();
    t.hooks.resume();
    t.hooks.resume();
    await t.done(2);
    expect(
      t.runner
        .jobs('b1')
        .map((j) => j.input)
        .sort(),
    ).toEqual(['{"work":"item-7"}', '{"work":"item-8"}']);
    expect(t.runner.jobs('gone')).toEqual([]);
    expect(t.queue.pending().map((w) => w.brainId)).toEqual(['gone']);
  });

  it.each(['fails', 'is stopped'])(
    'leaves a page a person edits during a run that %s as it is',
    async (how) => {
      const page = path.join(dir, 'wiki', 'orders.md');
      await fs.mkdir(path.dirname(page), { recursive: true });
      await fs.writeFile(page, 'Before\n');
      await git.run(dir, ['add', '-A']);
      await git.run(dir, ['commit', '-q', '-m', 'page']);
      const t = setup(async () => {
        await fs.writeFile(page, 'By hand\n');
        if (how === 'fails') return 'No JSON here.';
        t.runner.stopJob('b1', t.runner.jobs('b1')[0].id);
        throw new Error('killed');
      });
      await t.hooks.learn(work());
      await t.done(1);
      expect(t.ended[0].status).toBe(how === 'fails' ? 'failed' : 'stopped');
      expect(await fs.readFile(page, 'utf8')).toBe('By hand\n');
      expect((await git.run(dir, ['stash', 'list'])).trim()).toBe('');
    },
  );

  it('a stop is no failure: the work keeps both its tries', async () => {
    const t = setup(async () => {
      const job = t.runner.jobs('b1').find((j) => j.status === 'running');
      t.runner.stopJob('b1', job!.id);
      throw new Error('killed');
    });
    for (const n of [1, 2, 3]) {
      await t.hooks.learn(work());
      await t.done(n);
    }
    await t.queue.failed('b1', 'item-7');
    expect(t.queue.pending('b1')).toHaveLength(1);
  });

  it('says nothing of what the agent said when its run fails', async () => {
    const t = setup(() => {
      throw new Error(`The agent stopped at: ${SAID}`);
    });
    await t.hooks.learn(work());
    await t.done(1);
    expect(t.ended[0]).toMatchObject({
      status: 'failed',
      failedIn: 'agent',
      error: WAYS_RUN_FAILED,
    });
  });

  it('keeps work that was finished while the training read it', async () => {
    const t = setup(async () => {
      await t.queue.add(work());
      return answer([way()]);
    });
    await t.hooks.learn(work({ from: 'training' }));
    await t.done(1);
    expect(t.queue.staged('b1')).toEqual([]);
    expect(await readWays(dir)).toHaveLength(1);
  });

  it('masks the title of the work in the brain and in what waits for a look', async () => {
    const t = setup(() => answer([way()]), {
      hooks: {
        matcher: () =>
          LeakMatcher.from([
            { name: 'DB', value: 'winter-orders-42', env: 'test' },
          ]),
      },
    });
    const title = 'Rotate winter-orders-42';
    await t.hooks.learn(work({ title }));
    await t.hooks.learn(work({ title, work: 'item-8', from: 'training' }));
    await t.done(2);
    expect((await readSightings(dir))[0].title).toBe('Rotate [DB]');
    expect(t.queue.staged('b1')[0].title).toBe('Rotate [DB]');
  });

  it('takes no quote from a session the agent was not shown', async () => {
    const t = setup(() => answer([way()]), {
      hooks: {
        turns: async () => [
          [dev(`Please ${SAID}.`)],
          [dev('Fix the import.'), dev('And the test.'), dev('Thanks.')],
        ],
      },
    });
    await t.hooks.learn(work());
    await t.done(1);
    expect(t.calls[0].input).not.toContain(SAID);
    expect(await readWays(dir)).toEqual([]);
  });

  it('is done also when telling the windows fails', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const t = setup(() => answer([way()]), {
      hooks: {
        changed: () => {
          throw new Error('no window');
        },
      },
    });
    await t.hooks.learn(work());
    await t.done(1);
    expect(t.ended[0].status).toBe('done');
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
  });

  it('is done when the ways are kept but the queue cannot be written', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const t = setup(() => answer([way()]));
    vi.spyOn(t.queue, 'done').mockRejectedValue(new Error('disk full'));
    await t.hooks.learn(work());
    await t.done(1);
    expect(t.ended[0]).toMatchObject({
      status: 'done',
      result: 'Learned 1 new way of working.',
    });
    expect(await readWays(dir)).toHaveLength(1);
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
  });

  it('the training tries failed work once more by itself, then gives it up', async () => {
    const t = setup(() => 'No JSON here.');
    await t.hooks.train('b1', [work({ from: 'training' })]);
    await t.done(2);
    await vi.waitFor(() => expect(t.queue.givenUp('b1')).toHaveLength(1));
    expect(t.ended[1].error).not.toContain('again');
    expect(t.queue.training('b1')).toEqual({ waiting: 0, done: 1, of: 1 });
  });

  it('a usage limit does not count against the work', async () => {
    const t = setup(() => {
      throw new Error("You've hit your session limit · resets 3pm");
    });
    for (const n of [1, 2]) {
      await t.hooks.learn(work());
      await t.done(n);
    }
    expect(t.ended[0].reason).toBe('out-of-usage');
    // The queue writes in order: after this one, what the failures wrote is there.
    await t.queue.done('b2', 'item-1', []);
    expect(t.queue.givenUp('b1')).toEqual([]);
    expect(t.queue.pending('b1')).toHaveLength(1);
  });

  it('stops the job that reads for the training, not one of work finished meanwhile', async () => {
    let t: ReturnType<typeof setup>;
    // eslint-disable-next-line prefer-const -- the agent below needs it
    t = setup(async () => {
      if (t.calls.length === 1) {
        await t.queue.add(work({ work: 'item-8' }));
        expect(await t.hooks.stopTraining('b1')).toBe(1);
      }
      return answer([way()]);
    });
    await t.hooks.train('b1', [
      work({ from: 'training' }),
      work({ from: 'training', work: 'item-8' }),
    ]);
    await t.done(2);
    expect(t.ended.map((j) => j.status)).toEqual(['stopped', 'done']);
    expect((await readSightings(dir)).map((s) => s.work)).toEqual(['item-8']);
  });

  it('never runs without its own rights', async () => {
    const t = setup(() => answer([]), { deps: { rights: () => undefined } });
    await t.hooks.learn(work());
    await t.done(1);
    expect(t.calls).toHaveLength(0);
    expect(t.ended[0].status).toBe('failed');
  });
});
