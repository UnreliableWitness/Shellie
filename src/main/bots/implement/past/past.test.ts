import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NO_PAST, pastScore, type PastTest } from '../../../../shared/botPast';
import { IMPLEMENTER_TAGS } from '../../../../shared/botTags';
import { BOT_KINDS, type BotPage } from '../../../../shared/bots';
import type { BotItem, ItemPullRequest } from '../../../../shared/botTracker';
import { sightingFile, useFile } from '../../../../shared/ways';
import { wayPageText } from '../../../brain/ways/store';
import { GitClient } from '../../../services/GitClient';
import { cleanupTempRepos, git, makeRepo } from '../../../test-helpers/gitRepo';
import { BotLimitReached } from '../../opencodeBot';
import { createPast, PAST_REFUSALS, workOfItem, type PastDeps } from './past';

// real git, many subprocesses per test: slow under load and on the Windows runner
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const BOT: BotPage = {
  id: 'implementer',
  name: 'Implementer',
  kind: 'implementer',
  since: '2026-01-01T00:00:00.000Z',
  job: BOT_KINDS.implementer.defaultJob,
};
const MADE = '2026-06-01T10:00:00.000Z';
let shop: string;
let brain: string;
let root: string;
let items: BotItem[];
let prs: Record<number, ItemPullRequest[]>;
type Call = Parameters<ReturnType<PastDeps['agent']>['call']>[0];
let calls: Call[];
/** What each call finds in its folder, before the next one clears it. */
let found: { files: string[]; ways: string; text: string }[];
let answer: (o: Call, n: number) => unknown;

/** Git as it would have run at that moment. */
const at = (when: string, cwd: string, ...args: string[]) =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_COMMITTER_DATE: when,
      GIT_AUTHOR_DATE: when,
    },
  });
const write = (dir: string, rel: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
};
const commit = (dir: string, when: string, files: Record<string, string>) => {
  for (const [rel, text] of Object.entries(files)) write(dir, rel, text);
  at(when, dir, 'add', '-A');
  at(when, dir, 'commit', '-q', '-m', 'change');
  return git(dir, 'rev-parse', 'HEAD').trim();
};
const item = (id: number, over: Partial<BotItem> = {}): BotItem => ({
  id,
  rev: 1,
  project: 'Shop',
  repo: null,
  type: 'Bug',
  title: `The total is wrong ${id}`,
  state: 'Closed',
  tags: [],
  createdDate: MADE,
  changedDate: MADE,
  changedBy: null,
  closedDate: `2026-06-${10 + id}T10:00:00.000Z`,
  ...over,
});
/** An item with a merged pull request that changed `files`. */
const finished = (id: number, files: Record<string, string>) => {
  const base = git(shop, 'rev-parse', 'HEAD').trim();
  const head = commit(shop, '2026-06-20T10:00:00Z', files);
  items.push(item(id));
  prs[id] = [
    {
      id: 100 + id,
      repo: 'shop',
      repoId: 'r1',
      title: `Fix ${id}`,
      description: 'Multiplies.',
      merged: true,
      closedDate: null,
      base,
      head,
    },
  ];
};

const UNDERSTOOD = {
  result: 'understood',
  cause: 'The quantity is not used.',
  saw: [{ ran: 'repos/shop/total.js', saw: 'It adds cents.' }],
  plan: [
    { do: 'Write a failing test.', idea: 'W1' },
    { do: 'Multiply.', idea: null },
  ],
  files: ['repos/shop/total.js', 'other.js'],
};
const JUDGED = { verdict: 'other', why: 'It also multiplies.', missed: [] };
const isJudge = (o: Call) => o.prompt.includes('approach.md');

