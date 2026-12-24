import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrainJob } from '../../../shared/brain';
import { NO_ANSWER } from '../../../shared/projectRelations';
import { LeakMatcher } from '../../secrets/LeakMatcher';
import { GitClient } from '../../services/GitClient';
import type { WorkTurn } from '../../sessions/workDigest';
import { cleanupTempRepos, makeRepo } from '../../test-helpers/gitRepo';
import { WAYS_LEARNED_MESSAGE } from '../brainCommits';
import { BrainJobRunner, type BrainJobDeps } from '../jobs';
import { readSightings, readWays, setWay } from './store';
import { createWaysHooks } from './waysHooks';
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
  do: 'Ask it once, then write the code.',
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
    discard: (id) => hooks.discard(id),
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
    known: { page: string; when: string; do: string }[];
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
        seenIn: [{ work: 'item-7', title: 'Orders import' }],
      },
    ]);
    expect(await readSightings(dir)).toMatchObject([
      { from: 'finish', install: 'aaaaaaaa-1111', at: NOW.toISOString() },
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
    await t.queue.stage('b1', {
      work: 'item-1',
      title: 'Earlier',
      ways: [{ known: null, title: 'T', when: 'W', do: 'D' }],
    });
    const staged = `staged:${t.queue.staged('b1')[0].ways[0].id}`;
    next = [
      way({ known: 'wiki/way-ask-the-api.md' }),
      way({ title: 'Look twice' }),
    ];
    await t.hooks.learn(work({ work: 'item-8', title: 'Other work' }));
    await t.done(2);
    expect(given(t.calls[1].input).known.map((k) => k.page)).toEqual([
      'wiki/way-ask-the-api.md',
      staged,
    ]);
    expect(t.ended[1].result).toBe('Learned 2 ways of working, 1 of them new.');
    expect((await readWays(dir))[0].seenIn).toHaveLength(2);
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
    let next = answer([way(), way({ do: `Use ${key} for it.` })]);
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
      error: NO_ANSWER,
      result: null,
    });
    expect(await count()).toBe(before);
    // Still there for a later try.
    expect(t.queue.pending()).toHaveLength(1);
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

  it('never runs without its own rights', async () => {
    const t = setup(() => answer([]), { deps: { rights: () => undefined } });
    await t.hooks.learn(work());
    await t.done(1);
    expect(t.calls).toHaveLength(0);
    expect(t.ended[0].status).toBe('failed');
  });
});
