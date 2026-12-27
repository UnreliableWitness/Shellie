import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  again,
  backAsWas,
  handedBack,
  steerOver,
  type Build,
  type Steer,
} from '../../../shared/botBuild';
import {
  LIVE_LINES,
  type BuildLiveChange,
  type BuildLogLine,
} from '../../../shared/buildLive';
import {
  aBuild,
  aCheck,
  aDone,
  aFinding,
  aReview,
  aRound,
  aSteer,
  aTidy,
  anUnderstanding,
} from '../../test-helpers/build';
import { LeakMatcher } from '../../secrets/LeakMatcher';
import { createBuildLive, marksOf, type MaskPart } from './buildLive';
import type { LiveLogs } from './liveLog';

const WT = '/home/robin/tasks/7/shop-api';
const SECRET = 'correct-horse-battery';
const b = aBuild({ id: 'b1', project: 'c1', rounds: [aRound()] });

let disk: Map<string, BuildLogLine[]>;
let told: BuildLiveChange[];
let isFollowed: boolean;
beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-23T10:00:00.000Z') });
  disk = new Map();
  told = [];
  isFollowed = true;
});
afterEach(() => vi.useRealTimers());

const logs: LiveLogs = {
  read: async (_p, id) => disk.get(id) ?? [],
  add: (_p, id, _line, all) => void disk.set(id, all),
  remove: async (_p, id) => void disk.delete(id),
  flush: async () => undefined,
};
const matcher = LeakMatcher.from([
  { name: 'API_KEY', env: 'development', value: SECRET },
]);
const mask: MaskPart = (data, carry, final) => {
  const { hits: _, ...r } = matcher.mask(data, carry, final);
  return r;
};
const make = () =>
  createBuildLive({
    logs,
    foldersOf: () => ({
      folders: [
        { path: WT, as: 'shop-api' },
        { path: '/home/robin', as: '~' },
      ],
      worktrees: [WT],
    }),
    isFollowed: () => isFollowed,
    tell: (c) => told.push(c),
    now: () => Date.now(),
  });
const uses = (name: string, input: object) =>
  JSON.stringify({
    type: 'assistant',
    message: { content: [{ type: 'tool_use', name, input }] },
  });
const texts = async (live: ReturnType<typeof make>) =>
  (await live.read(b)).lines.map((l) => l.text);

