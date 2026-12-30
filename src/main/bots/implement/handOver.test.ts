import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Build } from '../../../shared/botBuild';
import type { Task } from '../../../shared/types';
import type { BotPage } from '../../../shared/bots';
import { aBuild, aRound } from '../../test-helpers/build';
import {
  trackedItem,
  TRACKERS,
  type Off,
  type TrackedItem,
} from '../../test-helpers/trackedItem';
import { BotStore } from '../BotStore';
import type { BotJob } from '../run/driver';
import { releaseOwnClaims } from '../run/itemLock';
import { BuildStore } from './BuildStore';
import {
  clearItem,
  pickedHere,
  postClearTry,
  postedHere,
  settleStart,
  tryClear,
  type ImplementDeps,
} from './clear';
import type { BotWish } from '../../../shared/botStart';
import { freeStart, isRowOver, itemBlocked } from '../itemBlocked';
import {
  buildCleared,
  builtFrom,
  clearedHere,
  putRight,
  settle,
  type Builder,
} from './handOver';
import { isHeld, letGo, markOf, type ItemDeps } from './item';
import { lookTriaged } from './look';

const bot: BotPage = {
  id: 'implementer',
  name: 'Implementer',
  kind: 'implementer',
  since: '2026-12-01T00:00:00Z',
  job: 'Work as we do here.',
};
const TRIAGE: BotPage = {
  ...bot,
  id: 'triage',
  name: 'Triage',
  kind: 'triage',
};
const ME = 'an@example.com';
const READY = ['triaged', 'size-s', 'risk-low'];
const CLEAR = [...READY, 'implementer-clear'];
const CLEAR_REPORT = {
  verdict: 'clear',
  criteria: [{ text: 'The total is right', from: { item: true } }],
  repositories: ['web'],
  approach: 'Change the sum.',
  questions: [],
};
const P = 'c1';

