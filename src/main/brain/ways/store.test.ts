import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  sightingFile,
  useFile,
  waysWeek,
  type WayRow,
  type WayStep,
  type WayUse,
} from '../../../shared/ways';
import { GitClient } from '../../services/GitClient';
import { cleanupTempRepos, makeRepo } from '../../test-helpers/gitRepo';
import {
  WAY_ADDED_MESSAGE,
  WAY_CHANGED_MESSAGE,
  WAY_SET_MESSAGE,
  WAYS_LEARNED_MESSAGE,
  WAYS_USED_MESSAGE,
} from '../brainCommits';
import { splitFrontmatter } from '../pages';
import { waysFor } from './offer';
import { reflectPrompt } from './reflect';
import {
  cleanCosts,
  endUse,
  keepLearned,
  keepUse,
  mergeWays,
  readSightings,
  readUses,
  readWayFiles,
  readWayPages,
  readWays,
  readWaysAndRecords,
  saveWay,
  setMoments,
  setWay,
  wayEditOf,
  wayPageState,
  wayPageText,
} from './store';

// real git, many subprocesses per test: slow under load and on the Windows runner
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const git = new GitClient();
const ASK = 'wiki/way-an-api-is-not-in-the-repository.md';
const SMALL = 'wiki/way-small-steps.md';
const TODAY = '2026-12-24';
const NOW = { today: TODAY, at: '2026-12-24T09:30:00.000Z' };
const LAPTOP = 'aaaaaaaa-1111';
const DESKTOP = 'bbbbbbbb-2222';
let dir: string;

const abs = (rel: string) => path.join(dir, ...rel.split('/'));
const write = async (rel: string, text: string) => {
  await fs.mkdir(path.dirname(abs(rel)), { recursive: true });
  await fs.writeFile(abs(rel), text);
};
const read = (rel: string) => fs.readFile(abs(rel), 'utf8');
const commitAll = async (message: string) => {
  await git.run(dir, ['add', '-A']);
  await git.run(dir, ['commit', '-q', '-m', message]);
};
const lines = (out: string) => out.split('\n').filter(Boolean);
const head = async () => (await git.run(dir, ['rev-parse', 'HEAD'])).trim();
const subject = async () =>
  (await git.run(dir, ['log', '-1', '--format=%s'])).trim();
const filesOfHead = async () =>
  lines(await git.run(dir, ['show', '--name-only', '--format=', 'HEAD']));
const status = async () =>
  lines(await git.run(dir, ['status', '--porcelain', '-uall']));

const step = (what: string, over: Partial<WayStep> = {}): WayStep => ({
  do: what,
  needs: '',
  outside: false,
  ...over,
});
const ask = {
  known: null,
  when: 'An API is not in the repository.',
  steps: [
    step('Call it once', { needs: '`npm run ask`', outside: true }),
    step('Write the code'),
  ],
  ends: 'The code reads a real answer.',
};
const know = (page: string) => ({ ...ask, known: page });
const learn = (
  ways: Parameters<typeof keepLearned>[2]['ways'],
  over: Partial<Parameters<typeof keepLearned>[2]> = {},
) =>
  keepLearned(git, dir, {
    work: 'item-1',
    title: 'Bug 1: totals',
    install: LAPTOP,
    from: 'finish',
    today: '2026-12-24',
    at: '2026-12-24T09:00:00.000Z',
    ways,
    ...over,
  });
const way = async (page: string): Promise<WayRow | undefined> =>
  (await readWays(dir)).find((w) => w.page === page);

beforeEach(async () => {
  dir = makeRepo('brain');
  await write(
    SMALL,
    wayPageText({
      when: 'A change is large.',
      steps: [step('Commit each step.')],
      ends: '',
      today: '2026-12-01',
    }),
  );
  await commitAll('Brain: pages');
});
afterEach(cleanupTempRepos);

describe('wayPageText', () => {
  it('is a page Health finds nothing missing on', () => {
    const { data, body } = splitFrontmatter(
      wayPageText({
        when: 'when an API:\nis unknown.',
        steps: [step(' Call\n it. '), step('Write it', { needs: 'a key' })],
        ends: 'It\n works.',
        today: '2026-12-24',
        set: 'pinned',
        setBy: 'person',
      }),
    );
    expect(data).toEqual({
      title: 'An API: is unknown',
      summary: 'when an API: is unknown.',
      sources: [],
      last_updated: '2026-12-24',
      confidence: 'medium',
      type: 'shellieWay',
      when: 'when an API: is unknown.',
      ends: 'It works.',
      set: 'pinned',
      setBy: 'person',
    });
    expect(body.trim()).toBe('1. Call it.\n2. Write it\n   Needs: a key');
  });

  it('keeps every field short and without what a reader does not see, and no empty end', () => {
    const long = 'w\u200B'.repeat(900);
    const page = (ends: string) =>
      splitFrontmatter(
        wayPageText({
          when: long,
          steps: Array.from({ length: 10 }, () => step(long)),
          ends,
          today: '2026-12-24',
        }),
      );
    const { data, body } = page(long);
    expect(String(data?.title)).toHaveLength(80);
    expect(String(data?.when)).toHaveLength(200);
    expect(String(data?.ends)).toHaveLength(200);
    expect(body).not.toContain('\u200B');
    expect(body.trim().split('\n')).toHaveLength(8);
    expect(page(' ').data).not.toHaveProperty('ends');
  });
});

