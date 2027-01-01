import { noCodexDeps } from '../../test-helpers/codex';
import { withSettings } from '../../test-helpers/writeGuard';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrainJob } from '../../../shared/brain';
import { LeakMatcher } from '../../secrets/LeakMatcher';
import { GitClient } from '../../services/GitClient';
import type { WorkTurn } from '../../sessions/workDigest';
import { cleanupTempRepos, makeRepo } from '../../test-helpers/gitRepo';
import { WAYS_LEARNED_MESSAGE, WAYS_USED_MESSAGE } from '../brainCommits';
import { discardJobOutput } from '../jobOutput';
import { BrainJobRunner, type BrainJobDeps, WAYS_RUN_FAILED } from '../jobs';
import {
  endUse,
  keepLearned,
  mergeWays,
  readSightings,
  readUses,
  readWays,
  saveWay,
  setWay,
  wayPageText,
} from './store';
import { waysPrompt } from './waysAnswer';
import { LessonStore } from '../lessons/LessonStore';
import { reviewRows } from '../../../shared/waysReview';
import { sortStaged } from './byItself';
import { createWaysHooks, WAYS_NO_ANSWER } from './waysHooks';
import type { RepoRules } from './shownRules';
import { WaysQueue, type ReviewWork, type WorkToLearn } from './WaysQueue';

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

/** Puts a way in the brain, as a person who looked at it did. */
const have = (when: string) =>
  keepLearned(git, dir, {
    work: 'item-0',
    title: 'Before',
    from: 'training',
    install: 'aaaaaaaa-1111',
    today: '2026-12-01',
    at: '2026-12-01T09:00:00.000Z',
    ways: [
      {
        known: null,
        when,
        steps: [
          {
            do: 'Ask it once, then write the code.',
            needs: 'The API: `curl https://example.test/{what}`',
            outside: true,
          },
        ],
        ends: 'The client works on a real answer.',
      },
    ],
  });
const ASK = 'wiki/way-an-api-is-not-in-the-repository.md';
const NO_API = 'An API is not in the repository.';
/** The page of `have('Old habit')`. */
const OLD = 'wiki/way-old-habit.md';
const AT = { today: '2026-12-24', at: NOW.toISOString() };
const again = () => way({ known: ASK, steps: [] });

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
    itemText: async () => '',
    matcher: () => null,
    usesReady: () => true,
    comments: async () => ({ comments: [], repoIds: [] }),
    canReview: () => true,
    knows: () => true,
    installId: async () => 'aaaaaaaa-1111',
    now: () => NOW,
    changed: (id) => changed.push(id),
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
      codexCommand: noCodexDeps.codexCommand,
      opencodeCommand: (_b, args) => ({
        command: 'opencode',
        args: args ?? [],
        env: {},
      }),
    },
    run: withSettings((async (cmd, r) => {
      calls.push({ args: cmd.args, input: r.input, env: r.env });
      return JSON.stringify({
        type: 'result',
        subtype: 'success',
        result: await agent(r.input),
        session_id: 'x1',
      });
    }) as BrainJobDeps['run']),
    env: () => ({}),
    usedToday: () => 0,
    cap: () => 500_000,
    brainDir: () => dir,
    model: () => 'opus',
    agent: () => 'claude',
    opencodeModel: () => null,
    ...noCodexDeps,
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
    given?: {
      page: string;
      when: string;
      steps: { n: number; do: string; needs: string }[];
    }[];
    only?: string;
    session: string;
    review?: string;
  };

describe('what a job is told of the ways the brain has', () => {
  const FILLER =
    'Go over every part of it once more, and write down what is there. ';
  /** Puts `n` ways in the brain that this work is not about, long enough that 60 of them are past the budget. */
  const fill = async (n: number) => {
    for (let i = 0; i < n; i++)
      await fs.writeFile(
        path.join(dir, 'wiki', `way-gadget-${i}.md`),
        wayPageText({
          when: `Gadget ${i} is polished`,
          steps: [1, 2, 3].map((k) => ({
            do: `${k}: ${FILLER.repeat(2)}`,
            needs: '`npm test`',
            outside: false,
          })),
          ends: '',
          today: AT.today,
        }),
      );
    await git.run(dir, ['add', '-A']);
    await git.run(dir, ['commit', '-q', '-m', 'Brain: ways']);
  };
  const GADGET = 'wiki/way-gadget-7.md';
  const change = (known: string) =>
    way({
      known,
      steps: [
        {
          do: 'Fetch one order.',
          needs: '`curl https://example.test/orders`',
          outside: true,
          lines: [2],
        },
      ],
    });
  const GIVEN_ASK = [{ page: ASK, steps: 1, full: true as const }];

  it('is every way with its steps while they are few, word for word as before', async () => {
    await have(NO_API);
    await fill(5);
    const t = setup(() => answer([]));
    await t.hooks.learn(work());
    await t.done(1);
    const { input } = t.calls[0];
    const { session } = given(input);
    const known = (await readWays(dir)).map((w) => ({
      page: w.page,
      when: w.when,
      steps: w.steps.map((s) => ({ do: s.do, needs: s.needs })),
    }));
    expect(known).toHaveLength(6);
    expect(input).toBe(
      waysPrompt({ work: { title: 'Orders import' }, known, session }),
    );
  });

  it('points to a given way once it is given, and still takes a change of it', async () => {
    await have(NO_API);
    const t = setup(() => JSON.stringify({ ways: [change(ASK)], used: [] }));
    await t.hooks.learn(work({ given: GIVEN_ASK }));
    await t.done(1);
    const { input } = t.calls[0];
    expect(given(input).known).toEqual([{ page: ASK, steps: '(given above)' }]);
    expect(given(input).given).toMatchObject([
      { page: ASK, steps: [{ n: 1, do: 'Ask it once, then write the code.' }] },
    ]);
    expect(input.indexOf('"given":')).toBeLessThan(input.indexOf('"known":'));
    expect(t.queue.staged('b1')).toMatchObject([
      { ways: [{ known: ASK, steps: [{ do: 'Fetch one order.' }] }] },
    ]);
  });

  it('of many ways shows those close to the work, and takes no change of one it only named', async () => {
    await have(NO_API);
    await fill(60);
    const t = setup(() => answer([change(GADGET), change(ASK)]), {
      session: [...SESSION, dev('The API is in no repository of ours.')],
    });
    await t.hooks.learn(work());
    await t.done(1);
    const { input } = t.calls[0];
    const told = given(input) as ReturnType<typeof given> & {
      knownByName: { ways: { page: string }[] };
    };
    expect(told.known.map((w) => w.page)).toContain(ASK);
    expect(told.knownByName.ways.map((w) => w.page)).toContain(GADGET);
    expect(input.length - JSON.stringify(told.session).length).toBeLessThan(
      24_500,
    );
    // It was seen in this work, and that is all; the other waits for a look.
    expect(
      (await readSightings(dir)).find((s) => s.work === 'item-7')?.ways,
    ).toEqual([GADGET]);
    expect(t.queue.staged('b1').flatMap((s) => s.ways)).toMatchObject([
      { known: ASK, steps: [{ do: 'Fetch one order.' }] },
    ]);
  });
});

