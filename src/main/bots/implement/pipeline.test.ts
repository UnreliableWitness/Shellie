import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  again,
  goOn,
  handedBack,
  holdsLane,
  owesDirection,
  type Build,
  type BuildIdea,
} from '../../../shared/botBuild';
import {
  aBuild,
  aCheck,
  aDone,
  aFinding,
  aRound,
  aSteer,
  anUnderstanding,
  aTest,
  FOUND,
} from '../../test-helpers/build';
import { BuildStore } from './BuildStore';
import {
  advance,
  BUILD_ROUND_MS,
  DIRECTION_MS,
  TIDY_MS,
  type AgentEnd,
  type BuildAsk,
  type Heard,
  type PipelineSteps,
  type ReviewWorld,
  type TidyAsk,
  type UnderstandAsk,
  UNDERSTAND_MS,
} from './pipeline';

const done = (over: Parameters<typeof aDone>[0] = {}): AgentEnd => ({
  end: 'report',
  text: JSON.stringify(aDone(over)),
});
const said = (o: object): AgentEnd => ({
  end: 'report',
  text: JSON.stringify(o),
});
const reviewed = (findings: object[] = [], met = true): AgentEnd =>
  said({
    criteria: [1, 2].map((criterion) => ({
      criterion,
      met: met || criterion === 1,
      says: criterion === 1 ? 'It does.' : 'So it is.',
      shows: [],
    })),
    findings,
  });
const FIX = {
  kind: 'must-fix',
  repo: 'shop-api',
  file: 'src/basket.ts',
  line: 12,
  says: 'An empty basket throws.',
};
const PLAN = [{ do: 'Take the old exporter back.', idea: null }];
const STEERED = {
  result: 'steered',
  direction: 'The old exporter stays.',
  plan: PLAN,
};
const NO_REPORT: AgentEnd = { end: 'report', text: '' };
const RED = aCheck({ state: 'failed', says: 'The tests fail.' });
const left = (files: string[]) =>
  aCheck({ what: 'clean', state: 'failed', says: 'Not committed.', files });

const IDEAS: BuildIdea[] = [
  {
    page: 'wiki/way-a.md',
    when: 'a total is wrong',
    as: 'rule',
    ended: 2,
    good: 1,
  },
];

const ASIDE = {
  repo: 'shop-api',
  repoId: 'r1',
  ref: 'refs/shellie/aside/b1/r1',
  commit: 'abc1234',
  files: ['src/basket.ts'],
  gone: [],
  more: 0,
  loose: 0,
};
const LEFT = [
  { repoId: 'r1', head: 'c2', branch: 'fix/7', tip: 'c2', files: [] },
];

/** One of `xs` per call, the last one again and again; a function is called. */
type Plan<T> = (T | ((signal: AbortSignal) => T | Promise<T>))[];

/** Steps over a small world: a store with the rules of the real one, a task, an item and two agents that do as planned. */
function world(plan: {
  start?: Build;
  /** With it the build has still to look for the cause. */
  understand?: Plan<AgentEnd>;
  direct?: Plan<AgentEnd>;
  build?: Plan<AgentEnd>;
  review?: Plan<AgentEnd>;
  check?: Plan<Awaited<ReturnType<PipelineSteps['check']>>>;
  /** With it the setting is on. */
  tidy?: Plan<AgentEnd>;
  tidySteps?: Partial<PipelineSteps['tidy']>;
  over?: Partial<PipelineSteps>;
}) {
  const w = {
    // Most of these are about what comes after it, as in a build from before there was such a step.
    kept: {
      ...(plan.understand
        ? {}
        : { understanding: anUnderstanding({ round: 0 }) }),
      ...(plan.start ?? aBuild()),
    },
    log: [] as string[],
    asks: [] as BuildAsk[],
    looks: [] as UnderstandAsk[],
    directs: [] as Parameters<PipelineSteps['direct']>[1][],
    tidyAsks: [] as TidyAsk[],
    saves: [] as Build[],
  };
  const turns = new Map<string, number>();
  const turn = async <T>(name: string, xs: Plan<T>, signal: AbortSignal) => {
    const n = turns.get(name) ?? 0;
    turns.set(name, n + 1);
    const x = xs[Math.min(n, xs.length - 1)];
    return typeof x === 'function'
      ? (x as (s: AbortSignal) => T | Promise<T>)(signal)
      : x;
  };
  const speak = async (kind: string, heard: Heard) => {
    await heard.session(`${kind}${turns.get(kind) ?? 0}`);
    await heard.used({ tokens: 4, eur: 0.25 });
    await heard.used({ tokens: 10, eur: 0.5 });
  };
  const steps: PipelineSteps = {
    save: async (b) => {
      if (!holdsLane(w.kept) && b.state !== w.kept.state)
        throw new Error('This build has ended.');
      w.kept = structuredClone(b);
      w.saves.push(w.kept);
      return w.kept;
    },
    kept: () => w.kept,
    now: () => Date.parse('2026-12-23T10:00:00Z'),
    findTask: async () => null,
    makeTask: async () => {
      w.log.push('make');
      return { ok: true, taskId: 't1' };
    },
    setupDone: async () => {
      w.log.push('setup');
      return { ok: true };
    },
    isStarted: async () => false,
    startItem: async () => {
      w.log.push('start');
      return { ok: true };
    },
    baseline: async () => {
      w.log.push('baseline');
      return { baseline: [aTest()], before: [] };
    },
    ideas: async () => IDEAS,
    understand: async (_, ask, heard, signal) => {
      w.log.push('understand');
      w.looks.push(ask);
      await speak('understand', heard);
      return turn('understand', plan.understand ?? [], signal);
    },
    direct: async (_, ask, heard, signal) => {
      w.log.push('direct');
      w.directs.push(ask);
      await speak('direct', heard);
      return turn('direct', plan.direct ?? [], signal);
    },
    build: async (_, ask, heard, signal) => {
      w.log.push('build');
      w.asks.push(ask);
      await speak('build', heard);
      return turn('build', plan.build ?? [done()], signal);
    },
    check: async (_, signal) => {
      w.log.push('check');
      return turn('check', plan.check ?? [[aCheck()]], signal);
    },
    since: () => Promise.reject(new Error('Nobody has it.')),
    unchanged: async () => true,
    reviewWorld: async () => ({
      changedFiles: { 'shop-api': ['src/basket.ts'] },
      trackedFiles: { 'shop-api': new Set(['src/basket.ts', 'src/other.ts']) },
      worktrees: { 'shop-api': '/t/shop-api' },
    }),
    review: async (_b, _w, heard, signal) => {
      w.log.push('review');
      await speak('review', heard);
      return turn('review', plan.review ?? [reviewed()], signal);
    },
    tidy: {
      wanted: async () => plan.tidy !== undefined,
      run: async (_, ask, heard, signal) => {
        w.log.push('tidy');
        w.tidyAsks.push(ask);
        await speak('tidy', heard);
        return turn('tidy', plan.tidy ?? [], signal);
      },
      left: async () => LEFT,
      files: async () => 3,
      aside: async () => [ASIDE],
      back: async () => {
        w.log.push('back');
        return true;
      },
      ...plan.tidySteps,
    },
    ...plan.over,
  };
  return {
    ...w,
    steps,
    get kept() {
      return w.kept;
    },
    end: (state: Build['state']) => (w.kept = { ...w.kept, state }),
    go: (signal = new AbortController().signal, b = w.kept) =>
      advance(b, steps, signal),
  };
}

const NEW = {
  step: 'task',
  taskId: null,
  setUp: false,
  started: false,
} as const;

describe('the arrows of the drawing', () => {
  it('goes from clear to ready', async () => {
    const w = world({ start: aBuild(NEW) });
    const b = await w.go();
    expect(w.log).toEqual([
      'make',
      'setup',
      'start',
      'baseline',
      'build',
      'check',
      'review',
    ]);
    expect(b).toMatchObject({
      state: 'ready',
      step: 'pull-request',
      taskId: 't1',
      setUp: true,
      started: true,
      waitsFor: null,
      reason: null,
      baseline: [aTest()],
      rounds: [
        {
          session: 'build0',
          reviewSession: 'review0',
          tokens: 20,
          eur: 1,
        },
      ],
    });
    expect(b.endedAt).not.toBeNull();
    expect(b.rounds[0].endedAt).not.toBeNull();
    expect(w.kept).toEqual(b);
    expect(w.asks[0]).toEqual({
      begins: false,
      resume: null,
      last: null,
      refused: null,
      cutOff: false,
      replies: [],
      timeLeftMs: BUILD_ROUND_MS,
    });
  });

  it('has saved where it is before every step', async () => {
    const at: Record<string, Partial<Build>> = {};
    const w = world({ start: aBuild(NEW) });
    for (const name of ['makeTask', 'setupDone', 'build', 'review'] as const) {
      const step = w.steps[name] as (...a: unknown[]) => unknown;
      Object.assign(w.steps, {
        [name]: (...a: unknown[]) => {
          expect(a[0]).toEqual(w.kept);
          at[name] = w.kept;
          return step(...a);
        },
      });
    }
    await w.go();
    expect(at.makeTask).toMatchObject({ step: 'task', state: 'running' });
    expect(at.setupDone).toMatchObject({ taskId: 't1', setUp: false });
    expect(at.build).toMatchObject({ step: 'build', rounds: [{}] });
    expect(at.review).toMatchObject({ step: 'review' });
    expect(at.review.rounds?.[0].report?.result).toBe('done');
  });

  it('does not start the item while it practises', async () => {
    const w = world({ start: aBuild({ ...NEW, practising: true }) });
    expect(await w.go()).toMatchObject({ state: 'ready', started: false });
    expect(w.log).not.toContain('start');
  });

  it('goes round for a failed check, in the same session and without a review', async () => {
    const w = world({ check: [[RED], [aCheck()]] });
    const b = await w.go();
    expect(w.log.join(' ')).toBe('build check baseline build check review');
    expect(w.asks[1]).toMatchObject({ resume: 'build0', cutOff: false });
    expect(w.asks[1].last?.checks).toEqual([RED]);
    expect(b.rounds).toHaveLength(2);
  });

  it.each([
    ['a must-fix', reviewed([FIX]), 'r1-1'],
    ['a criterion that is not met', reviewed([], false), 'r1-1'],
  ])('goes round for %s, and a new session reviews again', async (_, r, id) => {
    const answers = [{ finding: id, reason: 'It cannot be.' }];
    const w = world({
      build: [done(), done({ answers })],
      review: [r, reviewed()],
    });
    let seen: Build | undefined;
    const review = w.steps.review;
    w.steps.review = (b, ...rest) => {
      seen = b;
      return review(b, ...rest);
    };
    const b = await w.go();
    expect(b.state).toBe('ready');
    expect(w.asks[1].last?.review?.findings[0].id).toBe(id);
    expect(w.asks[1].resume).toBe('build0');
    expect(b.rounds.map((x) => x.reviewSession)).toEqual([
      'review0',
      'review1',
    ]);
    // The second reviewer has the answer to the first one's finding.
    expect(seen?.rounds[1].report).toMatchObject({ answers });
  });

  it('is stuck after three rounds, with what failed in the last', async () => {
    const w = world({
      check: [[RED], [aCheck()]],
      review: [reviewed([FIX])],
    });
    const b = await w.go();
    expect(b.rounds).toHaveLength(3);
    expect(b).toMatchObject({
      state: 'stuck',
      stuck: {
        reason:
          'Not done after 3 rounds. src/basket.ts: An empty basket throws.',
        question: null,
      },
    });
    expect(w.log.filter((x) => x === 'build')).toHaveLength(3);
  });

  it('names a failed check and an unmet criterion when it is stuck', async () => {
    const red = await world({ check: [[RED]] }).go();
    expect(red.stuck?.reason).toContain('shop-api: The tests fail.');
    const unmet = await world({ review: [reviewed([], false)] }).go();
    expect(unmet.stuck?.reason).toContain('Criterion 2 is not met: So it is.');
  });

  it('leaves alone a build that nothing goes on in', async () => {
    const w = world({ start: aBuild({ state: 'ready' }) });
    expect(await w.go()).toBe(w.kept);
    expect(w.saves).toEqual([]);
  });
});