describe.each(TRACKERS)('from a check to a build, on %s', (name) => {
  let world: TrackedItem;
  let root: string;
  beforeEach(async () => {
    world = await trackedItem(name);
    world.retag(READY);
    root = fs.realpathSync.native(
      fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-hand-over-')),
    );
  });
  afterEach(async () => {
    await world.close();
    fs.rmSync(root, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 200,
    });
  });

  let runs = 0;
  /** A computer, or the same one after a restart: its files stay. */
  const computer = async (
    who = 'a',
    o: {
      off?: Off;
      free?: boolean;
      during?: () => void;
      tasks?: Record<string, Pick<Task, 'itemStart'>>;
    } = {},
  ) => {
    const dir = path.join(root, who);
    const out = path.join(dir, 'out');
    fs.mkdirSync(out, { recursive: true });
    const store = new BotStore(dir);
    await store.load();
    const builds = new BuildStore(dir, Date.now);
    await builds.load();
    const c = world.computer(o.off);
    const begun: Build[] = [];
    const asked: boolean[] = [];
    let calls = 0;
    const lane = { free: o.free ?? true };
    const builder: Builder = {
      free: ({ practising }) => {
        asked.push(practising);
        return lane.free && builds.current() === null;
      },
      builds,
      begin: (b) => begun.push(b),
      taskOf: (id) => o.tasks?.[id] ?? null,
    };
    const deps: ImplementDeps & ItemDeps = {
      tracker: c.tracker,
      place: world.place,
      store,
      me: ME,
      github: world.github,
      brain: true,
      hasTask: () => false,
      workRepositories: async () => [
        { name: 'web', here: true, place: world.place, path: '/code' },
      ],
      builder,
      cleared: {
        free: () => builder.free({ project: P, bot, practising: false }),
        run: (key) => clearedHere(store, P, key),
      },
      prepare: async () => ({
        work: dir,
        out,
        repos: ['web'],
        notes: [],
        brain: { sources: false, ontology: false, related: false, ways: false },
        ways: [],
        hasPage: () => false,
        pageText: () => null,
        prs: [],
        prFiles: [],
        pageTitle: (p) => p,
        fileLines: () => null,
        hasItem: () => false,
      }),
      call: async (x) => {
        calls += 1;
        o.during?.();
        fs.writeFileSync(
          path.join(x.out, 'report.json'),
          JSON.stringify(CLEAR_REPORT),
        );
        return { sessionId: 's', others: [] };
      },
      usage: () => ({ tokens: 1, eur: 0 }),
      workItemUrl: (id) => `https://tracker.example/${id}`,
      wait: async () => undefined,
      random: () => 0,
      now: Date.now,
      newId: () => `${who}-${(runs += 1)}`,
    };
    return {
      deps,
      store,
      builds,
      begun,
      lane,
      gone: c.gone,
      asked,
      calls: () => calls,
      look: () =>
        lookTriaged(deps, {
          place: world.place,
          bot,
          skip: [],
          postedHere: new Set(),
          pickedHere: new Set(),
          seen: new Map(),
        }),
      /** What a start does before the first look. */
      start: async () => {
        const gone = await putRight({ ...deps, builder }, P);
        await releaseOwnClaims(
          { ...deps, built: builtFrom(builds) },
          { project: P, place: world.place },
        );
        return gone;
      },
    };
  };
  type Computer = Awaited<ReturnType<typeof computer>>;

  const job = (over: Partial<BotJob> = {}): BotJob => ({
    project: P,
    place: world.place,
    bot,
    ...world.target,
    model: 'claude-code:sonnet',
    signal: new AbortController().signal,
    ...over,
  });
  const expectTags = (tags: string[]) =>
    expect([...world.tags()].sort()).toEqual([...tags].sort());
  const heldBy = (b: Build) => [
    ...READY,
    'implementer-working',
    `implementer-working-${markOf(b.runId)}`,
  ];
  const found = (cleared?: { run: string | null }) => [
    {
      itemId: 7,
      takeOver: false,
      ...(world.target.repo ? { repo: world.target.repo } : {}),
      ...(cleared ? { cleared } : {}),
    },
  ];
  /** Checked while no build could start: it waits with its tag. */
  const waiting = async (): Promise<Computer> => {
    const a = await computer('a', { free: false });
    await clearItem(a.deps, job());
    expectTags(CLEAR);
    expect(a.builds.all(P)).toEqual([]);
    a.lane.free = true;
    return a;
  };

  it('a clear item goes to a build at once, in one write', async () => {
    world.assign(ME);
    const a = await computer();
    expect((await clearItem(a.deps, job())).outcome).toBe('posted');
    const [build] = a.builds.all(P);
    expect(a.begun).toEqual([build]);
    expectTags(heldBy(build));
    // The claim, and the hand-over.
    expect(world.writes()).toBe(2);
    const [run] = a.store.runs(P);
    expect(run).toMatchObject({ outcome: 'posted', id: build.runId });
    expect(build).toMatchObject({
      project: P,
      bot: 'implementer',
      item: { ...world.target, title: 'Item 7' },
      agent: 'claude',
      practising: false,
      state: 'running',
      step: 'task',
      taskId: null,
      assignedTo: ME,
      criteria: [{ text: 'The total is right', from: 'the item' }],
      repositories: ['web'],
      approach: 'Change the sum.',
    });
    expect((await isHeld(a.deps, build)).held).toBe(true);
    expect((await a.look()).found).toEqual([]);
  });

  it('waits with its tag while no build can start, and is then built without another check', async () => {
    const a = await waiting();
    a.lane.free = false;
    expect((await a.look()).found).toEqual([]);
    a.lane.free = true;
    const [run] = a.store.runs(P);
    expect((await a.look()).found).toEqual(found({ run: run.id }));
    expect(await clearItem(a.deps, job({ cleared: { run: run.id } }))).toEqual({
      outcome: 'posted',
      noAgent: true,
      runId: null,
    });
    expect(a.calls()).toBe(1);
    const [build] = a.builds.all(P);
    expect(build).toMatchObject({
      runId: run.id,
      marks: ['implementer-clear'],
    });
    expectTags(heldBy(build));
    expect(a.begun).toHaveLength(1);
  });

  it.each<[string, () => void]>([
    ['the item changed', () => world.retitle('Another title')],
    ['somebody wrote on it', () => world.say('Not like that.')],
  ])('is checked again first when %s', async (_name, change) => {
    const a = await waiting();
    change();
    const [run] = a.store.runs(P);
    expect((await a.look()).found).toEqual(found({ run: null }));
    // Changed between the look and the job.
    expect(
      (await clearItem(a.deps, job({ cleared: { run: run.id } }))).outcome,
    ).toBe('lost-claim');
    expect(a.builds.all(P)).toEqual([]);
    expectTags(CLEAR);
    await clearItem(a.deps, job({ cleared: { run: null } }));
    expect(a.calls()).toBe(2);
    expectTags(heldBy(a.builds.all(P)[0]));
  });

  it('is checked again first when it was cleared on another computer', async () => {
    await waiting();
    const b = await computer('b');
    expect((await b.look()).found).toEqual(found({ run: null }));
    await clearItem(b.deps, job({ cleared: { run: null } }));
    expectTags(heldBy(b.builds.all(P)[0]));
  });

  it('a clear item is left while nothing builds, and by a bot that practises', async () => {
    const a = await waiting();
    const { cleared: _c, builder: _b, ...none } = a.deps;
    const o = {
      place: world.place,
      bot,
      skip: [],
      postedHere: new Set<string>(),
      pickedHere: new Set<string>(),
      seen: new Map<string, number>(),
    };
    expect((await lookTriaged(none, o)).found).toEqual([]);
    const shadow = { ...bot, shadow: true };
    expect((await lookTriaged(a.deps, { ...o, bot: shadow })).found).toEqual(
      [],
    );
  });

  it('an item that changed while it was checked is not built', async () => {
    const a = await computer('a', { during: () => world.retitle('Other') });
    expect((await clearItem(a.deps, job())).outcome).toBe('lost-claim');
    expect(a.builds.all(P)).toEqual([]);
    expectTags(READY);
  });

  it('a hand-over that is refused leaves no build that goes on and nothing on the item', async () => {
    const a = await computer();
    const { marks } = a.deps.tracker;
    const tracker = {
      ...a.deps.tracker,
      marks: {
        ...marks,
        updateItemTags: async (
          ...x: Parameters<typeof marks.updateItemTags>
        ) => {
          if (x[2].includes('implementer-working'))
            throw new Error('Not allowed');
          return marks.updateItemTags(...x);
        },
      },
    };
    const r = await clearItem({ ...a.deps, tracker }, job());
    expect(r.outcome).toBe('failed');
    // The write may still land: a later look settles it.
    expect(a.builds.all(P)).toMatchObject([{ state: 'failed' }]);
    expect(a.builds.current()).toBeNull();
    await settle(a.deps, P);
    expect(a.builds.all(P)).toEqual([]);
    expect(a.begun).toEqual([]);
    expectTags(READY);
  });

  /** `d` with `before` run right before the tags are written that hand the item over, once. */
  const atHandOver = (
    d: Computer['deps'],
    before: () => void | Promise<never>,
  ): Computer['deps'] => {
    const { marks } = d.tracker;
    let done = false;
    return {
      ...d,
      tracker: {
        ...d.tracker,
        marks: {
          ...marks,
          updateItemTags: async (
            ...x: Parameters<typeof marks.updateItemTags>
          ) => {
            if (!done && x[2].includes('implementer-working')) {
              done = true;
              await before();
            }
            return marks.updateItemTags(...x);
          },
        },
      },
    };
  };

  it.each<[string, () => void]>([
    ['retitled', () => world.retitle('Other')],
    ['closed', () => world.setState('Done')],
    ['given to somebody else', () => world.assign('bo@example.com')],
    ['written on', () => world.say('Not like that.')],
  ])(
    'an item that is %s in the last moment is not built',
    async (_n, change) => {
      const a = await computer();
      const r = await clearItem(atHandOver(a.deps, change), job());
      expect(r.outcome).toBe('lost-claim');
      expect(a.builds.all(P)).toEqual([]);
      expect(a.begun).toEqual([]);
      expectTags(READY);
    },
  );

  it('its own claim is no change, also when that could not be read back', async () => {
    const a = await computer();
    const { items, marks } = a.deps.tracker;
    let fail = false;
    const tracker = {
      ...a.deps.tracker,
      items: {
        ...items,
        forBot: async (...x: Parameters<typeof items.forBot>) => {
          if (!fail) return items.forBot(...x);
          fail = false;
          throw new Error('offline');
        },
      },
      marks: {
        ...marks,
        updateItemTags: async (
          ...x: Parameters<typeof marks.updateItemTags>
        ) => {
          const r = await marks.updateItemTags(...x);
          fail = x[2].includes('implementer-checking');
          return r;
        },
      },
    };
    expect((await clearItem({ ...a.deps, tracker }, job())).outcome).toBe(
      'posted',
    );
    expect(a.builds.all(P)).toHaveLength(1);
  });

  describe('a hand-over that landed while the connection dropped', () => {
    /** The write lands, and from then on the tracker does not answer until `up`. */
    const dropped = async () => {
      const a = await waiting();
      const { items, marks } = a.deps.tracker;
      const line = { up: true };
      const over = <T extends object>(part: T): T =>
        new Proxy(part, {
          get: (target, key) => {
            const fn = target[key as keyof T] as unknown;
            if (typeof fn !== 'function') return fn;
            return async (...x: unknown[]) => {
              if (!line.up) throw new Error('offline');
              const r = await (fn as (...y: unknown[]) => unknown)(...x);
              if (
                key === 'updateItemTags' &&
                (x[2] as string[]).includes('implementer-working')
              ) {
                line.up = false;
                throw new Error('offline');
              }
              return r;
            };
          },
        });
      const deps = {
        ...a.deps,
        tracker: { ...a.deps.tracker, items: over(items), marks: over(marks) },
      };
      const run = a.store.runs(P)[0].id;
      await expect(clearItem(deps, job({ cleared: { run } }))).rejects.toThrow(
        'offline',
      );
      expect(world.tags()).toContain('implementer-working');
      expect(a.begun).toEqual([]);
      return { a, deps, line };
    };

    it('keeps a record that never builds, until the tracker answers', async () => {
      const { a, deps, line } = await dropped();
      expect(a.builds.all(P)).toMatchObject([{ state: 'failed' }]);
      expect(a.builds.current()).toBeNull();
      await settle(deps, P);
      expect(a.builds.all(P)).toHaveLength(1);
      line.up = true;
      await settle(deps, P);
      expect(a.builds.all(P)).toEqual([]);
      expectTags(CLEAR);
    });

    it('is found by a later look when the write lands late', async () => {
      const a = await waiting();
      const { marks } = a.deps.tracker;
      let land: () => unknown = () => undefined;
      const updateItemTags: typeof marks.updateItemTags = async (...x) => {
        if (!x[2].includes('implementer-working'))
          return marks.updateItemTags(...x);
        land = () => marks.updateItemTags(...x);
        throw new Error('timeout');
      };
      const deps = {
        ...a.deps,
        tracker: { ...a.deps.tracker, marks: { ...marks, updateItemTags } },
      };
      const run = a.store.runs(P)[0].id;
      await expect(clearItem(deps, job({ cleared: { run } }))).rejects.toThrow(
        'timeout',
      );
      expectTags(CLEAR);
      await land();
      expect(world.tags()).toContain('implementer-working');
      await settle(a.deps, P);
      expectTags(CLEAR);
      expect(a.builds.all(P)).toEqual([]);
    });

    it('is settled at a start too', async () => {
      const { a } = await dropped();
      expect(await (await computer()).start()).toEqual([]);
      expect((await computer()).builds.all(P)).toEqual([]);
      expectTags(CLEAR);
      expect(a.store.unfinished()).toEqual([]);
    });

    it('leaves the mark when a later build of the same check has it', async () => {
      const { a, deps, line } = await dropped();
      line.up = true;
      const [left] = a.builds.all(P);
      const next = { ...left, id: 'next', state: 'running' as const };
      await a.builds.save({ ...next, reason: null, endedAt: null });
      const tags = world.tags();
      await settle(deps, P);
      expect(a.builds.all(P)).toMatchObject([{ id: 'next' }]);
      expectTags(tags);
    });
  });

  it('can be cut off at any write', async () => {
    // 1 is the claim, 2 the hand-over.
    for (const at of [1, 2])
      for (const landed of [false, true]) {
        const who = `${at}${landed}`;
        world.retag(READY);
        const first = await computer(who, { off: { at, landed } });
        expect(
          await Promise.race([clearItem(first.deps, job()), first.gone]),
        ).toBe('off');
        const again = await computer(who);
        expect(await again.start()).toEqual([]);
        const [build] = again.builds.all(P);
        if (at === 2 && landed) {
          expectTags(heldBy(build));
          expect(again.store.runs(P)).toEqual([
            expect.objectContaining({ id: build.runId, outcome: 'posted' }),
          ]);
        } else {
          expect(build).toBeUndefined();
          if (at === 1 && landed) {
            // Its revision was not kept, so this claim waits until it is stale, as before there were builds.
            expect(world.tags()).toContain('implementer-checking');
            world.retag(READY);
          }
          expectTags(READY);
          await clearItem(again.deps, job());
          expectTags(heldBy(again.builds.all(P)[0]));
        }
        // A second start changes nothing.
        const writes = world.writes();
        await (await computer(who)).start();
        expect(world.writes()).toBe(writes);
      }
  });

  it('of two computers, one builds it', async () => {
    for (let round = 0; round < 10; round += 1) {
      world.retag(READY);
      const a = await computer(`a${round}`, { free: false });
      await clearItem(a.deps, job());
      a.lane.free = true;
      const b = await computer(`b${round}`);
      // One builds from its check, the other checks it again first.
      await Promise.all([
        clearItem(a.deps, job({ cleared: { run: a.store.runs(P)[0].id } })),
        clearItem(b.deps, job({ cleared: { run: null } })),
      ]);
      const builds = [...a.builds.all(P), ...b.builds.all(P)];
      expect(builds, `round ${round}`).toHaveLength(1);
      expectTags(heldBy(builds[0]));
    }
  });

  it('a bot that practises gets a build and writes nothing', async () => {
    const a = await computer();
    const shadow = job({ bot: { ...bot, shadow: true }, shadow: true });
    expect((await tryClear(a.deps, shadow)).outcome).toBe('tried');
    expect(a.asked).toEqual([true]);
    expect(a.begun).toEqual(a.builds.all(P));
    expect(a.begun).toMatchObject([{ practising: true, state: 'running' }]);
    expect(world.writes()).toBe(0);
    expectTags(READY);
    expect(await (await computer()).start()).toEqual([]);
    expect(a.builds.all(P)).toHaveLength(1);
    expect(world.writes()).toBe(0);
  });

  it('is not checked again when only the bot’s own tags moved it; a person’s edit is', async () => {
    const a = await waiting();
    const [run] = a.store.runs(P);
    // As a build that was given back leaves it.
    world.retag([...CLEAR, 'implementer-working']);
    world.retag(CLEAR);
    expect(await a.look()).toMatchObject({
      found: found({ run: run.id }),
    });
    world.retitle('Another title');
    expect(await a.look()).toMatchObject({ found: found({ run: null }) });
  });

  it('leaves a clear item alone while its repository rests, but checks one that was edited', async () => {
    const a = await waiting();
    a.deps.cleared!.rests = async (repository) => repository === 'web';
    expect(await a.look()).toMatchObject({ found: [] });
    world.retitle('Another title');
    expect(await a.look()).toMatchObject({ found: found({ run: null }) });
  });

  it.each([
    [{ why: 'ok', says: null }],
    [{ why: 'turn', says: null }],
    [{ why: 'agent', says: 'It cannot build.' }],
  ] as const)('a practice check says why no build followed: %j', async (no) => {
    const a = await computer();
    a.deps.builder!.whyNot = () => no;
    const { runId } = await tryClear(a.deps, job({ shadow: true }));
    expect(a.store.run(P, runId!)?.implement).toMatchObject({
      result: 'clear',
      notBuilt: no,
    });
    expect(a.builds.all(P)).toEqual([]);
  });

  it('a practice check that is built says nothing of that', async () => {
    const a = await computer();
    a.deps.builder!.whyNot = () => null;
    const { runId } = await tryClear(a.deps, job({ shadow: true }));
    expect(a.builds.all(P)).toHaveLength(1);
    expect(a.store.run(P, runId!)?.implement?.notBuilt).toBeUndefined();
  });

  it('a bot that practises builds nothing for real after an answer to its question', async () => {
    const a = await computer();
    const answered = job({ bot: { ...bot, shadow: true } });
    expect((await clearItem(a.deps, answered)).outcome).toBe('posted');
    expect(a.builds.all(P)).toEqual([]);
    expectTags(CLEAR);
  });

  it('a try a person starts makes no build by itself', async () => {
    const a = await computer();
    await tryClear(a.deps, job());
    expect(a.builds.all(P)).toEqual([]);
  });

  it('builds what a person hands over whatever its size or tags, but never somebody’s item', async () => {
    const tags = ['size-l', 'risk-high', 'implementer-check-failed'];
    world.retag(tags);
    const a = await computer();
    const { runId } = await tryClear(a.deps, job());
    const build = () =>
      buildCleared(a.deps, { job: job(), runId: runId!, practising: false });
    world.assign('bo@example.com');
    expect((await build()).outcome).toBe('lost-claim');
    expectTags(tags);
    world.assign(null);
    // Somebody changed it since, so another check comes first.
    world.retitle('Another title');
    expect((await build()).outcome).toBe('lost-claim');
    const again = await tryClear(a.deps, job());
    expect(
      (
        await buildCleared(a.deps, {
          job: job(),
          runId: again.runId!,
          practising: false,
        })
      ).outcome,
    ).toBe('posted');
    const [made] = a.builds.all(P);
    expect(made.marks).toEqual(['implementer-check-failed']);
    expect(world.tags()).toContain('implementer-working');
    expect(world.tags()).not.toContain('implementer-check-failed');
  });

  describe('at a start', () => {
    const saved = async (over: Partial<Build>, tags?: string[]) => {
      const b = aBuild({
        project: P,
        runId: 'r1',
        item: { ...aBuild().item, ...world.target },
        startedAt: new Date(Date.now() - 60_000).toISOString(),
        endedAt: over.state ? new Date().toISOString() : null,
        ...over,
      });
      const a = await computer();
      await a.builds.save(b);
      world.retag(tags ?? heldBy(b));
      return b;
    };

    it('a build with its tag goes on', async () => {
      const b = await saved({});
      expect(await (await computer()).start()).toEqual([]);
      expectTags(heldBy(b));
      expect(world.writes()).toBe(0);
    });

    it('one whose tag was taken off ends, and is given to the caller', async () => {
      await saved({}, READY);
      const a = await computer();
      expect(await a.start()).toMatchObject([{ id: 'b1', state: 'let-go' }]);
      expect(a.builds.current()).toBeNull();
      expectTags(READY);
    });

    it('one whose mark was taken off by hand ends, and leaves nothing on the item', async () => {
      const START = { state: 'Doing', assigned: ME };
      const tasks = { b1: { itemStart: START } };
      const bare = [...READY, 'implementer-working'];
      await saved({}, bare);
      world.setState('Doing');
      world.assign(ME);
      const a = await computer('a', { tasks });
      const [gone] = await a.start();
      expect(gone).toMatchObject({ id: 'b1', state: 'let-go' });
      expect(await letGo(a.deps, gone, START)).toEqual({ ok: true });
      expectTags(READY);
      expect([world.state(), world.assignee()]).toEqual(['To Do', null]);
      // The same when the computer goes off before the caller got to it.
      world.retag(bare);
      await (await computer('a', { tasks })).start();
      expectTags(READY);
    });

    it('one with nothing made goes with its mark, and stays while that cannot be taken off', async () => {
      const mine = `implementer-working-${markOf('r1')}`;
      const cut = { step: 'task', taskId: null } as const;
      // Beside the mark of the computer that won.
      const both = [
        ...READY,
        'implementer-working',
        'implementer-working-000000',
      ];
      await saved(cut, [...both, mine]);
      const a = await computer();
      const { marks } = a.deps.tracker;
      const write = marks.updateItemTags;
      const refuse = async () => {
        throw new Error('offline');
      };
      a.deps.tracker = {
        ...a.deps.tracker,
        marks: { ...marks, updateItemTags: refuse },
      };
      expect(await a.start()).toEqual([]);
      expect(a.builds.all(P)).toMatchObject([{ state: 'failed' }]);
      a.deps.tracker.marks.updateItemTags = write;
      await settle(a.deps, P);
      expect(a.builds.all(P)).toEqual([]);
      expectTags(both);
      await saved(cut, [...READY, 'implementer-working']);
      const b = await computer();
      expect(await b.start()).toEqual([]);
      expect(b.builds.all(P)).toEqual([]);
      expectTags(READY);
    });

    it('an older build of the item does not end the one that was just let go', async () => {
      const START = { state: 'Doing', assigned: ME };
      const bare = [...READY, 'implementer-working'];
      const endedAt = new Date().toISOString();
      await saved({ id: 'b0', runId: 'r0', state: 'opened', endedAt }, bare);
      await saved({ id: 'b1', runId: 'r1' }, bare);
      world.setState('Doing');
      world.assign(ME);
      const a = await computer();
      const [gone] = await a.start();
      expect(gone).toMatchObject({ id: 'b1', state: 'let-go' });
      expectTags(bare);
      expect(await letGo(a.deps, gone, START)).toEqual({ ok: true });
      expectTags(READY);
      expect(world.state()).toBe('To Do');
    });

    it('gives back what a start set that the build does not know of', async () => {
      await saved({ state: 'let-go', started: false });
      world.setState('Doing');
      world.assign(ME);
      const itemStart = { state: 'Doing', assigned: ME };
      await (await computer('a', { tasks: { b1: { itemStart } } })).start();
      expect([world.state(), world.assignee()]).toEqual(['To Do', null]);
      expectTags(READY);
    });

    it('one that made a task before it could say so is not thrown away', async () => {
      await saved({ step: 'task', taskId: null }, READY);
      const a = await computer('a', { tasks: { b1: {} } });
      expect(await a.start()).toMatchObject([{ id: 'b1', state: 'let-go' }]);
    });

    it.each<[Build['state'], string[], number]>([
      ['failed', READY, 0],
      ['stuck', [...READY, 'implementer-check-failed'], 1],
      ['opened', [...READY, 'implementer-checked'], 0],
      ['taken-over', [...READY, 'implementer-checked'], 0],
      ['let-go', READY, 0],
    ])('finishes what %s does to the item', async (state, tags, comments) => {
      await saved({
        state,
        rounds: [aRound()],
        stuck: { reason: 'r', question: null },
      });
      await (await computer()).start();
      expectTags(tags);
      expect(world.comments()).toHaveLength(comments);
    });

    it('takes off its own tag without a build, and never another computer’s', async () => {
      const a = await computer();
      await clearItem(a.deps, job());
      const [build] = a.builds.all(P);
      fs.rmSync(path.join(root, 'a', 'bots', 'builds.json'));
      await (await computer('b')).start();
      expectTags(heldBy(build));
      await (await computer()).start();
      expectTags(READY);
    });

    it('leaves the tag while there is a build it cannot read', async () => {
      const a = await computer();
      await clearItem(a.deps, job());
      const [build] = a.builds.all(P);
      const file = path.join(root, 'a', 'bots', 'builds.json');
      const f = JSON.parse(fs.readFileSync(file, 'utf8'));
      f.builds[0].state = 'dancing';
      fs.writeFileSync(file, JSON.stringify(f));
      await (await computer()).start();
      expectTags(heldBy(build));
    });
  });

  describe('an item a person started the bot on', () => {
    const started = (over: Partial<BotJob> = {}) =>
      job({ wish: 'w1', takeOver: true, ...over });
    const SHADOW = { ...bot, shadow: true };
    /** Not triaged, large, risky and somebody else's: the bot's look never takes it. */
    const NOT_ITS_OWN = ['size-l', 'risk-high'];
    beforeEach(() => {
      world.retag(NOT_ITS_OWN);
      world.assign('robin@example.com');
    });
    const whyNot = (
      c: Computer,
      over: { bot?: BotPage; bots?: BotPage[]; claim?: string } = {},
    ) =>
      itemBlocked(c.deps, {
        ...world.target,
        project: P,
        place: world.place,
        bot,
        bots: [bot, TRIAGE],
        ...over,
      });

    it('does not take the Security auditor for the one at work: it claims no item', async () => {
      const a = await computer();
      const auditor: BotPage = {
        ...bot,
        id: 'security-auditor',
        name: 'Security auditor',
        kind: 'auditor',
      };
      world.retag([...NOT_ITS_OWN, 'triaging', 'triaging-00c1a1']);
      expect(await whyNot(a, { bots: [bot, auditor] })).toBeNull();
    });

    it('is checked and built, whatever its tags, its type and who has it', async () => {
      const a = await computer();
      let waited = 0;
      const deps = { ...a.deps, wait: async () => void (waited += 1) };
      expect(await whyNot(a)).toBeNull();
      expect((await clearItem(deps, started())).outcome).toBe('posted');
      expect(waited).toBe(0);
      const [build] = a.builds.all(P);
      expect(build).toMatchObject({ person: true, practising: false });
      expect(a.store.runs(P)[0]).toMatchObject({
        wish: 'w1',
        implement: { picked: true },
      });
      expectTags([
        ...NOT_ITS_OWN,
        'implementer-working',
        `implementer-working-${markOf(build.runId)}`,
      ]);
      expect(await whyNot(a)).toBe('A bot is building this item already.');
      expect(await whyNot(await computer('b'))).toMatch(
        /^A bot is building this item on another computer\./,
      );
    });

    it('is checked again when the bot left it to a person or found it clear before', async () => {
      for (const tag of ['implementer-check-failed', 'implementer-clear']) {
        world.retag([...NOT_ITS_OWN, tag]);
        const a = await computer(tag);
        expect(await whyNot(a), tag).toBeNull();
        await clearItem(a.deps, started());
        const [build] = a.builds.all(P);
        expect(world.tags(), tag).toContain(
          `implementer-working-${markOf(build.runId)}`,
        );
        expect(world.tags(), tag).not.toContain(tag);
      }
    });

    it('practising it writes nothing, and builds past the one of the day', async () => {
      const a = await computer();
      const asked: (string | undefined)[] = [];
      a.deps.builder!.whyNot = (o) => {
        asked.push(o.wish);
        return null;
      };
      const r = await tryClear(a.deps, started({ bot: SHADOW, shadow: true }));
      expect(r.outcome).toBe('tried');
      expect(asked).toEqual(['w1']);
      expect(world.writes()).toBe(0);
      expect(a.builds.all(P)).toMatchObject([
        { practising: true, person: true },
      ]);
      // The bot still has its own practice build of the day.
      expect(a.builds.practisedToday()).toBe(false);
      expect(await whyNot(a)).toBe('A bot is building this item already.');
    });

    it('that is not clear is asked about, and its reply is read without `triaged`', async () => {
      const a = await computer();
      const call: ImplementDeps['call'] = async (x) => {
        // A person's item can be a new feature: that is no reason to leave it.
        expect(x.prompt).not.toContain('`feature`');
        fs.writeFileSync(
          path.join(x.out, 'report.json'),
          JSON.stringify({
            verdict: 'unclear',
            questions: [
              { question: 'Which list?', why: 'w', otherwise: 'The first.' },
            ],
          }),
        );
        return { sessionId: 's', others: [] };
      };
      await clearItem({ ...a.deps, call }, started());
      expect(world.comments()).toHaveLength(1);
      expectTags([...NOT_ITS_OWN, 'implementer-asked']);
      const look = () =>
        lookTriaged(a.deps, {
          place: world.place,
          bot,
          skip: [],
          postedHere: postedHere(a.store.runs(P)),
          pickedHere: pickedHere(a.store.runs(P)),
          seen: new Map(),
        });
      expect((await look()).found).toEqual([]);
      // Ten minutes later, by the computer's clock: the reply is quiet.
      world.say('The second.', new Date(Date.now() + 30_000));
      a.deps.now = () => Date.now() + 11 * 60_000;
      expect((await look()).found).toEqual(found());
      await clearItem({ ...a.deps, call }, job());
      expect(a.calls()).toBe(0);
      expect(a.store.runs(P)).toHaveLength(2);
    });

    it('on two computers at once is run by one, and the other can say why it is not', async () => {
      const [a, b] = [await computer('a'), await computer('b')];
      const [x, y] = await Promise.all([
        clearItem(a.deps, started()),
        clearItem(b.deps, started({ wish: 'w2' })),
      ]);
      expect([x.outcome, y.outcome].sort()).toEqual(['lost-claim', 'posted']);
      const lost = x.outcome === 'posted' ? b : a;
      expect(lost.calls() + (lost === a ? b : a).calls()).toBe(1);
      expect(await whyNot(lost)).toMatch(/on another computer\./);
      expect(a.builds.all(P).length + b.builds.all(P).length).toBe(1);
    });

    it('takes over a claim nobody finished, and leaves a fresh one', async () => {
      world.retag(['implementer-checking', 'implementer-checking-aaaaaa']);
      const a = await computer();
      expect(await whyNot(a)).toMatch(
        /^Implementer is at work on this item on another computer\./,
      );
      expect((await clearItem(a.deps, started())).outcome).toBe('lost-claim');
      a.deps.now = () => Date.now() + 40 * 60_000;
      expect(await whyNot(a)).toBeNull();
      expect((await clearItem(a.deps, started())).outcome).toBe('posted');
    });

    const CLAIM = 'c0c0c0';
    const wish = (over: Partial<BotWish> = {}): BotWish => ({
      ...world.target,
      id: 'w1',
      botId: 'implementer',
      bot: 'Implementer',
      title: 'Item',
      at: new Date().toISOString(),
      practising: false,
      claim: CLAIM,
      ...over,
    });
    const left = () => ({ project: P, place: world.place, wish: wish() });
    const claimed = () => started({ claim: CLAIM });
    const ASKS = {
      verdict: 'unclear',
      questions: [{ question: 'Which?', why: 'w', otherwise: 'The first.' }],
    };
    const says =
      (report: unknown): ImplementDeps['call'] =>
      async (x) => {
        fs.writeFileSync(
          path.join(x.out, 'report.json'),
          JSON.stringify(report),
        );
        return { sessionId: 's', others: [] };
      };

    it('its own claim that a sleep or a crash left does not stop it', async () => {
      world.retag(['implementer-checking', `implementer-checking-${CLAIM}`]);
      const a = await computer();
      expect(await whyNot(a)).toMatch(/on another computer\./);
      expect(await whyNot(a, { claim: CLAIM })).toBeNull();
      expect((await clearItem(a.deps, claimed())).outcome).toBe('posted');
      expect(a.builds.all(P)).toHaveLength(1);
      expect(world.tags().join()).not.toContain('checking');
    });

    it('its own claim comes off when it does not go on, and another’s stays', async () => {
      const a = await computer();
      world.retag([
        'x',
        'implementer-checking',
        `implementer-checking-${CLAIM}`,
      ]);
      await freeStart(a.deps, left());
      expectTags(['x']);
      const other = ['implementer-checking', 'implementer-checking-aaaaaa'];
      world.retag(other);
      await freeStart(a.deps, left());
      expectTags(other);
    });

    it.each(['the tags are written', 'the tags failed'])(
      'a question that was posted before %s is put right, once',
      async (when) => {
        const a = await computer();
        const { marks, items } = a.deps.tracker;
        let isGone = false;
        const tracker = {
          ...a.deps.tracker,
          marks: {
            ...marks,
            updateItemTags: async (
              ...x: Parameters<typeof marks.updateItemTags>
            ) => {
              if (isGone) throw new Error('No network');
              return marks.updateItemTags(...x);
            },
          },
          items: {
            ...items,
            addComment: async (...x: Parameters<typeof items.addComment>) => {
              const c = await items.addComment(...x);
              isGone = true;
              return c;
            },
          },
        } as typeof a.deps.tracker;
        const r = await clearItem(
          { ...a.deps, tracker, call: says(ASKS) },
          claimed(),
        );
        expect(r.outcome).toBe('failed');
        expect(world.tags()).toContain(`implementer-checking-${CLAIM}`);
        const [run] = a.store.runs(P);
        // Shellie was gone: its next start closed the run.
        if (when === 'the tags are written')
          await a.store.finish(P, run.id, { outcome: 'stopped', reason: null });
        await settleStart(a.deps, left());
        await settleStart(a.deps, left());
        expect(world.comments()).toHaveLength(1);
        expectTags([...NOT_ITS_OWN, 'implementer-asked']);
        expect(a.store.run(P, run.id)).toMatchObject({
          outcome: 'posted',
          reason: null,
          implement: { asked: true, picked: true },
        });
        // So its reply is read.
        expect([...pickedHere(a.store.runs(P))]).toHaveLength(1);
      },
    );

    it('a question that never got on the item is not put right', async () => {
      const a = await computer();
      const items = {
        ...a.deps.tracker.items,
        addComment: async () => {
          throw new Error('No network');
        },
      };
      await clearItem(
        {
          ...a.deps,
          tracker: { ...a.deps.tracker, items } as typeof a.deps.tracker,
          call: says(ASKS),
        },
        claimed(),
      );
      await settleStart(a.deps, left());
      expect(a.store.runs(P)[0]).toMatchObject({
        outcome: 'failed',
        comment: null,
      });
      expect(a.store.runs(P)[0].implement).toBeUndefined();
      expect(world.tags()).not.toContain('implementer-asked');
    });

    it('the row of an item that is closed, or answered elsewhere, is over', async () => {
      const a = await computer();
      const over = (asked: boolean) =>
        isRowOver(a.deps, { ...world.target, place: world.place, asked });
      world.retag(['implementer-asked']);
      expect(await over(true)).toBe(false);
      world.retag(['implementer-checking', 'implementer-checking-aaaaaa']);
      expect(await over(true)).toBe(false);
      world.retag(['implementer-clear']);
      expect(await over(true)).toBe(true);
      expect(await over(false)).toBe(false);
    });

    /** Asked by a practising bot, posted by the person, and answered. */
    const answered = async (who: Partial<BotJob>, o: Partial<Builder> = {}) => {
      const a = await computer();
      Object.assign(a.deps.builder!, o);
      world.retag(READY);
      world.assign(null);
      const shadow = job({ bot: SHADOW, shadow: true, ...who });
      const tried = await tryClear({ ...a.deps, call: says(ASKS) }, shadow);
      expect(
        await postClearTry(a.deps, {
          project: P,
          place: world.place,
          runId: tried.runId!,
        }),
      ).toEqual({ ok: true });
      world.say('The second.', new Date(Date.now() + 30_000));
      a.deps.now = () => Date.now() + 11 * 60_000;
      const writes = world.writes();
      const r = await clearItem(a.deps, job({ bot: SHADOW }));
      expect(r.outcome).toBe('posted');
      expectTags(CLEAR);
      return { a, run: a.store.run(P, r.runId!)!, writes };
    };

    it('practising: the answer to its question is followed by a practice build, the person’s', async () => {
      const { a, run } = await answered({ wish: 'w1' });
      expect(run).toMatchObject({ wish: 'w1' });
      expect(run.implement?.notBuilt).toBeUndefined();
      expect(a.builds.all(P)).toMatchObject([
        { practising: true, person: true, runId: run.id },
      ]);
      expect(a.builds.practisedToday()).toBe(false);
      expect(world.tags().join()).not.toContain('working');
    });

    it('practising: the build after an answer does not wait for the one a day', async () => {
      const day: Partial<Builder> = {
        whyNot: ({ wish: by }) =>
          by === undefined ? { why: 'day', says: null } : null,
      };
      const one = await answered({ wish: 'w1' }, day);
      expect(one.a.builds.all(P)).toHaveLength(1);
      expect(one.run.implement?.notBuilt).toBeUndefined();
    });

    it('practising: says so when another build has the lane after an answer', async () => {
      const { a, run } = await answered(
        { wish: 'w1' },
        { whyNot: () => ({ why: 'turn', says: null }) },
      );
      expect(a.builds.all(P)).toEqual([]);
      expect(run.implement?.notBuilt?.why).toBe('turn');
    });

    it.each([
      ['nobody started stays clear', undefined, 0],
      ['a person started is built', 'w1', 1],
    ] as const)(
      'while its repository rests, an item that %s',
      async (_what, by, builds) => {
        const a = await computer();
        a.deps.builder!.rests = async () => true;
        world.retag(READY);
        world.assign(null);
        const r = await clearItem(a.deps, job({ wish: by }));
        expect(r.outcome).toBe('posted');
        expect(a.builds.all(P)).toHaveLength(builds);
        if (builds === 0) expectTags(CLEAR);
      },
    );

    it('practising: after an answer on an item nobody started it says that none is built', async () => {
      const { a, run } = await answered({});
      expect(a.builds.all(P)).toEqual([]);
      expect(run.implement?.notBuilt?.says).toMatch(/only checks an answer/);
    });

    it('live: the build after a reply is the person’s too', async () => {
      const a = await computer();
      await clearItem({ ...a.deps, call: says(ASKS) }, claimed());
      world.say('The second.', new Date(Date.now() + 30_000));
      a.deps.now = () => Date.now() + 11 * 60_000;
      await clearItem(a.deps, job());
      expect(a.builds.all(P)).toMatchObject([
        { person: true, practising: false },
      ]);
    });

    it('says why an item cannot be started', async () => {
      const a = await computer();
      world.retag(['implementer-checked']);
      expect(await whyNot(a)).toBe('Implementer has done this item already.');
      world.retag(['triaged']);
      expect(await whyNot(a, { bot: TRIAGE })).toBe(
        'Triage has done this item already.',
      );
      world.retag(['triage-failed']);
      expect(await whyNot(a, { bot: TRIAGE })).toBeNull();
      world.retag(['triaging', 'triaging-aaaaaa']);
      expect(await whyNot(a)).toMatch(/^Triage is at work on this item/);
      world.retag([]);
      world.setState('Doing');
      expect(await whyNot(a)).toBe(
        'Somebody started this item already: it is Doing.',
      );
      world.setState('To Do');
      const { items, repos } = a.deps.tracker;
      const isPublic = repos.isPublic;
      repos.isPublic = async () => true;
      expect(await whyNot(a)).toMatch(/public/);
      repos.isPublic = isPublic;
      a.deps.setupWaits = async () => true;
      expect(await whyNot(a)).toMatch(/setup commands/);
      a.deps.setupWaits = undefined;
      const open = { ...a.deps.tracker, items: { ...items } };
      open.items.pullRequests = async () =>
        [{ merged: false, closedDate: null }] as never;
      expect(
        await whyNot({ ...a, deps: { ...a.deps, tracker: open } as never }),
      ).toBe('The item has an open pull request.');
      a.deps.hasTask = () => true;
      expect(await whyNot(a)).toBe('The item has a task on this computer.');
      a.deps.hasTask = () => false;
      world.setState('Done');
      expect(await whyNot(a)).toBe('The item is closed.');
    });
  });
});