describe('what goes on', () => {
  it('has each phase with its time, what it came to and how long it took', async () => {
    const live = make();
    await live.read(b);
    live.phase(b, { what: 'worktree' });
    live.part(b, 'Fetch base');
    vi.advanceTimersByTime(3000);
    live.partCame(b);
    live.part(b, `Create ${WT}`);
    vi.advanceTimersByTime(4000);
    live.phase(b, { what: 'worktree' });
    live.phase(b, {
      what: 'tests-before',
      repo: 'shop-api',
      limitMs: 1_800_000,
    });
    vi.advanceTimersByTime(60_000);
    const during = await live.read(b);
    expect(during.now).toMatchObject({
      what: 'tests-before',
      repo: 'shop-api',
      since: '2026-12-23T10:00:07.000Z',
      limitMs: 1_800_000,
      round: 1,
    });
    live.came(b, { text: 'The tests: 3 passed', tone: 'good' });
    const { now, lines } = await live.read(b);
    expect(now).toBeNull();
    expect(lines.map((l) => [l.kind, l.text, l.ms, l.open])).toEqual([
      ['phase', 'Making the worktree', 7000, undefined],
      ['step', 'Fetch base', 3000, undefined],
      ['step', 'Create shop-api', 4000, undefined],
      ['phase', 'The tests: 3 passed', 60_000, undefined],
    ]);
  });

  it('has what the agent does and says, and knows its first word', async () => {
    const live = make();
    live.phase(b, { what: 'agent', limitMs: 1000 });
    live.agent(b, '{"type":"system","subtype":"init"}', 600_000);
    expect((await live.read(b)).now).toMatchObject({
      spoken: false,
      quietMs: 600_000,
    });
    vi.advanceTimersByTime(2000);
    live.agent(b, uses('Read', { file_path: `${WT}/a.ts` }), null);
    live.agent(b, uses('Read', { file_path: `${WT}/a.ts` }), null);
    live.agent(b, uses('Bash', { command: `cd ${WT} && npm test` }), null);
    const { now, lines } = await live.read(b);
    expect(now).toMatchObject({
      spoken: true,
      quietMs: null,
      heardAt: '2026-12-23T10:00:02.000Z',
    });
    expect(lines.slice(1)).toMatchObject([
      { who: 'builder', kind: 'did', text: 'Reading a.ts' },
      { who: 'builder', kind: 'did', text: 'Running cd shop-api && npm test' },
    ]);
  });

  it('knows what ends a phase and a part before anything came of it', async () => {
    const live = make();
    live.phase(b, { what: 'review', limitMs: 1000, quietMs: 600_000 });
    expect((await live.read(b)).now).toMatchObject({
      spoken: false,
      quietMs: 600_000,
    });
    live.phase(b, { what: 'worktree', limitMs: 1000 });
    live.part(b, 'Create the worktree', { quietMs: 300_000 });
    expect((await live.read(b)).now?.quietMs).toBe(300_000);
    live.part(b, 'Copy files');
    expect((await live.read(b)).now?.quietMs).toBeNull();
  });

  it('keeps its log over a restart, and says what was cut off by it', async () => {
    const before = make();
    before.phase(b, { what: 'setup' });
    await before.read(b);
    const live = make();
    // Told before the log is read: it still comes after what was there.
    live.phase(b, { what: 'tests-before', repo: 'web' });
    const { lines } = await live.read(b);
    expect(lines.map((l) => [l.n, l.text])).toEqual([
      [1, 'Running the project’s setup, cut off'],
      [2, 'Running the tests before the change in web'],
    ]);
  });

  it('holds the last lines only', async () => {
    const live = make();
    live.phase(b, { what: 'agent' });
    for (let i = 0; i < LIVE_LINES + 50; i++)
      live.agent(b, uses('Bash', { command: `echo ${i}` }), null);
    expect(await texts(live)).toHaveLength(LIVE_LINES);
  });
});

describe('what a command prints', () => {
  const printing = async (...chunks: string[]) => {
    const live = make();
    live.phase(b, { what: 'setup' });
    live.command(b, {
      command: `deploy --key ${SECRET} ${WT}`,
      terminalId: 'tab',
      mask,
    });
    for (const c of chunks) live.print(b, c);
    return (await live.read(b)).output;
  };

  it('is shown without folders, colours and earlier states of a line', async () => {
    expect(
      await printing('10%\r', '\x1b[32m99%\x1b[0m\r\n', `in ${WT}/src\r\n`),
    ).toEqual({
      command: 'deploy --key [API_KEY] shop-api',
      terminalId: 'tab',
      lines: ['99%', 'in shop-api/src'],
    });
  });

  it.each([
    ['whole', [`key=${SECRET} ok\n`]],
    ['over the edge of a chunk', ['key=correct-ho', 'rse-battery ok\n']],
    ['a letter at a time', [...`key=${SECRET} ok\n`]],
    ['with a colour in it', ['key=correct-\x1b[1mhorse-bat', 'tery ok\n']],
    [
      'drawn in two parts',
      ['key=correct-horse', '\x1b[1G\x1b[17C-battery ok\n'],
    ],
  ])('has no secret that comes %s', async (_how, chunks) => {
    const out = await printing(...chunks);
    const text = out!.lines.join('\n');
    expect(text).toContain('[API_KEY]');
    expect(text).not.toMatch(/horse|battery|correct/);
  });

  it('shows no start of a secret while the rest is still to come', async () => {
    const out = await printing('key=correct-horse');
    expect(out!.lines.join('')).toBe('key=');
  });

  it.each([
    ['its end first', ['\x1b[19Gbattery', '\rkey=correct-horse-']],
    [
      'its end first, and then whole',
      ['\x1b[19Gbattery', `\rkey=${SECRET}`, '\r\nok\n'],
    ],
    ['its start above other lines', ['\n\nlast\x1b[1;1Hkey=correct-ho']],
  ])('has nothing of a secret that is drawn with %s', async (_how, chunks) => {
    const out = await printing(...chunks);
    const text = out!.lines.join('\n');
    expect(text).toContain('key=');
    expect(text).not.toMatch(/horse|battery|correct/);
  });

  it('keeps the other lines of a chunk with a secret in it as they are', async () => {
    const out = await printing(
      'Building project\nold old old old old',
      `\x1b[1;1H|\x1b[2;1H${SECRET}\r\nready`,
    );
    expect(out!.lines).toEqual(['|uilding project', '[API_KEY]', 'ready']);
  });

  it('knows the last line, for why a setup was ended', async () => {
    const live = make();
    live.phase(b, { what: 'setup' });
    live.command(b, { command: 'npm ci', mask });
    await live.read(b);
    live.print(b, 'added 3\n\nwaiting for the lock\n\n');
    expect(live.printed(b)).toBe('waiting for the lock');
  });
});