const make = (over: Partial<PastDeps> = {}) => {
  const ended: PastTest[] = [];
  const past = createPast({
    git: new GitClient(),
    baseBranch: async () => 'main',
    rootOf: () => root,
    brainOf: () => ({ dir: brain }),
    world: async () => ({
      place: 'Shop',
      items: {
        recent: async () => items,
        forBot: async (_place, id) => items.find((i) => i.id === id) ?? null,
        pullRequests: async (_place, id) => prs[id] ?? [],
        details: async ({ id }) => ({
          title: `The total is wrong ${id}`,
          place: 'Shop',
          headline: [],
          texts: [{ label: 'Description', text: '3 pieces cost as 1.' }],
          other: [],
          url: null,
          links: [],
          comments: [
            {
              author: 'Robin',
              createdDate: MADE,
              text: 'Fixed it by multiplying',
              html: false,
            },
          ],
        }),
      },
      repositories: [{ name: 'shop', path: shop, here: true, place: 'Shop' }],
      link: (id) => `https://tracker.test/${id}`,
    }),
    agent: () => ({
      call: async (o) => {
        calls.push(o);
        const ways = path.join(o.work, 'brain', 'ways.md');
        found.push({
          files: (fs.readdirSync(o.work, { recursive: true }) as string[]).map(
            (f) => f.split(path.sep).join('/'),
          ),
          ways: fs.existsSync(ways) ? fs.readFileSync(ways, 'utf8') : '',
          text: fs.readFileSync(path.join(o.work, 'item.md'), 'utf8'),
        });
        const said = answer(o, calls.length);
        if (said instanceof Error) throw said;
        fs.writeFileSync(path.join(o.out, 'report.json'), JSON.stringify(said));
        return { sessionId: 's', others: [] };
      },
      usage: () => ({ tokens: 1000, eur: 0.1 }),
    }),
    alone: async (_project, _abort, fn) => fn(),
    ended: (t) => ended.push(t),
    changed: () => undefined,
    now: Date.now,
    ...over,
  });
  const test = async (again = false) => {
    const n = ended.length;
    await past.start('p', { bot: BOT, model: 'claude-code:haiku', again });
    await vi.waitFor(() => expect(ended.length).toBe(n + 1), {
      timeout: 50_000,
      interval: 20,
    });
    return ended[n];
  };
  return { past, test };
};

beforeEach(() => {
  shop = makeRepo('shop');
  brain = makeRepo('brain');
  root = path.join(makeRepo('bots'), 'p');
  items = [];
  prs = {};
  calls = [];
  found = [];
  answer = (o) => (isJudge(o) ? JUDGED : UNDERSTOOD);
  commit(shop, '2026-05-01T10:00:00Z', { 'total.js': 'cents' });
});
afterEach(cleanupTempRepos);

const way = (when: string) =>
  wayPageText({
    when,
    steps: [{ do: 'Write a failing test.', needs: '', outside: false }],
    ends: '',
    today: '2026-07-01',
  });

