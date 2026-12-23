import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Build } from '../../../shared/botBuild';
import {
  aBuild,
  aDone,
  aFinding,
  aReview,
  aRound,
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
  it('gives a build back as it was, after a restart', async () => {
    const test = {
      repo: 'shop-api',
      command: 'npm test',
      result: 'passed' as const,
      passed: 414,
      failed: 0,
      output: 'ok',
    };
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
          checks: [
            { repo: 'shop-api', what: 'tests', state: 'ok', says: 'ok', test },
          ],
          review: aReview([aFinding()]),
          reviewSession: 's2',
        }),
        aRound({
          report: { result: 'stuck', reason: 'r', tried: null, question: 'q' },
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
      'newer Shellie',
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
    expect(again.tokensToday('implementer')).toBe(0);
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
    await expect(s.save(aBuild())).rejects.toThrow('Another build is going');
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
    expect(s.tokensToday('implementer')).toBe(100);

    now = new Date(2026, 11, 24, 0, 5).getTime();
    s = await open();
    expect(s.tokensToday('implementer')).toBe(0);
    await s.save(aBuild({ rounds: [aRound({ tokens: 130, eur: 1.3 })] }));
    await s.save(
      aBuild({
        rounds: [aRound({ tokens: 130, eur: 1.3 }), aRound({ tokens: 7 })],
      }),
    );
    expect(s.tokensToday('implementer')).toBe(37);
    expect((await open()).tokensToday('implementer')).toBe(37);
    expect(s.get('b1')?.rounds.map((r) => r.tokens)).toEqual([130, 7]);
  });

  it('takes no tokens back for a copy from before the last report', async () => {
    const s = await open();
    await s.save(aBuild({ rounds: [aRound({ tokens: 100, eur: 1 })] }));
    const kept = await s.save(
      aBuild({ state: 'taken-over', rounds: [aRound({ tokens: 60 })] }),
    );
    expect(kept.rounds[0]).toMatchObject({ tokens: 100, eur: 1 });
    expect(s.tokensToday('implementer')).toBe(100);
    await expect(s.save(aBuild({ rounds: [] }))).rejects.toThrow(
      'lose a round',
    );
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
    expect(s.tokensToday('implementer')).toBe(11);
    expect(s.tokensToday('implementer', 'p2')).toBe(10);
    expect(s.tokensToday('other')).toBe(100);
    expect(s.tokensToday('nobody')).toBe(0);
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
    expect(s.get('f198')).not.toBeNull();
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
});