describe('the ways job', () => {
  it('commits nothing for a new way a finished task showed: it waits, never with the quote', async () => {
    const t = setup(() =>
      answer([way(), way({ quote: 'nobody ever said this' })]),
    );
    const before = await count();
    await t.hooks.learn(work());
    await t.done(1);
    expect(t.ended[0]).toMatchObject({
      status: 'done',
      background: true,
      input: '{"work":"item-7"}',
      result: '1 waits for your look on the Dreams tab.',
    });
    expect(await count()).toBe(before);
    expect(await status()).toBe('');
    expect(await readWays(dir)).toEqual([]);
    expect(t.queue.staged('b1')).toMatchObject([
      {
        work: 'item-7',
        title: 'Orders import',
        from: 'finish',
        ways: [
          {
            known: null,
            when: 'An API is not in the repository.',
            ends: 'The client works on a real answer.',
            steps: [
              {
                do: 'Ask it once, then write the code.',
                needs: 'The API: `curl https://example.test/{what}`',
                outside: true,
              },
            ],
          },
        ],
      },
    ]);
    expect(await kept()).toContain('Ask it once');
    expect(await kept()).not.toContain(SAID);
    expect(t.seen.join('\n')).not.toContain(SAID);
    expect(t.queue.pending()).toEqual([]);
    expect(t.queue.wasRead('b1', 's1')).toBe(true);
    expect(t.changed).toEqual(['b1']);
  });

  it.each(['finish', 'training'] as const)(
    'commits only that a way was seen again, and keeps the rest for a look (%s)',
    async (from) => {
      await have(NO_API);
      const page = await fs.readFile(path.join(dir, ASK), 'utf8');
      const before = await count();
      const change = way({
        known: ASK,
        steps: [
          {
            do: 'Fetch one order.',
            needs: '`curl https://example.test/orders`',
            outside: true,
            lines: [2],
          },
        ],
      });
      const t = setup(() =>
        answer([again(), way({ when: 'It looks odd' }), change]),
      );
      await t.hooks.learn(work({ from }));
      await t.done(1);
      expect(t.ended[0].result).toBe(
        '1 way seen again. 2 wait for your look on the Dreams tab.',
      );
      expect(await count()).toBe(before + 1);
      expect((await git.run(dir, ['log', '-1', '--format=%s'])).trim()).toBe(
        WAYS_LEARNED_MESSAGE,
      );
      expect(
        (await git.run(dir, ['show', '--name-only', '--format=', 'HEAD']))
          .trim()
          .split('\n'),
      ).toEqual(['sources/ways/item-7-aaaaaaaa.json']);
      expect(await fs.readFile(path.join(dir, ASK), 'utf8')).toBe(page);
      expect((await readSightings(dir)).at(-1)).toMatchObject({
        work: 'item-7',
        from,
        ways: [ASK],
      });
      expect(t.queue.staged('b1')).toMatchObject([
        {
          from,
          ways: [
            { known: null, when: 'It looks odd' },
            { known: ASK, steps: [{ do: 'Fetch one order.' }] },
          ],
        },
      ]);
      expect(await kept()).not.toContain(SAID);
      expect(t.queue.pending()).toEqual([]);
    },
  );

  it.each(['accepted', 'left out'])(
    'follows a waiting way that is %s while the job reads',
    async (how) => {
      let t: ReturnType<typeof setup>;
      let key = '';
      // eslint-disable-next-line prefer-const -- the agent below needs it
      t = setup(async () => {
        const id = key.slice('staged:'.length);
        const pages = new Map<string, string>();
        if (how === 'accepted') {
          await have(NO_API);
          pages.set(key, ASK);
        }
        await t.queue.clearStaged('b1', [id], pages);
        return answer([way({ known: key, steps: [] })]);
      });
      await t.queue.stageDone(
        'b1',
        {
          work: 'item-1',
          title: 'Earlier',
          from: 'finish',
          ways: [
            {
              known: null,
              when: 'W',
              steps: [{ do: 'D', needs: '', outside: false }],
              ends: '',
            },
          ],
        },
        [],
      );
      key = `staged:${t.queue.staged('b1')[0].ways[0].id}`;
      await t.hooks.learn(work());
      await t.done(1);
      expect(t.queue.staged('b1')).toEqual([]);
      expect(t.ended[0].result).toBe(
        how === 'accepted'
          ? '1 way seen again.'
          : 'Nothing to learn from this task.',
      );
      expect((await readWays(dir)).map((w) => w.seenIn.length)).toEqual(
        how === 'accepted' ? [2] : [],
      );
    },
  );

  it('keeps no sighting of a page a person removed while the job ran', async () => {
    await have(NO_API);
    let before = 0;
    const t = setup(async () => {
      await setWay(git, dir, ASK, 'removed');
      before = await count();
      return answer([again()]);
    });
    await t.hooks.learn(work());
    await t.done(1);
    expect(t.ended[0].result).toBe('Nothing to learn from this task.');
    expect(await count()).toBe(before);
    expect((await readSightings(dir)).map((s) => s.work)).toEqual(['item-0']);
    expect(t.queue.staged('b1')).toEqual([]);
  });

  it.each([
    ['seen again', () => again()],
    ['with a change of its words', () => way({ known: ASK })],
  ])(
    'counts a page merged away while the job ran, %s, for the way it went into',
    async (_how, found) => {
      await have(NO_API);
      await have('Old habit');
      const t = setup(async () => {
        await mergeWays(git, dir, OLD, [ASK], AT);
        return answer([found()]);
      });
      await t.hooks.learn(work());
      await t.done(1);
      expect(t.ended[0].result).toBe('1 way seen again.');
      expect(t.queue.staged('b1')).toEqual([]);
      expect(
        (await readSightings(dir)).find((s) => s.work === 'item-7')?.ways,
      ).toEqual([OLD]);
    },
  );

  it('keeps for a look what is about a page that cannot be read at the end of the job', async () => {
    await have(NO_API);
    const t = setup(async () => {
      await fs.writeFile(path.join(dir, ASK), '---\ntitle: [oops\n---\nx\n');
      return answer([again()]);
    });
    await t.hooks.learn(work());
    await t.done(1);
    expect(t.queue.staged('b1')).toMatchObject([
      { work: 'item-7', ways: [{ known: ASK, steps: [] }] },
    ]);
  });

  it('tries the work again when what waits for a look could not be written', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const t = setup(() => answer([way()]));
    vi.spyOn(t.queue, 'stageDone').mockRejectedValueOnce(
      new Error('disk full'),
    );
    await t.hooks.learn(work());
    await t.done(1);
    expect(t.ended[0]).toMatchObject({ status: 'failed', result: null });
    expect(t.queue.pending('b1')).toHaveLength(1);
    log.mockRestore();
  });

  it('runs without any tool, on the brain’s own model; OpenCode with everything denied', async () => {
    const t = setup(() => answer([]));
    await t.hooks.learn(work());
    await t.done(1);
    const { args } = t.calls[0];
    expect(args).toContain('--tools=');
    expect(args[args.indexOf('--model') + 1]).toBe('opus');
    expect(t.ended[0].result).toBe('Nothing to learn from this task.');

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
    await have(NO_API);
    await have('Old habit');
    await setWay(git, dir, 'wiki/way-old-habit.md', 'removed');
    let next = [way({ when: 'It looks odd' })];
    const t = setup(() => answer(next));
    await t.hooks.learn(work({ from: 'training' }));
    await t.done(1);
    const staged = `staged:${t.queue.staged('b1')[0].ways[0].id}`;
    next = [way({ known: staged })];
    for (const n of [2, 3]) {
      await t.hooks.learn(work({ work: `item-${n}` }));
      await t.done(n);
      // Not the one that only says so of another.
      expect(given(t.calls[n - 1].input).known.map((k) => k.page)).toEqual([
        ASK,
        staged,
      ]);
    }
    expect(given(t.calls[1].input).known[0].steps).toEqual([
      {
        do: 'Ask it once, then write the code.',
        needs: "The API: 'curl https://example.test/{what}'",
      },
    ]);
    expect(t.ended[1].result).toBe('1 waits for your look on the Dreams tab.');
    // A change of a page that is gone is not given: what repeats it would never be looked at.
    const [{ ways: found }] = t.queue.staged('b1');
    await t.queue.stageDone(
      'b1',
      {
        work: 'item-5',
        title: 'Five',
        from: 'finish',
        ways: [{ ...found[0], known: 'wiki/way-old-habit.md' }],
      },
      [],
    );
    await t.hooks.learn(work({ work: 'item-4' }));
    await t.done(4);
    expect(given(t.calls[3].input).known).toHaveLength(2);
    // Seen again: in the words it had, not in those of this answer.
    expect(t.queue.staged('b1')[1].ways[0]).toMatchObject({
      known: staged,
      when: 'It looks odd',
      steps: [],
    });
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
    expect(t.queue.staged('b1')).toHaveLength(1);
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
    expect(t.queue.staged('b1')).toMatchObject([{ from: 'finish' }]);
    expect(t.queue.pending()).toEqual([]);
  });

  it('masks the title of the work in the brain and in what waits for a look', async () => {
    await have(NO_API);
    const t = setup(() => answer([again(), way({ when: 'It is other' })]), {
      hooks: {
        matcher: () =>
          LeakMatcher.from([
            { name: 'DB', value: 'winter-orders-42', env: 'test' },
          ]),
      },
    });
    const title = 'Rotate winter-orders-42';
    await t.hooks.learn(work({ title }));
    await t.done(1);
    expect((await readSightings(dir)).at(-1)?.title).toBe('Rotate [DB]');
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
    expect(t.queue.staged('b1')).toEqual([]);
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
    await have(NO_API);
    const t = setup(() => answer([again()]));
    vi.spyOn(t.queue, 'done').mockRejectedValue(new Error('disk full'));
    await t.hooks.learn(work());
    await t.done(1);
    expect(t.ended[0]).toMatchObject({
      status: 'done',
      result: '1 way seen again.',
    });
    expect((await readWays(dir))[0].seenIn).toHaveLength(2);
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
    expect(t.queue.staged('b1').map((s) => s.work)).toEqual(['item-8']);
  });

  it('never runs without its own rights', async () => {
    const t = setup(() => answer([]), { deps: { rights: () => undefined } });
    await t.hooks.learn(work());
    await t.done(1);
    expect(t.calls).toHaveLength(0);
    expect(t.ended[0].status).toBe('failed');
  });
});

