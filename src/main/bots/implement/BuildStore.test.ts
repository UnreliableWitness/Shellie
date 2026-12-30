import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BuildSchema,
  handedBack,
  personHas,
  type Build,
} from '../../../shared/botBuild';
import {
  aBuild,
  aCheck,
  aDone,
  aFinding,
  aReview,
  aRound,
  aSteer,
  aTidy,
  aTest,
} from '../../test-helpers/build';
import { BuildStore } from './BuildStore';

let dir: string;
let now: number;
const file = () => path.join(dir, 'bots', 'builds.json');
const open = async () => {
  const s = new BuildStore(dir, () => now);
  expect(await s.load()).toEqual({ recovered: false });
  return s;
};
const onDisk = async () => JSON.parse(await fs.readFile(file(), 'utf8'));
/** Changes the file as another Shellie would. */
const edit = async (change: (f: { builds: unknown[] }) => void) => {
  const f = await onDisk();
  change(f);
  await fs.writeFile(file(), JSON.stringify(f));
};
const ids = (builds: Build[]) => builds.map((b) => b.id);

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-buildstore-'));
  // Local time: the days counted are the computer's.
  now = new Date(2026, 11, 23, 12).getTime();
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

describe('BuildStore', () => {
  it('reads a build once, not at every look', async () => {
    const first = await open();
    for (const id of ['b1', 'b2', 'b3'])
      await first.save(aBuild({ id, state: 'taken-over', endedAt: null }));
    await edit((f) => f.builds.push({ id: 'newer', state: 'dreaming' }));
    const s = await open();
    const parse = vi.spyOn(BuildSchema, 'safeParse');
    try {
      const look = () => [s.current(), s.all('p1').length, s.unreadable()];
      look();
      expect(parse).toHaveBeenCalledTimes(4);
      for (let i = 0; i < 5; i++)
        expect(look()).toEqual([null, 3, [{ project: null, taskId: null }]]);
      expect(parse).toHaveBeenCalledTimes(4);
      await s.save(aBuild({ id: 'b4' }));
      expect(s.current()?.id).toBe('b4');
      look();
      // The new one alone.
      expect(parse).toHaveBeenCalledTimes(5);
    } finally {
      parse.mockRestore();
    }
  });
  it('gives a build back as it was, after a restart', async () => {
    const test = aTest({ result: 'failed', exitCode: 1, failing: ['a'] });
    const build = aBuild({
      state: 'waiting',
      waitsFor: 'limit',
      step: 'review',
      baseline: [test],
      rounds: [
        aRound({
          session: 's1',
          tokens: 5,
          eur: 0.5,
          report: aDone(),
          checks: [aCheck({ state: 'as-before', redBefore: true, test })],
          review: aReview([aFinding()]),
          reviewSession: 's2',
        }),
        aRound({
          report: {
            result: 'stuck',
            reason: 'r',
            tried: null,
            question: 'q',
            leftAlone: [],
          },
        }),
      ],
      stuck: { reason: 'r', question: null },
      pulls: [
        {
          id: 1,
          url: 'https://example.test/1',
          repositoryId: 'x',
          project: 'p1',
          repo: 'shop-api',
          status: 'active',
          isDraft: false,
        },
      ],
    });
    expect(await (await open()).save(build)).toEqual(build);
    const again = await open();
    expect(again.get('b1')).toEqual(build);
    expect(again.current()).toEqual(build);
    expect(again.open('p1')).toEqual([build]);
    expect(again.open('p2')).toEqual([]);
  });

  it('takes away only a build of which nothing was made', async () => {
    const s = await open();
    await s.save(aBuild({ step: 'task', taskId: null }));
    await s.remove('b1');
    await s.remove('b1');
    expect(s.all('p1')).toEqual([]);
    expect(s.current()).toBeNull();
    expect((await onDisk()).builds).toEqual([]);
    await s.save(aBuild());
    await expect(s.remove('b1')).rejects.toThrow('has begun');
    expect(s.get('b1')).not.toBeNull();
  });

  it('tells its listeners of a save, until they leave', async () => {
    const s = await open();
    const heard = vi.fn();
    const leave = s.onChange(heard);
    await s.save(aBuild());
    leave();
    await s.save(aBuild({ state: 'ready' }));
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('keeps every other build beside one it cannot read, and leaves that one as it is', async () => {
    const s = await open();
    await s.save(aBuild({ id: 'old', state: 'ready' }));
    await s.save(aBuild({ id: 'new' }));
    await edit((f) => {
      f.builds[0] = { ...(f.builds[0] as Build), state: 'dancing', extra: 1 };
      f.builds.push('no build');
    });
    const strange = (await onDisk()).builds[0];

    const again = await open();
    expect(ids(again.all('p1'))).toEqual(['old']);
    expect(again.get('new')).toBeNull();
    // It may be running, for all this Shellie knows: it does not hold the lane.
    expect(again.current()).toBeNull();
    await again.save(aBuild({ id: 'next' }));
    await again.save(aBuild({ id: 'old', state: 'opened' }));
    await expect(again.save(aBuild({ id: 'new' }))).rejects.toThrow(
      'This Shellie cannot read this build.',
    );
    const { builds } = await onDisk();
    expect(builds[1]).toEqual(strange);
    expect(builds[3]).toBe('no build');
  });

  it('reads the builds when the counts of the day cannot be read', async () => {
    await (await open()).save(aBuild());
    await edit((f) => Object.assign(f, { used: 'x', practised: 3, later: 1 }));
    const again = await open();
    expect(again.current()?.id).toBe('b1');
    expect(again.usedToday('implementer').tokens).toBe(0);
    await again.save(aBuild({ state: 'ready' }));
    expect((await onDisk()).later).toBe(1);
  });

  it('has one build in the lane, over all projects', async () => {
    const s = await open();
    await s.save(aBuild());
    const other = aBuild({ id: 'b2', project: 'p2' });
    await expect(s.save(other)).rejects.toThrow('Another build is going');
    await s.save(aBuild({ state: 'waiting', waitsFor: 'paused' }));
    await expect(s.save(other)).rejects.toThrow('Another build is going');
    expect(s.get('b2')).toBeNull();

    await s.save(aBuild({ state: 'stuck' }));
    expect(s.current()).toBeNull();
    await s.save(other);
    expect(s.current()?.id).toBe('b2');
    // Try again needs a free lane too.
    await expect(s.reopen('b1', [])).rejects.toThrow('Another build is going');
    expect(s.get('b1')?.state).toBe('stuck');
  });

  it('refuses one of two saves at the same moment', async () => {
    const s = await open();
    const both = await Promise.allSettled([
      s.save(aBuild()),
      s.save(aBuild({ id: 'b2' })),
    ]);
    expect(both.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
  });

  it('ends two builds one after the other when a file holds two', async () => {
    await (await open()).save(aBuild());
    await edit((f) => f.builds.unshift(aBuild({ id: 'b2' })));
    const s = await open();
    expect(s.current()?.id).toBe('b1');
    await s.save(aBuild({ step: 'review' }));
    await s.save(aBuild({ state: 'ready' }));
    expect(s.current()?.id).toBe('b2');
  });

  it('counts the tokens of a build that waited and went on once, on the day they were used', async () => {
    let s = await open();
    await s.save(aBuild({ rounds: [aRound({ tokens: 100, eur: 1 })] }));
    // The same total again, and a stop: nothing new was used.
    await s.save(
      aBuild({
        state: 'waiting',
        waitsFor: 'restart',
        rounds: [aRound({ tokens: 100, eur: 1 })],
      }),
    );
    expect(s.usedToday('implementer').tokens).toBe(100);

    now = new Date(2026, 11, 24, 0, 5).getTime();
    s = await open();
    expect(s.usedToday('implementer').tokens).toBe(0);
    await s.save(aBuild({ rounds: [aRound({ tokens: 130, eur: 1.3 })] }));
    await s.save(
      aBuild({
        rounds: [aRound({ tokens: 130, eur: 1.3 }), aRound({ tokens: 7 })],
      }),
    );
    expect(s.usedToday('implementer').tokens).toBe(37);
    expect((await open()).usedToday('implementer').tokens).toBe(37);
    expect(s.get('b1')?.rounds.map((r) => r.tokens)).toEqual([130, 7]);
  });

  it('takes no tokens back for a copy from before the last report', async () => {
    const s = await open();
    await s.save(aBuild({ rounds: [aRound({ tokens: 100, eur: 1 })] }));
    const kept = await s.save(
      aBuild({ state: 'taken-over', rounds: [aRound({ tokens: 60 })] }),
    );
    expect(kept.rounds[0]).toMatchObject({ tokens: 100, eur: 1 });
    expect(s.usedToday('implementer').tokens).toBe(100);
    await expect(
      s.save(aBuild({ state: 'taken-over', rounds: [] })),
    ).rejects.toThrow('lose a round');
  });

  it('keeps what the reviewer used with the tokens it is part of', async () => {
    const s = await open();
    const used = { tokens: 100, eur: 1, reviewTokens: 40, reviewEur: 0.4 };
    await s.save(aBuild({ rounds: [aRound(used)] }));
    // A copy from before the review's last report, of a build that ends.
    const kept = await s.save(
      aBuild({
        state: 'taken-over',
        rounds: [aRound({ tokens: 70, eur: 0.7, reviewTokens: 10 })],
      }),
    );
    expect(kept.rounds[0]).toMatchObject(used);
    expect((await open()).get('b1')?.rounds[0]).toMatchObject(used);
  });

  it('counts the tokens per bot and per project', async () => {
    const s = await open();
    const used = (tokens: number) => ({
      state: 'ready' as const,
      rounds: [aRound({ tokens })],
    });
    await s.save(aBuild(used(1)));
    await s.save(aBuild({ id: 'b2', project: 'p2', ...used(10) }));
    await s.save(aBuild({ id: 'b3', bot: 'other', ...used(100) }));
    expect(s.usedToday('implementer').tokens).toBe(11);
    expect(s.usedToday('implementer', 'p2').tokens).toBe(10);
    expect(s.usedToday('other').tokens).toBe(100);
    expect(s.usedToday('nobody').tokens).toBe(0);
  });

  it('knows a practice build of today, also once a person made it real', async () => {
    const s = await open();
    await s.save(aBuild({ state: 'ready' }));
    expect(s.practisedToday()).toBe(false);
    const practice = aBuild({ id: 'b2', project: 'p2', practising: true });
    await s.save(practice);
    await s.save({ ...practice, practising: false, state: 'opened' });
    expect((await open()).practisedToday()).toBe(true);
    now = new Date(2026, 11, 24, 0, 5).getTime();
    expect(s.practisedToday()).toBe(false);
  });

  it('keeps the newest 200 finished builds of a bot, and every open one', async () => {
    await (await open()).save(aBuild({ id: 'stuck', state: 'stuck' }));
    await edit((f) => {
      f.builds.unshift(
        ...Array.from({ length: 200 }, (_, i) =>
          aBuild({ id: `f${i}`, state: 'opened' }),
        ),
      );
      f.builds.push(
        aBuild({ id: 'other', bot: 'other', state: 'failed' }),
        aBuild({ id: 'p2', project: 'p2', state: 'failed' }),
        { id: 'strange' },
      );
    });
    const s = await open();
    await s.save(aBuild({ id: 'last', state: 'let-go' }));
    // Finished late, and the oldest of all: not lost at the moment it is saved.
    await s.save(aBuild({ id: 'stuck', state: 'opened' }));
    expect(s.get('f197')).not.toBeNull();
    expect(s.get('f198')).toBeNull();
    expect(s.get('f199')).toBeNull();
    for (const id of ['last', 'stuck', 'other', 'p2'])
      expect(s.get(id)?.id).toBe(id);
    expect((await onDisk()).builds.at(-1)).toEqual({ id: 'strange' });
  });

  it('writes no build it could not read again', async () => {
    const s = await open();
    await expect(
      s.save(aBuild({ state: 'dancing' as Build['state'] })),
    ).rejects.toThrow();
    expect(s.all('p1')).toEqual([]);
  });

  it.each(['opened', 'taken-over', 'let-go'] as const)(
    'never changes a build that is %s, and counts what a late save used',
    async (state) => {
      const s = await open();
      const running = aBuild({ rounds: [aRound({ tokens: 100, eur: 1 })] });
      await s.save(running);
      await s.save({ ...running, state });
      // The pipeline had not heard of it: its round ended, and the next began.
      const late = {
        ...running,
        rounds: [aRound({ tokens: 130, eur: 1.3 }), aRound({ tokens: 5 })],
      };
      for (const to of ['running', 'ready', 'stuck', 'failed'] as const)
        await expect(s.save({ ...late, state: to })).rejects.toThrow(
          'This build has ended.',
        );
      await expect(s.reopen('b1', [])).rejects.toThrow('This build has ended.');
      const again = await open();
      expect(again.get('b1')?.state).toBe(state);
      expect(again.get('b1')?.rounds.map((r) => r.tokens)).toEqual([130, 5]);
      expect(again.usedToday('implementer').tokens).toBe(135);
      expect(again.current()).toBeNull();
      // What does not change its state is still kept.
      const kept = again.get('b1') as Build;
      expect((await again.save({ ...kept, endedAt: 'now' })).endedAt).toBe(
        'now',
      );
    },
  );

  it.each(['ready', 'stuck', 'failed'] as const)(
    'runs a build that is %s again only when it is reopened',
    async (state) => {
      const s = await open();
      const build = aBuild({
        state,
        endedAt: 'then',
        stuck: { reason: 'r', question: null },
      });
      await s.save(build);
      for (const to of ['running', 'waiting'] as const)
        await expect(s.save({ ...build, state: to })).rejects.toThrow(
          'This build has stopped.',
        );
      expect(s.get('b1')?.state).toBe(state);
      expect(await s.reopen('b1', [])).toEqual(
        aBuild({ state: 'running', stuck: null, endedAt: null }),
      );
      expect(s.current()?.id).toBe('b1');
      // Pressed twice.
      await expect(s.reopen('b1', [])).rejects.toThrow('already');
      await expect(s.reopen('b9', [])).rejects.toThrow('no longer there');
    },
  );

  it('starts a build again with its new rounds and answers in one write', async () => {
    const s = await open();
    await s.save(
      aBuild({ state: 'stuck', step: 'review', rounds: [aRound()] }),
    );
    await s.reopen('b1', ['The first total.']);
    // Shellie stopped right after the press.
    expect((await open()).current()).toMatchObject({
      state: 'running',
      step: 'build',
      roundsBefore: 1,
      replies: ['The first total.'],
    });
  });

  it('takes nothing out of a round for a copy from before the last report', async () => {
    const s = await open();
    const full = aRound({
      tokens: 100,
      eur: 1,
      session: 's1',
      endedAt: 'then',
      report: aDone(),
      checks: [aCheck()],
      review: aReview(),
      reviewSession: 's2',
    });
    await s.save(aBuild({ rounds: [full] }));
    const kept = await s.save(aBuild({ rounds: [aRound({ tokens: 60 })] }));
    expect(kept.rounds).toEqual([full]);
    // Nor the sessions when no token tells that the copy is old.
    for (const tokens of [100, 140]) {
      const next = await s.save(
        aBuild({
          rounds: [{ ...full, tokens, session: null, reviewSession: null }],
        }),
      );
      expect(next.rounds[0]).toMatchObject({
        session: 's1',
        reviewSession: 's2',
      });
    }
    const other = await s.save(
      aBuild({ rounds: [{ ...full, tokens: 140, session: 's3' }] }),
    );
    expect(other.rounds[0].session).toBe('s3');
  });

  it('keeps what a newer Shellie added to a build it can read', async () => {
    const s = await open();
    const build = aBuild({ rounds: [aRound({ report: aDone() })] });
    await s.save(build);
    await edit((f) => {
      const b = f.builds[0] as Record<string, unknown> & Build;
      b.mood = 'good';
      Object.assign(b.item, { colour: 'red' });
      Object.assign(b.rounds[0], { weather: 'rain' });
      Object.assign(b.rounds[0].report as object, { smell: 'none' });
    });
    const again = await open();
    const read = again.get('b1') as Build;
    expect(read).toEqual(build);
    await again.save({
      ...read,
      step: 'review',
      rounds: [{ ...read.rounds[0], tokens: 9 }, aRound()],
    });
    expect((await onDisk()).builds[0]).toMatchObject({
      step: 'review',
      mood: 'good',
      item: { colour: 'red' },
      rounds: [{ tokens: 9, weather: 'rain', report: { smell: 'none' } }, {}],
    });
  });

  it('keeps how far the tidying up is, and loses no build over one it cannot read', async () => {
    const s = await open();
    const build = aBuild({
      step: 'review',
      rounds: [aRound({ report: aDone(), checks: [aCheck()] })],
      tidy: aTidy({
        left: [
          { repoId: 'r1', head: 'c2', branch: 'fix/7', tip: 'c2', files: [] },
        ],
      }),
    });
    await s.save(build);
    expect((await open()).get('b1')).toEqual(build);
    await edit((f) => {
      Object.assign((f.builds[0] as Build).tidy as object, { at: 'dancing' });
    });
    const { tidy: _, ...rest } = build;
    expect((await open()).get('b1')).toEqual(rest);
  });

  it('tells of builds it cannot read that may still be going', async () => {
    const s = await open();
    await s.save(aBuild({ state: 'ready' }));
    expect(s.unreadable()).toEqual([]);
    await edit((f) => {
      f.builds.push(
        { ...aBuild({ id: 'b2' }), state: 'dancing' },
        { ...aBuild({ id: 'b3', taskId: null }), criteria: 1 },
        { id: 'b4', project: 3 },
        { ...aBuild({ id: 'b5', state: 'opened' }), criteria: 1 },
        'no build',
      );
    });
    expect((await open()).unreadable()).toEqual([
      { project: 'p1', taskId: 't1' },
      { project: 'p1', taskId: null },
      { project: null, taskId: null },
    ]);
  });

  it('reads a report from before it named the files it left alone', async () => {
    const s = await open();
    await s.save(aBuild({ rounds: [aRound({ report: aDone() })] }));
    await edit((f) => {
      delete (f.builds[0] as { rounds: { report: { leftAlone?: unknown } }[] })
        .rounds[0].report.leftAlone;
    });
    expect((await open()).get('b1')?.rounds[0].report?.leftAlone).toEqual([]);
  });

  it('runs a build that failed only when it is reopened, and lets a person take it', async () => {
    const s = await open();
    await s.save(aBuild({ state: 'failed' }));
    for (const state of ['ready', 'stuck', 'opened', 'running'] as const)
      await expect(s.save(aBuild({ state }))).rejects.toThrow(
        'This build has stopped.',
      );
    await s.save(aBuild({ state: 'failed', endedAt: 'then' }));
    expect(s.get('b1')).toMatchObject({ state: 'failed', endedAt: 'then' });
    expect((await s.reopen('b1', [])).state).toBe('running');
    expect((await s.save(aBuild({ state: 'let-go' }))).state).toBe('let-go');
    for (const state of ['taken-over', 'let-go'] as const) {
      await s.save(aBuild({ id: state, state: 'failed' }));
      expect((await s.save(aBuild({ id: state, state }))).state).toBe(state);
    }
  });

  describe('hands a build back to the bot', () => {
    const back = (b: Build) =>
      handedBack(
        b,
        { note: 'n', commits: [], files: [], changed: false },
        'now',
      );

    it.each(['stuck', 'ready', 'waiting'] as const)(
      'that was %s, once',
      async (state) => {
        const s = await open();
        const build = aBuild({ state, steers: [aSteer()] });
        await s.save(build);
        if (state !== 'waiting')
          await expect(s.save({ ...build, state: 'running' })).rejects.toThrow(
            'This build has stopped.',
          );
        expect(await s.handBack('b1', back)).toEqual(back(build));
        expect((await open()).current()).toEqual(back(build));
        // Pressed twice.
        await expect(s.handBack('b1', back)).rejects.toThrow(
          'This build is with nobody.',
        );
        await expect(s.handBack('b9', back)).rejects.toThrow('no longer there');
      },
    );

    it.each(['opened', 'taken-over', 'let-go'] as const)(
      'one that ends as %s is with nobody, whoever ended it',
      async (state) => {
        const s = await open();
        const build = aBuild({ state: 'ready', steers: [aSteer()] });
        await s.save(build);
        const [steer] = (await s.save({ ...build, state })).steers!;
        expect(steer).toMatchObject({ told: true, direction: null });
        expect(steer.until).not.toBeNull();
      },
    );

    it('one that an older Shellie ended is with nobody, and one in a take over still is', async () => {
      await (await open()).save(aBuild());
      const kept = JSON.parse(await fs.readFile(file(), 'utf8')) as object;
      const read = async (over: Partial<Build>) => {
        const builds = [aBuild({ steers: [aSteer()], ...over })];
        await fs.writeFile(file(), JSON.stringify({ ...kept, builds }));
        return (await open()).get('b1')!;
      };
      const endedAt = '2026-12-27T10:00:00.000Z';
      for (const state of ['opened', 'taken-over', 'let-go'] as const)
        expect((await read({ state, endedAt })).steers).toEqual([
          aSteer({ until: endedAt, told: true }),
        ]);
      // One that changes its open pull request is not `opened` while somebody has it.
      for (const state of ['waiting', 'ready', 'stuck'] as const)
        expect(personHas(await read({ state, endedAt }))).toEqual(aSteer());
    });

    it('not while another one is going, and not one that ended', async () => {
      const s = await open();
      const build = aBuild({ state: 'stuck', steers: [aSteer()] });
      await s.save(build);
      await s.save(aBuild({ id: 'b2' }));
      await expect(s.handBack('b1', back)).rejects.toThrow(
        'Another build is going on this computer.',
      );
      expect(s.get('b1')).toEqual(build);
      await s.save({ ...build, state: 'let-go' });
      await expect(s.handBack('b1', back)).rejects.toThrow(
        'This build has ended.',
      );
    });
  });
});
