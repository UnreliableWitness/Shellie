import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build } from '../../../shared/botBuild';
import {
  aBuild,
  aRound,
  aSteer,
  anUnderstanding,
} from '../../test-helpers/build';
import { testTask } from '../../test-helpers/task';
import type { BuildAgentCall } from './buildAgent';
import type { DirectionAsk, Heard } from './pipeline';
import { createSteps, type StepsDeps } from './steps';

vi.mock('./look', async (original) => ({
  ...(await original<typeof import('./look')>()),
  taskBlocked: async () => null,
}));

const SECRET = 'correct-horse';
const mask = (_of: unknown, text: string) => ({
  text: text.replaceAll(SECRET, '[KEY]'),
  carry: '',
  ends: [],
});
const HEARD: Heard = {
  session: async () => undefined,
  mark: async () => undefined,
  used: async () => undefined,
};

let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'steps-'));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

function setUp() {
  const phase = vi.fn();
  const prepare = vi.fn(async () => undefined);
  const setBillable = vi.fn(async () => undefined);
  const run = vi.fn(async (_call: BuildAgentCall) => ({
    end: 'report',
    text: '',
  }));
  const steps = createSteps({
    services: {
      leaks: { prepare, mask },
      launch: { brainToRead: () => false },
      ops: { mutateTask: async () => undefined },
    },
    tasks: () => [testTask({ id: 't1' })],
    repos: () => [{ id: 'r1', name: 'shop-api', path: '/shop-api' }],
    item: async () => ({
      workRepositories: async () => [],
      place: 'Shop',
      tracker: {
        items: {
          details: async () => ({
            headline: [],
            links: [],
            texts: [],
            other: [],
            comments: [],
          }),
        },
      },
    }),
    jobOf: async () => 'Work as we do here.',
    brainOf: () => null,
    sessionOfMark: () => null,
    beforeReview: async () => [],
    git: { resolveBase: async () => 'c0ffee' },
    room: () => ({ kind: 'tokens', left: 1000 }),
    live: { phase, came: () => undefined, agent: () => undefined },
    root,
    agent: { run },
    usage: { setBillable },
  } as unknown as StepsDeps);
  return { steps, phase, prepare, run, setBillable };
}

const ASK: DirectionAsk = {
  resume: 's1',
  last: null,
  refused: null,
  cutOff: false,
  replies: [],
  timeLeftMs: 600_000,
};
const steer = aSteer({
  until: 'x',
  note: `Log in with ${SECRET}.`,
  commits: [`shop-api: Use ${SECRET}`],
  files: [`shop-api/${SECRET}.ts`],
  changed: true,
});
const steeredBuild = (over: Partial<Build> = {}) =>
  aBuild({
    understanding: anUnderstanding(),
    rounds: [aRound({ session: 's1' })],
    steers: [steer],
    ...over,
  });
const signal = new AbortController().signal;

describe.each(['claude-code:haiku', 'opencode:lab/m1'])(
  'what a person decided, with %s',
  (model) => {
    it.each([
      ['in the conversation', 's1', 'is in this conversation'],
      ['in a new one', null, 'You are the Implementer bot'],
    ])('is asked %s, without a secret', async (_, resume, says) => {
      const w = setUp();
      await w.steps.direct(
        steeredBuild({ model }),
        { ...ASK, resume },
        HEARD,
        signal,
      );
      const [call] = w.run.mock.calls[0];
      const { prompt } = call;
      expect(call).toMatchObject({
        kind: 'build',
        resume,
        timeLeftMs: 600_000,
      });
      expect(prompt).toContain(says);
      expect(prompt).toContain('Log in with [KEY].');
      expect(prompt).toContain('shop-api: Use [KEY]');
      expect(prompt).toContain('shop-api/[KEY].ts');
      expect(prompt).toContain('"result": "steered"');
      expect(prompt).not.toContain(SECRET);
      expect(w.phase).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ what: 'direction', limitMs: 600_000 }),
      );
    });
  },
);

it('asks about two times at once, also when they only talked in the first', async () => {
  const w = setUp();
  const talked = aSteer({ from: 'a', until: 'b' });
  await w.steps.direct(
    steeredBuild({ steers: [talked, steer] }),
    ASK,
    HEARD,
    signal,
  );
  const [{ prompt }] = w.run.mock.calls[0];
  expect(prompt).toContain('A person of the team took over for a while');
  expect(prompt).toContain('Log in with [KEY].');
});

it('tells a later session of the builder, and the reviewer, what was decided', async () => {
  const w = setUp();
  const b = steeredBuild({
    // It never found the cause, but made a plan of what was decided.
    understanding: anUnderstanding({ came: 'time', cause: null, saw: [] }),
    steers: [{ ...steer, told: true, direction: `Keep ${SECRET} out.` }],
  });
  await w.steps.build(
    b,
    { ...ASK, resume: null, begins: false },
    HEARD,
    signal,
  );
  await w.steps.review(
    b,
    { changedFiles: {}, trackedFiles: {}, worktrees: {} },
    HEARD,
    signal,
  );
  const [builder, reviewer] = w.run.mock.calls.map(([c]) => c.prompt);
  expect(builder).toContain('## What was found before');
  for (const prompt of [builder, reviewer]) {
    expect(prompt).toContain('Keep [KEY] out.');
    expect(prompt).toContain('Log in with [KEY].');
    expect(prompt).not.toContain(SECRET);
  }
  expect(reviewer).toContain('their direction goes first');
});

it.each([
  ['goes by its new plan', null, 'Shellie has your plan.'],
  ['goes by what it knows', 'No report.', 'with what you know'],
])(
  'commits what they changed as it begins to build, and %s',
  async (_, refused, says) => {
    const w = setUp();
    const steers = [{ ...steer, told: true, askedMs: 5, refused }];
    // Looking for the cause came to nothing before: that says nothing of the plan it has now.
    const understanding = anUnderstanding({
      came: refused ? 'understood' : 'time',
    });
    const b = steeredBuild({ steers, understanding });
    await w.steps.build(b, { ...ASK, begins: true }, HEARD, signal);
    await w.steps.build(b, { ...ASK, begins: false }, HEARD, signal);
    const [begins, next] = w.run.mock.calls.map(([c]) => c.prompt);
    expect(begins).toContain(says);
    for (const prompt of [begins, next]) {
      expect(prompt).toContain('commit what belongs to this work');
      expect(prompt).toContain(
        'The files they changed (when there are many, not all are here): `shop-api/[KEY].ts`.',
      );
    }
  },
);

it.each([
  [true, [['t1', 's1', false]]],
  [false, []],
])(
  'goes on in the conversation a person steered, which costs nothing while practising (%s)',
  async (practising, calls) => {
    const w = setUp();
    w.run.mockImplementation(async (call) => {
      await call.heard.session('s1');
      return { end: 'report', text: '' };
    });
    await w.steps.direct(steeredBuild({ practising }), ASK, HEARD, signal);
    expect(w.setBillable.mock.calls).toEqual(calls);
  },
);

it('tells a new session that tidies up what was decided', async () => {
  const w = setUp();
  const steers = [{ ...steer, told: true }];
  await w.steps.tidy.run(
    steeredBuild({ steers }),
    { resume: null, cutOff: false, timeLeftMs: 60_000 },
    HEARD,
    signal,
  );
  const [{ prompt }] = w.run.mock.calls[0];
  expect(prompt).toContain('A person of the team took over for a while');
  expect(prompt).toContain('Log in with [KEY].');
});