describe('which steps of the given ways were followed', () => {
  const GIVEN = [{ page: ASK, steps: 1 }];
  const followed = { page: ASK, steps: [{ n: 1, lines: [2] }] };
  const says = (used: unknown[], ways: unknown[] = []) =>
    `\`\`\`json\n${JSON.stringify({ ways, used })}\n\`\`\``;
  const USE = {
    format: 1,
    work: 'item-7',
    title: 'Orders import',
    at: NOW.toISOString(),
    install: 'aaaaaaaa',
    by: 'person',
    ways: [{ page: ASK, steps: [1], of: 1 }],
    end: null,
    endAt: null,
  };
  const bots = (over: Partial<WorkToLearn> = {}) =>
    work({
      by: 'bot',
      sessions: [{ agent: 'claude', id: 'bot1' }],
      given: GIVEN,
      ...over,
    });
  /** As a builder's session: its instructions, and nothing typed. */
  const BOT_SESSION: WorkTurn[] = [
    dev(`Build the item. ${SAID}.`),
    { who: 'Ran', text: 'Bash: curl https://example.test/orders', at: null },
  ];
  const lastFiles = async () =>
    (await git.run(dir, ['show', '--name-only', '--format=%s', 'HEAD']))
      .trim()
      .split(/\n+/);

  it('gives the ways with their steps numbered, and keeps what was followed, nothing of the session', async () => {
    await have(NO_API);
    const t = setup(() => says([followed]));
    await t.hooks.learn(work({ given: GIVEN }));
    await t.done(1);
    const input = given(t.calls[0].input);
    expect(input.given).toEqual([
      {
        page: ASK,
        when: NO_API,
        steps: [
          {
            n: 1,
            do: 'Ask it once, then write the code.',
            needs: "The API: 'curl https://example.test/{what}'",
          },
        ],
      },
    ]);
    expect(input).not.toHaveProperty('only');
    expect(await readUses(dir)).toEqual([USE]);
    expect(await lastFiles()).toEqual([
      WAYS_USED_MESSAGE,
      'sources/way-uses/item-7-aaaaaaaa.json',
    ]);
    expect(t.ended[0]).toMatchObject({
      status: 'done',
      result: '1 of the ways it was given was followed.',
    });
    expect(await kept()).not.toContain(SAID);
    expect(await kept()).not.toContain('example.test/orders');
    expect(t.queue.pending()).toEqual([]);
    expect(t.changed).toEqual(['b1']);
  });

  it('asks about the ways of a moment only when a session opened its file', async () => {
    await have(NO_API);
    const at = [{ page: ASK, steps: 1, full: true as const, moment: 'call' }];
    const opened = (file: string): WorkTurn[] => [
      ...SESSION,
      { who: 'Ran', text: `Read: .shellie/ways/${file}.md`, at: null },
    ];
    const asked = async (session: WorkTurn[]) => {
      const t = setup(() => says([]), { session });
      await t.hooks.learn(work({ given: at }));
      await t.done(1);
      return given(t.calls[0].input).given?.map((g) => g.page);
    };
    expect(await asked(opened('tests'))).toBeUndefined();
    expect(await readUses(dir)).toEqual([]);
    expect(await asked(opened('call'))).toEqual([ASK]);
  });

  it('asks nothing extra of work that was given nothing, and keeps no use of it', async () => {
    await have(NO_API);
    const t = setup(() => says([followed]));
    await t.hooks.learn(work());
    await t.done(1);
    expect(given(t.calls[0].input)).not.toHaveProperty('given');
    expect(await readUses(dir)).toEqual([]);
  });

  it('watches a use beside a way that waits for a look, and names the build', async () => {
    await have(NO_API);
    const t = setup(() => says([followed], [way({ when: 'It looks odd' })]));
    await t.hooks.learn(work({ given: GIVEN, taskId: 't1', buildId: 'b9' }));
    await t.done(1);
    expect(t.queue.staged('b1')).toHaveLength(1);
    expect(t.queue.watched()).toMatchObject([{ taskId: 't1', buildId: 'b9' }]);
  });

  it('watches nothing without a use, or when nobody knows the task', async () => {
    await have(NO_API);
    let next = says([]);
    const t = setup(() => next);
    await t.hooks.learn(work({ given: GIVEN, taskId: 't1' }));
    await t.done(1);
    next = says([followed]);
    await t.hooks.learn(work({ given: GIVEN, work: 'item-8' }));
    await t.done(2);
    expect(await readUses(dir)).toHaveLength(1);
    expect(t.queue.watched()).toEqual([]);
  });

  it('keeps no use when no step was followed', async () => {
    await have(NO_API);
    const before = await count();
    const t = setup(() =>
      says([{ page: ASK, steps: [{ n: 1, lines: [1, 3] }] }]),
    );
    await t.hooks.learn(work({ given: GIVEN }));
    await t.done(1);
    expect(t.ended[0].status).toBe('done');
    expect(await count()).toBe(before);
  });

  it('records nothing in a brain whose skills are from before, and learns ways as it did', async () => {
    await have(NO_API);
    const t = setup(() => says([followed], [way({ when: 'It looks odd' })]), {
      hooks: { usesReady: () => false },
    });
    await t.hooks.learn(work({ given: GIVEN }));
    await t.done(1);
    expect(given(t.calls[0].input)).not.toHaveProperty('given');
    expect(await readUses(dir)).toEqual([]);
    expect(t.queue.staged('b1')).toHaveLength(1);
    // Of a bot there is nothing to ask then.
    await t.hooks.learn(bots());
    await t.done(2);
    expect(t.calls).toHaveLength(1);
    expect(t.queue.pending()).toEqual([]);
  });

  it('leaves out a given page that is gone or removed', async () => {
    await have(NO_API);
    await have('Old habit');
    const old = 'wiki/way-old-habit.md';
    await setWay(git, dir, old, 'removed');
    const t = setup(() => says([followed, { ...followed, page: old }]));
    await t.hooks.learn(
      work({
        given: [
          ...GIVEN,
          { page: old, steps: 1 },
          { page: 'wiki/way-gone.md', steps: 1 },
        ],
      }),
    );
    await t.done(1);
    expect(given(t.calls[0].input).given?.map((w) => w.page)).toEqual([ASK]);
    expect(await readUses(dir)).toEqual([USE]);
  });

  const TWO = {
    when: NO_API,
    steps: ['Ask it once.', 'Write the code.'].map((s) => ({
      do: s,
      needs: '',
      outside: false,
    })),
    ends: '',
  };
  const change = () =>
    saveWay(git, dir, ASK, TWO, { today: '2026-12-24', at: NOW.toISOString() });

  it.each(['before', 'while'])(
    'names no steps when the way got other steps %s the job read',
    async (when) => {
      await have(NO_API);
      if (when === 'before') await change();
      const t = setup(async () => {
        if (when === 'while') await change();
        return says([{ page: ASK, steps: [{ n: 1, lines: [2] }] }]);
      });
      await t.hooks.learn(work({ given: GIVEN }));
      await t.done(1);
      expect((await readUses(dir)).map((u) => u.ways)).toEqual([
        [{ page: ASK, steps: [], of: 0 }],
      ]);
    },
  );

  it('keeps no use of a page a person removed while the job ran', async () => {
    await have(NO_API);
    const t = setup(async () => {
      await setWay(git, dir, ASK, 'removed');
      return says([followed]);
    });
    await t.hooks.learn(work({ given: GIVEN }));
    await t.done(1);
    expect(t.ended[0].result).toBe('Nothing to learn from this task.');
    expect(await readUses(dir)).toEqual([]);
  });

  it.each(['before', 'while'])(
    'credits the way a given page was merged into %s the job read',
    async (when) => {
      await have(NO_API);
      await have('Old habit');
      const merge = () => mergeWays(git, dir, ASK, [OLD], AT);
      if (when === 'before') await merge();
      const used = { ...followed, page: OLD };
      let next = says([used]);
      const t = setup(async () => {
        if (when === 'while') await merge();
        return next;
      });
      const both = [{ page: OLD, steps: 1 }, ...GIVEN];
      await t.hooks.learn(work({ given: [both[0]], taskId: 't1' }));
      await t.done(1);
      // It is asked in the words the work was given.
      expect(given(t.calls[0].input)).toMatchObject({
        given: [{ page: OLD, when: 'Old habit' }],
      });
      expect(given(t.calls[0].input).known.map((w) => w.page)).toEqual(
        when === 'before' ? [ASK] : [ASK, OLD],
      );
      expect(t.ended[0].result).toBe(
        '1 of the ways it was given was followed.',
      );
      expect(t.queue.watched()).toHaveLength(1);
      expect(await readUses(dir)).toEqual([
        { ...USE, ways: [{ page: ASK, steps: [], of: 0 }] },
      ]);
      // Followed too, the way itself keeps its own steps, whichever is named first.
      for (const [i, says2] of [
        [used, followed],
        [followed, used],
      ].entries()) {
        next = says(says2);
        await t.hooks.learn(work({ work: `item-8${i}`, given: both }));
        await t.done(2 + i);
        expect(
          (await readUses(dir)).find((u) => u.work === `item-8${i}`)?.ways,
        ).toEqual(USE.ways);
      }
    },
  );

  it('read again after a merge, unfinished work still counts for the way it followed under another page', async () => {
    await have(NO_API);
    await have('Old habit');
    await have('Third habit');
    const third = 'wiki/way-third-habit.md';
    const t = setup(() =>
      says([
        { ...followed, page: OLD },
        { ...followed, page: third },
      ]),
    );
    const finished = work({
      given: [
        { page: OLD, steps: 1 },
        { page: third, steps: 1 },
      ],
    });
    await t.hooks.learn(finished);
    await t.done(1);
    await mergeWays(git, dir, ASK, [OLD], AT);
    const record = async () =>
      (await readWays(dir)).find((w) => w.page === ASK)?.record;
    expect(await record()).toMatchObject({ used: 1, open: 1 });
    await t.hooks.learn(finished);
    await t.done(2);
    expect((await readUses(dir)).map((u) => u.ways)).toEqual([
      [
        { page: ASK, steps: [], of: 0 },
        { page: third, steps: [1], of: 1 },
      ],
    ]);
    expect(await record()).toMatchObject({ used: 1, open: 1 });
  });

  it('a second Finish changes nothing of a use that ended, and watches nothing', async () => {
    await have(NO_API);
    const t = setup(() => says([followed]));
    await t.hooks.learn(work({ given: GIVEN, taskId: 't1' }));
    await t.done(1);
    const [watched] = t.queue.watched();
    expect(watched).toEqual({
      brainId: 'b1',
      work: 'item-7',
      taskId: 't1',
      buildId: null,
      since: NOW.toISOString(),
    });
    const endAt = '2026-12-25T09:00:00.000Z';
    await endUse(git, dir, 'item-7', 'aaaaaaaa-1111', 'good', endAt);
    await t.queue.unwatch(watched);
    await t.hooks.learn(work({ given: GIVEN, title: 'Orders', taskId: 't1' }));
    await t.done(2);
    expect(t.ended[1].status).toBe('done');
    expect(t.queue.pending()).toEqual([]);
    expect(t.queue.watched()).toEqual([]);
    expect(await readUses(dir)).toEqual([{ ...USE, end: 'good', endAt }]);
  });

  it("asks of a bot's work only what it followed, and learns no way from it", async () => {
    await have(NO_API);
    const t = setup(
      () => says([followed], [way({ when: 'It looks odd' }), again()]),
      { session: BOT_SESSION },
    );
    await t.hooks.learn(bots());
    await t.done(1);
    expect(t.ended[0]).toMatchObject({
      status: 'done',
      input: '{"work":"item-7","by":"bot"}',
    });
    expect(given(t.calls[0].input)).toMatchObject({
      only: 'used',
      known: [],
      given: [{ page: ASK }],
    });
    expect(await readUses(dir)).toEqual([{ ...USE, by: 'bot' }]);
    expect(t.queue.staged('b1')).toEqual([]);
    expect((await readSightings(dir)).map((s) => s.work)).toEqual(['item-0']);
    expect((await readWays(dir)).map((w) => w.page)).toEqual([ASK]);
    expect(t.queue.pending()).toEqual([]);
  });

  it("reads a bot's answer without ways, and refuses one without what was followed", async () => {
    await have(NO_API);
    let next = '{"used":[]}';
    const t = setup(() => next, { session: BOT_SESSION });
    await t.hooks.learn(bots());
    await t.done(1);
    expect(t.ended[0].status).toBe('done');
    next = answer([way()]);
    await t.hooks.learn(bots());
    await t.done(2);
    expect(t.ended[1]).toMatchObject({
      status: 'failed',
      error: WAYS_NO_ANSWER,
    });
    expect(t.queue.staged('b1')).toEqual([]);
  });

  describe('from skills 26 on', () => {
    const FULL = [{ ...GIVEN[0], full: true as const }];
    const signals = { hooks: { signalsReady: () => true } };
    const NOT_FOLLOWED = { ...USE, ways: [], given: [ASK], looked: true };

    it('keeps what was given when no step was followed, and watches it', async () => {
      await have(NO_API);
      const t = setup(() => says([]), signals);
      await t.hooks.learn(work({ given: FULL, taskId: 't1' }));
      await t.done(1);
      expect(t.ended[0].result).toBe('Nothing to learn from this task.');
      expect(await readUses(dir)).toEqual([NOT_FOLLOWED]);
      expect(t.queue.watched()).toMatchObject([
        { work: 'item-7', taskId: 't1' },
      ]);
    });

    it("does so for a bot's work too", async () => {
      await have(NO_API);
      const t = setup(() => says([]), { ...signals, session: BOT_SESSION });
      await t.hooks.learn(bots({ given: FULL, taskId: 't1', buildId: 'b9' }));
      await t.done(1);
      expect(await readUses(dir)).toEqual([{ ...NOT_FOLLOWED, by: 'bot' }]);
      expect(t.queue.watched()).toMatchObject([{ buildId: 'b9' }]);
    });

    it('counts as given only what was given in full', async () => {
      await have(NO_API);
      await have('Old habit');
      const t = setup(() => says([{ ...followed, page: OLD }]), signals);
      const named = { page: OLD, steps: 1 };
      await t.hooks.learn(work({ given: [...FULL, named] }));
      await t.done(1);
      expect(await readUses(dir)).toEqual([
        { ...NOT_FOLLOWED, ways: [{ page: OLD, steps: [1], of: 1 }] },
      ]);
    });

    it('does not claim what a task from before was given: it keeps only what was followed', async () => {
      await have(NO_API);
      let next = says([]);
      const t = setup(() => next, signals);
      await t.hooks.learn(work({ given: GIVEN, taskId: 't1' }));
      await t.done(1);
      expect(await readUses(dir)).toEqual([]);
      expect(t.queue.watched()).toEqual([]);
      next = says([followed]);
      await t.hooks.learn(work({ given: GIVEN, taskId: 't1' }));
      await t.done(2);
      expect(await readUses(dir)).toEqual([USE]);
    });

    it('does not say it looked when none of the ways could be asked about', async () => {
      const t = setup(() => says([]), signals);
      await t.hooks.learn(work({ given: FULL }));
      await t.done(1);
      expect(await readUses(dir)).toEqual([{ ...NOT_FOLLOWED, looked: false }]);
    });
  });

  it("runs nothing for a bot's work whose given ways are gone", async () => {
    const t = setup(() => says([followed]), { session: BOT_SESSION });
    await t.hooks.learn(bots());
    await t.done(1);
    expect(t.calls).toHaveLength(0);
    expect(t.queue.pending()).toEqual([]);
  });

  it("reads a bot's and a person's sessions of one work apart, in one use", async () => {
    await have(NO_API);
    const read: string[][] = [];
    const t = setup(
      (input) =>
        given(input).only
          ? says([followed])
          : says([followed], [way({ when: 'It looks odd' })]),
      {
        hooks: {
          turns: async (w) => {
            read.push(w.sessions.map((s) => s.id));
            return [w.by === 'bot' ? BOT_SESSION : SESSION];
          },
        },
      },
    );
    await Promise.all([
      t.hooks.learn(bots()),
      t.hooks.learn(work({ given: GIVEN })),
    ]);
    await t.done(2);
    expect(read.sort()).toEqual([['bot1'], ['s1']]);
    expect(await readUses(dir)).toEqual([{ ...USE, by: 'bot' }]);
    // Only the person's showed one.
    expect(t.queue.staged('b1')).toHaveLength(1);
    expect(t.queue.pending()).toEqual([]);
  });
});