describe('the test on items people finished', () => {
  it('gives the bot the item, the code and the brain as they were, and judges its approach', async () => {
    const work = workOfItem(item(1));
    commit(brain, '2026-05-01T10:00:00Z', {
      'index.md': '- index\n',
      'wiki/totals.md': '# Totals\n\nHow a total is made.\n',
    });
    commit(brain, '2026-06-25T10:00:00Z', {
      'wiki/answer.md': '# Answer\n\nThe total multiplies now.\n',
      'wiki/way-total-is-wrong.md': way('a total is wrong'),
      'wiki/way-only-here.md': way('the total is wrong for pieces'),
      [sightingFile(work, 'i1234567')]: JSON.stringify({
        format: 1,
        work,
        title: 'x',
        at: MADE,
        install: 'i1234567',
        from: 'finish',
        ways: ['wiki/way-only-here.md'],
      }),
      [useFile(work, 'i1234567')]: '{"work":"' + work + '"}',
    });
    finished(1, { 'total.js': 'cents * quantity', 'total.test.js': 'test' });
    const { past, test } = make();
    const t = await test();
    expect(t).toMatchObject({
      state: 'done',
      keys: ['1'],
      tokens: 2000,
      eur: 0.2,
      items: [
        {
          itemId: 1,
          verdict: 'other',
          why: 'It also multiplies.',
          cause: 'The quantity is not used.',
          ways: ['a total is wrong'],
          files: { changed: 2, named: 1 },
          pr: { id: 101, repo: 'shop' },
          url: 'https://tracker.test/1',
        },
      ],
    });
    expect(pastScore(t)).toEqual({ good: 1, of: 1 });
    const [bot, judge] = found;
    expect(bot.files).toContain('brain/wiki/totals.md');
    expect(bot.files).not.toContain('brain/wiki/answer.md');
    expect(bot.files).not.toContain('brain/wiki/way-only-here.md');
    expect(bot.ways).toContain('a total is wrong');
    // The code from before the change, and nothing of what was said after.
    expect(bot.files).toContain('repos/shop/total.js');
    expect(bot.files).not.toContain('repos/shop/total.test.js');
    expect(bot.text).toContain('3 pieces cost as 1.');
    expect(bot.text).not.toContain('Fixed it by multiplying');
    expect(judge.files.toSorted()).toEqual([
      'approach.md',
      'change.md',
      'item.md',
    ]);
    // The brain and the checkout are as they were.
    expect(git(brain, 'status', '--porcelain')).toBe('');
    for (const repo of [brain, shop])
      expect(git(repo, 'worktree', 'list').trim().split('\n')).toHaveLength(1);
    expect(fs.existsSync(path.join(root, 'past'))).toBe(false);
    expect((await past.view('p')).tests).toEqual([t]);
  });

  it('takes the last five a person finished with one pull request, and the same again', async () => {
    for (let id = 1; id <= 7; id += 1)
      finished(id, { [`f${id}.js`]: String(id) });
    items.find((i) => i.id === 7)!.tags = [IMPLEMENTER_TAGS.done];
    prs[6] = [...prs[6], { ...prs[6][0], id: 999 }];
    items.push(item(8, { closedDate: null }), item(9));
    const { test } = make();
    const first = await test();
    expect(first.keys).toEqual(['5', '4', '3', '2', '1']);
    finished(10, { 'f10.js': 'x' });
    expect((await test(true)).keys).toEqual(first.keys);
    expect((await test()).keys[0]).toBe('10');
  });

  it('counts a question as not done, and an answer nobody can read not at all', async () => {
    finished(1, { 'a.js': '1' });
    finished(2, { 'b.js': '1' });
    finished(3, { 'c.js': '1' });
    answer = (o, n) =>
      n === 1
        ? {
            result: 'stuck',
            reason: 'Not known.',
            tried: 'Read it.',
            question: 'Which price?',
          }
        : n === 2
          ? { nonsense: true }
          : isJudge(o)
            ? { verdict: 'same', why: 'It is.' }
            : UNDERSTOOD;
    const t = await make().test();
    expect(t.items.map((i) => [i.verdict, i.why])).toEqual([
      ['asked', 'Which price?'],
      ['failed', expect.stringContaining('neither understood nor stuck')],
      ['same', 'It is.'],
    ]);
    expect(pastScore(t)).toEqual({ good: 1, of: 2 });
  });

  it('ends at a limit of the day, and keeps what it has', async () => {
    finished(1, { 'a.js': '1' });
    finished(2, { 'b.js': '1' });
    answer = (o, n) =>
      n === 3
        ? new BotLimitReached('The day’s limit is used up')
        : isJudge(o)
          ? JUDGED
          : UNDERSTOOD;
    const t = await make().test();
    expect(t).toMatchObject({
      state: 'failed',
      reason: 'The day’s limit is used up',
    });
    expect(t.items).toHaveLength(1);
  });

  it('says when there is nothing to test on, and one that found nothing makes room', async () => {
    const { past, test } = make();
    expect(await past.view('p')).toEqual(NO_PAST);
    expect(await test()).toMatchObject({
      state: 'failed',
      reason: PAST_REFUSALS.none,
    });
    finished(1, { 'a.js': '1' });
    await test();
    expect((await past.view('p')).tests).toHaveLength(1);
  });

  it('is stopped, and one at a time', async () => {
    finished(1, { 'a.js': '1' });
    finished(2, { 'b.js': '1' });
    const { past, test } = make();
    answer = (o) => {
      if (!isJudge(o)) return UNDERSTOOD;
      past.stop('p');
      return JUDGED;
    };
    const going = test();
    await expect(
      past.start('p', { bot: BOT, model: 'm', again: false }),
    ).rejects.toThrow(PAST_REFUSALS.going);
    const t = await going;
    expect(t.state).toBe('stopped');
    expect(t.items).toHaveLength(1);
    expect((await past.view('p')).going).toBeNull();
  });
});