describe('keepLearned', () => {
  it('writes a page for a new way and one sighting naming both, in one commit of only those paths', async () => {
    await write('wiki/draft.md', 'A person is writing this.\n');
    const small = await read(SMALL);
    expect(await learn([ask, know(SMALL)])).toEqual([ASK, SMALL]);
    const file = sightingFile('item-1', LAPTOP);
    expect(await subject()).toBe(WAY_ADDED_MESSAGE);
    expect((await filesOfHead()).sort()).toEqual([file, ASK].sort());
    expect(await status()).toEqual(['?? wiki/draft.md']);
    expect(await read(SMALL)).toBe(small);
    expect(JSON.parse(await read(file))).toEqual({
      format: 1,
      work: 'item-1',
      title: 'Bug 1: totals',
      at: '2026-12-24T09:00:00.000Z',
      // No more of the install id than the file's name has.
      install: 'aaaaaaaa',
      from: 'finish',
      ways: [ASK, SMALL],
    });
    expect(await way(ASK)).toEqual({
      page: ASK,
      title: 'An API is not in the repository',
      when: ask.when,
      steps: ask.steps,
      ends: ask.ends,
      state: 'trying',
      record: {
        used: 0,
        good: 0,
        mixed: 0,
        bad: 0,
        open: 0,
        steps: [
          { followed: 0, of: 0 },
          { followed: 0, of: 0 },
        ],
      },
      figures: {
        cost: null,
        time: null,
        dear: false,
        slow: false,
        rounds: null,
        given: 0,
        followed: 0,
        otherWay: { n: 0, good: 0 },
      },
      changed: null,
      into: null,
      merged: [],
      setByPerson: false,
      seenIn: [{ work: 'item-1', title: 'Bug 1: totals' }],
      loose: false,
    });
  });

  it('counts pieces of work, not computers', async () => {
    await learn([ask]);
    // A person ticked the new page; that it was seen again is Shellie's own.
    expect(await subject()).toBe(WAY_ADDED_MESSAGE);
    await learn([know(ASK)], { install: DESKTOP });
    expect(await subject()).toBe(WAYS_LEARNED_MESSAGE);
    expect(await readSightings(dir)).toHaveLength(2);
    expect(await way(ASK)).toMatchObject({
      state: 'trying',
      seenIn: [{ work: 'item-1' }],
    });
    await learn([know(ASK)], { work: 'item-2', title: 'Bug 2' });
    expect(await way(ASK)).toMatchObject({
      state: 'trying',
      seenIn: [{ work: 'item-1' }, { work: 'item-2' }],
    });
  });

  it('joins the ways of an earlier sighting of the same work on the same computer', async () => {
    await learn([ask]);
    expect(await learn([know(SMALL), know(SMALL)])).toEqual([ASK, SMALL]);
    expect((await readSightings(dir)).map((s) => s.ways)).toEqual([
      [ASK, SMALL],
    ]);
  });

  it('writes no page for a way only seen again whose page is gone', async () => {
    const before = await head();
    expect(await learn([{ ...know('wiki/way-gone.md'), steps: [] }])).toEqual(
      [],
    );
    expect(await head()).toBe(before);
    expect(await status()).toEqual([]);
  });

  it('writes a new page for a known way whose page is gone, and for one that is no way page', async () => {
    expect(
      await learn([
        know('wiki/way-gone.md'),
        { ...know('wiki/../README.md'), when: 'Other' },
      ]),
    ).toEqual([ASK, 'wiki/way-other.md']);
  });

  it("never writes over a brain's own page with a way's name, nor counts it as a way", async () => {
    const own = '---\ntitle: Way of working\ntype: subject\n---\nOurs.\n';
    const OWN = 'wiki/way-of-working.md';
    await write(OWN, own);
    await write('wiki/Way-Small-Talk.md', own);
    await commitAll('own pages');
    expect(
      await learn([
        { ...ask, when: 'Of working' },
        { ...know(OWN), when: 'Of working' },
        { ...ask, when: 'Small talk' },
      ]),
    ).toEqual([
      'wiki/way-of-working-2.md',
      'wiki/way-of-working-3.md',
      'wiki/way-small-talk-2.md',
    ]);
    expect(await read(OWN)).toBe(own);
    expect(await way(OWN)).toBeUndefined();
    await expect(setWay(git, dir, OWN, 'pinned')).rejects.toThrow(
      'no longer in the brain',
    );
    await expect(
      saveWay(git, dir, OWN, { when: 'x', steps: [step('y')], ends: '' }, NOW),
    ).rejects.toThrow('no longer in the brain');
    expect(await read(OWN)).toBe(own);
  });

  it('gives two ways with one when each a page', async () => {
    expect(await learn([ask, ask])).toEqual([
      ASK,
      'wiki/way-an-api-is-not-in-the-repository-2.md',
    ]);
  });

  it('drops a way a person removed, and commits nothing when none is left', async () => {
    await setWay(git, dir, SMALL, 'removed');
    const before = await head();
    expect(await learn([know(SMALL)])).toEqual([]);
    expect(await head()).toBe(before);
    expect(await learn([know(SMALL), ask])).toEqual([ASK]);
    expect((await way(SMALL))?.state).toBe('removed');
  });

  it('drops a known way whose page cannot be read, and leaves the page alone', async () => {
    for (const text of ['---\ntitle: [oops\n---\nText.\n', 'No top.\n']) {
      await write(ASK, text);
      const before = await head();
      expect(await learn([know(ASK)])).toEqual([]);
      expect(await head()).toBe(before);
      expect(await read(ASK)).toBe(text);
      expect((await readWays(dir)).map((w) => w.page)).toEqual([SMALL]);
    }
  });

  it('throws when the pages cannot be listed, so no page name is taken twice; no wiki folder is no pages', async () => {
    const before = await head();
    const list = vi
      .spyOn(fs, 'readdir')
      .mockRejectedValue(
        Object.assign(new Error('denied'), { code: 'EACCES' }),
      );
    try {
      await expect(learn([ask])).rejects.toThrow('denied');
      expect(await readWays(dir)).toEqual([]);
    } finally {
      list.mockRestore();
    }
    expect(await head()).toBe(before);
    await fs.rm(abs('wiki'), { recursive: true });
    expect(await learn([ask])).toEqual([ASK]);
  });

  it('writes the sighting before the pages, so a write cut off can be told', async () => {
    const write = vi.spyOn(fs, 'writeFile');
    try {
      await learn([ask]);
      expect(write.mock.calls.map(([f]) => f)).toEqual([
        abs(sightingFile('item-1', LAPTOP)),
        abs(ASK),
      ]);
    } finally {
      write.mockRestore();
    }
  });

  it('leaves nothing behind when the commit fails', async () => {
    const failing = {
      run: ((cwd: string, args: string[], o?: never) =>
        args.includes('commit')
          ? Promise.reject(new Error('no commit'))
          : git.run(cwd, args, o)) as GitClient['run'],
    };
    await expect(
      keepLearned(failing, dir, {
        work: 'item-1',
        title: 'Bug 1',
        install: LAPTOP,
        from: 'finish',
        today: '2026-12-24',
        at: '2026-12-24T09:00:00.000Z',
        ways: [ask],
      }),
    ).rejects.toThrow('no commit');
    expect(await status()).toEqual([]);
  });
});

