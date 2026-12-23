import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { holdsLane, type Build } from '../../../shared/botBuild';
import {
  aBuild,
  aCheck,
  aDone,
  aFinding,
  aRound,
  aTest,
} from '../../test-helpers/build';
import { BuildStore } from './BuildStore';
import {
  advance,
  again,
  type AgentEnd,
  type BuildAsk,
  type Heard,
  type PipelineSteps,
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
const NO_REPORT: AgentEnd = { end: 'report', text: '' };
const RED = aCheck({ state: 'failed', says: 'The tests fail.' });
const left = (files: string[]) =>
  aCheck({ what: 'clean', state: 'failed', says: 'Not committed.', files });

/** One of `xs` per call, the last one again and again; a function is called. */
type Plan<T> = (T | ((signal: AbortSignal) => T | Promise<T>))[];

/** Steps over a small world: a store with the rules of the real one, a task, an item and two agents that do as planned. */
function world(plan: {
  start?: Build;
  build?: Plan<AgentEnd>;
  review?: Plan<AgentEnd>;
  check?: Plan<Awaited<ReturnType<PipelineSteps['check']>>>;
  over?: Partial<PipelineSteps>;
}) {
  const w = {
    kept: plan.start ?? aBuild(),
    log: [] as string[],
    asks: [] as BuildAsk[],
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
      resume: null,
      last: null,
      refused: null,
      cutOff: false,
      replies: [],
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
    expect(w.log.join(' ')).toBe('build check build check review');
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
    expect(w.kept).toBe(b);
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
      const first = await store.save(aBuild(NEW));
      const waits = await w.go(c.signal, first);
      expect(waits.waitsFor).toBe('restart');
      const stuck = await w.go(undefined, waits);
      expect(stuck.state).toBe('stuck');
      expect(store.tokensToday('implementer')).toBe(40);

      const next = again(await store.reopen('b1'), ['Yes.']);
      const { review } = w.steps;
      w.steps.check = async () => [aCheck()];
      w.steps.review = async (b, ...rest) => {
        await store.save({ ...b, state: 'taken-over' });
        return review(b, ...rest);
      };
      expect((await w.go(undefined, next)).state).toBe('taken-over');
      expect(store.get('b1')?.rounds).toHaveLength(4);
      // Three rounds more, and what the reviewer used until it heard of it.
      expect(store.tokensToday('implementer')).toBeGreaterThanOrEqual(50);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

/**
 * The same build, cut at one moment and then called again. The agents do what fits the round they are in, so the build
 * ends the same however often a call has to be made again.
 */
describe('a run that is cut off at any moment', () => {
  type Cut = { at: number; when: 'before' | 'after'; how: 'stop' | 'die' };
  type Last = 'clean' | 'must-fix';

  function cutWorld(last: Last, cut: Cut | null) {
    let n = 0;
    let dead = false;
    let kept = aBuild(NEW);
    let task: string | null = null;
    let item = false;
    const did = { make: 0, start: 0, reported: 0 };
    const changed = { code: false };
    const c = new AbortController();
    let die: () => void = () => undefined;
    const died = new Promise<'died'>((r) => (die = () => r('died')));
    const never = new Promise<never>(() => undefined);

    /** Every await of the pipeline goes through here. A process that died hears nothing more and saves nothing more. */
    const at = async <T>(effect: () => T | Promise<T>): Promise<T> => {
      if (dead) return never;
      const mine = ++n === cut?.at ? cut : null;
      const strike = () => {
        if (mine?.how === 'stop') c.abort('paused');
        else if (mine) {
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
    const agent = async (
      kind: string,
      heard: Heard,
      signal: AbortSignal,
      act: () => AgentEnd,
    ): Promise<AgentEnd> => {
      const killed: AgentEnd = { end: 'failed', reason: 'Killed.' };
      if (signal.aborted) return killed;
      await heard.session(`${kind}${n}`);
      for (const tokens of [5, 10]) {
        if (signal.aborted) return killed;
        did.reported += 5;
        await heard.used({ tokens, eur: 0 });
      }
      return signal.aborted ? killed : act();
    };
    const steps: PipelineSteps = {
      save: (b) => at(() => (kept = structuredClone(b))),
      kept: () => kept,
      now: () => 0,
      findTask: () => at(() => task),
      makeTask: () =>
        at(() => {
          did.make += 1;
          task = 't1';
          return { ok: true, taskId: 't1' };
        }),
      setupDone: (_, signal) =>
        at(() => (signal.aborted ? no('Stopped waiting.') : { ok: true })),
      isStarted: () => at(() => item),
      startItem: () =>
        at(() => {
          did.start += 1;
          item = true;
          return { ok: true };
        }),
      baseline: (_, signal) =>
        at(() => {
          signal.throwIfAborted();
          expect(changed.code).toBe(false);
          return { baseline: [aTest()], before: [] };
        }),
      build: (b, _ask, heard, signal) =>
        at(() =>
          agent('build', heard, signal, () => {
            const round = b.rounds[b.rounds.length - 1];
            expect(round.report).toBeNull();
            changed.code = true;
            // The first report of the first round is not taken.
            return b.rounds.length === 1 && round.refused === null
              ? NO_REPORT
              : done();
          }),
        ),
      check: (b, signal) =>
        at(() => {
          signal.throwIfAborted();
          expect(b.rounds.at(-1)?.checks).toEqual([]);
          return b.rounds.length === 1 ? [RED] : [aCheck()];
        }),
      reviewWorld: (_, signal) =>
        at(() => {
          signal.throwIfAborted();
          return {
            changedFiles: { 'shop-api': ['src/basket.ts'] },
            trackedFiles: {
              'shop-api': new Set(['src/basket.ts', 'src/other.ts']),
            },
            worktrees: { 'shop-api': '/t/shop-api' },
          };
        }),
      review: (b, _w, heard, signal) =>
        at(() =>
          agent('review', heard, signal, () => {
            const round = b.rounds[b.rounds.length - 1];
            expect(round.review).toBeNull();
            if (b.rounds.length === 2)
              return round.reviewRefused === null ? NO_REPORT : reviewed([FIX]);
            return last === 'clean' ? reviewed() : reviewed([FIX]);
          }),
        ),
    };
    return {
      did,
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
    })),
  });

  it.each<[Last, Build['state']]>([
    ['clean', 'ready'],
    ['must-fix', 'stuck'],
  ])('ends as it would have (last review %s: %s)', async (last, state) => {
    const whole = cutWorld(last, null);
    const wanted = (await whole.first()) as Build;
    expect(wanted.state).toBe(state);
    expect(wanted.rounds).toHaveLength(3);
    // It has to be every moment: a run without a cut tells how many there are.
    expect(whole.count()).toBeGreaterThan(40);

    for (let at = 1; at <= whole.count(); at++)
      for (const when of ['before', 'after'] as const)
        for (const how of ['stop', 'die'] as const) {
          const name = `${how} ${when} ${at}`;
          const w = cutWorld(last, { at, when, how });
          const cut = await w.first();
          if (how === 'die') expect(cut, name).toBe('died');
          else if ((cut as Build).state !== state)
            expect(cut, name).toMatchObject({
              state: 'waiting',
              waitsFor: 'paused',
              reason: null,
            });
          const b = await w.next();
          expect(same(b), name).toEqual(same(wanted));
          expect(w.kept(), name).toEqual(b);
          expect(w.did, name).toMatchObject({ make: 1, start: 1 });
          const saved = b.rounds.reduce((sum, r) => sum + r.tokens, 0);
          // What was reported at the very moment it died is all that can be missing.
          const missing = w.did.reported - saved;
          expect([0, how === 'die' ? 5 : 0], name).toContain(missing);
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