describe('the task', () => {
  it('that was made before is found, not made twice', async () => {
    const w = world({
      start: aBuild(NEW),
      over: { findTask: async () => 't9', isStarted: async () => true },
    });
    expect(await w.go()).toMatchObject({ taskId: 't9', started: true });
    expect(w.log).not.toContain('make');
    expect(w.log).not.toContain('start');
  });

  it.each([
    ['cannot be made', { makeTask: async () => no('No room.') }, null],
    ['cannot be set up', { setupDone: async () => no('No room.') }, 't1'],
  ])('that %s fails the build, for the caller to clear up', async (_, o, t) => {
    const w = world({ start: aBuild(NEW), over: o });
    expect(await w.go()).toMatchObject({
      state: 'failed',
      reason: 'No room.',
      taskId: t,
      stuck: null,
      started: false,
      rounds: [],
    });
  });

  it.each([
    ['a task', { makeTask: async () => taken }],
    ['the item', { startItem: async () => taken }],
  ])('is let go when a person has %s by now', async (_, over) => {
    const b = await world({ start: aBuild(NEW), over }).go();
    expect(b).toMatchObject({ state: 'let-go', reason: 'Somebody has it.' });
  });

  it.each<[string, Partial<PipelineSteps>, string]>([
    [
      'the item cannot be started',
      { startItem: async () => no('Off.') },
      'Off.',
    ],
    [
      'the tests cannot be run',
      {
        baseline: async () => ({
          baseline: [aTest({ result: 'not-run', output: 'Waits for a yes.' })],
          before: [],
        }),
      },
      'The tests of shop-api could not be run here: Waits for a yes.',
    ],
    [
      'the disk is full',
      { baseline: () => Promise.reject(new Error('Full.')) },
      'Full.',
    ],
  ])('waits for the computer when %s', async (_, over, reason) => {
    const w = world({ start: aBuild(NEW), over });
    expect(await w.go()).toMatchObject({
      state: 'waiting',
      waitsFor: 'computer',
      reason,
      step: 'task',
      baseline: [],
    });
  });
});
const no = (reason: string) => ({ ok: false, reason }) as const;
const taken = { ok: false, taken: true, reason: 'Somebody has it.' } as const;

describe('how a call of the builder ends', () => {
  it('a refused report is asked for once more in the same session', async () => {
    const w = world({ build: [NO_REPORT, done()] });
    const b = await w.go();
    expect(b).toMatchObject({ state: 'ready', rounds: [{ refused: null }] });
    expect(w.asks[1]).toMatchObject({
      resume: 'build0',
      refused: 'There is no report.',
      cutOff: false,
    });
    // Both calls count.
    expect(b.rounds[0].tokens).toBe(30);
  });

  it('a second refusal uses the round up, and the next hears why', async () => {
    const w = world({ build: [NO_REPORT, NO_REPORT, done()] });
    const b = await w.go();
    expect(b.state).toBe('ready');
    expect(b.rounds).toHaveLength(2);
    expect(b.rounds[0]).toMatchObject({ usedUp: 'refused', report: null });
    expect(w.asks[2].refused).toBe('There is no report.');
    const never = await world({ build: [NO_REPORT] }).go();
    expect(never.stuck?.reason).toBe(
      "Not done after 3 rounds. The builder's report was not taken: There is no report.",
    );
  });

  it('is stuck when the builder says so, with its question', async () => {
    const report = {
      result: 'stuck',
      reason: 'Two totals.',
      question: 'Which one?',
      tried: 'Both.',
    };
    const b = await world({ build: [said(report)] }).go();
    expect(b).toMatchObject({
      state: 'stuck',
      stuck: { reason: 'Two totals.', question: 'Which one?' },
      rounds: [{ report: { result: 'stuck', tried: 'Both.' } }],
    });
    expect(b.stuck).toEqual({ reason: 'Two totals.', question: 'Which one?' });
    expect(b.rounds[0].endedAt).not.toBeNull();
  });

  it('starts a new session only when the old one is gone', async () => {
    const w = world({
      build: [done(), { end: 'session-gone' }, done()],
      check: [[RED], [aCheck()]],
    });
    const b = await w.go();
    expect(b.state).toBe('ready');
    expect(b.rounds).toHaveLength(2);
    expect(w.asks.map((a) => a.resume)).toEqual([null, 'build0', null]);
    expect(w.asks[2]).toMatchObject({ cutOff: true });
    expect(w.asks[2].last?.checks).toEqual([RED]);
  });

  it('uses a round up that ran its full time', async () => {
    const w = world({ build: [{ end: 'timeout' }, done()] });
    const b = await w.go();
    expect(b.state).toBe('ready');
    expect(b.rounds[0]).toMatchObject({ usedUp: 'time', report: null });
    expect(w.asks[1]).toMatchObject({ resume: 'build0', cutOff: true });
    const never = await world({ build: [{ end: 'timeout' }] }).go();
    expect(never.stuck?.reason).toContain('not done in the time');
  });
});

describe.each(['build', 'review'] as const)('a call to %s', (kind) => {
  const good = kind === 'build' ? done() : reviewed();
  const calls = (w: { log: string[] }) =>
    w.log.filter((x) => x === kind).length;

  it.each<[string, Plan<AgentEnd>[number]]>([
    ['fails', { end: 'failed', reason: 'No sign in.' }],
    ['throws', () => Promise.reject(new Error('No sign in.'))],
  ])('that %s makes the build wait, and uses no round', async (_, end) => {
    const w = world({ [kind]: [end, good] });
    expect(await w.go()).toMatchObject({
      state: 'waiting',
      waitsFor: 'computer',
      reason: 'No sign in.',
      step: kind,
      stuck: null,
    });
    const b = await w.go();
    expect(b).toMatchObject({ state: 'ready', reason: null });
    expect(b.rounds).toHaveLength(1);
    expect(b.rounds[0].tokens).toBe(30);
    expect(calls(w)).toBe(2);
  });

  it.each(['paused', 'restart'] as const)(
    'that is stopped (%s) goes on later',
    async (why) => {
      const c = new AbortController();
      const stop = (signal: AbortSignal): AgentEnd => {
        c.abort(why);
        expect(signal.aborted).toBe(true);
        return { end: 'failed', reason: 'Killed.' };
      };
      const w = world({ [kind]: [stop, good] });
      expect(await w.go(c.signal)).toMatchObject({
        state: 'waiting',
        waitsFor: why,
        reason: null,
        step: kind,
      });
      const b = await w.go();
      expect(b.state).toBe('ready');
      expect(b.rounds).toHaveLength(1);
      if (kind === 'build')
        expect(w.asks[1]).toMatchObject({ resume: 'build0', cutOff: true });
      else expect(b.rounds[0].reviewSession).toBe('review1');
    },
  );

  it('keeps a report that came as it was stopped', async () => {
    const c = new AbortController();
    const w = world({
      [kind]: [
        () => {
          c.abort();
          return good;
        },
      ],
    });
    await w.go(c.signal);
    expect((await w.go()).state).toBe('ready');
    expect(calls(w)).toBe(1);
  });

  it('holds no half report against an agent that was stopped', async () => {
    const c = new AbortController();
    const stop = (): AgentEnd => {
      c.abort();
      return NO_REPORT;
    };
    const w = world({ [kind]: [stop, NO_REPORT, good] });
    expect((await w.go(c.signal)).waitsFor).toBe('paused');
    const b = await w.go();
    expect(b.state).toBe('ready');
    expect(b.rounds).toHaveLength(1);
  });

  it('is stuck when a whole limit ended it twice', async () => {
    const w = world({ [kind]: [{ end: 'limit', unused: true }] });
    expect(await w.go()).toMatchObject({
      state: 'waiting',
      waitsFor: 'limit',
      step: kind,
    });
    const b = await w.go();
    expect(b.state).toBe('stuck');
    expect(b.stuck?.reason).toContain('too big for the limit');
    expect(b.rounds).toHaveLength(1);
  });

  it('only waits for a limit that was partly used', async () => {
    const w = world({
      [kind]: [
        { end: 'limit', unused: true },
        { end: 'limit', unused: false },
        { end: 'limit', unused: false },
        good,
      ],
    });
    for (let i = 0; i < 3; i++) expect((await w.go()).waitsFor).toBe('limit');
    expect(await w.go()).toMatchObject({ state: 'ready', fullLimits: 0 });
  });

  it('is stopped when a person ends the build, without a word', async () => {
    const w = world({
      over: {
        [kind]: async (...a: unknown[]) => {
          const [heard, signal] = a.slice(-2) as [Heard, AbortSignal];
          w.end('taken-over');
          await heard.used({ tokens: 1, eur: 0 });
          expect(signal.aborted).toBe(true);
          return { end: 'failed', reason: 'Killed.' };
        },
      },
    });
    const b = await w.go();
    expect(b.state).toBe('taken-over');
    expect(w.kept).toEqual(b);
  });

  it('knows no price when one call had none', async () => {
    const w = world({
      over: {
        [kind]: async (...a: unknown[]) => {
          await (a.at(-2) as Heard).used({ tokens: 7, eur: null });
          return good;
        },
      },
    });
    expect((await w.go()).rounds[0]).toMatchObject({ tokens: 17, eur: null });
  });
});

it('counts whole limits per step: one in building and one in the review are not two', async () => {
  const full: AgentEnd = { end: 'limit', unused: true };
  const w = world({ build: [full, done()], review: [full, reviewed()] });
  await w.go();
  expect(await w.go()).toMatchObject({ waitsFor: 'limit', step: 'review' });
  expect((await w.go()).state).toBe('ready');
});

describe('how a review ends', () => {
  it('a refused one is asked of a second reviewer, without a round', async () => {
    const b = await world({ review: [NO_REPORT, reviewed()] }).go();
    expect(b.state).toBe('ready');
    expect(b.rounds).toHaveLength(1);
    expect(b.rounds[0]).toMatchObject({
      reviewSession: 'review1',
      reviewRefused: null,
      tokens: 30,
    });
  });

  it('two refused ones wait for the computer, and then two more may come', async () => {
    const w = world({ review: [NO_REPORT, NO_REPORT, NO_REPORT, reviewed()] });
    expect(await w.go()).toMatchObject({
      state: 'waiting',
      waitsFor: 'computer',
      step: 'review',
      reason: 'Two reviews were not taken. The last one: There is no report.',
    });
    expect((await w.go()).state).toBe('ready');
    expect(w.log.filter((x) => x === 'build')).toHaveLength(1);
  });

  it('waits for the computer when its time is over', async () => {
    const w = world({ review: [{ end: 'timeout' }, reviewed()] });
    expect((await w.go()).waitsFor).toBe('computer');
    const b = await w.go();
    expect(b.state).toBe('ready');
    expect(b.rounds).toHaveLength(1);
  });
});

describe("Shellie's own check", () => {
  it.each<[string, Plan<ReturnType<typeof aCheck>[]>[number], string]>([
    ['git fails', () => Promise.reject(new Error('No git.')), 'No git.'],
    [
      'commands wait for a yes',
      [aCheck({ state: 'skipped', computer: true, says: 'Say yes.' }), RED],
      'shop-api: Say yes.',
    ],
  ])('waits for the computer when %s', async (_, bad, reason) => {
    const w = world({ check: [bad, [aCheck()]] });
    expect(await w.go()).toMatchObject({
      state: 'waiting',
      waitsFor: 'computer',
      reason,
    });
    expect((await w.go()).state).toBe('ready');
    expect(w.log.join(' ')).toBe('build check check review');
  });

  it("waits for a person when only a person's files are not committed", async () => {
    const leftAlone = [{ repo: 'shop-api', file: 'notes.txt' }];
    const w = world({
      build: [done({ leftAlone })],
      check: [[left(['notes.txt'])], [aCheck()]],
    });
    const b = await w.go();
    expect(b).toMatchObject({ state: 'waiting', waitsFor: 'person' });
    expect(b.reason).toContain('shop-api/notes.txt');
    expect(b.rounds).toHaveLength(1);
    expect((await w.go()).state).toBe('ready');
    expect(w.log.join(' ')).toBe('build check check review');
  });

  it("goes round for the builder's own files", async () => {
    const w = world({ check: [[left(['a.ts'])], [aCheck()]] });
    expect((await w.go()).rounds).toHaveLength(2);
  });
});