describe('what a person does with a way', () => {
  it('pins it, and takes that back', async () => {
    const before = await read(SMALL);
    await setWay(git, dir, SMALL, 'pinned');
    expect(await subject()).toBe(WAY_SET_MESSAGE);
    expect(await filesOfHead()).toEqual([SMALL]);
    expect((await way(SMALL))?.state).toBe('pinned');
    await setWay(git, dir, SMALL, null);
    expect((await way(SMALL))?.state).toBe('trying');
    expect(await read(SMALL)).toBe(before);
  });

  it('changes its words, which learning then leaves alone', async () => {
    await setWay(git, dir, SMALL, 'pinned');
    const steps = [
      step('Split it', { needs: '`git add -p`' }),
      step('Send it', { outside: true }),
    ];
    await saveWay(
      git,
      dir,
      SMALL,
      {
        when: 'A change: more\n than a day.',
        steps: [...steps, step(' ')],
        ends: 'Each part is in.',
      },
      NOW,
    );
    expect(await subject()).toBe(WAY_CHANGED_MESSAGE);
    const saved = await read(SMALL);
    expect(splitFrontmatter(saved).data).toMatchObject({
      title: 'A change: more than a day',
      summary: 'A change: more than a day.',
      last_updated: TODAY,
      changed: NOW.at,
      setBy: 'person',
    });
    await learn([know(SMALL)]);
    expect(await read(SMALL)).toBe(saved);
    expect(await way(SMALL)).toMatchObject({
      when: 'A change: more than a day.',
      steps,
      ends: 'Each part is in.',
      state: 'pinned',
      setByPerson: true,
      changed: NOW.at,
    });
    await saveWay(git, dir, SMALL, { when: 'x', steps, ends: '' }, NOW);
    expect(splitFrontmatter(await read(SMALL)).data).not.toHaveProperty('ends');
  });

  it('refuses empty words, a page that is gone and a path that is no way', async () => {
    for (const words of [
      { when: ' ', steps: [step('x')], ends: '' },
      { when: 'When … ?!', steps: [step('x')], ends: '' },
      { when: 'x', steps: [], ends: '' },
      { when: 'x', steps: [step(' \u200B', { needs: 'a key' })], ends: '' },
    ])
      await expect(saveWay(git, dir, SMALL, words, NOW)).rejects.toThrow(
        'when it applies and what to do',
      );
    for (const page of [
      'wiki/way-gone.md',
      'README.md',
      'wiki/way-x\\..\\..\\README.md',
    ])
      await expect(setWay(git, dir, page, 'pinned')).rejects.toThrow(
        'no longer in the brain',
      );
  });
});

describe('reading', () => {
  it('gives how it ends on one short line, without what a reader does not see', async () => {
    const page = (ends: string) =>
      `---\ntype: shellieWay\nwhen: x\nends: ${JSON.stringify(ends)}\n---\n\n1. Ask\n`;
    await write(ASK, page('It\n wo\u200Brks.'));
    expect((await way(ASK))?.ends).toBe('It works.');
    await write(ASK, page('w'.repeat(900)));
    expect((await way(ASK))?.ends).toHaveLength(200);
  });

  it('skips a sighting it cannot read, and is empty for a folder that is not there', async () => {
    await learn([ask]);
    await write('sources/ways/broken.json', '{');
    await write('sources/ways/other.json', '{"format":2}');
    expect(await readSightings(dir)).toHaveLength(1);
    expect(await readWays(path.join(dir, 'nowhere'))).toEqual([]);
    expect(await readSightings(path.join(dir, 'nowhere'))).toEqual([]);
  });
});