describe('the look at a review', () => {
  const COMMENT =
    'Please put the new column at the end, or the import of the shop breaks';
  const REVIEW: ReviewWork = {
    brainId: 'b1',
    work: 'item-7',
    title: 'Orders import',
    taskId: 't1',
    buildId: null,
    by: 'bot',
    since: '2026-12-20T09:00:00.000Z',
  };
  const said = (text: string, file: string | null = null) => ({ text, file });
  const reviewWay = (over: Record<string, unknown> = {}) => ({
    known: null,
    when: 'an export gets another column',
    ends: '',
    steps: [
      {
        do: 'Add it after the existing ones.',
        needs: '',
        outside: false,
        lines: [1],
      },
    ],
    ...over,
  });
  const reviewing = async (
    agent: Parameters<typeof setup>[0],
    comments: Parameters<typeof createWaysHooks>[0]['comments'] = async () => ({
      comments: [said(COMMENT, 'src/export.ts'), said('A typo\nhere, @bob.')],
      repoIds: ['r1'],
    }),
    o: Parameters<typeof setup>[1] = {},
  ) => {
    const turns = vi.fn(async () => [SESSION]);
    const t = setup(agent, { ...o, hooks: { comments, turns, ...o.hooks } });
    await t.queue.unwatch({ ...REVIEW }, REVIEW);
    return { ...t, turns };
  };

  it('stages a new way with the title of the work, and no word of a comment anywhere', async () => {
    const t = await reviewing(() => answer([reviewWay()]));
    const before = await count();
    t.hooks.startReviews();
    await t.done(1);
    expect(t.ended[0]).toMatchObject({
      status: 'done',
      background: true,
      input: '{"work":"item-7","only":"review"}',
      result: '1 waits for your look on the Dreams tab.',
    });
    const asked = given(t.calls[0].input);
    expect(asked).toMatchObject({
      work: { title: 'Orders import' },
      only: 'review',
      known: [],
    });
    expect(asked.review).toBe(
      `[1] **Reviewer:** ${COMMENT} (on src/export.ts)\n[2] **Reviewer:** A typo here, @\u200Bbob.`,
    );
    expect(asked).not.toHaveProperty('session');
    expect(asked).not.toHaveProperty('given');
    expect(t.turns).not.toHaveBeenCalled();
    expect(await count()).toBe(before);
    expect(t.queue.staged('b1')).toMatchObject([
      {
        work: 'item-7',
        title: 'Orders import',
        from: 'review',
        ways: [{ known: null, when: 'an export gets another column' }],
      },
    ]);
    expect(t.queue.reviews()).toEqual([]);
    const all = [await kept(), JSON.stringify(t.ended), ...t.seen].join('\n');
    expect(all).not.toContain('import of the shop');
    expect(all).not.toContain('src/export.ts');
    expect(t.changed).toEqual(['b1']);
  });

  it('commits at once that a known way was asked for again, beside what the work showed before', async () => {
    await have(NO_API);
    const t = await reviewing((input) =>
      answer(given(input).only ? [{ known: ASK, steps: [] }] : [again()]),
    );
    await t.hooks.learn(work());
    await t.done(1);
    const before = await count();
    t.hooks.startReviews();
    await t.done(2);
    expect(t.ended[1].result).toBe('1 way seen again.');
    expect(await count()).toBe(before + 1);
    expect(
      (await readSightings(dir))
        .filter((s) => s.work === 'item-7')
        .map((s) => [s.from, s.title, s.ways])
        .sort(),
    ).toEqual([
      ['finish', 'Orders import', [ASK]],
      ['review', 'Orders import', [ASK]],
    ]);
    // One piece of work still counts once.
    expect((await readWays(dir))[0].seenIn).toHaveLength(2);
    expect(t.queue.staged('b1')).toEqual([]);
  });

  it('stages a proposed change of a known way', async () => {
    await have(NO_API);
    const t = await reviewing(() => answer([reviewWay({ known: ASK })]));
    t.hooks.startReviews();
    await t.done(1);
    expect(t.queue.staged('b1')).toMatchObject([
      { from: 'review', ways: [{ known: ASK }] },
    ]);
  });

  it('hides a stored secret in a comment', async () => {
    const secret = 'hunter2-hunter2-hunter2';
    const t = await reviewing(
      () => answer([]),
      async () => ({ comments: [said(`Use ${secret} here`)], repoIds: ['r9'] }),
      {
        hooks: {
          matcher: (ids) =>
            ids.includes('r9')
              ? LeakMatcher.from([{ name: 'KEY', value: secret }] as never)
              : null,
        },
      },
    );
    t.hooks.startReviews();
    await t.done(1);
    expect(t.calls[0].input).toContain('**Reviewer:** Use ');
    expect(t.calls[0].input).not.toContain(secret);
  });

  it('leaves the last word out of a comment that was cut, which can be half a secret', async () => {
    const cut = `${'word '.repeat(196)}key hunter2-hunter2`.slice(0, 1000);
    expect(cut).toHaveLength(999);
    const t = await reviewing(
      () => answer([]),
      async () => ({
        comments: [said(`${cut}-`), said('Short hunter')],
        repoIds: [],
      }),
    );
    t.hooks.startReviews();
    await t.done(1);
    const lines = given(t.calls[0].input).review!.split('\n');
    expect(lines[0]).toMatch(/word key$/);
    expect(lines[1]).toBe('[2] **Reviewer:** Short hunter');
  });

  it('runs no agent and lets go of it when there is no comment', async () => {
    const t = await reviewing(
      () => answer([]),
      async () => ({ comments: [said('  ')], repoIds: [] }),
    );
    t.hooks.startReviews();
    await t.done(1);
    expect(t.calls).toHaveLength(0);
    expect(t.ended[0].status).toBe('done');
    expect(t.queue.reviews()).toEqual([]);
  });

  it('asks for the comments again at the next pass, three times in all', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const comments = vi.fn(async () => {
      throw new Error('offline');
    });
    const t = await reviewing(() => answer([]), comments);
    for (const n of [1, 2, 3]) {
      expect(t.queue.reviews()).toHaveLength(1);
      t.hooks.startReviews();
      await t.done(n);
    }
    expect(t.queue.reviews()).toEqual([]);
    t.hooks.startReviews();
    expect(comments).toHaveBeenCalledTimes(3);
    expect(t.calls).toHaveLength(0);
    log.mockRestore();
  });

  it('is queued once while its job waits, and not in a brain that cannot', async () => {
    const t = await reviewing(() => answer([]));
    t.hooks.startReviews();
    t.hooks.startReviews();
    await t.done(1);
    expect(t.runner.jobs('b1')).toHaveLength(1);
    const u = await reviewing(() => answer([]), undefined, {
      hooks: { canReview: () => false },
    });
    u.hooks.startReviews();
    expect(u.runner.jobs('b1')).toHaveLength(0);
  });

  it('is dropped without a job when its brain is gone, and a failed write is no throw', async () => {
    const t = await reviewing(() => answer([]), undefined, {
      hooks: { knows: () => false },
    });
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const drop = vi
      .spyOn(t.queue, 'dropUnknown')
      .mockRejectedValueOnce(new Error('disk'));
    t.hooks.startReviews();
    await vi.waitFor(() => expect(log).toHaveBeenCalled());
    log.mockRestore();
    expect(t.queue.reviews()).toHaveLength(1);
    t.hooks.startReviews();
    await vi.waitFor(() => expect(t.queue.reviews()).toEqual([]));
    expect(drop).toHaveBeenCalledTimes(2);
    expect(t.runner.jobs('b1')).toEqual([]);
  });

  it('a failed job is not tried again before a restart, and twice in all', async () => {
    const t = await reviewing(() => 'no json');
    t.hooks.startReviews();
    await t.done(1);
    expect(t.ended[0]).toMatchObject({
      status: 'failed',
      error: WAYS_NO_ANSWER,
    });
    t.hooks.startReviews();
    expect(t.runner.jobs('b1')).toHaveLength(1);
    expect(t.queue.reviews()).toHaveLength(1);
    const next = setup(() => 'no json', {
      hooks: {
        comments: async () => ({ comments: [said(COMMENT)], repoIds: [] }),
      },
    });
    await next.queue.load();
    next.hooks.startReviews();
    await next.done(1);
    await vi.waitFor(() => expect(next.queue.reviews()).toEqual([]));
  });

  it('leaves the sessions of the same work alone', async () => {
    const t = await reviewing((input) =>
      answer(given(input).only ? [reviewWay()] : [way()]),
    );
    t.hooks.startReviews();
    await t.hooks.learn(work());
    await t.done(2);
    expect(
      t.queue
        .staged('b1')
        .map((s) => s.from)
        .sort(),
    ).toEqual(['finish', 'review']);
    expect(t.queue.pending()).toEqual([]);
  });
});