it('keeps what a page has to say of a build that is ready', async () => {
  const note = { ...FIX, kind: 'note' };
  const outside = { ...note, file: 'src/other.ts' };
  const leftAlone = [{ repo: null, file: 'notes.txt' }];
  const red = aTest({ result: 'failed', failing: ['old'] });
  const none = aCheck({ state: 'skipped', says: 'No test command.' });
  const w = world({
    start: aBuild({ ...NEW, repositories: ['shop-api', 'shop-web'] }),
    build: [done({ leftAlone, unchecked: ['The mail.'] })],
    check: [[none]],
    review: [reviewed([note, outside])],
    over: { baseline: async () => ({ baseline: [red], before: [] }) },
  });
  expect(await w.go()).toMatchObject({
    state: 'ready',
    baseline: [red],
    rounds: [
      {
        report: { leftAlone, unchecked: ['The mail.'] },
        checks: [none],
        review: {
          criteria: [{ noLines: true }, { noLines: true }],
          findings: [aFinding({ kind: 'note' })],
          dropped: { mustFix: 0, notes: 1 },
        },
      },
    ],
  });
});

describe('Try again', () => {
  it('gives three new rounds in the same task, with what was answered', async () => {
    const w = world({ check: [[RED]] });
    const stuck = await w.go();
    const next = again(stuck, ['The first total.']);
    expect(next).toMatchObject({
      state: 'running',
      step: 'build',
      stuck: null,
      endedAt: null,
      roundsBefore: 3,
      taskId: 't1',
    });
    w.end('running');
    const b = await w.go(undefined, next);
    expect(b.state).toBe('stuck');
    expect(b.rounds).toHaveLength(6);
    expect(w.asks[3]).toMatchObject({
      resume: 'build2',
      replies: ['The first total.'],
      last: { checks: [RED] },
    });
    // Its session knows them by now.
    expect(w.asks[4].replies).toEqual([]);
    expect(w.log).not.toContain('make');
  });

  it('goes on from a review that a limit ended', async () => {
    const full: AgentEnd = { end: 'limit', unused: true };
    const w = world({ review: [full, full, reviewed()] });
    await w.go();
    const stuck = await w.go();
    expect(stuck.state).toBe('stuck');
    w.end('running');
    expect((await w.go(undefined, again(stuck, []))).state).toBe('ready');
  });
});