describe('how ways were used', () => {
  const use = (over: Partial<WayUse> = {}): WayUse => ({
    format: 1,
    work: 'item-1',
    title: 'Bug 1',
    at: '2026-12-20T09:00:00.000Z',
    install: LAPTOP,
    by: 'person',
    ways: [{ page: SMALL, steps: [1], of: 1 }],
    end: null,
    endAt: null,
    ...over,
  });
  const END_AT = '2026-12-22T09:00:00.000Z';

  it('keeps a use once, in a commit of its own', async () => {
    expect(await readUses(dir)).toEqual([]);
    await write('notes.md', 'not mine\n');
    expect(await keepUse(git, dir, use())).toBe(true);
    expect(await subject()).toBe(WAYS_USED_MESSAGE);
    expect(await filesOfHead()).toEqual([useFile('item-1', LAPTOP)]);
    const at = await head();
    expect(await keepUse(git, dir, use())).toBe(false);
    expect(await head()).toBe(at);
    expect(await status()).toEqual(['?? notes.md']);
    // Only the first characters of the install id are written.
    expect(await readUses(dir)).toEqual([use({ install: 'aaaaaaaa' })]);
    expect(await keepUse(git, dir, use({ title: 'Bug one' }))).toBe(true);
    expect((await readUses(dir))[0].title).toBe('Bug one');
  });

  it.each([
    ['person', 'person'],
    ['bot', 'person'],
    ['person', 'bot'],
  ] as const)(
    "never changes a %s's use that ended when a %s's comes after",
    async (first, second) => {
      await keepUse(git, dir, use({ by: first }));
      await endUse(git, dir, 'item-1', LAPTOP, 'mixed', END_AT);
      const at = await head();
      const ways = [
        { page: SMALL, steps: [2], of: 1 },
        { page: ASK, steps: [1], of: 1 },
      ];
      const again = use({ by: second, title: 'Other', at: NOW.at, ways });
      expect(await keepUse(git, dir, again)).toBe(false);
      expect(await head()).toBe(at);
      expect(await readUses(dir)).toEqual([
        use({ by: first, install: 'aaaaaaaa', end: 'mixed', endAt: END_AT }),
      ]);
      // Another computer's use of the work is its own.
      expect(await keepUse(git, dir, { ...again, install: DESKTOP })).toBe(
        true,
      );
    },
  );

  it('an old end does not count against a way changed since, however late the work is finished again', async () => {
    const works = ['item-1', 'item-2', 'item-3'];
    for (const work of works)
      await keepUse(git, dir, use({ work, end: 'bad', endAt: END_AT }));
    const words = { when: 'x', steps: [step('Do it')], ends: '' };
    await saveWay(git, dir, SMALL, words, NOW);
    for (const work of works)
      await keepUse(git, dir, use({ work, at: '2027-01-05T09:00:00.000Z' }));
    expect((await way(SMALL))?.state).toBe('trying');
  });

  it.each(['bot', 'person'] as const)(
    "joins what a bot and a person followed in one work, the %s first: it stays a bot's",
    async (first) => {
      const bots = [
        { page: SMALL, steps: [1, 3], of: 3 },
        { page: ASK, steps: [1], of: 1 },
      ];
      const own = [
        { page: SMALL, steps: [2, 3], of: 3 },
        { page: ASK, steps: [], of: 0 },
        { page: 'wiki/way-x.md', steps: [1], of: 2 },
      ];
      const second = first === 'bot' ? 'person' : 'bot';
      const waysOf = { bot: bots, person: own };
      await keepUse(git, dir, use({ by: first, ways: waysOf[first] }));
      await keepUse(
        git,
        dir,
        use({ by: second, at: NOW.at, ways: waysOf[second] }),
      );
      const [kept] = await readUses(dir);
      expect(kept).toMatchObject({ by: 'bot', at: NOW.at });
      expect(kept.ways).toHaveLength(3);
      expect(kept.ways).toEqual(
        expect.arrayContaining([
          { page: SMALL, steps: [1, 2, 3], of: 3 },
          { page: ASK, steps: [1], of: 1 },
          { page: 'wiki/way-x.md', steps: [1], of: 2 },
        ]),
      );
    },
  );

  it('keeps a use that followed nothing only when ways were given', async () => {
    const at = await head();
    expect(await keepUse(git, dir, use({ ways: [] }))).toBe(false);
    expect(await keepUse(git, dir, use({ ways: [], given: [] }))).toBe(false);
    expect(await head()).toBe(at);
    const given = use({ ways: [], given: ['wiki/way-a.md'], looked: true });
    expect(await keepUse(git, dir, given)).toBe(true);
    expect(await readUses(dir)).toEqual([{ ...given, install: 'aaaaaaaa' }]);
  });

  it('joins the pages given to a bot and a person in one work', async () => {
    await keepUse(git, dir, use({ by: 'bot', given: [SMALL] }));
    await keepUse(git, dir, use({ ways: [], given: [SMALL, ASK] }));
    const [kept] = await readUses(dir);
    expect(kept).toMatchObject({ by: 'bot', given: [SMALL, ASK] });
    expect(kept.ways).toEqual(use().ways);
  });

  it('a second look back at the same work takes nothing away from the first', async () => {
    const steps = (...n: number[]) => [{ page: SMALL, steps: n, of: 3 }];
    const first = use({ ways: steps(1), given: [SMALL], looked: true });
    await keepUse(git, dir, first);
    const later = { at: NOW.at, given: [ASK], looked: false };
    // As the released version kept it.
    const old = { work: 'item-2', ways: steps(2) };
    await keepUse(git, dir, use(old));
    await keepUse(git, dir, use({ ...later, work: 'item-2', ways: [] }));
    expect((await readUses(dir))[1]).toMatchObject({ ...old, looked: true });
    await keepUse(git, dir, use({ ...later, ways: [] }));
    const joined = { at: NOW.at, given: [SMALL, ASK], looked: true };
    expect((await readUses(dir)).slice(0, 1)).toEqual([
      use({ ...joined, install: 'aaaaaaaa', ways: steps(1) }),
    ]);
    await keepUse(git, dir, use({ ...later, looked: true, ways: steps(3) }));
    expect((await readUses(dir))[0]).toMatchObject({
      ...joined,
      by: 'person',
      ways: steps(1, 3),
    });
  });

  it('a look back that cannot tell what was given leaves what is known of it', async () => {
    await keepUse(git, dir, use({ ways: [], given: [ASK], looked: true }));
    await keepUse(git, dir, use({ at: NOW.at }));
    expect((await readUses(dir))[0]).toMatchObject({
      ways: use().ways,
      given: [ASK],
      looked: true,
    });
  });

  it('writes what the work cost with its end, and only then', async () => {
    const figures = {
      size: 's',
      cost: { tokens: 900, eur: 0.31 },
      days: 2.5,
      rounds: 1,
    } as const;
    const end = (of: Parameters<typeof endUse>[6]) =>
      endUse(git, dir, 'item-1', LAPTOP, 'good', END_AT, of);
    await keepUse(git, dir, use());
    expect(await end(figures)).toBe(true);
    const ended = use({
      install: 'aaaaaaaa',
      end: 'good',
      endAt: END_AT,
      ...figures,
    });
    expect(await readUses(dir)).toEqual([ended]);
    const after = await head();
    expect(await end({ ...figures, rounds: 4 })).toBe(false);
    expect(await head()).toBe(after);
    expect(await readUses(dir)).toEqual([ended]);
  });

  describe('what the work cost', () => {
    const COST = { tokens: 900, eur: 0.31 };
    const FILE = useFile('item-1', LAPTOP);
    const history = () => git.run(dir, ['log', '-p', '--all', '--', FILE]);
    /** As a Shellie from before 2026-12-30 wrote it. */
    const writeOld = async (over: Partial<WayUse> = {}, more: object = {}) => {
      const old = use({
        install: 'aaaaaaaa',
        end: 'good',
        endAt: END_AT,
        days: 2,
        cost: COST,
        ...over,
      });
      await write(
        useFile(old.work, old.install),
        `${JSON.stringify({ ...old, ...more }, null, 2)}\n`,
      );
      await commitAll('Brain: ways used');
      return old;
    };

    it('stays on this computer: no file and no commit of the brain has it', async () => {
      await keepUse(git, dir, use());
      await endUse(git, dir, 'item-1', LAPTOP, 'good', END_AT, {
        size: 's',
        cost: COST,
        days: 2.5,
        rounds: 1,
      });
      expect((await readUses(dir))[0].cost).toEqual(COST);
      expect(await history()).not.toMatch(/cost|tokens|eur/);
      expect(await status()).toEqual([]);
      const copy = path.join(dir, '..', `${path.basename(dir)}-copy`);
      try {
        await git.run(dir, ['clone', '-q', dir, copy]);
        const [theirs] = await readUses(copy);
        expect(theirs).toMatchObject({ work: 'item-1', days: 2.5 });
        expect(theirs.cost).toBeUndefined();
      } finally {
        await fs.rm(copy, { recursive: true, force: true });
      }
    });

    it('is taken out of the records that have it, in one commit, and still counts here', async () => {
      await writeOld({}, { later: 'a field of a newer Shellie' });
      await writeOld({ work: 'item-2', install: 'bbbbbbbb', cost: null });
      const before = await readUses(dir);
      expect(await cleanCosts(git, dir)).toBe(true);
      expect(await subject()).toBe(WAYS_USED_MESSAGE);
      expect(await filesOfHead()).toEqual([
        FILE,
        useFile('item-2', 'bbbbbbbb'),
      ]);
      expect(await read(FILE)).not.toMatch(/cost|tokens|eur/);
      expect(JSON.parse(await read(FILE))).toMatchObject({
        days: 2,
        later: 'a field of a newer Shellie',
      });
      const after = await readUses(dir);
      expect(after[0]).toEqual(before[0]);
      expect(after[1].cost ?? null).toBeNull();
      const at = await head();
      expect(await cleanCosts(git, dir)).toBe(false);
      expect(await head()).toBe(at);
    });

    it('is left in the records when it cannot be kept here', async () => {
      await writeOld();
      // A folder where the file goes: it cannot be written.
      await fs.mkdir(path.join(dir, '.git', 'shellie-way-costs.json', 'x'), {
        recursive: true,
      });
      await expect(cleanCosts(git, dir)).rejects.toThrow();
      expect(await read(FILE)).toMatch('"eur": 0.31');
      expect((await readUses(dir))[0].cost).toEqual(COST);
      // How work ended does not wait for it.
      await keepUse(git, dir, use({ work: 'item-3' }));
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      expect(
        await endUse(git, dir, 'item-3', LAPTOP, 'good', END_AT, {
          size: null,
          cost: COST,
          days: 1,
          rounds: 0,
        }),
      ).toBe(true);
      expect(log).toHaveBeenCalled();
      log.mockRestore();
    });

    it('starts again when the file here is damaged', async () => {
      await fs.writeFile(
        path.join(dir, '.git', 'shellie-way-costs.json'),
        '{"form',
      );
      await writeOld();
      expect(await cleanCosts(git, dir)).toBe(true);
      expect((await readUses(dir))[0].cost).toEqual(COST);
    });
  });

  it('writes how the work ended once', async () => {
    const end = (work: string, install = LAPTOP) =>
      endUse(git, dir, work, install, 'good', END_AT);
    await keepUse(git, dir, use());
    const at = await head();
    expect(await end('item-2')).toBe(false);
    expect(await end('item-1', DESKTOP)).toBe(false);
    expect(await head()).toBe(at);
    expect(await end('item-1')).toBe(true);
    expect(await subject()).toBe(WAYS_USED_MESSAGE);
    expect(await readUses(dir)).toEqual([
      use({ install: 'aaaaaaaa', end: 'good', endAt: END_AT }),
    ]);
    const after = await head();
    // Any end again, later: the first stays, also when the work is kept once more with another.
    for (const again of ['good', 'bad'] as const)
      expect(await endUse(git, dir, 'item-1', LAPTOP, again, NOW.at)).toBe(
        false,
      );
    await keepUse(git, dir, use({ at: NOW.at, end: 'bad', endAt: NOW.at }));
    expect(await head()).toBe(after);
  });

  it('gives one use per work, the one that ended, else the newest, and skips a bad file', async () => {
    const later = '2026-12-21T09:00:00.000Z';
    await keepUse(git, dir, use({ end: 'bad', endAt: END_AT }));
    await keepUse(git, dir, use({ install: DESKTOP, at: later }));
    await keepUse(git, dir, use({ work: 'item-2', at: later }));
    await keepUse(git, dir, use({ work: 'item-2', install: DESKTOP }));
    await write('sources/way-uses/broken.json', '{');
    await write('sources/way-uses/other.json', '{"format":2}');
    expect(
      (await readUses(dir)).map((u) => [u.work, u.install, u.end]),
    ).toEqual([
      ['item-1', 'aaaaaaaa', 'bad'],
      ['item-2', 'aaaaaaaa', null],
    ]);
    expect(await endUse(git, dir, 'broken', '', 'good', END_AT)).toBe(false);
  });

  it('shows what a way costs beside like work, as of the time asked for', async () => {
    for (let n = 1; n <= 10; n++) {
      const own = n <= 5;
      await keepUse(
        git,
        dir,
        use({
          work: `item-${n}`,
          end: 'good',
          endAt: END_AT,
          ...(own ? {} : { ways: [], given: [SMALL], looked: true }),
          cost: { tokens: 1000, eur: own ? 6 : 2 },
        }),
      );
    }
    const at = async (now: Date) =>
      (await readWays(dir, now)).find((w) => w.page === SMALL);
    expect(await at(new Date(END_AT))).toMatchObject({
      state: 'costly',
      figures: { cost: 3, time: null, given: 10, followed: 5 },
    });
    expect(await at(new Date('2027-12-24T09:00:00.000Z'))).toMatchObject({
      state: 'proven',
      figures: { cost: null },
    });
  });

  it('shows the record and the state of a way, until a person changes it', async () => {
    expect(await way(SMALL)).toMatchObject({
      state: 'trying',
      changed: null,
      record: { used: 0, steps: [{ followed: 0, of: 0 }] },
    });
    for (const n of [1, 2, 3])
      await keepUse(
        git,
        dir,
        use({ work: `item-${n}`, end: 'bad', endAt: END_AT }),
      );
    const record = { used: 3, bad: 3, steps: [{ followed: 3, of: 3 }] };
    expect(await way(SMALL)).toMatchObject({ state: 'doubtful', record });
    const words = { when: 'x', steps: [step('Do it')], ends: '' };
    await saveWay(git, dir, SMALL, words, NOW);
    expect(await way(SMALL)).toMatchObject({
      state: 'trying',
      changed: NOW.at,
      // Which steps were followed says nothing of the steps as they are now.
      record: { ...record, steps: [{ followed: 0, of: 0 }] },
    });
  });
});