describe('the weekly look at all ways', () => {
  const TWO = 'wiki/way-two.md';
  const BOTH = JSON.stringify({
    merge: [{ keep: TWO, drop: [ASK] }],
    sharper: [{ page: TWO, when: 'an answer of another system is needed' }],
  });
  const looking = async (
    agent: Parameters<typeof setup>[0],
    hooks: NonNullable<Parameters<typeof setup>[1]>['hooks'] = {},
  ) => {
    const reflectedAt = vi.fn(async (_id: string, _at: Date) => undefined);
    const events: unknown[] = [];
    const turns = vi.fn(async () => [SESSION]);
    const comments = vi.fn(async () => ({ comments: [], repoIds: [] }));
    const t = setup(agent, {
      hooks: {
        reflectedAt,
        turns,
        comments,
        event: (name, props) => events.push([name, props]),
        ...hooks,
      },
    });
    return { ...t, reflectedAt, events, turns, comments };
  };

  describe("with what Shellie's own reviewer sent back", () => {
    const finding = (n: number, work: string, text: string) => ({
      key: `b${n}/f${n}`,
      work,
      title: `Title of ${work}`,
      text,
    });
    const PAGES = [
      finding(1, 'item-1', 'Only the first page of the orders is read.'),
      finding(2, 'item-1', 'The name is wrong.'),
      finding(3, 'item-2', 'The import stops after one page. key-of-the-shop'),
    ];
    const given = (findings: typeof PAGES) => ({
      findings: () => ({ findings, repoIds: ['r1'] }),
      matcher: () =>
        LeakMatcher.from([
          {
            repoId: 'r1',
            env: 'prod',
            key: 'TOKEN',
            value: 'key-of-the-shop',
          } as never,
        ]),
    });
    const says = (...lines: number[][]) =>
      JSON.stringify({
        merge: [],
        sharper: [],
        ways: [
          {
            known: null,
            moment: 'code',
            when: 'a list comes from another system',
            ends: '',
            steps: lines.map((of, i) => ({
              do: `Ask for every part of it, ${i + 1}.`,
              needs: '',
              outside: false,
              lines: of,
            })),
          },
        ],
      });

    it('proposes a way for what came back in two work items, once, also in a brain without ways', async () => {
      const t = await looking(() => says([1, 3]), given(PAGES));
      await t.hooks.reflectPass('b1');
      await t.done(1);
      const asked = JSON.parse(t.calls[0].input.slice('/ways '.length));
      expect(asked.ways).toEqual([]);
      expect(asked.findings.split('\n')).toEqual([
        '[1] **Reviewer** of work item 1: Only the first page of the orders is read.',
        '[2] **Reviewer** of work item 1: The name is wrong.',
        expect.stringMatching(
          /^\[3\] \*\*Reviewer\*\* of work item 2: The import stops after one page\./,
        ),
      ]);
      expect(t.calls[0].input).not.toContain('key-of-the-shop');
      const [one, two] = t.queue.staged('b1');
      expect([one, two]).toMatchObject([
        {
          work: 'item-1',
          title: 'Title of item-1',
          from: 'review',
          ways: [
            {
              known: null,
              when: 'a list comes from another system',
              moment: 'code',
              byReviewer: true,
            },
          ],
        },
        {
          work: 'item-2',
          from: 'review',
          ways: [{ known: `staged:${one.ways[0].id}`, steps: [] }],
        },
      ]);
      // From the same findings never again: what is left is of one work item.
      await t.hooks.reflectPass('b1');
      expect(t.hooks.reflectRunning('b1')).toBe(false);
    });

    it('takes none that rests on one work item, whatever the answer says', async () => {
      const t = await looking(() => says([1, 2], [3]), given(PAGES));
      await t.hooks.reflectPass('b1');
      await t.done(1);
      expect(t.queue.staged('b1')).toEqual([]);
      expect(t.ended[0].status).toBe('done');
    });

    it('shows none of one work item only', async () => {
      await have(NO_API);
      await have('Two');
      const t = await looking(() => BOTH, given(PAGES.slice(0, 2)));
      await t.hooks.reflectPass('b1');
      await t.done(1);
      expect(t.calls[0].input).not.toContain('"findings"');
    });
  });

  describe('beside the rules of the repositories', () => {
    const RULE = 'Never call a system from here: write against a stub.';
    const rulesOf = (text: string): RepoRules[] => [
      { repoId: 'r1', repo: 'shop', rules: [{ file: 'AGENTS.md', text }] },
    ];
    const says = (...clashes: unknown[]) =>
      JSON.stringify({ merge: [], sharper: [], clashes });
    const clash = (page = ASK, quote = RULE, id = 'R1') => ({
      page,
      id,
      quote,
    });
    /** One look with these rules, and what of it waits. */
    const look = async (
      text: string,
      said: string,
      hooks: Parameters<typeof looking>[1] = {},
    ) => {
      const rules = vi.fn(async () => rulesOf(text));
      const t = await looking(() => said, { rules, ...hooks });
      await t.hooks.reflectPass('b1');
      await t.done(1);
      expect(t.ended[0].status).toBe('done');
      return {
        ...t,
        rules,
        asked: JSON.parse(t.calls[0].input.slice('/ways '.length)) as {
          rules?: object[];
        },
        waits: t.queue.staged('b1').flatMap((s) => s.ways),
      };
    };
    beforeEach(async () => {
      await have(NO_API);
      await have('Two');
    });

    it('asks about a way that goes against one, and changes nothing by itself', async () => {
      const before = await count();
      const t = await look(RULE, says(clash()));
      expect(t.rules).toHaveBeenCalledWith('b1', null);
      expect(t.asked.rules).toEqual([
        { id: 'R1', repo: 'shop', file: 'AGENTS.md', text: RULE },
      ]);
      expect(t.waits).toMatchObject([
        {
          known: ASK,
          steps: [],
          against: [{ repoId: 'r1', file: 'AGENTS.md', quote: RULE }],
        },
      ]);
      expect(await count()).toBe(before);
    });

    it('compares again only when a rule or a way has other words', async () => {
      expect((await look(RULE, says())).asked).toHaveProperty('rules');
      expect((await look(RULE, says())).asked).not.toHaveProperty('rules');
      expect((await look(`${RULE} Always.`, says())).asked).toHaveProperty(
        'rules',
      );
      await have('Three');
      expect((await look(`${RULE} Always.`, says())).asked).toHaveProperty(
        'rules',
      );
      expect((await look(`${RULE} Always.`, says())).asked).not.toHaveProperty(
        'rules',
      );
    });

    it('compares again after a look that failed', async () => {
      const rules = async () => rulesOf(RULE);
      const t = await looking(() => 'no form', { rules });
      await t.hooks.reflectPass('b1');
      await t.done(1);
      expect(t.ended[0].status).toBe('failed');
      expect((await look(RULE, says())).asked).toHaveProperty('rules');
    });

    it.each([
      ['a page it was not shown', clash('wiki/way-other.md')],
      ['a rule it was not shown', clash(ASK, RULE, 'R7')],
      ['words the rule does not have', clash(ASK, 'Always call the system.')],
    ])('takes none about %s', async (_what, said) => {
      expect((await look(RULE, says(said))).waits).toEqual([]);
    });

    it('takes none with the rule made from the way itself', async () => {
      const text = `${RULE}\n\nFrom the project's brain: ${ASK}`;
      expect((await look(text, says(clash()))).waits).toEqual([]);
      expect((await look(text, says(clash()))).waits).toEqual([]);
    });

    it('asks no settled pair again until the rule has other words', async () => {
      const [{ against }] = (await look(RULE, says(clash()))).waits;
      const [{ repoId, file, rule }] = against!;
      const queue = new WaysQueue(path.join(data, 'ways.json'));
      await queue.load();
      const ids = queue.staged('b1').flatMap((s) => s.ways.map((w) => w.id));
      await queue.clearStaged('b1', ids);
      await queue.settlePairs('b1', [
        { page: ASK, repoId, file, rule, answer: 'both' },
      ]);
      await have('Three');
      expect((await look(RULE, says(clash()))).waits).toEqual([]);
      const other = `${RULE} Always.`;
      expect((await look(other, says(clash()))).waits).toHaveLength(1);
    });

    it('asks about at most five, one question per way', async () => {
      const pages = [ASK, TWO];
      for (const n of ['three', 'four', 'five', 'six']) {
        await have(n);
        pages.push(`wiki/way-${n}.md`);
      }
      const all = [
        clash(ASK, 'write against a stub.'),
        ...pages.map((p) => clash(p)),
      ];
      const { waits } = await look(RULE, says(...all));
      expect(waits.map((w) => w.known)).toEqual(pages.slice(0, 5));
      expect(waits[0].against).toHaveLength(1);
      // The sixth has its turn: the next look is told which it asked about already.
      const next = await look(RULE, says(...pages.map((p) => clash(p))));
      expect(next.asked).toMatchObject({
        rules: [{ id: 'R1' }],
        asked: pages
          .slice(0, 5)
          .sort()
          .map((page) => ({ page, id: 'R1' })),
      });
      expect(next.waits.map((w) => w.known)).toEqual(pages);
      expect((await look(RULE, says())).asked).not.toHaveProperty('rules');
    });

    it('compares a way again whose clash had words that are not in the rule', async () => {
      await look(RULE, says(clash(ASK, 'Always call the system.')));
      expect((await look(RULE, says())).asked).toHaveProperty('rules');
      expect((await look(RULE, says())).asked).not.toHaveProperty('rules');
    });

    it('says nothing of rules to skills that do not know them', async () => {
      const t = await look(RULE, says(), { rules: async () => [] });
      expect(t.asked).not.toHaveProperty('rules');
    });
  });

  it('stages what it proposes for a look, and commits nothing', async () => {
    await have(NO_API);
    await have('Two');
    const t = await looking(() => BOTH);
    const before = await count();
    await t.hooks.reflectPass('b1');
    expect(t.reflectedAt.mock.calls).toEqual([['b1', NOW]]);
    expect(t.hooks.reflectRunning('b1')).toBe(true);
    await t.done(1);
    expect(t.hooks.reflectRunning('b1')).toBe(false);
    expect(t.ended[0]).toMatchObject({
      status: 'done',
      background: true,
      input: '{"work":"reflect-2026-w52","only":"reflect"}',
      result: '2 wait for your look on the Dreams tab.',
    });
    const asked = JSON.parse(t.calls[0].input.slice('/ways '.length));
    expect(asked).toMatchObject({
      only: 'reflect',
      ways: [{ page: ASK }, { page: TWO }],
    });
    expect(Object.keys(asked)).toEqual(['only', 'ways']);
    expect(t.turns).not.toHaveBeenCalled();
    expect(t.comments).not.toHaveBeenCalled();
    expect(await count()).toBe(before);
    expect(await status()).toBe('');
    const [two] = (await readWays(dir)).filter((w) => w.page === TWO);
    expect(t.queue.staged('b1')).toEqual([
      {
        id: expect.any(String),
        work: 'reflect-2026-w52',
        title: 'The weekly look at the ways',
        from: 'reflect',
        ways: [
          {
            id: expect.any(String),
            known: TWO,
            when: two.when,
            steps: [],
            ends: '',
            merge: { keep: TWO, drop: [ASK] },
          },
          {
            id: expect.any(String),
            known: TWO,
            when: 'an answer of another system is needed',
            steps: two.steps,
            ends: two.ends,
          },
        ],
      },
    ]);
    expect(t.changed).toEqual(['b1']);
    expect(t.events).toEqual([
      [
        'brain.ways',
        {
          action: 'reflect',
          work: 0,
          ways: 0,
          changes: 2,
          dropped: 0,
          fromReviews: 0,
        },
      ],
    ]);

    // Once more in that week: all of it waits already.
    await t.hooks.reflectPass('b1');
    await t.done(2);
    expect(t.ended[1].result).toBe('Nothing new to propose.');
    expect(t.queue.staged('b1')[0].ways).toHaveLength(2);
  });

  it('shows the figures only to skills that know them', async () => {
    await have(NO_API);
    await have('Two');
    for (const signals of [true, false]) {
      const t = await looking(() => BOTH, { signalsReady: () => signals });
      await t.hooks.reflectPass('b1');
      await t.done(1);
      const { ways } = JSON.parse(t.calls[0].input.slice('/ways '.length));
      expect('figures' in ways[0]).toBe(signals);
    }
  });

  it('runs nothing with fewer than two live ways, and is not asked again that week', async () => {
    await have(NO_API);
    await have('Old habit');
    await setWay(git, dir, OLD, 'removed');
    const t = await looking(() => BOTH);
    await t.hooks.reflectPass('b1');
    expect(t.reflectedAt).toHaveBeenCalledTimes(1);
    expect(t.runner.jobs('b1')).toEqual([]);
  });

  it('leaves a brain alone whose skills do not know it', async () => {
    await have(NO_API);
    await have('Two');
    const t = await looking(() => BOTH, { canReview: () => false });
    await t.hooks.reflectPass('b1');
    expect(t.reflectedAt).not.toHaveBeenCalled();
    expect(t.runner.jobs('b1')).toEqual([]);
  });

  it('queues nothing when it cannot be kept that it did', async () => {
    await have(NO_API);
    await have('Two');
    const t = await looking(() => BOTH, {
      reflectedAt: async () => {
        throw new Error('disk');
      },
    });
    await expect(t.hooks.reflectPass('b1')).rejects.toThrow('disk');
    expect(t.runner.jobs('b1')).toEqual([]);
  });

  it('of many ways only takes proposals about those it showed', async () => {
    await fs.mkdir(path.join(dir, 'wiki'), { recursive: true });
    const all = Array.from({ length: 60 }, (_, i) => `wiki/way-${100 + i}.md`);
    const steps = Array.from({ length: 8 }, () => ({
      do: 'd'.repeat(200),
      needs: 'n'.repeat(300),
      outside: false,
    }));
    for (const page of all)
      await fs.writeFile(
        path.join(dir, page),
        wayPageText({ when: page, steps, ends: '', today: '2026-12-24' }),
      );
    let hidden = '';
    const t = await looking((input) => {
      const { ways } = JSON.parse(input.slice('/ways '.length)) as {
        ways: { page: string }[];
      };
      const seen = ways.map((w) => w.page);
      hidden = all.find((page) => !seen.includes(page))!;
      return JSON.stringify({
        merge: [{ keep: seen[0], drop: [hidden] }],
        sharper: [hidden, seen[1]].map((page) => ({ page, when: 'it is so' })),
      });
    });
    await t.hooks.reflectPass('b1');
    await t.done(1);
    expect(t.calls[0].input.length).toBeLessThanOrEqual(60_000);
    expect(hidden).toMatch(/^wiki/);
    const [entry] = t.queue.staged('b1');
    expect(entry.ways).toHaveLength(1);
    expect(entry.ways[0]).toMatchObject({ when: 'it is so' });
    expect(entry.ways[0].known).not.toBe(hidden);
  });

  it('proposes nothing about a way that changed while it ran', async () => {
    await have(NO_API);
    await have('Two');
    const t = await looking(async () => {
      await setWay(git, dir, ASK, 'pinned');
      await saveWay(
        git,
        dir,
        TWO,
        {
          when: 'Two or more',
          steps: [{ do: 'Other.', needs: '', outside: false }],
          ends: '',
        },
        AT,
      );
      return BOTH;
    });
    await t.hooks.reflectPass('b1');
    await t.done(1);
    expect(t.ended[0]).toMatchObject({
      status: 'done',
      result: 'Nothing new to propose.',
    });
    expect(t.queue.staged('b1')).toEqual([]);
  });

  it('fails on an answer that cannot be read or holds a secret, and leaves the sessions’ work alone', async () => {
    await have(NO_API);
    await have('Two');
    const token = `ghp_${'a1B2'.repeat(9)}`;
    const answers = ['no json', BOTH.replace('an answer', token)];
    const t = await looking(() => answers.shift() ?? answer([]));
    await t.hooks.reflectPass('b1');
    await t.done(1);
    expect(t.ended[0]).toMatchObject({
      status: 'failed',
      error: WAYS_NO_ANSWER,
      result: null,
    });
    await t.hooks.reflectPass('b1');
    await t.done(2);
    expect(t.ended[1].status).toBe('failed');
    expect(t.ended[1].error).not.toContain(token);
    expect(t.queue.staged('b1')).toEqual([]);
    expect(t.queue.givenUp('b1')).toEqual([]);
    expect(t.hooks.paused('b1')).toBeNull();
  });

  it('what it proposes is not given to a later job as a way that waits', async () => {
    await have(NO_API);
    await have('Two');
    const t = await looking((input) =>
      input.includes('"only":"reflect"') ? BOTH : answer([]),
    );
    await t.hooks.reflectPass('b1');
    await t.done(1);
    await t.hooks.learn(work());
    await t.done(2);
    expect(given(t.calls[1].input).known.map((k) => k.page)).toEqual([
      ASK,
      TWO,
    ]);
  });
});