it('forgets all of a build whose task was discarded, on the disk too', async () => {
  const live = make();
  live.phase(b, { what: 'agent' });
  await live.read(b);
  expect(disk.has('b1')).toBe(true);
  await live.removed(b);
  expect(disk.has('b1')).toBe(false);
  expect(await live.read(b)).toMatchObject({
    now: null,
    output: null,
    lines: [],
  });
});

describe('what a window is told', () => {
  it('comes at most twice a second, with what changed only', async () => {
    const live = make();
    live.phase(b, { what: 'setup' });
    live.command(b, { command: 'npm ci', mask });
    await live.read(b);
    for (let i = 0; i < 100; i++) {
      live.print(b, `line ${i}\n`);
      vi.advanceTimersByTime(20);
    }
    vi.advanceTimersByTime(1000);
    expect(told.length).toBeGreaterThan(2);
    expect(told.length).toBeLessThanOrEqual(6);
    expect(told.at(-1)?.output?.lines.at(-1)).toBe('line 99');
    expect(told.map((t) => t.seq)).toEqual(told.map((_, i) => i + 1));
    expect(told[0].lines).toHaveLength(1);
    expect(told.at(-1)?.lines).toEqual([]);
    // What the step before printed is not of this one.
    live.part(b, 'npm ci');
    vi.advanceTimersByTime(1000);
    expect(told.at(-1)?.output).toBeNull();
    // A tab goes on through all its commands.
    live.command(b, { command: null, terminalId: 'tab1', mask });
    vi.advanceTimersByTime(1000);
    live.part(b, 'npm run build');
    vi.advanceTimersByTime(1000);
    expect(told.at(-1)).not.toHaveProperty('output');
  });

  it('is nothing while no window follows', async () => {
    isFollowed = false;
    const live = make();
    live.phase(b, { what: 'setup' });
    live.command(b, { command: 'npm ci', mask });
    await live.read(b);
    live.print(b, 'x'.repeat(200_000));
    vi.advanceTimersByTime(10_000);
    expect(told).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
    isFollowed = true;
    live.print(b, '\nlast\n');
    vi.advanceTimersByTime(1000);
    expect(told).toHaveLength(1);
    expect(told[0].output?.lines.at(-1)).toBe('last');
  });
});