describe('one way out of two', () => {
  const [A, B, C, D] = ['a', 'b', 'c', 'd'].map((n) => `wiki/way-${n}.md`);
  const page = (name: string, front = '') =>
    `---\ntitle: ${name}\ntype: shellieWay\nwhen: the export of ${name} runs\n${front}---\n\n1. Do ${name}\n`;
  const into = (target: string) => `set: removed\ninto: ${target}\n`;
  const saw = (work: string, ways: string[], install = LAPTOP) =>
    write(
      sightingFile(work, install),
      JSON.stringify({
        format: 1,
        work,
        title: `Title of ${work}`,
        at: NOW.at,
        install: install.slice(0, 8),
        from: 'finish',
        ways,
      }),
    );
  const used = (
    work: string,
    ways: string[],
    end: WayUse['end'] = 'good',
    install = LAPTOP,
  ) =>
    write(
      useFile(work, install),
      JSON.stringify({
        format: 1,
        work,
        title: work,
        at: NOW.at,
        install: install.slice(0, 8),
        by: 'person',
        ways: ways.map((p) => ({ page: p, steps: [1], of: 1 })),
        end,
        endAt: end && NOW.at,
      } satisfies WayUse),
    );
  const worksOf = async (p: string) =>
    (await way(p))?.seenIn.map((s) => s.work).sort();
  const merge = (keep: string, drop: string[]) =>
    mergeWays(git, dir, keep, drop, NOW);

  beforeEach(async () => {
    for (const [n, p] of [
      ['a', A],
      ['b', B],
      ['c', C],
      ['d', D],
    ])
      await write(p, page(n));
    await commitAll('Brain: ways');
  });

  it('keeps one page and marks the others, their words as they were, in one commit', async () => {
    await write(B, page('b', 'changed: 2026-12-01T09:00:00.000Z\n'));
    await commitAll('changed');
    const kept = await read(A);
    expect(await merge(A, [B, C, B])).toBe(true);
    expect(await subject()).toBe(WAY_CHANGED_MESSAGE);
    expect((await filesOfHead()).sort()).toEqual([B, C]);
    expect(await read(A)).toBe(kept);
    const { data, body } = splitFrontmatter(await read(B));
    expect(data).toMatchObject({
      when: 'the export of b runs',
      set: 'removed',
      setBy: 'person',
      into: A,
      changed: '2026-12-01T09:00:00.000Z',
    });
    expect(body.trim()).toBe('1. Do b');
    expect(await way(A)).toMatchObject({ into: null, merged: [B, C] });
    expect(await way(B)).toMatchObject({
      state: 'removed',
      into: A,
      merged: [],
    });
    // Again: it is so already.
    const at = await head();
    expect(await merge(A, [B])).toBe(true);
    expect(await head()).toBe(at);
  });

  it('counts for the kept way what was seen and used of the other, each work once, also what comes later', async () => {
    await merge(A, [B]);
    await saw('w1', [A, B]);
    await saw('w2', [B]);
    await saw('w2', [A], DESKTOP);
    await saw('w3', [B]);
    expect(await worksOf(A)).toEqual(['w1', 'w2', 'w3']);
    await used('w1', [A, B]);
    await used('w2', [B]);
    await used('w3', [B], null);
    await used('w3', [A], 'mixed', DESKTOP);
    expect(await way(A)).toMatchObject({
      state: 'trying',
      // By step only what was followed of its own steps.
      record: {
        used: 3,
        good: 2,
        mixed: 1,
        open: 0,
        steps: [{ followed: 2, of: 2 }],
      },
    });
    await used('w4', [B]);
    expect((await way(A))?.state).toBe('proven');
  });

  it('stays as it stood when the other way had bad ends, also those a person answered', async () => {
    for (const work of ['w1', 'w2', 'w3']) await used(work, [A]);
    for (const work of ['w4', 'w5', 'w6']) await used(work, [B], 'bad');
    expect(await way(B)).toMatchObject({ state: 'doubtful' });
    const words = { when: 'b runs', steps: [step('Do it')], ends: '' };
    const at = '2026-12-25T09:00:00.000Z';
    await saveWay(git, dir, B, words, { today: TODAY, at });
    expect(await way(B)).toMatchObject({ state: 'trying' });
    // Merged on another computer before the change got there.
    await write(B, page('b', `${into(A)}changed: ${at}\n`));
    expect(await way(A)).toMatchObject({
      state: 'proven',
      record: { used: 6, good: 3, bad: 3 },
    });
    // Bad ends nobody answered do not make it doubtful either; its own do.
    for (const work of ['w7', 'w8', 'w9']) await used(work, [C], 'bad');
    await merge(D, [C]);
    expect(await way(D)).toMatchObject({ state: 'trying', record: { bad: 3 } });
    for (const work of ['x1', 'x2', 'x3']) await used(work, [D], 'bad');
    expect((await way(D))?.state).toBe('doubtful');
  });

  it('a new sighting of the other page is one of the kept way; of a removed one it is none', async () => {
    await merge(A, [B]);
    await merge(C, [A]);
    await setWay(git, dir, D, 'removed');
    expect(await learn([know(B), know(D)])).toEqual([C]);
    expect((await readSightings(dir)).map((s) => s.ways)).toEqual([[C]]);
    expect(await learn([know(D)], { work: 'item-2' })).toEqual([]);
  });

  it('follows a page that went on into another once more, and no further', async () => {
    await write(A, page('a', into(B)));
    await write(B, page('b', into(C)));
    await saw('w1', [A]);
    await saw('w2', [B]);
    expect(await worksOf(C)).toEqual(['w1', 'w2']);
    expect(await way(C)).toMatchObject({ merged: [A, B] });
    expect(await way(A)).toMatchObject({ into: C });
    expect(await way(B)).toMatchObject({ into: C, merged: [] });
    await write(C, page('c', into(D)));
    expect(await worksOf(D)).toEqual(['w2']);
    expect(await way(D)).toMatchObject({ merged: [B, C] });
    expect(await way(A)).toMatchObject({ state: 'removed', into: null });
  });

  it('counts for nobody when it goes round, or to no way or a removed one', async () => {
    await write(A, page('a', into(B)));
    await write(B, page('b', into(A)));
    await write(C, page('c', into(C)));
    await saw('w1', [A, B, C]);
    for (const p of [A, B, C])
      expect(await way(p)).toMatchObject({
        state: 'removed',
        into: null,
        intoGone: true,
        merged: [],
        seenIn: [{ work: 'w1' }],
      });
    await write(D, page('d', 'set: removed\n'));
    for (const target of ['wiki/way-gone.md', 'README.md', D, '[1]']) {
      await write(A, page('a', into(target)));
      const row = await way(A);
      expect(row).toMatchObject({ state: 'removed', into: null });
      // Only a way's page can be one it was folded into.
      expect(row?.intoGone).toBe(target.startsWith('wiki/') || undefined);
    }
    expect((await way(D))?.intoGone).toBeUndefined();
    expect(await way(D)).toMatchObject({ merged: [], seenIn: [] });
  });

  it('refuses, and writes nothing', async () => {
    await setWay(git, dir, B, 'pinned');
    await setWay(git, dir, C, 'removed');
    const at = await head();
    const gone = 'wiki/way-gone.md';
    for (const [keep, drop] of [
      [C, [A]],
      [gone, [A]],
      [A, [D, A]],
      [A, [D, B]],
      // One a person removed stays removed, and is nobody's.
      [A, [D, C]],
      [A, [D, gone]],
      [A, [D, 'README.md']],
      [A, []],
    ] as const)
      expect(await merge(keep, [...drop])).toBe(false);
    await write(D, '---\ntitle: [oops\n---\nText.\n');
    expect(await merge(A, [D])).toBe(false);
    expect(await merge(D, [A])).toBe(false);
    expect(await head()).toBe(at);
    // A pinned way may be the one that stays.
    expect(await merge(B, [A])).toBe(true);
  });

  it('has nothing to do for a page that counts for the kept way already, and refuses one that went elsewhere', async () => {
    await merge(B, [A]);
    await merge(C, [B]);
    const at = await head();
    // Through another too, as the ways are listed.
    expect(await way(A)).toMatchObject({ into: C });
    expect(await merge(C, [A, B])).toBe(true);
    expect(await merge(D, [A])).toBe(false);
    expect(await merge(D, [B])).toBe(false);
    expect(await head()).toBe(at);
  });

  it('takes no way away whose words a person chose, but may keep it', async () => {
    const words = { when: 'b runs', steps: [step('Do it')], ends: '' };
    await saveWay(git, dir, B, words, { today: TODAY, at: NOW.at });
    const at = await head();
    expect(await merge(A, [C, B])).toBe(false);
    expect(await head()).toBe(at);
    expect(await way(B)).toMatchObject({ state: 'trying', into: null });
    expect(await merge(B, [A])).toBe(true);
  });

  it('a moment alone is no change of the words: whose they are and its record stay', async () => {
    const { when, steps: had, ends } = (await way(A))!;
    const save = (moment: 'tests' | null, over = {}) =>
      saveWay(
        git,
        dir,
        A,
        { when, steps: had, ends, moment, ...over },
        { today: TODAY, at: NOW.at },
      );
    await save('tests');
    expect(await way(A)).toMatchObject({
      moment: 'tests',
      changed: null,
      setByPerson: false,
    });
    await save(null);
    expect(await way(A)).not.toHaveProperty('moment');
    await save('tests', { when: 'other work' });
    expect(await way(A)).toMatchObject({
      moment: 'tests',
      changed: NOW.at,
      setByPerson: true,
    });
  });

  it('an example alone is no change of the words either, and is a file of a repository', async () => {
    const { when, steps: had, ends } = (await way(A))!;
    const save = (example: string | null | undefined) =>
      saveWay(
        git,
        dir,
        A,
        { when, steps: had, ends, example },
        { today: TODAY, at: NOW.at },
      );
    await save('`src\\orders\\a.test.ts`');
    const now = { example: 'src/orders/a.test.ts', changed: null };
    expect(await way(A)).toMatchObject({ ...now, setByPerson: false });
    for (const bad of ['../x.ts', '/etc/passwd', '.env', 'a/.git/config'])
      await expect(save(bad), bad).rejects.toThrow('by its path in it');
    expect(await way(A)).toMatchObject(now);
    await save(null);
    expect(await way(A)).not.toHaveProperty('example');
  });

  it('gives a moment to the ways that have none, in one commit', async () => {
    await setMoments(git, dir, new Map([[A, 'code']]));
    await setWay(git, dir, C, 'removed');
    const at = await head();
    const asked = [A, B, C, 'wiki/way-gone.md'].map(
      (page) => [page, 'tests'] as const,
    );
    expect(await setMoments(git, dir, new Map(asked))).toEqual([B]);
    expect(await way(A)).toMatchObject({ moment: 'code' });
    expect(await way(B)).toMatchObject({ moment: 'tests' });
    const now = await head();
    expect(now).not.toBe(at);
    expect(await setMoments(git, dir, new Map(asked))).toEqual([]);
    expect(await head()).toBe(now);
  });

  it('put back, it is a way of its own again', async () => {
    await saw('w1', [B]);
    await merge(A, [B]);
    // Removed once more says nothing new.
    await setWay(git, dir, B, 'removed');
    expect(await worksOf(A)).toEqual(['w1']);
    await setWay(git, dir, B, null);
    expect(splitFrontmatter(await read(B)).data).not.toHaveProperty('into');
    expect(await way(B)).toMatchObject({ state: 'trying', into: null });
    expect(await way(A)).toMatchObject({ merged: [], seenIn: [] });
  });

  it('an `into` an older Shellie left on a page it put back counts for nothing', async () => {
    await write(B, page('b', `into: ${A}\n`));
    await commitAll('older');
    await saw('w1', [B]);
    expect(await way(B)).toMatchObject({ state: 'trying', into: null });
    expect(await worksOf(A)).toEqual([]);
    await setWay(git, dir, B, 'removed');
    expect(await way(B)).toMatchObject({ state: 'removed', into: null });
  });

  it('gives the kept way to agents, and never the other', async () => {
    const given = async () =>
      waysFor(await readWays(dir), ['The export runs']).map((w) => w.page);
    expect((await given()).sort()).toEqual([A, B, C, D]);
    await merge(A, [B, C, D]);
    expect(await given()).toEqual([A]);
  });
});