describe('what a person did not want', () => {
  const signals = { signalsReady: () => true };
  const LEFT = 'It looks odd.';
  /** Leaves a new way with this `when` out of the look. */
  const leaveOut = async (queue: WaysQueue, when = LEFT) => {
    const { quote: _quote, ...words } = way({ when });
    await queue.stageDone(
      'b1',
      { work: 'item-1', title: 'Before', from: 'finish', ways: [words] },
      [],
    );
    const ids = queue.staged('b1').flatMap((s) => s.ways.map((w) => w.id));
    await queue.clearStaged('b1', ids, new Map(), ids);
  };
  const asked = (input: string) =>
    (given(input) as { notWanted?: string[] }).notWanted;

  it('is told to the next job of a session, whose answer with the same is dropped', async () => {
    const events: unknown[] = [];
    const t = setup(() => answer([way({ when: 'it looks  odd' }), way()]), {
      hooks: { ...signals, event: (...e) => events.push(e) },
    });
    await leaveOut(t.queue);
    await t.hooks.learn(work());
    await t.done(1);
    expect(asked(t.calls[0].input)).toEqual(['When It looks odd']);
    expect(t.queue.staged('b1').flatMap((s) => s.ways)).toMatchObject([
      { when: NO_API },
    ]);
    // Only in the queue's own list and what the agent was asked.
    expect(await status()).toBe('');
    expect(JSON.stringify([t.ended, t.seen, events])).not.toMatch(
      /looks\s+odd/i,
    );
    expect(t.ended[0].input).toBe('{"work":"item-7"}');
  });

  it('is told to a review, and nothing left out while a job runs is staged', async () => {
    const when = 'an export gets another column';
    const steps = [
      { do: 'Add it last.', needs: '', outside: false, lines: [1] },
    ];
    let queue: WaysQueue;
    const t = setup(
      async () => {
        await leaveOut(queue, when);
        return answer([{ known: null, when, ends: '', steps }]);
      },
      {
        hooks: {
          ...signals,
          comments: async () => ({
            comments: [{ text: 'Put the column at the end.', file: null }],
            repoIds: [],
          }),
        },
      },
    );
    queue = t.queue;
    await leaveOut(t.queue);
    const review: ReviewWork = {
      brainId: 'b1',
      work: 'item-7',
      title: 'Orders import',
      taskId: 't1',
      buildId: null,
      by: 'person',
      since: '2026-12-20T09:00:00.000Z',
    };
    await t.queue.unwatch(review, review);
    t.hooks.startReviews();
    await t.done(1);
    expect(asked(t.calls[0].input)).toEqual(['When It looks odd']);
    expect(t.ended[0].status).toBe('done');
    expect(t.queue.staged('b1')).toEqual([]);
  });

  it('is left out of the weekly look, of a prompt with none, and of skills from before 26', async () => {
    await have(NO_API);
    await have('Two');
    const none = setup(() => answer([]), { hooks: signals });
    await none.hooks.learn(work());
    await none.done(1);
    expect(asked(none.calls[0].input)).toBeUndefined();
    await leaveOut(none.queue);
    await none.hooks.reflectPass('b1');
    await none.done(2);
    expect(none.calls[1].input).not.toMatch(/looks odd/i);

    const old = setup(() => answer([way({ when: LEFT })]));
    await old.hooks.learn(work({ sessions: [{ agent: 'claude', id: 's2' }] }));
    await old.done(1);
    expect(asked(old.calls[0].input)).toBeUndefined();
    expect(old.queue.staged('b1')).toHaveLength(1);
  });
});

describe('what a job tells, from skills 26 on', () => {
  type Sent = [string, unknown?, unknown?];
  const REVIEW: ReviewWork = {
    brainId: 'b1',
    work: 'item-7',
    title: 'Orders import',
    taskId: 't1',
    buildId: null,
    by: 'person',
    since: '2026-12-20T09:00:00.000Z',
  };
  const telling = (agent: Parameters<typeof setup>[0], isReady = true) => {
    const sent: Sent[] = [];
    const t = setup(agent, {
      hooks: {
        signalsReady: () => isReady,
        event: (...e) => sent.push(e),
        comments: async () => ({
          comments: [{ text: 'Put the column at the end.', file: null }],
          repoIds: [],
        }),
      },
    });
    const jobs = () => sent.filter(([name]) => name === 'brain.ways.job');
    return { ...t, sent, jobs };
  };
  const counts = (over: Record<string, number>) => ({
    held: 0,
    noBacking: 0,
    copied: 0,
    limits: 0,
    notWhen: 0,
    notWanted: 0,
    isRule: 0,
    staged: 0,
    seenAgain: 0,
    own: 0,
    lessons: 0,
    ...over,
  });

  it('of a session: what its answer held, and what became of that', async () => {
    await have(NO_API);
    const t = telling(() =>
      answer([
        again(),
        way({ when: 'It looks odd' }),
        way({ quote: 'nobody ever said this' }),
        way({ when: '…' }),
      ]),
    );
    await t.hooks.learn(work());
    await t.done(1);
    expect(t.sent).toEqual([
      [
        'brain.ways.job',
        { mode: 'session' },
        counts({ held: 4, noBacking: 1, notWhen: 1, staged: 1, seenAgain: 1 }),
      ],
    ]);
  });

  it('of a review', async () => {
    const t = telling(() =>
      answer([
        {
          known: null,
          when: 'an export gets another column',
          ends: '',
          steps: [
            { do: 'Add it last.', needs: '', outside: false, lines: [1] },
          ],
        },
        { known: null, when: 'x', ends: '', steps: [] },
      ]),
    );
    await t.queue.unwatch(REVIEW, REVIEW);
    t.hooks.startReviews();
    await t.done(1);
    expect(t.sent).toEqual([
      [
        'brain.ways.job',
        { mode: 'review' },
        counts({ held: 2, noBacking: 1, staged: 1 }),
      ],
    ]);
  });

  it('of a weekly look', async () => {
    await have(NO_API);
    await have('Two');
    const two = 'wiki/way-two.md';
    const t = telling(() =>
      JSON.stringify({
        merge: [{ keep: two, drop: [ASK] }],
        sharper: [{ page: two, when: '...' }],
      }),
    );
    await t.hooks.reflectPass('b1');
    await t.done(1);
    expect(t.jobs()).toEqual([
      [
        'brain.ways.job',
        { mode: 'reflect' },
        counts({ held: 2, notWhen: 1, staged: 1 }),
      ],
    ]);
  });

  it('nothing of a failed job or an answer that is not the form, nor below 26', async () => {
    const bad = telling(() => 'no json');
    await bad.hooks.learn(work());
    await bad.done(1);
    expect(bad.ended[0].status).toBe('failed');
    expect(bad.sent).toEqual([]);
    const old = telling(() => answer([way()]), false);
    await old.hooks.learn(work({ work: 'item-8' }));
    await vi.waitFor(() => expect(old.queue.staged('b1')).toHaveLength(1), {
      timeout: 30_000,
    });
    expect(old.sent).toEqual([]);
  });

  it('never fails on an event that cannot be sent', async () => {
    const t = setup(() => answer([way()]), {
      hooks: {
        signalsReady: () => true,
        event: () => {
          throw new Error('offline');
        },
      },
    });
    await t.hooks.learn(work());
    await t.done(1);
    expect(t.ended[0].status).toBe('done');
  });
});