describe('what a save of the build says', () => {
  const round = aRound({ report: aDone() });
  const at = (over: Partial<Build>) => aBuild(over);
  it.each<[string, Partial<Build>, Partial<Build>, string[]]>([
    ['nothing new', {}, {}, []],
    [
      'a round',
      { rounds: [round] },
      { rounds: [round, aRound()] },
      ['Round 2 of at most 3 begins'],
    ],
    [
      'a round after a Try again',
      { rounds: [round], roundsBefore: 1 },
      { rounds: [round, aRound()], roundsBefore: 1 },
      ['Round 1 of at most 3 begins'],
    ],
    [
      'a report',
      { rounds: [aRound()] },
      { rounds: [round] },
      ['The builder says it is done'],
    ],
    [
      'a good check',
      { rounds: [round] },
      { rounds: [{ ...round, checks: [aCheck()] }] },
      ['Round 1 passed the check'],
    ],
    [
      'a bad check',
      { rounds: [round] },
      {
        rounds: [
          {
            ...round,
            checks: [aCheck({ state: 'failed', says: '1 of 3 tests fails.' })],
          },
        ],
      },
      ['Round 1 did not pass the check. shop-api: 1 of 3 tests fails.'],
    ],
    [
      'a review',
      { rounds: [round] },
      { rounds: [{ ...round, review: aReview([aFinding()]) }] },
      ['The review of round 1: 1 thing to fix'],
    ],
    [
      'the end of the tidying up, and not a second good check',
      {
        step: 'review',
        rounds: [{ ...round, checks: [aCheck()] }],
        tidy: aTidy(),
      },
      {
        step: 'review',
        rounds: [{ ...round, checks: [aCheck({ says: 'Again.' })] }],
        tidy: aTidy({ at: 'over', came: 'tidied', files: 3 }),
      },
      ['Tidied up: 3 files changed'],
    ],
    [
      'going back, and where the rest is',
      { step: 'review', rounds: [round], tidy: aTidy({ at: 'back' }) },
      {
        step: 'review',
        rounds: [round],
        tidy: aTidy({
          at: 'over',
          came: 'tests',
          aside: [
            {
              repo: 'shop-api',
              repoId: 'r1',
              ref: 'refs/shellie/aside/b1/r1',
              commit: '0123456789abcdef',
              files: ['a.ts'],
              gone: [],
              more: 0,
              loose: 1,
            },
          ],
        }),
      },
      [
        'Tidying up broke the tests: back to the version before',
        'What was there in shop-api is kept in git: refs/shellie/aside/b1/r1, with 1 file that was not committed',
      ],
    ],
    [
      'nothing to tidy',
      { step: 'review', rounds: [round], tidy: aTidy() },
      {
        step: 'review',
        rounds: [round],
        tidy: aTidy({ at: 'over', came: 'nothing' }),
      },
      ['Tidied up: nothing to change'],
    ],
    [
      'a person in between',
      { step: 'review', rounds: [round], tidy: aTidy({ at: 'back' }) },
      {
        rounds: [{ ...round, recheck: true }],
        tidy: aTidy({
          at: 'over',
          came: 'limit',
          stayed: 'somebody may have worked here meanwhile',
        }),
      },
      [
        'Tidying up stopped at a limit: somebody may have worked here meanwhile, so nothing was put back and Shellie checks again',
      ],
    ],
    [
      'a wait and its end',
      { state: 'waiting' },
      { state: 'running' },
      ['It goes on'],
    ],
    [
      'the end of a setup',
      {},
      { state: 'failed', reason: 'No room.' },
      ['The task could not be made: No room.'],
    ],
  ])('%s', (_what, was, now, says) => {
    expect(marksOf(at(was), at(now)).map((m) => m.text)).toEqual(says);
  });

  it('says of a tidying up that a hand back cut off that it was stopped, not that it went well', () => {
    const was = at({
      state: 'waiting',
      step: 'review',
      rounds: [round],
      tidy: aTidy({ at: 'back', came: 'tests' }),
    });
    const now = handedBack(
      was,
      { note: null, commits: [], files: [], changed: false },
      'now',
    );
    const mark = marksOf(was, now).find((m) => m.text.startsWith('Tid'));
    expect(mark).toMatchObject({
      text: 'Tidying up was stopped before it was done',
      tone: 'warn',
    });
  });

  it('says why what the builder wrote down of a person was not taken', () => {
    const steer = aSteer({ until: 'x' });
    const refused = 'The report has no plan.';
    const [was, now] = [null, refused].map((r) =>
      at({ rounds: [round], steers: [{ ...steer, refused: r }] }),
    );
    expect(marksOf(was, now)).toEqual([
      { text: `The builder’s report was not taken: ${refused}`, tone: 'warn' },
    ]);
    expect(marksOf(now, now)).toEqual([]);
  });

  it.each<[string, Partial<Steer>, string, 'good' | 'warn']>([
    [
      'a direction',
      { direction: 'The old one.' },
      'It wrote down what you decided',
      'good',
    ],
    ['nothing decided', {}, 'It read what you did, and goes on', 'good'],
    [
      'no report',
      { refused: 'No report.' },
      'It could not write down what you decided, so it goes on with your own words',
      'warn',
    ],
  ])('says what asking for the direction came to: %s', (_, end, text, tone) => {
    const steer = aSteer({ until: 'x' });
    const was = at({ rounds: [round], steers: [steer] });
    const now = {
      ...was,
      steers: [{ ...steer, told: true, ...end }],
      understanding: anUnderstanding(),
    };
    expect(marksOf(was, now)).toEqual([{ text, tone }]);
  });
  describe('of a person who had it for a while', () => {
    const says = (was: Build, now: Build) =>
      marksOf(was, now).map((m) => m.text);
    const states: [string, Partial<Build>][] = [
      ['going', { state: 'waiting', waitsFor: 'restart' }],
      ['stuck', { state: 'stuck', stuck: { reason: 'No.', question: null } }],
      ['ready', { state: 'ready' }],
    ];
    /** As `takeOver` saves it. */
    const taken = (b: Build): Build => ({
      ...b,
      ...(b.state === 'waiting' && {
        waitsFor: 'person',
        reason: 'You have it.',
      }),
      steers: [
        aSteer({
          was: {
            state: b.state as Steer['was']['state'],
            waitsFor: b.waitsFor,
            reason: b.reason,
          },
        }),
      ],
    });
    it.each(states)('taken over, handed back, and as it was: %s', (_, over) => {
      const before = at({ rounds: [round], ...over });
      const has = taken(before);
      expect(says(before, has)).toEqual(['You took it over for a while']);
      const back = handedBack(
        has,
        { note: null, commits: [], files: [], changed: true },
        'now',
      );
      expect(says(has, back)).toEqual(['You handed it back']);
      expect(says(has, backAsWas(has, 'now'))).toEqual([
        'You handed it back as it was',
      ]);
    });
    it('taken over when a crash had left it as running', () => {
      const has = { ...taken(at({ state: 'waiting' })), rounds: [round] };
      expect(says(at({ rounds: [round] }), has)).toEqual([
        'You took it over for a while',
      ]);
    });
    it('kept, let go of, and tried again after it', () => {
      const has = taken(at({ rounds: [round], state: 'ready' }));
      const over = (state: 'taken-over' | 'let-go') =>
        steerOver({ ...has, state }, 'now');
      expect(says(has, over('taken-over'))).toEqual(['A person took it over']);
      expect(says(has, over('let-go'))).toEqual(['The bot let go of it']);
      const was = backAsWas(has, 'now');
      expect(says(was, again(was, []))).toEqual(['A person said to try again']);
    });
  });
  it('says nothing of a direction when the build is given back as it was', () => {
    const was = at({ rounds: [round], steers: [aSteer()] });
    const texts = marksOf(was, backAsWas(was, 'x')).map((m) => m.text);
    expect(texts.join()).not.toMatch(/decided|you did/);
  });

  it('ends what went on when the build stops', async () => {
    const live = make();
    await live.read(b);
    live.phase(b, { what: 'agent' });
    vi.advanceTimersByTime(1000);
    live.saved(b, { ...b, state: 'waiting', waitsFor: 'restart' });
    const { now, lines } = await live.read(b);
    expect(now).toBeNull();
    expect(lines.map((l) => [l.text, l.ms])).toEqual([
      ['The builder works, stopped', 1000],
      ['It was stopped, and goes on later', undefined],
    ]);
  });
});