describe('wayPageState', () => {
  it('tells a page that is gone or removed from one that cannot be read now', async () => {
    const own = 'wiki/way-of-working.md';
    await write(own, '---\ntitle: Ours\n---\nOurs.\n');
    await write(ASK, '---\ntitle: [oops\n---\nText.\n');
    const states = async () =>
      Promise.all(
        [SMALL, ASK, own, 'wiki/way-gone.md', 'README.md'].map((p) =>
          wayPageState(dir, p),
        ),
      );
    expect(await states()).toEqual([
      'live',
      'unreadable',
      'gone',
      'gone',
      'gone',
    ]);
    await setWay(git, dir, SMALL, 'removed');
    expect((await states())[0]).toBe('removed');
    const locked = vi
      .spyOn(fs, 'readFile')
      .mockRejectedValue(Object.assign(new Error('busy'), { code: 'EBUSY' }));
    try {
      expect(await wayPageState(dir, SMALL)).toBe('unreadable');
    } finally {
      locked.mockRestore();
    }
  });
});

describe('wayEditOf', () => {
  const sentence =
    'The job changed a way of working, which only a person or Shellie changes.';

  it('names a changed, a new and a removed way page, and a sighting', async () => {
    await write(SMALL, 'changed\n');
    expect(await wayEditOf(git, dir)).toBe(sentence);
    await fs.rm(abs(SMALL));
    expect(await wayEditOf(git, dir)).toBe(sentence);
    await git.run(dir, ['checkout', '--', '.']);
    expect(await wayEditOf(git, dir)).toBeNull();
    await write(ASK, '---\ntype: shellieWay\n---\nNew.\n');
    expect(await wayEditOf(git, dir)).toBe(sentence);
    await fs.rm(abs(ASK));
    await write('sources/ways/x.json', '{}');
    expect(await wayEditOf(git, dir)).toBe(sentence);
    await fs.rm(abs('sources/ways/x.json'));
    await write('sources/way-uses/x.json', '{}');
    expect(await wayEditOf(git, dir)).toBe(sentence);
  });

  it("is null for a brain's own page with such a name, unless it becomes a way", async () => {
    const own = '---\ntitle: Way of working\n---\n';
    await write('wiki/way-of-working.md', `${own}Ours.\n`);
    expect(await wayEditOf(git, dir)).toBeNull();
    await commitAll('own page');
    await write('wiki/way-of-working.md', `${own}Changed.\n`);
    expect(await wayEditOf(git, dir)).toBeNull();
    await write('wiki/way-of-working.md', '---\ntype: shellieWay\n---\n');
    expect(await wayEditOf(git, dir)).toBe(sentence);
  });

  it('is null for another page, and goes by the paths it is given', async () => {
    await write('wiki/wayfinding.md', 'x\n');
    expect(await wayEditOf(git, dir)).toBeNull();
    expect(await wayEditOf(git, dir, [SMALL])).toBe(sentence);
    expect(await wayEditOf(git, dir, ['wiki/a.md'])).toBeNull();
  });
});