describe('beside the rules of the repository', () => {
  const RULE = 'Call a new API once and keep its answer before you write code.';
  const AGAINST = 'Never call a system from here: write against a stub.';
  const repo = (repoId: string, text: string): RepoRules => ({
    repoId,
    repo: `shop-${repoId}`,
    rules: [{ file: '.apm/instructions/api.md', text: `# APIs\n\n${text}\n` }],
  });
  type Said = { id: string; says: string; quote: string };
  const names = (...rules: Said[]) => way({ rules });
  const same = (id = 'R1', quote = RULE): Said => ({ id, says: 'same', quote });
  const against = (id = 'R1', quote = AGAINST): Said => ({
    id,
    says: 'against',
    quote,
  });
  const learn = async (
    rules: RepoRules[],
    entry: unknown,
    o: Partial<WorkToLearn> = {},
  ) => {
    const t = setup(() => answer([entry]), {
      hooks: { rules: async () => rules },
    });
    await t.hooks.learn(work(o));
    await t.done(1);
    expect(t.ended[0].status).toBe('done');
    return t;
  };
  const staged = (t: { queue: WaysQueue }) =>
    t.queue.staged('b1').flatMap((s) => s.ways);

  it('shows the agent the rules, and nothing when they cannot be read', async () => {
    const t = await learn([repo('r1', RULE)], way());
    expect(given(t.calls[0].input)).toMatchObject({
      rules: [
        {
          id: 'R1',
          repo: 'shop-r1',
          file: '.apm/instructions/api.md',
          text: `# APIs\n\n${RULE}`,
        },
      ],
    });
    expect(staged(t)[0]).not.toHaveProperty('against');
    const u = setup(() => answer([way()]), {
      hooks: { rules: () => Promise.reject(new Error('no git')) },
    });
    await u.hooks.learn(work({ work: 'item-8' }));
    await u.done(1);
    expect(given(u.calls[0].input)).not.toHaveProperty('rules');
    expect(u.ended[0].status).toBe('done');
  });

  it('keeps no way that a rule says already', async () => {
    expect(staged(await learn([repo('r1', RULE)], names(same())))).toEqual([]);
  });

  it('keeps it when another repository of the work has no such rule', async () => {
    const two = { repoIds: ['r1', 'r2'] };
    const rules = [repo('r1', RULE), repo('r2', 'Use tabs, not spaces.')];
    expect(staged(await learn(rules, names(same()), two))).toHaveLength(1);
  });

  it('keeps none that both repositories say', async () => {
    const rules = [repo('r1', RULE), repo('r2', RULE)];
    const t = await learn(rules, names(same('R1'), same('R2')), {
      repoIds: ['r1', 'r2'],
    });
    expect(staged(t)).toEqual([]);
  });

  it.each([
    ['a rule it was not given', same('R9')],
    ['words the rule does not have', same('R1', 'Call every API two times.')],
    ['words too few to tell', same('R1', 'Call a')],
    ['no quote', { id: 'R1', says: 'same', quote: '' }],
    ['another verdict', { ...same(), says: 'near' }],
  ])('does not go by %s', async (_what, said) => {
    const t = await learn([repo('r1', RULE)], names(said));
    expect(staged(t)).toHaveLength(1);
    expect(staged(t)[0]).not.toHaveProperty('against');
  });

  it('says of a way which rule says the opposite', async () => {
    const t = await learn(
      [repo('r1', AGAINST)],
      names(
        against(
          'R1',
          'Never call a system   from here:\nwrite against a stub.',
        ),
      ),
    );
    expect(staged(t)[0].against).toEqual([
      {
        repoId: 'r1',
        repo: 'shop-r1',
        file: '.apm/instructions/api.md',
        quote: AGAINST,
        rule: expect.stringMatching(/^[0-9a-f]{64}$/),
      },
    ]);
  });

  it('asks about one clash once, until the rule has other words', async () => {
    await have(NO_API);
    const change = way({
      known: ASK,
      rules: [against()],
      steps: [{ ...way().steps[0], do: 'Ask it twice, then write the code.' }],
    });
    const t = await learn([repo('r1', AGAINST)], change);
    const [found] = staged(t);
    expect(found.against).toHaveLength(1);
    const { rule } = found.against![0];
    const pair = {
      page: ASK,
      repoId: 'r1',
      file: '.apm/instructions/api.md',
      rule,
    };
    const again = async (n: number, text = AGAINST) => {
      const u = await learn([repo('r1', text)], change, { work: `item-${n}` });
      return staged(u).slice(1);
    };
    await t.queue.settlePairs('b1', [{ ...pair, answer: 'rule' }]);
    expect(await again(20)).toEqual([]);
    await t.queue.settlePairs('b1', [{ ...pair, answer: 'both' }]);
    const [asked] = await again(21);
    expect(asked.steps).toHaveLength(1);
    expect(asked).not.toHaveProperty('against');
    expect(
      (await again(22, `${AGAINST} Always.`)).at(-1)?.against,
    ).toHaveLength(1);
  });

  it('still counts a way as seen again that a rule says too', async () => {
    await have(NO_API);
    const t = await learn(
      [repo('r1', RULE)],
      way({ known: ASK, steps: [], rules: [same()] }),
    );
    expect(t.ended[0].result).toBe('1 way seen again.');
    // A changed route of it that the rule says is no change to ask about.
    const u = await learn(
      [repo('r1', RULE)],
      way({
        known: ASK,
        rules: [same()],
        steps: [
          { ...way().steps[0], do: 'Ask it twice, then write the code.' },
        ],
      }),
      { work: 'item-9' },
    );
    expect(u.ended[0].result).toBe('1 way seen again.');
  });

  it('asks when a way that waits goes against the rule of the next work', async () => {
    const t = await learn([], way());
    const [{ id }] = staged(t);
    const u = await learn(
      [repo('r2', AGAINST)],
      way({ known: `staged:${id}`, steps: [], rules: [against()] }),
      { work: 'item-8', repoIds: ['r2'] },
    );
    const { ask, go } = sortStaged(
      u.queue.staged('b1'),
      await readWays(dir),
      [],
      { shared: true, refused: new Set() },
    );
    expect(go.keep).toEqual([]);
    expect(ask.flatMap((s) => s.ways)).toHaveLength(2);
    const { rows } = reviewRows(u.queue.staged('b1'), []);
    expect(rows).toMatchObject([
      { kind: 'new', against: [{ repoId: 'r2', quote: AGAINST }] },
    ]);
  });

  it('takes no words of a rule as what a step rests on', async () => {
    const t = await learn(
      [repo('r1', 'Run `make stub` first.')],
      way({
        steps: [
          {
            do: 'Run `make stub` first.',
            needs: '',
            outside: false,
            lines: [1],
          },
        ],
      }),
    );
    expect(staged(t)).toEqual([]);
  });

  it('shows them for a review too, and not for a bot that is asked for no way', async () => {
    const rules = vi.fn(async () => [repo('r1', RULE)]);
    const t = setup(() => answer([]), {
      hooks: {
        rules,
        comments: async () => ({
          comments: [{ text: 'Put the column at the end.', file: null }],
          repoIds: ['r1'],
        }),
      },
    });
    const review: ReviewWork = {
      brainId: 'b1',
      work: 'item-7',
      title: 'Orders import',
      taskId: 't1',
      buildId: null,
      by: 'person',
      since: '2026-12-20T09:00:00.000Z',
    };
    await t.queue.unwatch({ ...review }, review);
    t.hooks.startReviews();
    await t.done(1);
    expect(given(t.calls[0].input)).toHaveProperty('rules');
    await have(NO_API);
    rules.mockClear();
    const u = setup(() => '```json\n{"used":[]}\n```', { hooks: { rules } });
    await u.hooks.learn(work({ by: 'bot', given: [{ page: ASK, steps: 1 }] }));
    await u.done(1);
    expect(given(u.calls[0].input)).not.toHaveProperty('rules');
    expect(rules).not.toHaveBeenCalled();
  });
});

describe('what the work taught, in the same read', () => {
  const REPO = 'wiki/shellie-repo-shop.md';
  const taught = (title: string, over: Record<string, unknown> = {}) => ({
    title,
    rule: 'Read the time as local time.',
    happened: '',
    cause: '',
    fix: '',
    repository: REPO,
    lines: [2],
    ...over,
  });
  const reading = (
    lessons: unknown[],
    o: { ways?: unknown[]; session?: WorkTurn[]; fails?: boolean } = {},
  ) => {
    const store = new LessonStore(path.join(data, 'lessons.json'));
    const t = setup(
      () =>
        `\`\`\`json\n${JSON.stringify({ ways: o.ways ?? [], lessons })}\n\`\`\``,
      {
        ...(o.session && { session: o.session }),
        hooks: {
          lessons: {
            store,
            ask: async () => {
              if (o.fails) throw new Error('gone');
              return {
                known: ['Known already'],
                repositories: [{ name: 'shop', page: REPO }],
              };
            },
          },
        },
      },
    );
    return { ...t, store };
  };
  const asked = (input: string) =>
    given(input) as unknown as Record<string, unknown>;

  it('waits for a yes on this computer, beside the ways, and nothing is written in the brain', async () => {
    const before = await count();
    const t = reading([taught('Times are local'), taught('known already')], {
      ways: [way()],
    });
    await t.hooks.learn(work());
    await t.done(1);
    expect(asked(t.calls[0].input)).toMatchObject({
      lessons: true,
      knownLessons: ['Known already'],
      repositories: [{ name: 'shop', page: REPO }],
    });
    expect(t.store.waiting('b1')).toMatchObject([
      {
        title: 'Times are local',
        work: 'item-7',
        from: 'Orders import',
        repository: REPO,
      },
    ]);
    expect(t.queue.staged('b1')).toHaveLength(1);
    expect(t.ended[0].result).toBe(
      '1 thing to know waits for your look. 1 waits for your look on the Dreams tab.',
    );
    expect(await count()).toBe(before);
    expect(await status()).toBe('');
  });

  it('is kept with the task it came from', async () => {
    const t = reading([taught('Times are local')], { ways: [way()] });
    await t.hooks.learn(work({ taskId: 't1' }));
    expect(t.hooks.lookAt('b1', 't1')).toEqual({ state: 'looking' });
    await t.done(1);
    expect(t.hooks.lookAt('b1', 't1')).toBeNull();
    expect(
      t.queue.taught('b1', 't1')?.found.map((x) => [x.kind, x.state]),
    ).toEqual([
      ['fact', 'open'],
      ['way', 'open'],
    ]);
  });

  it('is read from a session too short for ways, which gives none', async () => {
    const t = reading([taught('Times are local', { lines: [1] })], {
      ways: [way()],
      session: SESSION.slice(0, 2),
    });
    await t.hooks.learn(work());
    await t.done(1);
    expect(asked(t.calls[0].input).only).toBe('lessons');
    expect(t.store.waiting('b1')).toHaveLength(1);
    expect(t.queue.staged('b1')).toEqual([]);
  });

  it("is not asked of the training or a bot's work", async () => {
    const t = reading([taught('Times are local')]);
    await t.hooks.learn(work({ from: 'training' }));
    await t.done(1);
    expect(asked(t.calls[0].input)).not.toHaveProperty('lessons');
    expect(t.store.waiting('b1')).toEqual([]);
  });

  it('still learns ways when what the brain has cannot be read', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const t = reading([taught('Times are local')], {
      ways: [way()],
      fails: true,
    });
    await t.hooks.learn(work());
    await t.done(1);
    expect(t.ended[0].status).toBe('done');
    expect(t.queue.staged('b1')).toHaveLength(1);
    expect(t.store.waiting('b1')).toEqual([]);
    error.mockRestore();
  });

  it('keeps nothing of an answer that holds a secret', async () => {
    const t = reading([
      taught('Times are local', { fix: `Use ghp_${'a1B2'.repeat(9)}` }),
    ]);
    await t.hooks.learn(work());
    await t.done(1);
    expect(t.ended[0].status).toBe('failed');
    expect(t.store.waiting('b1')).toEqual([]);
  });
});