describe('what cannot be saved', () => {
  it('stops the agent and waits, and goes on from what was saved', async () => {
    const w = world({});
    const { save } = w.steps;
    let full = false;
    const { build } = w.steps;
    w.steps.save = (b) =>
      full ? Promise.reject(new Error('The disk is full.')) : save(b);
    w.steps.build = async (b, ask, heard, signal) => {
      if (w.asks.length > 0) return build(b, ask, heard, signal);
      full = true;
      const end = await build(b, ask, heard, signal);
      expect(signal.aborted).toBe(true);
      return end;
    };
    expect(await w.go()).toMatchObject({
      state: 'waiting',
      waitsFor: 'computer',
      reason: 'The disk is full.',
    });
    expect(w.kept).toMatchObject({ state: 'running', rounds: [{ tokens: 0 }] });
    full = false;
    expect((await w.go()).rounds).toHaveLength(1);
  });

  it('works with the real store: stop, go on, and a person who takes over', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-pipeline-'));
    try {
      const store = new BuildStore(dir);
      await store.load();
      const real = {
        save: (b: Build) => store.save(b),
        kept: (id: string) => store.get(id),
      };
      const c = new AbortController();
      const w = world({
        over: real,
        build: [
          () => {
            c.abort('restart');
            return { end: 'failed', reason: '' };
          },
          done(),
        ],
        check: [[RED]],
      });
      const first = await store.save(
        aBuild({ ...NEW, understanding: anUnderstanding({ round: 0 }) }),
      );
      const waits = await w.go(c.signal, first);
      expect(waits.waitsFor).toBe('restart');
      const stuck = await w.go(undefined, waits);
      expect(stuck.state).toBe('stuck');
      expect(store.usedToday('implementer').tokens).toBe(40);

      const next = await store.reopen('b1', ['Yes.']);
      const { review } = w.steps;
      w.steps.check = async () => [aCheck()];
      w.steps.review = async (b, ...rest) => {
        await store.save({ ...b, state: 'taken-over' });
        return review(b, ...rest);
      };
      expect((await w.go(undefined, next)).state).toBe('taken-over');
      expect(store.get('b1')?.rounds).toHaveLength(4);
      // Three rounds more, and what the reviewer used until it heard of it.
      expect(store.usedToday('implementer').tokens).toBeGreaterThanOrEqual(50);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe('a failure that comes again', () => {
  const fails: AgentEnd = { end: 'failed', reason: 'Prompt is too long.' };

  it('asks for a person after three in a row, and goes on when one says so', async () => {
    const w = world({ check: [() => Promise.reject(new Error('No git.'))] });
    expect(await w.go()).toMatchObject({
      waitsFor: 'computer',
      failures: { count: 1, since: '2026-12-23T10:00:00.000Z' },
    });
    expect((await w.go()).waitsFor).toBe('computer');
    const b = await w.go();
    expect(b).toMatchObject({
      state: 'waiting',
      waitsFor: 'person',
      reason: 'No git.',
      failures: { count: 3 },
      stuck: null,
    });
    // Called again without a word of the person, it still asks for one.
    expect((await w.go()).waitsFor).toBe('person');
    expect(await w.go(undefined, goOn(w.kept))).toMatchObject({
      waitsFor: 'computer',
      failures: { count: 1 },
    });
  });

  it('is counted for one step only', async () => {
    const w = world({
      build: [fails, fails, done()],
      check: [() => Promise.reject(new Error('No git.')), [aCheck()]],
    });
    await w.go();
    await w.go();
    expect(await w.go()).toMatchObject({
      waitsFor: 'computer',
      failures: { count: 1 },
    });
    expect(await w.go()).toMatchObject({ state: 'ready', failures: null });
  });

  it('is one too when reviews are not taken, or run out of time', async () => {
    for (const end of [NO_REPORT, { end: 'timeout' } as const]) {
      const w = world({ review: [end] });
      await w.go();
      await w.go();
      expect((await w.go()).waitsFor).toBe('person');
    }
  });

  it('starts a new session after the old one failed twice', async () => {
    const w = world({
      build: [NO_REPORT, fails, fails, done()],
      check: [[RED], [aCheck()]],
    });
    await w.go();
    await w.go();
    const b = await w.go();
    expect(b.state).toBe('ready');
    expect(w.asks.map((a) => a.resume)).toEqual([
      null,
      'build0',
      'build1',
      null,
      'build3',
    ]);
    expect(w.asks[3]).toMatchObject({
      cutOff: true,
      refused: 'There is no report.',
    });
  });
});

describe('a person who ends the build while its task is made', () => {
  const ends = (w: ReturnType<typeof world>) => {
    w.end('let-go');
    return null;
  };

  it('finds no task made after it', async () => {
    const w = world({ start: aBuild(NEW) });
    w.steps.findTask = async () => ends(w);
    expect((await w.go()).state).toBe('let-go');
    expect(w.log).toEqual([]);
  });

  it('gets the id of a task from before that was only found now', async () => {
    const w = world({ start: aBuild(NEW) });
    w.steps.findTask = async () => {
      ends(w);
      return 't8';
    };
    expect(await w.go()).toMatchObject({ state: 'let-go', taskId: 't8' });
  });

  it('gets the id of the task that was made meanwhile', async () => {
    const w = world({ start: aBuild(NEW) });
    w.steps.makeTask = async () => {
      ends(w);
      return { ok: true, taskId: 't7' };
    };
    expect(await w.go()).toMatchObject({ state: 'let-go', taskId: 't7' });
  });

  it('does not find the item started', async () => {
    const w = world({ start: aBuild({ ...NEW, taskId: 't1', setUp: true }) });
    w.steps.isStarted = async () => ends(w) !== null;
    expect((await w.go()).state).toBe('let-go');
    expect(w.log).toEqual([]);
  });

  it('nor does a stop', async () => {
    const c = new AbortController();
    const w = world({ start: aBuild({ ...NEW, taskId: 't1', setUp: true }) });
    w.steps.isStarted = async () => {
      c.abort('paused');
      return false;
    };
    expect((await w.go(c.signal)).waitsFor).toBe('paused');
    expect(w.log).toEqual([]);
  });
});

describe('what was tested is what is reviewed', () => {
  /** `unchanged` as told, one answer per call. */
  const moved = (answers: boolean[], plan: Parameters<typeof world>[0] = {}) =>
    world({
      ...plan,
      over: { unchanged: async () => answers.shift() ?? true },
    });

  it('checks again before a review when something moved', async () => {
    const w = moved([false]);
    const b = await w.go();
    expect(w.log.join(' ')).toBe('build check check review');
    expect(b).toMatchObject({ state: 'ready', rounds: [{ recheck: false }] });
  });

  it('checks and reviews again when something moved during the review', async () => {
    const w = moved([true, false]);
    const b = await w.go();
    expect(w.log.join(' ')).toBe('build check review check review');
    expect(b.state).toBe('ready');
    expect(b.rounds).toHaveLength(1);
    expect(b.rounds[0].reviewSession).toBe('review1');
  });

  it('looks again after a wait', async () => {
    const answers = [true];
    const w = moved(answers, {
      review: [{ end: 'limit', unused: false }, reviewed()],
    });
    await w.go();
    answers.push(false);
    expect((await w.go()).state).toBe('ready');
    expect(w.log.join(' ')).toBe('build check review check review');
  });

  it('does not believe a look that was stopped', async () => {
    const c = new AbortController();
    const w = world({
      over: {
        unchanged: async (_, signal) => {
          c.abort('paused');
          return !signal.aborted;
        },
      },
    });
    expect(await w.go(c.signal)).toMatchObject({
      waitsFor: 'paused',
      step: 'review',
      rounds: [{ recheck: false }],
    });
  });

  it('asks the person for what turned up after a good check, not the builder', async () => {
    for (const bad of [
      left(['notes.txt']),
      aCheck({ what: 'branch', state: 'failed', says: 'On mine.' }),
    ]) {
      const w = moved([false], { check: [[aCheck()], [bad], [aCheck()]] });
      const b = await w.go();
      expect(b).toMatchObject({ state: 'waiting', waitsFor: 'person' });
      expect(b.reason).toMatch(/notes\.txt|On mine/);
      expect(b.rounds).toHaveLength(1);
      expect((await w.go()).state).toBe('ready');
      expect(w.log.filter((x) => x === 'build')).toHaveLength(1);
    }
  });

  it('goes round when the tests fail on what a person committed', async () => {
    const w = moved([false], { check: [[aCheck()], [RED], [aCheck()]] });
    expect((await w.go()).rounds).toHaveLength(2);
  });
});

describe('what needs a person at this computer', () => {
  const test = aTest({
    result: 'not-run',
    person: true,
    output: 'Waits for a yes.',
  });

  it('is asked of one, before the build and after a round', async () => {
    const first = await world({
      start: aBuild(NEW),
      over: { baseline: async () => ({ baseline: [test], before: [] }) },
    }).go();
    expect(first).toMatchObject({ waitsFor: 'person', failures: null });
    expect(first.reason).toContain('Waits for a yes.');
    const waits = aCheck({
      state: 'skipped',
      computer: true,
      says: 'Waits for a yes.',
      test,
    });
    const w = world({ check: [[waits], [aCheck()]] });
    expect(await w.go()).toMatchObject({
      waitsFor: 'person',
      reason: 'shop-api: Waits for a yes.',
      failures: null,
    });
    expect((await w.go()).state).toBe('ready');
  });
});

describe('the time of a round', () => {
  const MIN = 60_000;
  const timed = (minutes: number[], ends: AgentEnd[]) => {
    let now = 0;
    const w = world({ build: ends });
    const { build } = w.steps;
    w.steps.now = () => now;
    w.steps.build = async (...a) => {
      now += (minutes.shift() ?? 0) * MIN;
      return build(...a);
    };
    return w;
  };
  const leftOf = (w: ReturnType<typeof world>) =>
    w.asks.map((a) => a.timeLeftMs / MIN);

  const failure: AgentEnd = {
    end: 'failed',
    reason: 'The connection was lost.',
  };

  it('is what is left of it for a report asked again', async () => {
    const w = timed([30, 5], [NO_REPORT, done()]);
    const b = await w.go();
    expect(leftOf(w)).toEqual([90, 60]);
    expect(b.rounds[0].workedMs).toBe(35 * MIN);
  });

  it('counts a limit and a stop', async () => {
    const c = new AbortController();
    const w = timed(
      [30, 20, 5],
      [{ end: 'limit', unused: false }, failure, done()],
    );
    await w.go();
    const { build } = w.steps;
    w.steps.build = async (...a) => {
      const end = await build(...a);
      c.abort('paused');
      return end;
    };
    await w.go(c.signal);
    w.steps.build = build;
    await w.go();
    expect(leftOf(w)).toEqual([90, 60, 40]);
  });

  it.each([50, 95, 480])(
    'takes nothing for calls that failed after %i minutes: a person is asked',
    async (minutes) => {
      const w = timed(Array(3).fill(minutes), [failure]);
      await w.go();
      await w.go();
      const b = await w.go();
      expect(b).toMatchObject({
        state: 'waiting',
        waitsFor: 'person',
        reason: 'The connection was lost.',
        failures: { count: 3 },
        rounds: [{ workedMs: 0, usedUp: null, endedAt: null }],
      });
      expect(leftOf(w)).toEqual([90, 90, 90]);
    },
  );

  it('keeps the failures when a report between them is not taken', async () => {
    const w = timed([], [failure, failure, NO_REPORT, failure]);
    await w.go();
    await w.go();
    expect(await w.go()).toMatchObject({
      waitsFor: 'person',
      failures: { count: 3 },
    });
  });

  it('is over when all calls together took it', async () => {
    const w = timed([60, 30, 5], [NO_REPORT, NO_REPORT, done()]);
    w.steps.build = ((build) => async (b, ask, heard, signal) => {
      const end = await build(b, ask, heard, signal);
      return w.asks.length === 2 ? { end: 'limit', unused: false } : end;
    })(w.steps.build);
    await w.go();
    const b = await w.go();
    expect(b.rounds).toMatchObject([
      { usedUp: 'time', workedMs: 90 * MIN },
      { usedUp: null },
    ]);
    expect(leftOf(w)).toEqual([90, 30, 90]);
  });

  it('has no call that goes on once one failed', async () => {
    const w = world({
      build: [{ end: 'failed', reason: 'Lost.' }],
    });
    const b = await w.go();
    expect(b.state).toBe('waiting');
    expect(b.rounds[0]).toMatchObject({ callAt: null, workedMs: 0 });
  });

  it('keeps apart what the reviewer used and how long it took, and knows when a call began', async () => {
    const w = world({ build: [done()] });
    const { build, review } = w.steps;
    let now = 0;
    let began: string | null = null;
    w.steps.now = () => now;
    w.steps.build = (...a) => {
      now += 22 * MIN;
      return build(...a);
    };
    w.steps.review = (...a) => {
      began = w.kept.rounds[0].callAt;
      now += 4 * MIN;
      return review(...a);
    };
    const b = await w.go();
    expect(began).toBe(new Date(22 * MIN).toISOString());
    expect(b.rounds[0]).toMatchObject({
      tokens: 20,
      eur: 1,
      reviewTokens: 10,
      reviewEur: 0.5,
      workedMs: 22 * MIN,
      reviewMs: 4 * MIN,
      callAt: null,
    });
  });

  /** One call that speaks after ten minutes, and in which the computer then sleeps for eight hours. */
  const slept = async (before: boolean) => {
    let now = 0;
    const c = new AbortController();
    const w = world({ build: [failure, done()] });
    const { build } = w.steps;
    w.steps.now = () => now;
    w.steps.build = async (b, ask, heard, signal) => {
      if (w.asks.length > 0) return build(b, ask, heard, signal);
      now += 10 * MIN;
      const end = await build(b, ask, heard, signal);
      now += 5 * MIN;
      if (before) c.abort('restart');
      now += 480 * MIN;
      if (!before) c.abort('restart');
      return end;
    };
    expect((await w.go(c.signal)).waitsFor).toBe('restart');
    const b = await w.go();
    expect(b.state).toBe('ready');
    expect(b.rounds).toHaveLength(1);
    return leftOf(w);
  };

  it('does not run while the computer sleeps', async () => {
    // Stopped as it went to sleep: until then. Only as it woke: until it last said something.
    expect(await slept(true)).toEqual([90, 75]);
    expect(await slept(false)).toEqual([90, 80]);
  });

  it('is not used up by a sleep nobody noticed', async () => {
    const w = timed([480, 5], [NO_REPORT, done()]);
    const b = await w.go();
    expect(b.state).toBe('ready');
    expect(b.rounds).toHaveLength(1);
  });
});

it('starts no agent for a build that a person ended or that was stopped', async () => {
  for (const at of ['unchanged', 'reviewWorld'] as const)
    for (const how of ['end', 'stop']) {
      const c = new AbortController();
      const w = world({});
      const step = w.steps[at] as (...a: unknown[]) => unknown;
      Object.assign(w.steps, {
        [at]: async (...a: unknown[]) => {
          if (how === 'end') w.end('taken-over');
          else c.abort('paused');
          return step(...a);
        },
      });
      const b = await w.go(c.signal);
      expect(b.state).toBe(how === 'end' ? 'taken-over' : 'waiting');
      expect(w.log).not.toContain('review');
    }
  // Nor a new session in place of one that is gone.
  const w = world({
    build: [
      () => {
        w.end('taken-over');
        return { end: 'session-gone' };
      },
    ],
  });
  expect((await w.go()).state).toBe('taken-over');
  expect(w.asks).toHaveLength(1);
});

it('loses no must-fix when a round without a check came between', async () => {
  const w = world({
    build: [done(), { end: 'timeout' }, { end: 'session-gone' }, done()],
    review: [reviewed([FIX]), reviewed()],
  });
  expect((await w.go()).state).toBe('ready');
  expect(w.asks[3].resume).toBeNull();
  expect(w.asks[3].last?.review?.findings).toHaveLength(1);
});

it('counts whole limits only when they come one after the other', async () => {
  const full: AgentEnd = { end: 'limit', unused: true };
  const w = world({ build: [full, NO_REPORT, full, done()] });
  await w.go();
  expect(await w.go()).toMatchObject({ waitsFor: 'limit', fullLimits: 1 });
  // A call that found no room says nothing of the item.
  const v = world({ build: [full, { end: 'no-room' }, full] });
  await v.go();
  expect(await v.go()).toMatchObject({ waitsFor: 'limit', fullLimits: 1 });
  expect((await v.go()).state).toBe('stuck');
});

it('keeps the largest context of each part of a round', async () => {
  let calls = 0;
  const w = world({
    over: {
      build: async (_b, _a, heard) => {
        calls += 1;
        // Asked once more in the same round, with less before it.
        if (calls === 2) {
          await heard.used({ tokens: 10, eur: 1, peak: 30 });
          return done();
        }
        await heard.used({ tokens: 100, eur: 1, peak: 70 });
        await heard.used({ tokens: 200, eur: 1, peak: 90 });
        return NO_REPORT;
      },
      review: async (_b, _w, heard) => {
        await heard.used({ tokens: 50, eur: 1, peak: 40 });
        return reviewed();
      },
    },
  });
  expect((await w.go()).rounds[0].peaks).toEqual({ build: 90, review: 40 });
  expect(calls).toBe(2);
});

it('does not count what a call says after it ended', async () => {
  let late: Heard | undefined;
  const w = world({
    over: {
      build: async (_b, _a, heard) => {
        late = heard;
        await heard.used({ tokens: 100, eur: 1 });
        return done();
      },
      review: async (_b, _w, heard) => {
        await heard.used({ tokens: 50, eur: 1 });
        await late?.used({ tokens: 101, eur: 1 });
        await late?.session('other');
        return reviewed();
      },
    },
  });
  expect((await w.go()).rounds[0]).toMatchObject({
    tokens: 150,
    session: null,
  });
});

it("asks the review's question when the rounds are used up", async () => {
  const asks = (question: string | null): AgentEnd => {
    const r = reviewed([FIX]) as { text: string };
    return said({ ...JSON.parse(r.text), question });
  };
  const w = world({ review: [asks('Which total?'), asks(null)] });
  expect((await w.go()).stuck?.question).toBe('Which total?');
});

it("says that files left uncommitted may be a person's", async () => {
  const b = await world({ check: [[left(['a.ts'])]] }).go();
  expect(b.stuck?.reason).toContain("may be a person's");
});

it('takes the tests of a repository that came in later before the next round', async () => {
  const web = aTest({ repo: 'shop-web', repoId: 'r2', result: 'failed' });
  const baselines = [[aTest(), web]];
  const w = world({
    start: aBuild({ baseline: [aTest()] }),
    check: [[RED], [aCheck()]],
    over: {
      baseline: async (b) => ({
        baseline: baselines.shift() ?? b.baseline,
        before: b.before,
      }),
    },
  });
  let atSecond: Build | undefined;
  const { build } = w.steps;
  w.steps.build = (b, ...rest) => {
    atSecond = b;
    return build(b, ...rest);
  };
  await w.go();
  expect(atSecond?.rounds).toHaveLength(2);
  expect(atSecond?.baseline).toEqual([aTest(), web]);
});

/**
 * The same build, cut at one moment and then called again. The agents do what fits the round they are in, so the build
 * ends the same however often a call has to be made again.
 */
describe('a run that is cut off at any moment', () => {
  /** `end`: a person lets the build go. `deaf`: a step that is stopped still says something, and it is not true. */
  type How = 'stop' | 'deaf' | 'die' | 'end';
  type Cut = { at: number; when: 'before' | 'after'; how: How };
  type Last = 'clean' | 'must-fix';
  type Asked = { round: number; again: boolean; ask: BuildAsk; at: number };

  /** `tidies`: the setting is on, and whether what comes of it passes its check. */
  function cutWorld(
    last: Last,
    cut: Cut | null,
    start = aBuild(NEW),
    tidies: 'off' | 'good' | 'bad' = 'off',
  ) {
    /** The commit that is there. */
    let head = 'start';
    let n = 0;
    let dead = false;
    let kept = start;
    let task: string | null = start.taskId;
    let item = start.started;
    const did = { make: 0, start: 0, reported: 0, afterEnd: 0, tidied: 0 };
    let codeChanged = start.rounds.length > 0;
    const asked: Asked[] = [];
    const c = new AbortController();
    let die: () => void = () => undefined;
    const died = new Promise<'died'>((r) => (die = () => r('died')));
    const never = new Promise<never>(() => undefined);

    /** Every await of the pipeline goes through here. A process that died hears nothing more and saves nothing more. */
    const at = async <T>(effect: () => T | Promise<T>): Promise<T> => {
      if (dead) return never;
      const mine = ++n === cut?.at ? cut : null;
      const strike = () => {
        if (mine?.how === 'stop' || mine?.how === 'deaf') c.abort('paused');
        else if (mine?.how === 'end') {
          if (holdsLane(kept)) kept = { ...kept, state: 'let-go' };
        } else if (mine) {
          dead = true;
          die();
        }
      };
      if (mine?.when === 'before') strike();
      if (dead) return never;
      const result = await effect();
      if (mine?.when === 'after') strike();
      return dead ? never : result;
    };
    /** What a stopped step does: it rejects, or says what is not true. */
    const stoppable = <T>(signal: AbortSignal, untrue: T, act: () => T) =>
      at(() => act()).then((result) => {
        if (!signal.aborted) return result;
        if (cut?.how === 'deaf') return untrue;
        throw new Error('Stopped.');
      });
    const agent = async (
      kind: string,
      heard: Heard,
      signal: AbortSignal,
      act: () => AgentEnd,
    ): Promise<AgentEnd> => {
      const killed: AgentEnd =
        cut?.how === 'deaf' ? NO_REPORT : { end: 'failed', reason: 'Killed.' };
      if (signal.aborted) return killed;
      await heard.session(`${kind}${n}`);
      for (const tokens of [5, 10]) {
        if (signal.aborted) return killed;
        did.reported += 5;
        await heard.used({ tokens, eur: 0 });
      }
      return signal.aborted ? killed : act();
    };
    const lastOf = (b: Build) => b.rounds[b.rounds.length - 1];
    const steps: PipelineSteps = {
      save: (b) =>
        at(() => {
          if (!holdsLane(kept) && b.state !== kept.state)
            throw new Error('This build has ended.');
          return (kept = structuredClone(b));
        }),
      kept: () => kept,
      now: () => 0,
      findTask: () => at(() => task),
      makeTask: (_, signal) =>
        at(() => {
          if (signal.aborted) return no('git was killed.');
          did.make += 1;
          task = 't1';
          return { ok: true, taskId: 't1' };
        }),
      setupDone: (_, signal) =>
        at(() => (signal.aborted ? no('Stopped waiting.') : { ok: true })),
      isStarted: () => at(() => item),
      startItem: () =>
        at(() => {
          if (!holdsLane(kept)) return taken;
          did.start += 1;
          item = true;
          return { ok: true };
        }),
      baseline: (b, signal) =>
        stoppable(
          signal,
          { baseline: [aTest({ result: 'failed' })], before: [] },
          () => {
            if (b.rounds.length > 0) return b;
            expect(codeChanged).toBe(false);
            return { baseline: [aTest()], before: [] };
          },
        ),
      ideas: () => at(() => IDEAS),
      understand: (b, _ask, heard, signal) =>
        at(() =>
          agent('understand', heard, signal, () => {
            expect(b.rounds).toHaveLength(1);
            expect(codeChanged).toBe(false);
            return said(FOUND);
          }),
        ),
      direct: (b, _ask, heard, signal) =>
        at(() =>
          agent('direct', heard, signal, () => {
            expect(lastOf(b).workedMs).toBe(0);
            return b.steers?.[0].refused === null ? NO_REPORT : said(STEERED);
          }),
        ),
      build: (b, ask, heard, signal) => {
        const round = lastOf(b);
        const again = round.refused !== null;
        asked.push({ round: b.rounds.length, again, ask, at: n + 1 });
        return at(() =>
          agent('build', heard, signal, () => {
            expect(round.report).toBeNull();
            codeChanged = true;
            head = `built ${b.rounds.length}`;
            // The first report of the first round is not taken.
            return b.rounds.length === 1 && !again ? NO_REPORT : done();
          }),
        );
      },
      check: (b, signal) =>
        stoppable(signal, [RED], () =>
          b.rounds.length === 1 || (tidies === 'bad' && head === 'tidied')
            ? [RED]
            : [aCheck({ test: aTest({ commit: head }) })],
        ),
      since: () => Promise.reject(new Error('Nobody has it.')),
      unchanged: (b, signal) =>
        stoppable(
          signal,
          false,
          () => tidies === 'off' || lastOf(b).checks[0]?.test?.commit === head,
        ),
      tidy: {
        wanted: async () => tidies !== 'off',
        run: (b, _ask, heard, signal) =>
          at(() =>
            agent('tidy', heard, signal, () => {
              expect(b.tidy).toMatchObject({ at: 'working', round: 2 });
              did.tidied += 1;
              head = 'tidied';
              return said({ result: 'done' });
            }),
          ),
        // It is looked at after a stop too, so it is always true.
        left: () => at(() => [{ ...LEFT[0], head }]),
        files: (_, signal) => stoppable(signal, 99, () => 1),
        aside: (_, signal) => stoppable(signal, [], () => [ASIDE]),
        back: (b, signal) =>
          stoppable(signal, false, () => {
            expect(b.tidy?.aside).toEqual([ASIDE]);
            head = lastOf(b).checks[0].test?.commit ?? '';
            return true;
          }),
      },
      reviewWorld: (_, signal) =>
        stoppable<ReviewWorld>(
          signal,
          { changedFiles: {}, trackedFiles: {}, worktrees: {} },
          () => ({
            changedFiles: { 'shop-api': ['src/basket.ts'] },
            trackedFiles: { 'shop-api': new Set(['src/basket.ts']) },
            worktrees: { 'shop-api': '/t/shop-api' },
          }),
        ),
      review: (b, _w, heard, signal) =>
        at(() =>
          agent('review', heard, signal, () => {
            expect(lastOf(b).review).toBeNull();
            if (b.rounds.length === 2)
              return lastOf(b).reviewRefused === null
                ? NO_REPORT
                : reviewed([FIX]);
            return last === 'clean' || b.rounds.length > 3
              ? reviewed()
              : reviewed([FIX]);
          }),
        ),
    };
    return {
      did,
      asked,
      count: () => n,
      kept: () => kept,
      first: () => Promise.race([advance(kept, steps, c.signal), died]),
      /** Shellie started again: only what was saved is known. */
      next: () => {
        dead = false;
        return advance(kept, steps, new AbortController().signal);
      },
    };
  }
  /** The build without what differs when a call was made again. */
  const same = (b: Build) => ({
    ...b,
    rounds: b.rounds.map((r) => ({
      ...r,
      session: r.session !== null,
      reviewSession: r.reviewSession !== null,
      tokens: 0,
      reviewTokens: 0,
    })),
  });
  /** What an ask tells the builder, but for the session it goes on in. */
  const told = ({ round, again, ask }: Asked) => ({
    round,
    again,
    refused: ask.refused,
    replies: ask.replies,
    checks: ask.last?.checks ?? null,
    findings: ask.last?.review?.findings ?? null,
  });
  const cuts = function* (count: number, hows: How[]): Generator<Cut> {
    for (let at = 1; at <= count; at++)
      for (const when of ['before', 'after'] as const)
        for (const how of hows) yield { at, when, how };
  };
  const stuckBuild = async () => {
    const b = (await cutWorld('must-fix', null).first()) as Build;
    expect(b.state).toBe('stuck');
    return again(b, ['The first total.']);
  };

  const steeredBuild = async () =>
    handedBack(
      { ...(await stuckBuild()), steers: [aSteer()] },
      { note: 'Not this.', commits: [], files: [], changed: true },
      'x',
    );

  it.each<[string, Last, Build['state'], () => Promise<Build> | Build, number]>(
    [
      ['with a clean last review', 'clean', 'ready', () => aBuild(NEW), 3],
      ['to three rounds used up', 'must-fix', 'stuck', () => aBuild(NEW), 3],
      ['after Try again', 'must-fix', 'ready', stuckBuild, 4],
      ['after a hand back', 'must-fix', 'ready', steeredBuild, 4],
    ],
  )('ends as it would have, %s', async (_, last, state, begin, rounds) => {
    const start = await begin();
    const whole = cutWorld(last, null, start);
    const wanted = (await whole.first()) as Build;
    expect(wanted.state).toBe(state);
    expect(wanted.rounds).toHaveLength(rounds);
    // It has to be every moment: a run without a cut tells how many there are.
    expect(whole.count()).toBeGreaterThan(15);
    const before = start.rounds.reduce((sum, r) => sum + r.tokens, 0);

    for (const cut of cuts(whole.count(), ['stop', 'deaf', 'die'])) {
      const { how, when, at } = cut;
      const name = `${how} ${when} ${at}`;
      const w = cutWorld(last, cut, start);
      const first = await w.first();
      if (how === 'die') expect(first, name).toBe('died');
      else if ((first as Build).state !== state)
        expect(first, name).toMatchObject({
          state: 'waiting',
          waitsFor: 'paused',
          reason: null,
          failures: null,
        });
      const [atCut, asksBefore] = [w.kept(), w.asked.length];
      const b = await w.next();
      expect(same(b), name).toEqual(same(wanted));
      expect(w.kept(), name).toEqual(b);
      expect(w.did, name).toMatchObject(
        whole.did.make ? { make: 1, start: 1 } : { make: 0, start: 0 },
      );
      const saved = b.rounds.reduce((sum, r) => sum + r.tokens, 0) - before;
      // What was reported at the very moment it died is all that can be missing.
      const missing = w.did.reported - saved;
      expect([0, how === 'die' ? 5 : 0], name).toContain(missing);

      // The builder hears the same as it would have; after a cut in its round, also that there was one.
      for (const a of w.asked)
        expect(whole.asked.map(told), name).toContainEqual(told(a));
      const next = w.asked[asksBefore];
      const open = atCut.rounds.at(-1);
      // Cut while it still looked for the cause, it began to build after that.
      const built = atCut.understanding?.at === 'over' && !owesDirection(atCut);
      if (
        next &&
        built &&
        open &&
        open.endedAt === null &&
        open.report === null
      )
        expect(next.ask, name).toMatchObject({
          cutOff: true,
          resume: open.session,
        });
      else if (next) expect(next.ask.cutOff, name).toBe(false);
    }
  });

  it.each(['good', 'bad'] as const)(
    'tidies once and reviews what was checked, when what comes of it is %s',
    async (tidies) => {
      const start = aBuild(NEW);
      const whole = cutWorld('clean', null, start, tidies);
      const wanted = (await whole.first()) as Build;
      const good = tidies === 'good';
      expect(wanted).toMatchObject({
        state: 'ready',
        tidy: { at: 'over', came: good ? 'tidied' : 'tests' },
      });
      expect(wanted.rounds[1].checks[0].test?.commit).toBe(
        good ? 'tidied' : 'built 2',
      );
      const sameTidy = (b: Build) => ({
        ...same(b),
        tidy: b.tidy && { ...b.tidy, shared: false },
      });
      for (const cut of cuts(whole.count(), ['stop', 'deaf', 'die'])) {
        const name = `${cut.how} ${cut.when} ${cut.at}`;
        const w = cutWorld('clean', cut, start, tidies);
        await w.first();
        const b = await w.next();
        expect(b.state, name).toBe('ready');
        // Nobody knows what is whose after a crash, so then it is not put back but built on.
        if (b.tidy?.stayed)
          expect([tidies, cut.how], name).toEqual(['bad', 'die']);
        else expect(sameTidy(b), name).toEqual(sameTidy(wanted));
        expect(w.did.tidied, name).toBeLessThanOrEqual(2);
        if (cut.how !== 'die' && w.did.tidied !== 1)
          // Stopped in the very moment it ended: it is asked to go on, and finds nothing to do.
          expect(cut.when, name).toBe('after');
      }
    },
  );

  it('leaves a build to the person who ends it, with the task that was made', async () => {
    const whole = cutWorld('clean', null);
    await whole.first();
    for (const cut of cuts(whole.count(), ['end'])) {
      const name = `${cut.when} ${cut.at}`;
      const w = cutWorld('clean', cut);
      const b = (await w.first()) as Build;
      if (b.state === 'ready') {
        // It was done by then.
        expect(cut.at, name).toBe(whole.count());
        continue;
      }
      expect(b.state, name).toBe('let-go');
      expect(w.kept().state, name).toBe('let-go');
      expect(b.taskId, name).toBe(w.did.make === 1 ? 't1' : null);
      // At most the step it was in ended after it.
      expect(w.count() - cut.at, name).toBeLessThanOrEqual(6);
    }
  });
});

it('begins a round anew after one that a stuck build left open', async () => {
  const start = aBuild({
    rounds: [aRound({ session: 's1', endedAt: 'then', refused: 'Not JSON.' })],
  });
  const w = world({ start });
  expect((await w.go()).rounds).toHaveLength(2);
  expect(w.asks[0]).toMatchObject({ resume: 's1', refused: 'Not JSON.' });
});

/**
 * Whole builds over the real store, in which anything can happen at any moment: a commit or a file of a person, a stop,
 * an end, a failing agent, a clock that jumps. Always the same ones, as the seed is fixed. Each writes hundreds of
 * files, which takes long on a busy computer.
 */
it('is only ever ready with a clean check and a clean review of the commit that is there', async () => {
  let seed = 1;
  const chance = (): number => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-random-'));
  const seen = new Set<string>();
  try {
    for (let i = 0; i < 60; i++) {
      const store = new BuildStore(path.join(dir, String(i)));
      await store.load();
      const name = `run ${i}`;
      const endsAt = chance() < 0.4 ? Math.floor(chance() * 60) : -1;
      let [head, dirty, redAt, clock, moments] = [1, false, -1, 0, 0];
      let [task, item, ended]: [string | null, boolean, boolean] = [
        null,
        false,
        false,
      ];
      let [goodAt, reviewedAt] = [-1, -1];
      /** Every commit has a number of its own; how many of a person came since the tidier's last look. */
      let [commits, theirs] = [1, 0];
      let stop = new AbortController();

      const moment = async () => {
        moments += 1;
        clock += chance() * 1e6;
        if (chance() < 0.02) clock += 8 * 3600_000;
        if (chance() < 0.04) {
          head = ++commits;
          theirs += 1;
        }
        if (chance() < 0.03) dirty = true;
        else if (chance() < 0.3) dirty = false;
        if (chance() < 0.03) stop.abort(chance() < 0.5 ? 'paused' : 'restart');
        const b = store.get('b1');
        if (!ended && moments === endsAt && b && holdsLane(b)) {
          await store.save({ ...b, state: 'let-go' });
          ended = true;
        }
      };
      /** What must not begin after the build ended. */
      const begins = (what: string) =>
        expect(ended, `${name}: ${what}`).toBe(false);
      const badEnd = (): AgentEnd | null => {
        const x = chance();
        if (x < 0.06) return { end: 'failed', reason: 'Lost.' };
        if (x < 0.09) return { end: 'timeout' };
        if (x < 0.12) return { end: 'limit', unused: chance() < 0.5 };
        if (x < 0.14) return { end: 'no-room' };
        if (x < 0.18) return { end: 'session-gone' };
        return x < 0.22 ? NO_REPORT : null;
      };
      const speaks = async (heard: Heard, id: string) => {
        await moment();
        await heard.session(id);
        await moment();
        await heard.used({ tokens: 5, eur: 0 });
      };
      const steps: PipelineSteps = {
        save: (b) => store.save(b),
        kept: (id) => store.get(id),
        now: () => clock,
        findTask: async () => {
          await moment();
          return task;
        },
        makeTask: async () => {
          begins('a task');
          expect(task, name).toBeNull();
          task = 't1';
          await moment();
          return { ok: true, taskId: 't1' };
        },
        setupDone: async () => {
          await moment();
          return { ok: true };
        },
        isStarted: async () => {
          await moment();
          return item;
        },
        startItem: async () => {
          begins('the item');
          item = true;
          await moment();
          return { ok: true };
        },
        baseline: async (b) => {
          await moment();
          return {
            baseline: b.baseline.length > 0 ? b.baseline : [aTest()],
            before: [],
          };
        },
        ideas: async () => IDEAS,
        direct: () => Promise.reject(new Error('Nobody steered it.')),
        understand: async (b, _ask, heard) => {
          begins('a builder');
          expect(
            b.rounds.every((r) => !r.report || r.report.result === 'stuck'),
            name,
          ).toBe(true);
          await speaks(heard, `u${moments}`);
          return badEnd() ?? said(FOUND);
        },
        build: async (_b, _ask, heard) => {
          begins('a builder');
          await speaks(heard, `b${moments}`);
          head = ++commits;
          if (chance() < 0.2) redAt = head;
          await moment();
          return badEnd() ?? done();
        },
        tidy: {
          wanted: async () => i % 3 !== 0,
          run: async (b, _ask, heard) => {
            begins('a tidier');
            expect(
              b.rounds.every((r) => !r.review),
              name,
            ).toBe(true);
            await speaks(heard, `t${moments}`);
            if (chance() < 0.8) head = ++commits;
            if (chance() < 0.4) redAt = head;
            return badEnd() ?? done();
          },
          left: async () => {
            theirs = 0;
            return [
              {
                ...LEFT[0],
                head: String(head),
                files: dirty ? [{ file: 'x.txt', content: 'x' }] : [],
              },
            ];
          },
          files: async () => 1,
          // As the real one: only from exactly what was left.
          aside: async () => [ASIDE],
          back: async (b) => {
            await moment();
            const was = b.tidy?.left?.[0];
            if (was?.head !== String(head) || was.files.length > 0 !== dirty)
              return false;
            expect(theirs, `${name}: a person's commit`).toBe(0);
            head = Number(
              b.rounds.at(-1)?.checks.find((c) => c.test)?.test?.commit,
            );
            dirty = false;
            seen.add('put back');
            return true;
          },
        },
        check: async () => {
          const [commit, left_, red] = [head, dirty, head === redAt];
          await moment();
          if (!red && !left_) goodAt = commit;
          return [
            left_ ? left(['x.txt']) : aCheck({ what: 'clean' }),
            aCheck({
              state: red ? 'failed' : 'ok',
              test: aTest({ commit: String(commit) }),
            }),
          ];
        },
        since: () => Promise.reject(new Error('Nobody has it.')),
        // The look is at one moment, and nothing happens between it and its answer.
        unchanged: async (b) =>
          !dirty &&
          b.rounds.at(-1)?.checks.find((c) => c.test)?.test?.commit ===
            String(head),
        reviewWorld: async () => {
          await moment();
          return {
            changedFiles: { 'shop-api': ['src/basket.ts'] },
            trackedFiles: { 'shop-api': new Set<string>() },
            worktrees: {},
          };
        },
        review: async (_b, _w, heard) => {
          begins('a reviewer');
          const commit = head;
          await speaks(heard, `r${moments}`);
          await moment();
          const bad = badEnd();
          if (bad) return bad;
          const fix = chance() < 0.25;
          reviewedAt = fix ? -1 : commit;
          return reviewed(fix ? [FIX] : []);
        },
      };

      let b = await store.save(aBuild(NEW));
      for (let calls = 0; holdsLane(b); calls++) {
        expect(calls, name).toBeLessThan(200);
        stop = new AbortController();
        b = await advance(
          b.waitsFor === 'person' ? goOn(b) : b,
          steps,
          stop.signal,
        );
        seen.add(b.waitsFor ?? b.state);
      }
      expect(store.get('b1')?.state, name).toBe(b.state);
      expect(b.taskId, name).toBe(task);
      if (b.state === 'ready')
        expect([goodAt, reviewedAt, dirty], name).toEqual([head, head, false]);
    }
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
  // The runs are worth something only when all of it happened.
  expect([...seen].sort()).toEqual(
    expect.arrayContaining([
      'computer',
      'let-go',
      'limit',
      'paused',
      'person',
      'put back',
      'ready',
      'restart',
      'stuck',
    ]),
  );
}, 60_000);

describe('the hours of a build that costs nothing', () => {
  const T = Date.parse('2026-12-23T10:00:00Z');
  const MIN = 60_000;
  /** The builder works 5 minutes, the computer sleeps 3 hours, it works 2 more; the reviewer works 4. */
  const ran = async (over: Partial<Build>) => {
    let now = T;
    const w = world({
      start: aBuild(over),
      over: {
        now: () => now,
        build: async (_b, _a, heard) => {
          await heard.session('s1');
          await heard.mark('m1');
          now += 5 * MIN;
          await heard.used({ tokens: 1, eur: 0 });
          now += 180 * MIN;
          await heard.used({ tokens: 2, eur: 0 });
          now += 2 * MIN;
          return done();
        },
        review: async (_b, _w, heard) => {
          await heard.session('v1');
          await heard.mark('m2');
          now += 4 * MIN;
          return reviewed();
        },
      },
    });
    return (await w.go()).rounds[0];
  };

  it.each([{ practising: true }, { unbilled: true }])(
    'are kept on its rounds, without the time the computer slept: %o',
    async (over) => {
      const round = await ran(over);
      expect(round.stretches).toEqual([
        [T, T + 5 * MIN],
        [T + 185 * MIN, T + 187 * MIN],
        [T + 187 * MIN, T + 191 * MIN],
      ]);
      expect(round.mark).toBe('m2');
    },
  );

  it('are not kept of one that costs something: its agents tell them', async () => {
    expect((await ran({})).stretches).toBeUndefined();
  });
});

describe('tidying up before the review', () => {
  const TIDIED = said({ result: 'done', leftAlone: [] });
  /** The setting on. The commit that is there moves as in a real task: with a round, and with a tidying up. */
  const tidying = (
    plan: Parameters<typeof world>[0],
    changes = true,
    head = 'c1',
  ): ReturnType<typeof world> => {
    const w = world({ tidy: [TIDIED], ...plan });
    /** What the last check held for, and what the last one did that was not of a tidying up. */
    let [last, good] = ['c1', 'c1'];
    const { build, check, tidy } = w.steps;
    w.steps.build = (...a) => {
      head = `built ${w.log.length}`;
      return build(...a);
    };
    w.steps.check = (...a) => {
      last = head;
      if (a[0].tidy?.at !== 'check') good = head;
      return check(...a);
    };
    w.steps.unchanged = async (b) => {
      const tidies = b.tidy && b.tidy.at !== 'over';
      return head === (tidies ? good : last);
    };
    w.steps.tidy = {
      ...tidy,
      run: (...a) => {
        if (changes) head = `tidied ${w.log.length}`;
        return tidy.run(...a);
      },
      back: async (...a) => {
        const isBack = await tidy.back(...a);
        if (isBack) head = last = good;
        return isBack;
      },
    };
    return w;
  };
  const order = (w: { log: string[] }) => w.log.join(' ');

  it('does nothing while the setting is off, and keeps nothing of it', async () => {
    const w = world({});
    const b = await w.go();
    expect(order(w)).toBe('build check review');
    expect(b.tidy).toBeUndefined();
    expect(w.saves.some((s) => 'tidy' in s)).toBe(false);
  });

  it('tidies in the builder’s session, checks again and reviews that', async () => {
    const second = aCheck({ says: 'Of the tidied change.' });
    let seen: Build | undefined;
    const w = tidying({ check: [[aCheck()], [second]] });
    const { review } = w.steps;
    w.steps.review = (b, ...rest) => {
      seen = b;
      return review(b, ...rest);
    };
    const b = await w.go();
    expect(order(w)).toBe('build check tidy check review');
    expect(w.tidyAsks).toEqual([
      { resume: 'build0', cutOff: false, timeLeftMs: TIDY_MS },
    ]);
    expect(b).toMatchObject({
      state: 'ready',
      tidy: { round: 1, at: 'over', came: 'tidied', files: 3 },
    });
    expect(seen?.rounds[0].checks).toEqual([second]);
    // A round of the three it was not, and its tokens are the round's.
    expect(b.rounds).toHaveLength(1);
    expect(b.rounds[0]).toMatchObject({ tokens: 30, reviewTokens: 10 });
  });

  it('goes straight to the review when nothing changed', async () => {
    const w = tidying({}, false);
    const b = await w.go();
    expect(order(w)).toBe('build check tidy review');
    expect(b.tidy?.came).toBe('nothing');
  });

  it.each<[string, Plan<ReturnType<typeof aCheck>[]>[number], string]>([
    ['the tests fail', [RED], 'tests'],
    ['files are not committed', [left(['a.ts'])], 'check'],
    [
      'the tests cannot be run any more',
      [aCheck({ state: 'skipped', computer: true })],
      'check',
    ],
  ])('goes back when %s, and reviews that', async (_, bad, came) => {
    const w = tidying({ check: [[aCheck()], bad] });
    const b = await w.go();
    expect(order(w)).toBe('build check tidy check back review');
    expect(b).toMatchObject({
      state: 'ready',
      tidy: {
        at: 'over',
        came,
        stayed: null,
        free: false,
        aside: [ASIDE],
      },
    });
    expect(b.rounds[0].checks).toEqual([aCheck()]);
  });

  it.each<[AgentEnd, string]>([
    [{ end: 'timeout' }, 'time'],
    [{ end: 'failed', reason: 'It broke.' }, 'failed'],
    [{ end: 'limit', unused: true }, 'limit'],
  ])('goes back without a check after %o', async (end, came) => {
    const w = tidying({ tidy: [end] });
    const b = await w.go();
    expect(order(w)).toBe('build check tidy back review');
    expect(b).toMatchObject({
      state: 'ready',
      failures: null,
      fullLimits: 0,
      tidy: { came },
    });
  });

  it('waits while a limit leaves no room, and tidies then', async () => {
    const w = tidying({ tidy: [{ end: 'no-room' }, TIDIED] }, false);
    expect(await w.go()).toMatchObject({ state: 'waiting', waitsFor: 'limit' });
    expect((await w.go()).state).toBe('ready');
    expect(w.tidyAsks[1].cutOff).toBe(false);
  });

  it('checks again before it begins when a person worked there while it waited for the limit', async () => {
    const w = tidying({ tidy: [{ end: 'no-room' }, TIDIED] }, false);
    await w.go();
    const { unchanged } = w.steps;
    let moved = true;
    w.steps.unchanged = async (...a) => {
      if (!moved) return unchanged(...a);
      moved = false;
      return false;
    };
    const b = await w.go();
    expect(order(w)).toBe('build check tidy check tidy review');
    expect(b).toMatchObject({ state: 'ready', tidy: { shared: false } });
  });

  it('tidies once: not after a round that repairs what the review found', async () => {
    const w = tidying({ review: [reviewed([FIX]), reviewed()] }, false);
    const b = await w.go();
    expect(order(w)).toBe(
      'build check tidy review baseline build check review',
    );
    expect(b.tidy?.round).toBe(1);
  });

  it('does not begin after a review, when the setting comes on late', async () => {
    let on = false;
    const w = tidying(
      {
        review: [
          () => {
            on = true;
            return reviewed([FIX]);
          },
          reviewed(),
        ],
        tidySteps: { wanted: async () => on },
      },
      false,
    );
    await w.go();
    expect(w.log).not.toContain('tidy');
  });

  it('waits for the first round whose check passed', async () => {
    const w = tidying({ check: [[RED], [aCheck()]] }, false);
    const b = await w.go();
    expect(order(w)).toBe('build check baseline build check tidy review');
    expect(b.tidy?.round).toBe(2);
  });

  it('goes on in it after a stop, with the time that is left', async () => {
    const c = new AbortController();
    let now = Date.parse('2026-12-23T10:00:00Z');
    const w = tidying({
      tidy: [
        () => {
          now += 5 * 60_000;
          c.abort('restart');
          return { end: 'failed', reason: 'stopped' };
        },
        TIDIED,
      ],
      over: { now: () => now },
    });
    const b = await w.go(c.signal);
    expect(b).toMatchObject({
      state: 'waiting',
      waitsFor: 'restart',
      step: 'review',
      tidy: { at: 'working', begun: true, left: LEFT },
    });
    expect((await w.go()).tidy?.came).toBe('tidied');
    expect(order(w)).toBe('build check tidy tidy check review');
    expect(w.tidyAsks[1]).toEqual({
      resume: 'tidy0',
      cutOff: true,
      timeLeftMs: TIDY_MS - 5 * 60_000,
    });
  });

  it.each(['check', 'back'] as const)(
    'does its %s again after a quit in it, and never tidies twice',
    async (at) => {
      const c = new AbortController();
      let quit = true;
      const w = tidying({
        check: [
          [aCheck()],
          () => {
            if (at === 'check' && quit) {
              quit = false;
              c.abort('restart');
            }
            return [RED];
          },
        ],
        tidySteps: {
          back: async () => {
            if (at === 'back' && quit) {
              quit = false;
              c.abort('restart');
              throw new Error('stopped');
            }
            w.log.push('back');
            return true;
          },
        },
      });
      expect(await w.go(c.signal)).toMatchObject({
        state: 'waiting',
        tidy: { at },
      });
      expect((await w.go()).state).toBe('ready');
      expect(w.log.filter((x) => x === 'tidy')).toHaveLength(1);
      expect(w.log.slice(-2)).toEqual(['back', 'review']);
    },
  );

  it('puts nothing back once a person was there, and checks what is there', async () => {
    const w = tidying({
      check: [[aCheck()], [RED], [aCheck()]],
      tidySteps: { back: async () => false },
    });
    const b = await w.go();
    expect(order(w)).toBe('build check tidy check check review');
    expect(b).toMatchObject({
      state: 'ready',
      tidy: { came: 'tests', stayed: expect.any(String), free: false },
    });
  });

  it('gives a round more when only the tidying up is to blame', async () => {
    const why = { why: 'a submodule changed too', whole: true };
    const w = tidying({
      check: [[aCheck()], [RED], [RED], [RED], [RED], [aCheck()]],
      tidySteps: { aside: async () => why },
    });
    const b = await w.go();
    expect(b).toMatchObject({
      state: 'ready',
      tidy: { stayed: why.why, free: true },
    });
    expect(b.rounds).toHaveLength(4);
    expect(w.log).not.toContain('back');
  });

  it('does not begin when the setting went off while it waited', async () => {
    let on = true;
    const w = tidying({
      tidy: [{ end: 'no-room' }, TIDIED],
      tidySteps: { wanted: async () => on },
    });
    await w.go();
    on = false;
    const b = await w.go();
    expect(b.state).toBe('ready');
    expect(b.tidy).toBeUndefined();
    expect(w.log.filter((x) => x === 'tidy')).toHaveLength(1);
  });

  it('asks the person for files that turned up, as after any good check', async () => {
    const w = tidying({
      check: [[aCheck()], [RED], [left(['notes.txt'])]],
      tidySteps: { back: async () => false },
    });
    expect(await w.go()).toMatchObject({
      state: 'waiting',
      waitsFor: 'person',
      reason: expect.stringContaining('shop-api/notes.txt'),
    });
  });

  it('waits for the person whose file the agent found and left alone', async () => {
    const leftAlone = [{ repo: 'shop-api', file: 'notes.txt' }];
    const w = tidying({
      tidy: [said({ result: 'done', leftAlone })],
      check: [[aCheck()], [left(['notes.txt'])], [aCheck()]],
    });
    expect(await w.go()).toMatchObject({
      state: 'waiting',
      waitsFor: 'person',
      tidy: { at: 'check' },
    });
    expect((await w.go(undefined, goOn(w.kept))).state).toBe('ready');
    expect(w.log).not.toContain('back');
  });

  it.each([
    ['worked there while it stood still', [{ ...LEFT[0], head: 'c9' }]],
    ['may have, as nobody looked before a crash', null],
  ])('never puts back what is there after a person %s', async (_, was) => {
    const start = {
      start: aBuild({
        step: 'review',
        state: 'waiting',
        waitsFor: 'restart',
        rounds: [aRound({ report: aDone(), checks: [aCheck()] })],
        tidy: {
          round: 1,
          at: 'working',
          came: null,
          begun: true,
          workedMs: 0,
          left: was,
          shared: false,
          stayed: null,
          free: false,
          files: 0,
          aside: [],
        },
      }),
      check: [[RED], [aCheck()]],
    };
    const w = tidying(start, true, 'moved');
    const b = await w.go();
    expect(w.log).not.toContain('back');
    expect(b).toMatchObject({
      state: 'ready',
      tidy: { stayed: expect.any(String) },
    });
  });

  it('starts a new session when the builder’s is gone', async () => {
    const w = tidying({ tidy: [{ end: 'session-gone' }, TIDIED] }, false);
    expect((await w.go()).state).toBe('ready');
    expect(w.tidyAsks.map((a) => a.resume)).toEqual(['build0', null]);
  });

  it('is left as it is when a person takes over meanwhile', async () => {
    const w = tidying({
      tidy: [
        () => {
          w.end('taken-over');
          return TIDIED;
        },
      ],
    });
    expect((await w.go()).state).toBe('taken-over');
    expect(w.log).not.toContain('review');
  });

  it('practises like a real one', async () => {
    const w = tidying({ start: aBuild({ practising: true }) });
    const b = await w.go();
    expect(b).toMatchObject({ state: 'ready', tidy: { came: 'tidied' } });
    expect(b.rounds[0].stretches).toBeDefined();
  });

  it('goes by a build an older Shellie took further without it', async () => {
    const w = world({
      tidy: [TIDIED],
      start: aBuild({
        step: 'review',
        rounds: [
          aRound({ endedAt: 'x', checks: [RED] }),
          aRound({ report: aDone(), checks: [aCheck()] }),
        ],
        tidy: {
          round: 1,
          at: 'back',
          came: 'tests',
          begun: true,
          workedMs: 0,
          left: LEFT,
          shared: false,
          stayed: null,
          free: false,
          files: 0,
          aside: [],
        },
      }),
    });
    expect((await w.go()).state).toBe('ready');
    expect(order(w)).toBe('review');
  });
});

describe('before the first change it looks for the cause', () => {
  const STUCK = said({
    result: 'stuck',
    reason: 'The code does not lose it here.',
    tried: 'Ran the import twice.',
    question: 'Which basket was it?',
  });

  it('builds in the same session, with what it found kept', async () => {
    const w = world({ understand: [said(FOUND)] });
    const b = await w.go();
    expect(w.log).toEqual(['understand', 'build', 'check', 'review']);
    expect(b.state).toBe('ready');
    expect(b.ideas).toEqual(IDEAS);
    expect(b.understanding).toEqual(anUnderstanding());
    expect(b.rounds).toHaveLength(1);
    expect(w.looks[0]).toMatchObject({ resume: null, cutOff: false });
    expect(w.asks[0]).toMatchObject({
      begins: true,
      resume: 'understand0',
      cutOff: false,
    });
  });
  describe('with a look at the log of the app first', () => {
    const looks = (
      end: AgentEnd | (() => Promise<AgentEnd>),
      wanted: () => Promise<boolean> = async () => true,
    ) => {
      const run = vi.fn(
        async (
          _b: Build,
          heard: Heard,
          _s: AbortSignal,
          asked: (a: any) => void,
        ) => {
          await heard.session('looker');
          await heard.used({ tokens: 7, eur: 0.01 });
          asked({
            log: 'dev/shop',
            question: 'errors',
            hours: 24,
            word: null,
            at: 'x',
          });
          return typeof end === 'function' ? end() : end;
        },
      );
      return { run, over: { look: { wanted, run } } };
    };
    const report = (found: unknown): AgentEnd => ({
      end: 'report',
      text: JSON.stringify({ found }),
    });

    it('keeps what it found and what was asked, in a session of its own', async () => {
      const l = looks(report('Sum fails for robin@shop.test\n31 times'));
      const w = world({ understand: [said(FOUND)], over: l.over });
      const b = await w.go();
      expect(b.state).toBe('ready');
      expect(b.looked).toMatchObject({ came: 'found', why: null });
      expect(b.looked!.asks).toHaveLength(1);
      expect(b.looked!.found).toContain('31 times');
      expect(b.looked!.found).not.toContain('robin@shop.test');
      expect(w.looks[0]).toMatchObject({ resume: null, cutOff: false });
      expect(b.rounds[0].session).not.toBe('looker');
      expect(b.rounds[0].tokens).toBeGreaterThanOrEqual(7);
      expect(l.run).toHaveBeenCalledTimes(1);
    });
    it.each([
      ['nothing', report(null)],
      ['failed', { end: 'failed', reason: 'Not signed in.' }],
      ['failed', { end: 'report', text: 'no idea' }],
      ['failed', { end: 'session-gone' }],
      ['time', { end: 'timeout' }],
    ] as [string, AgentEnd][])(
      'goes on to build when it came to %s',
      async (came, end) => {
        const l = looks(end);
        const w = world({ understand: [said(FOUND)], over: l.over });
        const b = await w.go();
        expect(b.state).toBe('ready');
        expect(b.looked).toMatchObject({ came, found: null });
        expect(l.run).toHaveBeenCalledTimes(1);
      },
    );
    it('waits at a limit, and has not looked then', async () => {
      const w = world({
        understand: [said(FOUND)],
        over: looks({ end: 'limit', unused: false }).over,
      });
      const b = await w.go();
      expect(b).toMatchObject({ state: 'waiting', waitsFor: 'limit' });
      expect(b.looked).toBeUndefined();
    });
    it.each([
      ['no place is switched on', async () => false],
      ['the places cannot be read', async () => Promise.reject(new Error('x'))],
    ])('does not look when %s', async (_, wanted) => {
      const l = looks(report('x'), wanted);
      const w = world({ understand: [said(FOUND)], over: l.over });
      expect((await w.go()).state).toBe('ready');
      expect(l.run).not.toHaveBeenCalled();
    });
  });
  it('is not asked of a build that went on from an older Shellie', async () => {
    const start = aBuild({ rounds: [aRound({ session: 's1' })] });
    const w = world({ start, understand: [said(FOUND)] });
    expect((await w.go()).understanding).toBeUndefined();
    expect(w.log).toEqual(['build', 'check', 'review']);
    expect(w.asks[0]).toMatchObject({ begins: false, resume: 's1' });
  });
  it('asks on the item when it cannot tell, and looks again after Try again', async () => {
    const w = world({ understand: [STUCK, said(FOUND)] });
    const b = await w.go();
    expect(b).toMatchObject({
      state: 'stuck',
      stuck: { question: 'Which basket was it?' },
      understanding: { at: 'working', came: null },
    });
    expect(w.log).toEqual(['understand']);
    w.end('running');
    const on = await w.go(undefined, again(b, ['The empty one.']));
    expect(on.state).toBe('ready');
    expect(w.looks[1]).toMatchObject({
      resume: 'understand0',
      replies: ['The empty one.'],
      refused: null,
    });
    expect(on.understanding).toMatchObject({ came: 'understood', round: 2 });
    expect(w.asks[0]).toMatchObject({ begins: true });
  });
  it('asks once more for a report it cannot take, then builds without', async () => {
    const w = world({ understand: [NO_REPORT] });
    const b = await w.go();
    expect(w.log.slice(0, 3)).toEqual(['understand', 'understand', 'build']);
    expect(w.looks[1].refused).toBe('There is no report.');
    expect(b).toMatchObject({
      state: 'ready',
      understanding: { came: 'refused', cause: null },
    });
    expect(b.rounds[0].refused).toBeNull();
  });
  it('builds without when its time is over', async () => {
    const w = world({ understand: [{ end: 'timeout' }] });
    const b = await w.go();
    expect(b).toMatchObject({
      state: 'ready',
      understanding: { came: 'time' },
      rounds: [{ understandMs: UNDERSTAND_MS, workedMs: 0 }],
    });
  });
  it('waits for a limit and goes on in the same session', async () => {
    const w = world({
      understand: [{ end: 'limit', unused: false }, said(FOUND)],
    });
    expect(await w.go()).toMatchObject({ state: 'waiting', waitsFor: 'limit' });
    expect((await w.go()).state).toBe('ready');
    expect(w.looks[1]).toMatchObject({ resume: 'understand0', cutOff: true });
  });
  it('starts a new session when the one it looked in is gone', async () => {
    const w = world({
      understand: [said(FOUND)],
      build: [{ end: 'session-gone' }, done()],
    });
    expect((await w.go()).state).toBe('ready');
    expect(w.asks[1]).toMatchObject({ begins: false, resume: null });
  });
});

describe('after a hand back it first writes down what the person decided', () => {
  const DID = {
    note: 'Not the new one.',
    commits: ['shop-api: Take it back'],
    files: [],
    changed: true,
  };
  const failedRound = aRound({
    session: 's1',
    endedAt: 'x',
    report: aDone(),
    checks: [RED],
  });
  /** Taken over in its second round, and handed back. */
  const back = (over: Partial<Build> = {}) =>
    handedBack(
      aBuild({
        ideas: IDEAS,
        understanding: anUnderstanding(),
        rounds: [failedRound, aRound({ session: 's1' })],
        steers: [aSteer()],
        ...over,
      }),
      DID,
      '2026-12-23T10:12:00.000Z',
    );

  it('in the same conversation, before it builds', async () => {
    const w = world({ start: back(), direct: [said(STEERED)] });
    const b = await w.go();
    expect(b.state).toBe('ready');
    expect(w.log).toEqual(['baseline', 'direct', 'build', 'check', 'review']);
    expect(w.directs[0]).toMatchObject({
      resume: 's1',
      refused: null,
      cutOff: false,
      replies: [],
      timeLeftMs: DIRECTION_MS,
    });
    expect(w.asks[0]).toMatchObject({
      begins: true,
      resume: 'direct0',
      cutOff: false,
    });
    expect(b.steers).toEqual([
      expect.objectContaining({
        ...DID,
        told: true,
        refused: null,
        direction: 'The old exporter stays.',
      }),
    ]);
    expect(b.understanding).toEqual(anUnderstanding({ round: 3, plan: PLAN }));
    // What it used is the round's, as of any call.
    expect(b.rounds[2].tokens).toBe(30);
  });

  it('with what the round before it left to do', async () => {
    const start = back({ rounds: [failedRound] });
    const w = world({ start, direct: [said(STEERED)] });
    await w.go();
    expect(w.directs[0].last?.checks).toEqual([RED]);
  });

  it('and nothing is a good answer', async () => {
    const w = world({
      start: back(),
      direct: [said({ ...STEERED, direction: null })],
    });
    expect(await w.go()).toMatchObject({
      state: 'ready',
      steers: [{ told: true, direction: null }],
      understanding: { came: 'understood', plan: PLAN },
    });
    expect(w.directs).toHaveLength(1);
  });

  it('is asked once more for a report it cannot take, then builds', async () => {
    const w = world({ start: back(), direct: [NO_REPORT] });
    const b = await w.go();
    expect(w.log.slice(1, 4)).toEqual(['direct', 'direct', 'build']);
    expect(w.directs[1]).toMatchObject({
      resume: 'direct0',
      refused: 'There is no report.',
      last: null,
    });
    expect(b).toMatchObject({
      state: 'ready',
      steers: [{ told: true, direction: null, refused: 'There is no report.' }],
      // The cause was found before: that stays so.
      understanding: { at: 'over', came: 'understood', round: 3 },
    });
    expect(b.understanding?.cause).toBe(FOUND.cause);
    expect(w.asks[0]).toMatchObject({ begins: true, refused: null });
  });

  it('builds when its time is over', async () => {
    const w = world({ start: back(), direct: [{ end: 'timeout' }] });
    expect(await w.go()).toMatchObject({
      state: 'ready',
      steers: [
        {
          told: true,
          direction: null,
          refused: 'It was not done in its time.',
        },
      ],
      understanding: { at: 'over', came: 'understood', round: 3 },
      rounds: [{}, {}, { understandMs: DIRECTION_MS, workedMs: 0 }],
    });
    expect(w.log.slice(1, 3)).toEqual(['direct', 'build']);
  });

  it('has all of its time again after Try again, also when limits made it stuck', async () => {
    let now = 0;
    const full = (): AgentEnd => {
      now += 4 * 60_000;
      return { end: 'limit', unused: true };
    };
    const w = world({
      start: back(),
      direct: [full, full, said(STEERED)],
      over: { now: () => now },
    });
    expect((await w.go()).waitsFor).toBe('limit');
    const b = await w.go();
    expect(w.directs[1].timeLeftMs).toBe(DIRECTION_MS - 4 * 60_000);
    expect(b).toMatchObject({ state: 'stuck', steers: [{ told: false }] });
    w.end('running');
    expect((await w.go(undefined, again(b, []))).state).toBe('ready');
    expect(w.directs[2].timeLeftMs).toBe(DIRECTION_MS);
  });

  it.each<[string, AgentEnd, string]>([
    ['with a plan', said(STEERED), 'understood'],
    ['without', { end: 'timeout' }, 'time'],
  ])(
    'fills in what looking came to only when that is not known, %s',
    async (_, end, came) => {
      const go = async (was: 'refused' | null) =>
        (
          await world({
            start: back({ understanding: anUnderstanding({ came: was }) }),
            direct: [end],
          }).go()
        ).understanding?.came;
      expect(await go(null)).toBe(came);
      expect(await go('refused')).toBe('refused');
    },
  );

  it('waits after a failure and asks again in the same round', async () => {
    const w = world({
      start: back(),
      direct: [{ end: 'failed', reason: 'No sign in.' }, said(STEERED)],
    });
    expect(await w.go()).toMatchObject({
      state: 'waiting',
      waitsFor: 'computer',
      reason: 'No sign in.',
      steers: [{ told: false }],
    });
    const b = await w.go();
    expect(b).toMatchObject({ state: 'ready', steers: [{ told: true }] });
    expect(b.rounds).toHaveLength(3);
    expect(w.directs).toHaveLength(2);
  });

  it.each<[string, AgentEnd]>([
    ['limit', { end: 'limit', unused: false }],
    ['limit', { end: 'no-room' }],
  ])('waits for a %s', async (waitsFor, end) => {
    const w = world({ start: back(), direct: [end, said(STEERED)] });
    expect(await w.go()).toMatchObject({ state: 'waiting', waitsFor });
    expect((await w.go()).state).toBe('ready');
    expect(w.directs[1]).toMatchObject({ resume: 'direct0', cutOff: true });
  });

  it('asks again in the same round after a restart in the middle', async () => {
    const c = new AbortController();
    const w = world({
      start: back(),
      direct: [
        () => {
          c.abort('restart');
          return NO_REPORT;
        },
        said(STEERED),
      ],
    });
    expect(await w.go(c.signal)).toMatchObject({
      waitsFor: 'restart',
      steers: [{ told: false, refused: null }],
    });
    const b = await w.go();
    expect(b.rounds).toHaveLength(3);
    expect(w.directs[1]).toMatchObject({ resume: 'direct0', cutOff: true });
    expect(b.steers?.[0].direction).toBe('The old exporter stays.');
  });

  it('can be stuck on it, and asks again with what was answered', async () => {
    const w = world({
      start: back(),
      direct: [
        said({ result: 'stuck', reason: 'Two ways.', question: 'Which?' }),
        said(STEERED),
      ],
    });
    const b = await w.go();
    expect(b).toMatchObject({
      state: 'stuck',
      stuck: { reason: 'Two ways.', question: 'Which?' },
      steers: [{ told: false }],
    });
    expect(w.log).not.toContain('build');
    w.end('running');
    const on = await w.go(undefined, again(b, ['The first.']));
    expect(on.state).toBe('ready');
    expect(w.directs[1]).toMatchObject({
      replies: ['The first.'],
      timeLeftMs: DIRECTION_MS,
    });
  });

  it('begins a new session when the conversation is gone', async () => {
    const w = world({
      start: back(),
      direct: [{ end: 'session-gone' }, said(STEERED)],
    });
    expect((await w.go()).state).toBe('ready');
    expect(w.directs[1]).toMatchObject({ resume: null, cutOff: true });
    // The round that was cut off has no findings; the one before it does.
    expect(w.directs[1].last?.checks).toEqual([RED]);
    expect(w.asks[0]).toMatchObject({ begins: true, resume: 'direct1' });
  });

  it.each<[string, AgentEnd]>([
    ['with a plan', said(STEERED)],
    ['without', { end: 'timeout' }],
  ])(
    'does not look for the cause after it, %s, when it was taken over in that',
    async (_, end) => {
      const run = vi.fn();
      for (const understanding of [
        undefined,
        anUnderstanding({ at: 'working', came: null, cause: null, saw: [] }),
      ]) {
        const w = world({
          start: back({ rounds: [aRound()], understanding, ideas: undefined }),
          understand: [said(FOUND)],
          direct: [end],
          over: { look: { wanted: async () => true, run } },
        });
        const b = await w.go();
        expect(w.log).toEqual([
          'baseline',
          'direct',
          'build',
          'check',
          'review',
        ]);
        expect(b.understanding).toMatchObject({ at: 'over', cause: null });
        expect(b.ideas).toEqual(IDEAS);
      }
      expect(run).not.toHaveBeenCalled();
    },
  );

  it('is asked once for two times: when a person took it over again before it was written down', async () => {
    const b = back();
    const older = aSteer({ from: 'a', until: 'b', note: 'First.' });
    const w = world({
      start: { ...b, steers: [older, ...b.steers!] },
      direct: [said(STEERED)],
    });
    const on = await w.go();
    expect(w.log.slice(1, 3)).toEqual(['direct', 'build']);
    expect(on.steers).toMatchObject([
      { note: 'First.', told: true, direction: null, askedMs: 0 },
      { note: DID.note, told: true, direction: 'The old exporter stays.' },
    ]);
  });

  it.each<[string, AgentEnd, string, number]>([
    ['is refused twice', NO_REPORT, 'There is no report.', 2],
    ['times out', { end: 'timeout' }, 'It was not done in its time.', 1],
  ])('closes both times when the asking %s', async (_, end, refused, asked) => {
    const b = back();
    const older = aSteer({ from: 'a', until: 'b', note: 'First.' });
    const w = world({
      start: { ...b, steers: [older, ...b.steers!] },
      direct: [end],
    });
    const on = await w.go();
    expect(on.state).toBe('ready');
    expect(w.directs).toHaveLength(asked);
    expect(on.steers).toMatchObject([
      { note: 'First.', told: true, direction: null, refused: null },
      { note: DID.note, told: true, direction: null, refused },
    ]);
  });

  it('is not asked of a build that was given back as it was', async () => {
    const w = world({
      start: aBuild({ steers: [aSteer({ until: 'x', told: true })] }),
    });
    expect((await w.go()).state).toBe('ready');
    expect(w.log).toEqual(['build', 'check', 'review']);
  });
});