describe('how much is read', () => {
  const useOf = (work: string, over: Partial<WayUse> = {}): WayUse => ({
    format: 1,
    work,
    title: `Task ${work}`,
    at: NOW.at,
    install: LAPTOP,
    by: 'person',
    ways: [{ page: SMALL, steps: [1], of: 1 }],
    end: 'good',
    endAt: NOW.at,
    ...over,
  });
  /** The files opened while `run` runs, by their path in the brain. */
  const opened = async (run: () => Promise<unknown>) => {
    const spy = vi.spyOn(fs, 'readFile');
    try {
      await run();
      return spy.mock.calls.map(([f]) =>
        path.relative(dir, String(f)).split(path.sep).join('/'),
      );
    } finally {
      spy.mockRestore();
    }
  };
  const seed = async () => {
    const [page] = await learn([ask]);
    await learn([know(SMALL), know(page)], { work: 'item-2' });
    await learn([ask], { work: 'item-3', from: 'review' });
    await keepUse(git, dir, useOf('item-1'));
    await keepUse(
      git,
      dir,
      useOf('item-2', { ways: [{ page, steps: [2], of: 2 }], given: [SMALL] }),
    );
    await mergeWays(git, dir, SMALL, [page], NOW);
    return page;
  };

  it('of pages alone gives what the whole read says of them, without opening a record', async () => {
    await seed();
    await setWay(git, dir, SMALL, 'pinned');
    await write(
      'wiki/way-loose.md',
      '---\ntype: shellieWay\nset: removed\ninto: wiki/way-gone.md\n---\n\nJust text.\n',
    );
    let pages: Awaited<ReturnType<typeof readWayPages>> = [];
    const files = await opened(async () => {
      pages = await readWayPages(dir);
    });
    expect(files.filter((f) => f.startsWith('sources/'))).toEqual([]);
    expect(pages.map((w) => w.state).sort()).toEqual([
      null,
      'pinned',
      'removed',
      'removed',
    ]);
    expect(pages).toEqual(
      (await readWays(dir)).map(
        ({ record: _r, figures: _f, seenIn: _s, ...w }) => ({
          ...w,
          // Without its record nothing is known but what a person set.
          state: w.state === 'trying' ? null : w.state,
        }),
      ),
    );
  });

  it('opens a file again only when it changed', async () => {
    await seed();
    const before = await readWays(dir);
    expect(await opened(() => readWays(dir))).toEqual([]);
    const file = useFile('item-1', LAPTOP);
    await write(file, JSON.stringify(useOf('item-1', { end: 'mixed' })));
    let after: WayRow[] = [];
    expect(
      await opened(async () => {
        after = await readWays(dir);
      }),
    ).toEqual([file]);
    const small = (ways: WayRow[]) => ways.find((w) => w.page === SMALL);
    expect(small(before)?.record).toMatchObject({ good: 2, mixed: 0 });
    expect(small(after)?.record).toMatchObject({ good: 1, mixed: 1 });
    await fs.rm(abs(file));
    expect(small(await readWays(dir))?.record.used).toBe(1);
  });

  it('leaves the sightings unread when nobody asks where a way was seen', async () => {
    await seed();
    const all = await readWays(dir);
    await write(sightingFile('item-9', LAPTOP), '{}');
    expect(
      await opened(async () => {
        expect(await readWays(dir, undefined, { seen: false })).toEqual(
          all.map((w) => ({ ...w, seenIn: [] })),
        );
      }),
    ).toEqual([]);
  });

  it('shares what it read with nobody who changes it', async () => {
    await seed();
    const freeze = (v: unknown): void => {
      if (!v || typeof v !== 'object' || Object.isFrozen(v)) return;
      Object.freeze(v);
      Object.values(v).forEach(freeze);
    };
    const { pages, sightings, uses } = await readWayFiles(dir);
    for (const { data } of pages) freeze(data);
    sightings.forEach(freeze);
    for (const [, u] of uses) freeze(u);
    const now = new Date(NOW.at);
    const read = await readWaysAndRecords(dir, now);
    waysWeek(read.ways, read.uses, read.sightings, now);
    waysFor(read.ways, ['A change is large']);
    reflectPrompt(read.ways, read.uses, 1, true);
    await setWay(git, dir, SMALL, 'pinned');
    await endUse(git, dir, 'item-1', LAPTOP, 'bad', NOW.at);
    await learn([know(SMALL)], { work: 'item-2' });
    expect((await way(SMALL))?.state).toBe('pinned');
  });
});