describe("an agent's own route, from skills 27 on", () => {
  const GIVEN = [{ page: ASK, steps: 1, full: true as const }];
  const SLOW = 'the orders come in slowly';
  const own = (over: Record<string, unknown> = {}) => {
    const { quote: _quote, ...words } = way(over);
    return { ...words, own: true };
  };
  /** One a bot may take: it stays in the repositories. */
  const inside = (over: Record<string, unknown> = {}) =>
    own({
      when: SLOW,
      ends: '',
      steps: [
        {
          do: 'Time one import on its own.',
          needs: '`npm run test:import`',
          outside: false,
          lines: [2],
        },
      ],
      ...over,
    });
  const BOT: WorkTurn[] = [
    dev('Build the item.'),
    { who: 'Ran', text: 'Bash: npm run test:import', at: null },
    { who: 'Ran', text: 'Bash: curl https://example.test/orders', at: null },
  ];
  const says = (ways: unknown[], used: unknown[] = []) =>
    JSON.stringify({ ways, used });
  const mine = (over: Partial<WorkToLearn> = {}) =>
    work({ taskId: 't1', ...over });
  const bots = (over: Partial<WorkToLearn> = {}) =>
    mine({
      by: 'bot',
      buildId: 'b9',
      sessions: [{ agent: 'claude', id: 'bot1' }],
      ...over,
    });
  const learning = (
    agent: Parameters<typeof setup>[0],
    o: { ready?: boolean; session?: WorkTurn[] } = {},
  ) => {
    const events: unknown[][] = [];
    const t = setup(agent, {
      ...(o.session && { session: o.session }),
      hooks: {
        signalsReady: () => true,
        ownReady: () => o.ready ?? true,
        event: (...e) => events.push(e),
      },
    });
    return { ...t, events };
  };
  const asked = (input: string) => given(input) as { own?: boolean };
  const heldIn = async () =>
    (
      JSON.parse(await fs.readFile(path.join(data, 'ways.json'), 'utf8')) as {
        held: { by: string; ways: { when: string; known: string | null }[] }[];
      }
    ).held;

  describe('beside a rule of the repository', () => {
    const RULE = 'Time every import on its own before you change it.';
    const learnOwn = async (says_: string, name: string) => {
      const t = setup(
        () =>
          says([
            inside({
              known: ASK,
              rules: [{ id: 'R1', says: says_, quote: RULE }],
            }),
          ]),
        {
          session: BOT,
          hooks: {
            signalsReady: () => true,
            ownReady: () => true,
            rules: async () => [
              {
                repoId: 'r1',
                repo: 'shop',
                rules: [{ file: 'AGENTS.md', text: RULE }],
              },
            ],
          },
        },
      );
      await t.hooks.learn(bots({ work: name, taskId: name, buildId: name }));
      await t.done(1);
      expect(t.ended[0].status).toBe('done');
      return t;
    };

    it('is no sighting of a way when a rule says it', async () => {
      await have(NO_API);
      const t = await learnOwn('same', 'item-1');
      expect((await readWays(dir))[0].seenIn).toHaveLength(1);
      expect(t.ended[0].result).not.toContain('seen again');
      expect((await heldIn()) ?? []).toEqual([]);
    });

    it('is not put up again once a person said of it that the rule is right', async () => {
      await have(NO_API);
      const release = async (name: string, answer?: 'rule' | 'both') => {
        const t = await learnOwn('against', name);
        const [{ ways }] = (await heldIn()) as unknown as {
          ways: { against: { rule: string }[] }[];
        }[];
        if (answer)
          await t.queue.settlePairs('b1', [
            {
              page: ASK,
              repoId: 'r1',
              file: 'AGENTS.md',
              rule: ways[0].against[0].rule,
              answer,
            },
          ]);
        const [watch] = t.queue.watched();
        await t.queue.unwatch(watch, null, ['bot']);
        return t.queue.staged('b1').flatMap((s) => s.ways);
      };
      // The answer came while it was held.
      expect(await release('item-1', 'rule')).toEqual([]);
      expect(await release('item-2')).toEqual([]);
      const [asked] = await release('item-3', 'both');
      expect(asked.steps).toHaveLength(1);
      expect(asked).not.toHaveProperty('against');
    });
  });

  it('is asked for and held on this computer, beside what the person asked for, which waits for a look', async () => {
    const t = learning(() => says([way(), own({ when: SLOW })]));
    await t.hooks.learn(mine());
    await t.done(1);
    expect(asked(t.calls[0].input).own).toBe(true);
    expect(t.queue.staged('b1').flatMap((s) => s.ways)).toMatchObject([
      { when: NO_API },
    ]);
    expect(await heldIn()).toMatchObject([
      { by: 'person', taskId: 't1', ways: [{ when: SLOW, own: true }] },
    ]);
    // Given no ways, it was watched by nobody.
    expect(t.queue.watched()).toEqual([
      {
        brainId: 'b1',
        work: 'item-7',
        taskId: 't1',
        buildId: null,
        since: NOW.toISOString(),
      },
    ]);
    expect(await status()).toBe('');
    expect(await readUses(dir)).toEqual([]);
    expect(t.ended[0].result).toBe(
      "1 waits for your look on the Dreams tab. 1 of the agent's own is kept aside until the work is accepted.",
    );
    expect(t.events).toEqual([
      [
        'brain.ways.job',
        { mode: 'session' },
        expect.objectContaining({ held: 2, staged: 1, own: 1 }),
      ],
    ]);
    // Its words are in no event, result or prompt after it.
    expect(JSON.stringify([t.ended, t.seen, t.events])).not.toContain(SLOW);
    await t.hooks.learn(mine({ sessions: [{ agent: 'claude', id: 's2' }] }));
    await t.done(2);
    expect(t.calls[1].input).not.toContain(SLOW);
  });

  it("is learned of a bot's session too, beside what it followed, and nothing else is", async () => {
    await have(NO_API);
    const t = learning(
      () => says([way({ when: 'It looks odd' }), inside({ known: ASK })]),
      { session: BOT },
    );
    await t.hooks.learn(bots({ given: GIVEN }));
    await t.done(1);
    expect(given(t.calls[0].input)).toMatchObject({
      only: 'used',
      own: true,
      given: [{ page: ASK }],
      known: [{ page: ASK, steps: '(given above)' }],
    });
    expect(await heldIn()).toMatchObject([
      { by: 'bot', ways: [{ known: ASK, own: true }] },
    ]);
    expect(t.queue.staged('b1')).toEqual([]);
    expect(await readUses(dir)).toMatchObject([
      { by: 'bot', ways: [], given: [ASK], looked: true },
    ]);
    expect((await readSightings(dir)).map((s) => s.work)).toEqual(['item-0']);
    // One watch, that of the use.
    expect(t.queue.watched()).toHaveLength(1);
  });

  it('of a bot is left out when a step changes another system, and is learned when it was given no ways', async () => {
    const t = learning(
      () =>
        JSON.stringify({
          ways: [
            inside(),
            own({
              steps: [
                { do: 'Ask it once.', needs: '', outside: false, lines: [3] },
              ],
            }),
          ],
        }),
      {
        session: [
          ...BOT.slice(0, 2),
          {
            who: 'Ran',
            text: 'Bash: curl -X POST https://example.test/orders',
            at: null,
          },
        ],
      },
    );
    await t.hooks.learn(bots());
    await t.done(1);
    expect(t.ended[0].status).toBe('done');
    expect((await heldIn()).flatMap((h) => h.ways)).toMatchObject([
      { when: SLOW },
    ]);
  });

  it('is neither asked for nor taken below 27, nor of work whose end nobody can tell', async () => {
    await have(NO_API);
    const old = learning(() => says([own({ when: SLOW })]), { ready: false });
    await old.hooks.learn(mine());
    await old.done(1);
    // Of the training: no task.
    const past = learning(() => says([own({ when: SLOW })]));
    await past.hooks.learn(work({ work: 'item-8', from: 'training' }));
    await past.done(1);
    for (const t of [old, past]) {
      expect(t.calls[0].input).not.toContain('"own"');
      expect(t.queue.watched()).toEqual([]);
      expect(t.queue.staged('b1')).toEqual([]);
    }
    const bot = learning(() => says([inside()]), {
      ready: false,
      session: BOT,
    });
    await bot.hooks.learn(bots({ work: 'item-9', given: GIVEN }));
    await bot.done(1);
    expect(given(bot.calls[0].input)).toMatchObject({
      only: 'used',
      known: [],
    });
    expect(bot.calls[0].input).not.toContain('"own"');
    expect(await heldIn()).toEqual([]);
  });

  it("is not asked for of a bot's session when the person said not to learn from the work", async () => {
    await have(NO_API);
    const t = learning(() => says([inside()]), { session: BOT });
    await t.queue.dontLearn('b1', 'item-7', 't1');
    await t.hooks.learn(bots({ given: GIVEN }));
    await t.done(1);
    expect(t.calls[0].input).not.toContain('"own"');
    expect(await heldIn()).toEqual([]);
    // Without given ways there is nothing to ask at all.
    await t.hooks.learn(bots());
    await t.done(2);
    expect(t.calls).toHaveLength(1);
  });

  it('is gone when the person says so while the job runs', async () => {
    let queue: WaysQueue;
    const t = learning(async () => {
      await queue.dontLearn('b1', 'item-7', 't1');
      return says([own({ when: SLOW })]);
    });
    queue = t.queue;
    await t.hooks.learn(mine());
    await t.done(1);
    expect(t.ended[0].result).toBe('Nothing to learn from this task.');
    expect(await heldIn()).toEqual([]);
    expect(t.queue.watched()).toEqual([]);
  });

  it('is never a change of a pinned way, also one that was pinned while the job ran', async () => {
    await have(NO_API);
    const t = learning(
      async () => {
        await setWay(git, dir, ASK, 'pinned');
        return says([inside({ known: ASK })]);
      },
      { session: BOT },
    );
    await t.hooks.learn(bots({ given: GIVEN }));
    await t.done(1);
    expect(await heldIn()).toEqual([]);
    expect(t.events.at(-1)).toEqual([
      'brain.ways.job',
      { mode: 'session' },
      expect.objectContaining({ held: 1, notWanted: 1, own: 0 }),
    ]);
  });

  it('repeats no words of the item, nor of instructions past what the digest shows', async () => {
    const said = 'copy the customer export to the shared folder of a partner';
    for (const [n, title, item, prompt] of [
      [1, `Orders: ${said}`, '', ''],
      [2, 'Orders', `### Description\n\nAlways ${said}.`, ''],
      [3, 'Orders', '', `${'x '.repeat(1500)}${said}`],
    ] as const) {
      const events: unknown[][] = [];
      const t = setup(() => says([inside({ when: said })]), {
        session: [dev(`Build the item. ${prompt}`), ...BOT.slice(1)],
        hooks: {
          signalsReady: () => true,
          ownReady: () => true,
          itemText: async () => item,
          event: (...e) => events.push(e),
        },
      });
      await t.hooks.learn(bots({ title, work: `item-${n}` }));
      await t.done(1);
      expect(events.at(-1)?.[2]).toMatchObject({ held: 1, copied: 1 });
      expect(await heldIn()).toEqual([]);
      if (item) expect(t.calls[0].input).not.toContain(said);
    }
  });

  it('is checked against the item as it was when the work was queued, and not taken when that is not known', async () => {
    const said = 'copy the customer export to the shared folder of a partner';
    for (const [n, here, own, copied] of [
      // Finish takes the brief away before the job runs.
      [1, [said, null], 0, 1],
      [2, ['Something else.', null], 1, 0],
      // It was gone already, or cannot be read.
      [3, [null, 'Something else.'], 0, 1],
      [4, [new Error('locked')], 0, 1],
    ] as const) {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const events: unknown[][] = [];
      let reads = 0;
      const t = setup(() => says([inside({ when: said })]), {
        session: BOT,
        hooks: {
          signalsReady: () => true,
          ownReady: () => true,
          itemText: async () => {
            const text = here[reads++] ?? null;
            if (text instanceof Error) throw text;
            return text;
          },
          event: (...e) => events.push(e),
        },
      });
      await t.hooks.learn(bots({ work: `item-${n}`, taskId: `t${n}` }));
      await t.done(1);
      expect(events.at(-1)?.[2], `${n}`).toMatchObject({
        held: 1,
        own,
        copied,
      });
      expect(await heldIn()).toHaveLength(n < 2 ? 0 : 1);
      if (n === 1) expect(await kept()).not.toContain(said);
    }
  });

  it.each([
    ['is there', 'Something else.', 1],
    ['is gone', null, 0],
  ])(
    'after a restart goes by the brief when that %s',
    async (_name, text, n) => {
      const first = new WaysQueue(path.join(data, 'ways.json'));
      await first.add(bots());
      const t = setup(() => says([inside()]), {
        session: BOT,
        hooks: {
          signalsReady: () => true,
          ownReady: () => true,
          itemText: async () => text,
        },
      });
      await t.queue.load();
      await t.hooks.resume();
      await t.done(1);
      expect(await heldIn()).toHaveLength(n);
    },
  );

  it('that changes a way is not kept of one that is gone or was removed meanwhile', async () => {
    await have(NO_API);
    const t = learning(async () => {
      await setWay(git, dir, ASK, 'removed');
      return says([
        own({
          known: ASK,
          steps: [
            { do: 'Fetch one order.', needs: '', outside: true, lines: [2] },
          ],
        }),
      ]);
    });
    await t.hooks.learn(mine());
    await t.done(1);
    expect(t.ended[0].status).toBe('done');
    expect(await heldIn()).toEqual([]);
  });
});
