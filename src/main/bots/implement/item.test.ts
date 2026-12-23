import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Build } from '../../../shared/botBuild';
import {
  IMPLEMENTER_SIGNATURE,
  isAnyBotComment,
  isQuestion,
} from '../../../shared/botImplement';
import { aBuild, aRound } from '../../test-helpers/build';
import {
  trackedItem,
  TRACKERS,
  type Off,
  type TrackedItem,
} from '../../test-helpers/trackedItem';
import { STALE_CLAIM_MS } from '../run/itemLock';
import {
  dropMark,
  giveBack,
  isHeld,
  letGo,
  letGoOf,
  markOf,
  opened,
  repliesTo,
  stuck,
  take,
  takeAgain,
  takenOver,
  type ItemDeps,
  type Put,
} from './item';

const ME = 'an@example.com';
const OTHER = 'bo@example.com';
const READY = ['triaged', 'size-s', 'risk-low'];
const workingOf = (runId: string) => [
  'implementer-working',
  `implementer-working-${markOf(runId)}`,
];
const HELD = [...READY, ...workingOf('r1')];
const ANOTHERS = [...READY, ...workingOf('r9')];
const OK = { ok: true };

describe.each(TRACKERS)('the item of a build, on %s', (name) => {
  let world: TrackedItem;
  let build: Build;
  beforeEach(async () => {
    world = await trackedItem(name);
    world.retag(HELD);
    build = aBuild({
      item: { ...aBuild().item, ...world.target },
      startedAt: new Date(Date.now() - 60_000).toISOString(),
    });
  });
  afterEach(() => world.close());

  const on = (over: Partial<ItemDeps> = {}, off?: Off) => {
    const c = world.computer(off);
    const d: ItemDeps = {
      tracker: c.tracker,
      place: world.place,
      me: ME,
      github: world.github,
      hasTask: () => false,
      ...over,
    };
    return { d, gone: c.gone };
  };
  const at = () => ({ place: world.place, ...world.target });
  const sorted = (tags: string[]) => [...tags].sort();
  const expectTags = (tags: string[]) =>
    expect(sorted(world.tags())).toEqual(sorted(tags));
  const stuckBuild = () =>
    (build = {
      ...build,
      state: 'stuck',
      rounds: [aRound(), aRound()],
      stuck: { reason: 'The tests need a database.', question: 'Which one?' },
    });

  describe('take', () => {
    const CHECKING = ['implementer-checking', 'implementer-checking-00aa11'];

    it('changes the claim of the check into the hold of the build, in one write', async () => {
      world.retag([...READY, ...CHECKING, 'implementer-clear']);
      expect(await take(on().d, at(), markOf('r1'), () => true)).toEqual(OK);
      expectTags(HELD);
      expect(world.writes()).toBe(1);
      // Once more after a crash: nothing to write.
      expect(await take(on().d, at(), markOf('r1'), () => false)).toEqual(OK);
      expect(world.writes()).toBe(1);
    });

    it.each<[string, string[], boolean]>([
      ['the caller says no', READY, false],
      ['another build has it', ANOTHERS, true],
      [
        'a tag of a build without a mark is on it',
        [...READY, 'implementer-working'],
        true,
      ],
    ])('writes nothing when %s', async (_name, tags, may) => {
      world.retag(tags);
      expect(await take(on().d, at(), markOf('r1'), () => may)).toMatchObject({
        ok: false,
        lost: true,
      });
      expectTags(tags);
      expect(world.writes()).toBe(0);
    });

    it('takes its mark off when its write landed beside a winner’s and the answer was lost', async () => {
      const winner = [
        ...READY,
        'implementer-working',
        'implementer-working-000000',
      ];
      for (const isDown of [false, true]) {
        world.retag(READY);
        const { d } = on();
        const { marks } = d.tracker;
        let isFirst = true;
        const updateItemTags: typeof marks.updateItemTags = async (...a) => {
          if (isFirst) {
            isFirst = false;
            world.retag([...winner, `implementer-working-${markOf('r1')}`]);
            throw new Error('offline');
          }
          if (isDown) throw new Error('offline');
          return marks.updateItemTags(...a);
        };
        d.tracker = { ...d.tracker, marks: { ...marks, updateItemTags } };
        expect(await take(d, at(), markOf('r1'), () => true)).toEqual({
          ok: false,
          reason: 'Another computer builds it.',
          lost: true,
          ...(isDown ? { left: true } : {}),
        });
        if (!isDown) expectTags(winner);
      }
    });

    it('of two computers at the same moment, one keeps it', async () => {
      for (let round = 0; round < 10; round += 1) {
        world.retag([...READY, 'implementer-clear']);
        const { rev } = (await on().d.tracker.items.forBot(
          world.place,
          7,
          world.target.repo,
        ))!;
        const runs = [`a${round}`, `b${round}`];
        const got = await Promise.all(
          runs.map((r) =>
            take(on().d, at(), markOf(r), (item) => item.rev === rev),
          ),
        );
        expect(got.filter((g) => g.ok)).toHaveLength(1);
        const winner = runs[got.findIndex((g) => g.ok)];
        expectTags([...READY, ...workingOf(winner)]);
      }
    });
  });

  it('giveBack puts the item back as the check left it', async () => {
    build = { ...build, state: 'failed', marks: ['implementer-clear'] };
    expect(await giveBack(on().d, build)).toEqual(OK);
    expectTags([...READY, 'implementer-clear']);
    world.retag(ANOTHERS);
    expect(await giveBack(on().d, build)).toEqual(OK);
    expectTags(ANOTHERS);
  });

  it.each([
    ['opened', opened],
    ['takenOver', takenOver],
  ])('%s leaves the item to people, without a comment', async (_n, end) => {
    for (const tags of [HELD, [...READY, 'implementer-check-failed']]) {
      world.retag(tags);
      expect(await end(on().d, build)).toEqual(OK);
      expectTags([...READY, 'implementer-checked']);
    }
    expect(world.comments()).toEqual([]);
    world.retag(ANOTHERS);
    expect(await end(on().d, build)).toMatchObject({ ok: false, lost: true });
    expectTags(ANOTHERS);
  });

  describe('stuck', () => {
    it('says once how far it got and what stopped it', async () => {
      stuckBuild();
      expect(await stuck(on().d, build)).toEqual(OK);
      expect(await stuck(on().d, build)).toEqual(OK);
      expectTags([...READY, 'implementer-check-failed']);
      expect(world.comments()).toHaveLength(1);
      const [text] = world.comments();
      expect(text).toContain('2 rounds of building');
      expect(text).toContain('The tests need a database.');
      expect(text).toContain('Which one?');
      expect(text).toContain('There is no pull request.');
      expect(text).toContain(IMPLEMENTER_SIGNATURE);
      expect(isAnyBotComment(text)).toBe(true);
      expect(isQuestion(text)).toBe(false);
    });

    it('says it once when this computer’s clock runs ahead, and again for another build', async () => {
      stuckBuild();
      const taken = (await on().d.tracker.items.forBot(
        world.place,
        7,
        world.target.repo,
      ))!.changedDate;
      build = {
        ...build,
        itemAt: new Date(Date.parse(taken) - 1).toISOString(),
        startedAt: new Date(Date.now() + 3_600_000).toISOString(),
      };
      const first = on({}, { at: 1, landed: true });
      expect(await Promise.race([stuck(first.d, build), first.gone])).toBe(
        'off',
      );
      expect(await stuck(on().d, build)).toEqual(OK);
      expect(world.comments()).toHaveLength(1);
      // The next build of the item says the same.
      world.retag(HELD);
      build = {
        ...build,
        itemAt: new Date(Date.now() + 60_000).toISOString(),
      };
      expect(await stuck(on().d, build)).toEqual(OK);
      expect(world.comments()).toHaveLength(2);
    });

    it('says it again after a Try again that got stuck too', async () => {
      stuckBuild();
      await stuck(on().d, build);
      expect(await takeAgain(on().d, build)).toEqual(OK);
      expectTags(HELD);
      build = { ...build, rounds: [...build.rounds, aRound()] };
      expect(await stuck(on().d, build)).toEqual(OK);
      expect(world.comments()).toHaveLength(2);
    });

    it('leaves a closed item, and one another computer has, without a comment', async () => {
      stuckBuild();
      world.setState('Done');
      expect(await stuck(on().d, build)).toEqual(OK);
      expectTags(READY);
      world.setState('To Do');
      world.retag(ANOTHERS);
      expect(await stuck(on().d, build)).toMatchObject({ lost: true });
      expectTags(ANOTHERS);
      expect(world.comments()).toEqual([]);
    });

    it('gives Try again what people wrote after it, and nothing older', async () => {
      stuckBuild();
      world.say('Before.');
      await stuck(on().d, build);
      expect(await repliesTo(on().d, build)).toEqual([]);
      world.say('Use the small one.');
      world.say('Done.\n\nTriage, by Shellie');
      expect(await repliesTo(on().d, build)).toEqual(['Use the small one.']);
    });
  });

  it.each<[string, () => void]>([
    ['somebody else has it', () => world.assign(OTHER)],
    ['it was closed', () => world.setState('Done')],
    ['another build has it', () => world.retag(ANOTHERS)],
  ])('takeAgain leaves the item when %s', async (_name, change) => {
    stuckBuild();
    world.retag([...READY, 'implementer-check-failed']);
    change();
    const before = world.tags();
    expect(await takeAgain(on().d, build)).toMatchObject({ lost: true });
    expectTags(before);
  });

  describe('letGo', () => {
    /** What the start of the task set on the item. */
    const START = { state: 'Doing', assigned: ME };
    const now = () => [world.state(), world.assignee()];
    beforeEach(() => {
      world.setState('Doing');
      world.assign(ME);
    });

    it('makes the item new again', async () => {
      expect(await letGo(on().d, build, START)).toEqual(OK);
      expect(now()).toEqual(['To Do', null]);
      expectTags(READY);
      const writes = world.writes();
      expect(await letGo(on().d, build, START)).toEqual(OK);
      expect(world.writes()).toBe(writes);
    });

    it('also when the build does not know that its start landed', async () => {
      const b = { ...build, started: false };
      expect(await letGo(on().d, b, START)).toEqual(OK);
      expect(now()).toEqual(['To Do', null]);
      expectTags(READY);
    });

    it('takes only the tags off an item a person has a task for', async () => {
      const hasTask: ItemDeps['hasTask'] = (_r, _i, own) => own?.id === 'b1';
      expect(await letGo(on({ hasTask }).d, build, START)).toEqual(OK);
      expect(now()).toEqual(['Doing', ME]);
      expectTags(READY);
    });

    it('keeps the state an item was moved on to, and one the bot did not set', async () => {
      const review = { ...START, state: 'In Review' };
      expect(await letGo(on().d, build, review)).toEqual(OK);
      expect(now()).toEqual(['Doing', null]);
      world.retag(HELD);
      expect(await letGo(on().d, build, null)).toEqual(OK);
      expect(world.state()).toBe('Doing');
      expectTags(READY);
    });

    it('keeps an assignee the bot did not set', async () => {
      const start = { ...START, assigned: null };
      expect(await letGo(on().d, build, start)).toEqual(OK);
      expect(now()).toEqual(['To Do', ME]);
    });

    it('gives an item a colleague had at the check back to them', async () => {
      world.assign(OTHER);
      const b = { ...build, assignedTo: OTHER };
      const start = { ...START, assigned: null };
      expect(await letGo(on().d, b, start)).toEqual(OK);
      expect(now()).toEqual(['To Do', OTHER]);
      expectTags(READY);
    });

    it('changes only the tags of an item somebody else has since', async () => {
      world.assign(OTHER);
      expect(await letGo(on().d, build, START)).toEqual(OK);
      expect(now()).toEqual(['Doing', OTHER]);
      expectTags(READY);
    });

    it('takes a hold off whose mark somebody removed by hand', async () => {
      world.retag([...READY, 'implementer-working']);
      expect(await letGo(on().d, build, START)).toEqual(OK);
      expect(now()).toEqual(['To Do', null]);
      expectTags(READY);
    });

    it('takes another computer’s item back only when a person says so', async () => {
      world.retag(ANOTHERS);
      expect(await letGo(on().d, build, START)).toEqual(OK);
      expectTags(ANOTHERS);
      expect(world.state()).toBe('Doing');
      const o = { token: null, start: START };
      expect(await letGoOf(on().d, world.target, o)).toEqual(OK);
      expectTags(READY);
      expect(now()).toEqual(['To Do', null]);
    });
  });

  describe('beside a check claim another computer left', () => {
    const CLAIM = ['implementer-checking', 'implementer-checking-beef00'];
    const old = () => Date.now() + STALE_CLAIM_MS + 60_000;

    it.each([
      ['opened', opened, 'implementer-checked'],
      ['stuck', stuck, 'implementer-check-failed'],
    ])('%s ends its own hold', async (_n, end, tag) => {
      stuckBuild();
      world.retag([...HELD, ...CLAIM]);
      expect(await end(on().d, build)).toEqual(OK);
      // A claim that is not old may be of a computer that is at work.
      expectTags([...READY, ...CLAIM, tag]);
      world.retag([...HELD, ...CLAIM]);
      build = { ...build, rounds: [aRound()] };
      expect(await end(on({ now: old }).d, build)).toEqual(OK);
      expectTags([...READY, tag]);
    });

    it('stuck takes an old one off after its own comment, never one made meanwhile', async () => {
      stuckBuild();
      world.retag([...HELD, ...CLAIM]);
      const { d } = on();
      const read = d.tracker.items.forBot;
      let reads = 0;
      let meanwhile = () => undefined as void;
      // Only the first read finds the item unchanged for long: the comment is a change.
      const forBot: typeof read = async (...a) => {
        reads += 1;
        if (reads === 2) meanwhile();
        const item = await read(...a);
        return item && reads === 1
          ? {
              ...item,
              changedDate: new Date(
                Date.now() - STALE_CLAIM_MS - 60_000,
              ).toISOString(),
            }
          : item;
      };
      d.tracker = { ...d.tracker, items: { ...d.tracker.items, forBot } };
      expect(await stuck(d, build)).toEqual(OK);
      expect(world.comments()).toHaveLength(1);
      expectTags([...READY, 'implementer-check-failed']);

      const NEW = ['implementer-checking', 'implementer-checking-00aa11'];
      world.retag([...HELD, ...CLAIM]);
      build = { ...build, rounds: [aRound()] };
      reads = 0;
      meanwhile = () => world.retag([...HELD, ...NEW]);
      expect(await stuck(d, build)).toEqual(OK);
      expectTags([...READY, ...NEW, 'implementer-check-failed']);
    });

    it('takeAgain waits for a new one, and takes an old one off', async () => {
      stuckBuild();
      const tags = [...READY, ...CLAIM, 'implementer-check-failed'];
      world.retag(tags);
      expect(await takeAgain(on().d, build)).toMatchObject({ ok: false });
      expectTags(tags);
      expect(await takeAgain(on({ now: old }).d, build)).toEqual(OK);
      expectTags(HELD);
    });

    it('opened leaves an item it does not hold', async () => {
      world.retag([...READY, ...CLAIM]);
      expect(await opened(on().d, build)).toMatchObject({ lost: true });
      expectTags([...READY, ...CLAIM]);
    });
  });

  describe('isHeld', () => {
    it.each<[string, () => void, boolean]>([
      ['it is as it was', () => undefined, true],
      ['it was started and is mine', () => world.assign(ME), true],
      ['it was closed', () => world.setState('Done'), false],
      ['its tag is gone', () => world.retag(READY), false],
      ['another build has it', () => world.retag(ANOTHERS), false],
      ['somebody else has it', () => world.assign(OTHER), false],
    ])('when %s', async (_name, change, held) => {
      change();
      expect((await isHeld(on().d, build)).held).toBe(held);
      expect(world.writes()).toBe(0);
    });

    it('lets whoever had it at the check keep it, and knows another task', async () => {
      world.assign(OTHER);
      const had = { ...build, assignedTo: OTHER };
      expect((await isHeld(on().d, had)).held).toBe(true);
      const hasTask: ItemDeps['hasTask'] = (_r, _i, own) => own?.id !== 'b1';
      expect((await isHeld(on({ hasTask }).d, had)).held).toBe(true);
      expect((await isHeld(on({ hasTask: () => true }).d, had)).held).toBe(
        false,
      );
    });

    it('does not guess when nobody is known to be signed in', async () => {
      world.assign(ME);
      await expect(isHeld(on({ me: null }).d, build)).rejects.toThrow(
        'not known who is signed in',
      );
    });

    it('needs no tag for a build that practises', async () => {
      const practising = { ...build, practising: true };
      world.retag([...READY, 'implementer-clear']);
      expect((await isHeld(on().d, practising)).held).toBe(true);
      world.retag(ANOTHERS);
      expect((await isHeld(on().d, practising)).held).toBe(false);
    });
  });

  it('a build that practises makes no call at all', async () => {
    const refuse = new Proxy({} as never, {
      get: () => {
        throw new Error('No call is made');
      },
    });
    const { d } = on({ tracker: refuse });
    const b = { ...stuckBuild(), practising: true };
    const ends = [
      giveBack(d, b),
      stuck(d, b),
      opened(d, b),
      takenOver(d, b),
      letGo(d, b, null),
      takeAgain(d, b),
    ];
    for (const end of ends) expect(await end).toEqual(OK);
  });

  /** Each end, cut off right before or right after each of its writes, and then done again after a restart. */
  type End = {
    end: (d: ItemDeps, b: Build) => Promise<Put>;
    writes: number;
    tags: string[];
    comments: number;
  };
  it.each<[string, End]>([
    ['giveBack', { end: giveBack, writes: 1, tags: READY, comments: 0 }],
    [
      'stuck',
      {
        end: stuck,
        writes: 2,
        tags: [...READY, 'implementer-check-failed'],
        comments: 1,
      },
    ],
    [
      'opened',
      {
        end: opened,
        writes: 1,
        tags: [...READY, 'implementer-checked'],
        comments: 0,
      },
    ],
    [
      'letGo',
      {
        end: (d, b) => letGo(d, b, { state: 'Doing', assigned: ME }),
        writes: 2,
        tags: READY,
        comments: 0,
      },
    ],
  ])('%s can be cut off at any write', async (_name, o) => {
    for (let write = 1; write <= o.writes; write += 1)
      for (const landed of [false, true]) {
        world.retag(HELD);
        world.setState('Doing');
        world.assign(ME);
        // Each time another build to say it about.
        stuckBuild().stuck!.reason = `Reason ${write} ${landed}.`;
        const said = world.comments().length;
        const first = on({}, { at: write, landed });
        expect(await Promise.race([o.end(first.d, build), first.gone])).toBe(
          'off',
        );
        expect(await o.end(on().d, build)).toEqual(OK);
        expectTags(o.tags);
        expect(world.comments().length - said).toBe(o.comments);
        if (_name === 'letGo')
          expect([world.state(), world.assignee()]).toEqual(['To Do', null]);
      }
  });

  it('dropMark says whether the mark is off', async () => {
    const { d } = on();
    expect(await dropMark(d, at(), markOf('r1'))).toBe(true);
    expectTags(READY);
    const { items } = d.tracker;
    const forBot = async () => {
      throw new Error('offline');
    };
    d.tracker = { ...d.tracker, items: { ...items, forBot } };
    expect(await dropMark(d, at(), markOf('r1'))).toBe(false);
  });

  it('says in plain words when the tracker refuses', async () => {
    const { d } = on();
    d.tracker = {
      ...d.tracker,
      marks: {
        ...d.tracker.marks,
        updateItemTags: async () => {
          throw new Error('Not allowed');
        },
      },
    };
    expect(await opened(d, build)).toEqual({
      ok: false,
      reason: 'Not allowed',
    });
    stuckBuild();
    expect(await stuck(d, build)).toMatchObject({ ok: false });
    expect(await stuck(d, build)).toMatchObject({ ok: false });
    expect(world.comments()).toHaveLength(1);
  });
});
