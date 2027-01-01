import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BotPage } from '../../../shared/bots';
import { prKey } from '../../../shared/botPr';
import { mergedMark } from '../../../shared/botWiki';
import type { BotPr } from '../../../shared/botTracker';
import { GitClient } from '../../services/GitClient';
import {
  addOrigin,
  cleanupTempRepos,
  commitFile,
  git,
  makeRepo,
} from '../../test-helpers/gitRepo';
import { BotStore } from '../BotStore';
import { preparePr } from '../pr/prepare';
import { placeWiki } from './prepare';
import {
  forgiveMerged,
  lookMerged,
  mergedItem,
  NO_WIKI,
  postMergedTry,
  tryMerged,
  type MergedDeps,
} from './merged';

const keeper: BotPage = {
  id: 'wiki-keeper',
  name: 'Wiki keeper',
  kind: 'custom',
  since: '2026-12-06T00:00:00.000Z',
  job: 'Keep the wiki true to what was merged.',
  blocks: {
    starts: 'merged-pull-request',
    reads: ['pull-requests', 'wiki', 'repos'],
    writes: ['wiki'],
    tags: [],
    creature: 'crab',
  } as never,
};
const NOW = Date.parse('2026-12-16T12:00:00Z');
const UPLOADS = '# Uploads\n\nAn upload is tried twice.\n';

let data: string;
let repo: string;
let store: BotStore;
let prs: BotPr[];
let refs: string[];
let wikis: { id: string; name: string; type: 'projectWiki' | 'codeWiki' }[];
/** The wiki: a page's text and how often it was saved (its ETag). */
let pages: Map<string, { content: string; saves: number }>;
let saved: {
  path: string;
  content: string;
  etag: string | null;
  comment: string;
}[];
let stop: AbortController;
let agent: (work: string, out: string) => void | Promise<void>;
let prompts: string[];

const pr = (over: Partial<BotPr> = {}): BotPr => ({
  id: 8,
  repo: 'api',
  repoId: 'r1',
  keyRepo: null,
  title: 'Retry uploads three times',
  description: 'Twice was not enough.',
  author: 'Bram',
  source: 'feature/retry',
  target: 'main',
  isDraft: false,
  createdAt: '2026-12-15T10:00:00Z',
  head: null,
  closedAt: '2026-12-16T10:00:00Z',
  merged: {
    commit: git(repo, 'rev-parse', 'main').trim(),
    onto: git(repo, 'rev-parse', 'main^1').trim(),
  },
  url: 'https://ado.example/pr/8',
  ...over,
});

const deps = (person = 'Ada', over: Partial<MergedDeps> = {}): MergedDeps => {
  let n = 0;
  const g = new GitClient();
  return {
    tracker: {
      pulls: {
        closed: async () => [...prs].reverse(),
        forBot: async (_p, id) => prs.find((p) => p.id === id) ?? null,
        workItems: async () => [],
      },
      items: {
        details: async () => {
          throw new Error('not asked');
        },
      },
      marks: {
        createRef: async (_p, _r, name) => {
          if (refs.includes(name)) return false;
          refs.push(name);
          return true;
        },
        deleteRef: async (_p, _r, name) => {
          if (!refs.includes(name)) return false;
          refs = refs.filter((r) => r !== name);
          return true;
        },
        refsUnder: async (_p, _r, prefix) =>
          refs
            .map((r) => r.replace(/^refs\//, ''))
            .filter((r) => r.startsWith(prefix)),
      },
      wiki: {
        wikis: async () =>
          wikis.map((w) => ({
            ...w,
            repositoryId: w.id,
            version: 'wikiMaster',
            mappedPath: '/',
            gitUrl: 'https://ado.example/wiki.git',
          })),
        wikiPages: async () =>
          [...pages.keys()].map((p) => ({
            path: p,
            gitItemPath: `${p}.md`,
          })),
        wikiPage: async (_p, _w, p) => {
          const page = pages.get(p);
          return page
            ? {
                path: p,
                content: page.content,
                etag: `"${page.saves}"`,
                url: `https://ado.example/wiki${p}`,
              }
            : null;
        },
        saveWikiPage: async (_p, _w, p, content, o) => {
          const page = pages.get(p);
          if (page ? o.etag !== `"${page.saves}"` : o.etag !== null)
            return { saved: false };
          pages.set(p, { content, saves: (page?.saves ?? 0) + 1 });
          saved.push({ path: p, content, ...o });
          return { saved: true, url: `https://ado.example/wiki${p}` };
        },
      },
    },
    store,
    clone: async (name) => (name === 'api' ? repo : null),
    prepare: (o) =>
      preparePr(
        { git: g },
        { root: path.join(data, person, 'merged'), brainDir: null, ...o },
      ),
    call: async (o) => {
      prompts.push(o.prompt);
      await agent(o.work, o.out);
      if (o.signal.aborted) throw new Error('stopped');
      return { sessionId: 's1', others: [] };
    },
    usage: () => ({ tokens: 900, eur: 0.01 }),
    wait: async () => undefined,
    random: () => 0,
    now: () => NOW + (n += 1000),
    newId: () => `${person}-${(n += 1)}`,
    person,
    ...over,
  };
};
const job = (over: object = {}) => ({
  project: 'c1',
  place: 'Shellie',
  bot: keeper,
  itemId: prKey(8),
  repo: null,
  model: 'claude-code:haiku',
  signal: stop.signal,
  ...over,
});
const report = (r: object) => (_work: string, out: string) =>
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(r));
const THREE = {
  page: '/Uploads',
  find: 'An upload is tried twice.',
  replace: 'An upload is tried three times.',
  why: 'The pull request made it three tries.',
};
const run = (id: string | null) => (id ? store.run('c1', id) : null);
const MARK = mergedMark('wiki-keeper', 8);

beforeEach(async () => {
  data = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-wikibot-')),
  );
  repo = makeRepo('api');
  commitFile(repo, 'upload.ts', 'export const tries = 2;\n');
  addOrigin(repo);
  git(repo, 'checkout', '-q', '-b', 'feature/retry');
  commitFile(repo, 'upload.ts', 'export const tries = 3;\n');
  git(repo, 'checkout', '-q', 'main');
  commitFile(repo, 'other.ts', 'export const other = 1;\n');
  git(repo, 'merge', '-q', '--no-ff', '-m', 'Merged PR 8', 'feature/retry');
  git(repo, 'push', '-q', 'origin', 'main');
  store = new BotStore(data);
  await store.load();
  prs = [pr()];
  refs = [];
  wikis = [{ id: 'w1', name: 'Shellie.wiki', type: 'projectWiki' }];
  pages = new Map([
    ['/Uploads', { content: UPLOADS, saves: 1 }],
    ['/Setup', { content: '# Setup\n', saves: 1 }],
  ]);
  saved = [];
  prompts = [];
  stop = new AbortController();
  agent = report(THREE);
});
afterEach(() => {
  fs.rmSync(data, { recursive: true, force: true, maxRetries: 5 });
  cleanupTempRepos();
});

describe('the look for merged pull requests', () => {
  it('finds a completed one in a repository this computer has, once', async () => {
    prs.push(
      pr({ id: 9, merged: undefined, closedAt: '2026-12-16T11:00:00Z' }),
      pr({ id: 10, repo: 'web', repoId: 'r2' }),
    );
    const o = { place: 'Shellie', bot: keeper, skip: [] };
    expect(await lookMerged(deps(), o)).toEqual({
      found: [{ itemId: prKey(8), takeOver: false }],
    });
    refs.push(MARK);
    expect(await lookMerged(deps(), o)).toEqual({ found: [] });
    refs = [];
    expect(
      await lookMerged(deps(), { ...o, skip: [String(prKey(8))] }),
    ).toEqual({
      found: [],
    });
  });

  it('says so when the project has no wiki', async () => {
    wikis = [];
    expect(
      await lookMerged(deps(), {
        place: 'Shellie',
        bot: keeper,
        skip: [],
      }),
    ).toEqual({ found: [], note: NO_WIKI });
  });
});

describe('the wiki laid down for a run', () => {
  it('gives no page a file name that an agent takes as its own', async () => {
    const texts = new Map([
      ['/CLAUDE', 'one'],
      ['/CLAUDE.page', 'two'],
      ['/Team/Agents', 'three'],
    ]);
    const work = fs.mkdtempSync(path.join(data, 'laid-'));
    await placeWiki(
      {
        paths: async () => [...texts.keys()],
        page: async (p) => ({
          path: p,
          content: texts.get(p)!,
          etag: '"1"',
          url: '',
        }),
      },
      { work, wikiName: 'W' },
    );
    const index = fs.readFileSync(path.join(work, 'wiki.md'), 'utf8');
    for (const [page, file] of [
      ['/CLAUDE', 'CLAUDE.page-2.md'],
      ['/CLAUDE.page', 'CLAUDE.page.md'],
      ['/Team/Agents', 'Team/Agents.page.md'],
    ]) {
      expect(index).toContain(`- \`${page}\`: \`wiki/${file}\``);
      expect(fs.readFileSync(path.join(work, 'wiki', file!), 'utf8')).toBe(
        texts.get(page!),
      );
    }
  });
});

describe('a run on a merged pull request', () => {
  it('lays down what the merge brought and the wiki, and saves one change on the page', async () => {
    let seen = { diff: '', index: '', page: '', code: '' };
    agent = (work, out) => {
      seen = {
        diff: fs.readFileSync(path.join(work, 'change.diff'), 'utf8'),
        index: fs.readFileSync(path.join(work, 'wiki.md'), 'utf8'),
        page: fs.readFileSync(path.join(work, 'wiki', 'Uploads.md'), 'utf8'),
        code: fs.readFileSync(
          path.join(work, 'repos', 'api', 'upload.ts'),
          'utf8',
        ),
      };
      report(THREE)(work, out);
    };
    const r = await mergedItem(deps(), job());
    expect(r.outcome).toBe('posted');
    // What the pull request brought, and not what else was on main.
    expect(seen.diff).toContain('+export const tries = 3;');
    expect(seen.diff).not.toContain('other.ts');
    expect(seen.index).toContain('`/Uploads`: `wiki/Uploads.md`');
    expect(seen.page).toBe(UPLOADS);
    expect(seen.code).toContain('tries = 3');
    expect(prompts[0]).toContain('Keep the wiki true to what was merged.');
    expect(saved).toEqual([
      {
        path: '/Uploads',
        content: '# Uploads\n\nAn upload is tried three times.\n',
        etag: '"1"',
        comment:
          "Wiki keeper (Shellie bot) for pull request 8, run on Ada's computer",
      },
    ]);
    expect(refs).toEqual([MARK]);
    expect(run(r.runId)).toMatchObject({
      outcome: 'posted',
      itemId: prKey(8),
      comment: THREE.why,
      wiki: {
        pr: { id: 8, repo: 'api' },
        wiki: { id: 'w1', name: 'Shellie.wiki' },
        change: { page: '/Uploads', kind: 'replace' },
        url: 'https://ado.example/wiki/Uploads',
      },
    });
  });

  it('nothing to change saves nothing, and the pull request is not read again', async () => {
    agent = report({ nothing: true });
    const r = await mergedItem(deps(), job());
    expect(r.outcome).toBe('posted');
    expect(saved).toEqual([]);
    expect(refs).toEqual([MARK]);
    expect(run(r.runId)?.wiki?.change).toBeNull();
    expect((await mergedItem(deps('Bo'), job())).outcome).toBe('lost-claim');
  });

  it('two computers: one reads it', async () => {
    const both = await Promise.all([
      mergedItem(deps('Ada'), job()),
      mergedItem(deps('Bo'), job()),
    ]);
    expect(both.map((b) => b.outcome).sort()).toEqual(['lost-claim', 'posted']);
    expect(saved).toHaveLength(1);
  });

  it('a new page is made under a page that is there', async () => {
    agent = report({
      page: '/Setup/Retries',
      new: true,
      content: '# Retries\n\nThree.',
      why: 'New behaviour.',
    });
    expect((await mergedItem(deps(), job())).outcome).toBe('posted');
    expect(saved[0]).toMatchObject({
      path: '/Setup/Retries',
      content: '# Retries\n\nThree.\n',
      etag: null,
    });
  });

  it('a change that does not fit the wiki fails, saves nothing and keeps the mark', async () => {
    for (const [bad, why] of [
      [{ ...THREE, find: 'An upload is tried once.' }, /not on the page/],
      [{ ...THREE, page: '/Nowhere' }, /does not have/],
      [
        { page: '/Uploads', new: true, content: 'x', why: 'w' },
        /already has one/,
      ],
      [
        { page: '/Nowhere/Sub', new: true, content: 'x', why: 'w' },
        /under a page the wiki does not have/,
      ],
      [{ page: '/Uploads', why: 'w' }, /not exactly one change/],
      [
        {
          ...THREE,
          replace:
            'Set the key AKIAIOSFODNN7EXAMPLE and password=hunter2hunter2.',
        },
        /looks like a secret/,
      ],
    ] as const) {
      refs = [];
      agent = report(bad);
      const r = await mergedItem(deps(), job());
      expect(r).toMatchObject({ outcome: 'failed', kind: 'item' });
      expect(run(r.runId)?.reason).toMatch(why);
      expect(refs).toEqual([MARK]);
    }
    expect(saved).toEqual([]);
    // "Try again" takes the mark off.
    await forgiveMerged(deps(), {
      place: 'Shellie',
      itemId: prKey(8),
      repo: null,
      botId: 'wiki-keeper',
    });
    expect(refs).toEqual([]);
  });

  it('a page someone saved while the bot wrote is not written over, and the pull request is given back', async () => {
    const d = deps();
    const save = d.tracker.wiki.saveWikiPage;
    d.tracker.wiki.saveWikiPage = async (p, w, pagePath, content, o) => {
      // A colleague saves the page between the bot's read and its save.
      const page = pages.get(pagePath);
      if (page) pages.set(pagePath, { ...page, saves: page.saves + 1 });
      return save(p, w, pagePath, content, o);
    };
    const r = await mergedItem(d, job());
    expect(r).toMatchObject({ outcome: 'failed', kind: 'setup' });
    expect(saved).toEqual([]);
    expect(refs).toEqual([]);
  });

  it('a save Azure DevOps refuses with the page as it was is the pull request’s own failure, not tried every hour', async () => {
    const d = deps();
    d.tracker.wiki.saveWikiPage = async () => ({ saved: false });
    const r = await mergedItem(d, job());
    expect(r).toMatchObject({ outcome: 'failed', kind: 'item' });
    expect(run(r.runId)?.reason).toMatch(/did not take the change/);
    expect(refs).toEqual([MARK]);
  });

  it('a page whose passage was edited away since the run read it fails as the pull request’s own', async () => {
    agent = (work, out) => {
      pages.set('/Uploads', { content: '# Uploads\n\nRewritten.\n', saves: 2 });
      report(THREE)(work, out);
    };
    const r = await mergedItem(deps(), job());
    expect(r).toMatchObject({ outcome: 'failed', kind: 'item' });
    expect(run(r.runId)?.reason).toMatch(/no longer what the bot read/);
    expect(saved).toEqual([]);
  });

  it('without a clone of the repository nothing is claimed for good', async () => {
    const r = await mergedItem(deps('Ada', { clone: async () => null }), job());
    expect(r).toMatchObject({ outcome: 'failed', kind: 'setup' });
    expect(refs).toEqual([]);
  });

  it('a stop gives the pull request back', async () => {
    agent = () => stop.abort();
    const r = await mergedItem(deps(), job());
    expect(r.outcome).toBe('stopped');
    expect(refs).toEqual([]);
    expect(saved).toEqual([]);
  });
});

describe('a try, and a run in shadow', () => {
  it('saves nothing and leaves no mark; saving it later reads the page again', async () => {
    const r = await tryMerged(deps(), job({ shadow: true }));
    expect(r.outcome).toBe('tried');
    expect(saved).toEqual([]);
    expect(refs).toEqual([]);
    expect(run(r.runId)).toMatchObject({
      outcome: 'tried',
      shadow: true,
      wiki: {
        change: { page: '/Uploads', text: 'An upload is tried three times.' },
      },
    });
    // The page got a line at its end meanwhile: the change is made on the page as it is now.
    pages.set('/Uploads', { content: `${UPLOADS}\nMore.\n`, saves: 2 });
    expect(
      await postMergedTry(deps(), {
        project: 'c1',
        place: 'Shellie',
        runId: r.runId as string,
        bot: keeper,
      }),
    ).toEqual({ ok: true });
    expect(saved).toEqual([
      expect.objectContaining({
        content: '# Uploads\n\nAn upload is tried three times.\n\nMore.\n',
        etag: '"2"',
      }),
    ]);
    expect(refs).toEqual([MARK]);
    expect(run(r.runId)).toMatchObject({ outcome: 'posted', posted: true });
  });

  it('a try that found nothing cannot be saved, nor one on a pull request another computer read', async () => {
    agent = report({ nothing: true });
    const none = await tryMerged(deps(), job());
    const post = (runId: string | null) =>
      postMergedTry(deps(), {
        project: 'c1',
        place: 'Shellie',
        runId: runId as string,
        bot: keeper,
      });
    expect(await post(none.runId)).toMatchObject({ ok: false });
    agent = report(THREE);
    const some = await tryMerged(deps(), job());
    refs.push(MARK);
    expect(await post(some.runId)).toEqual({
      ok: false,
      reason:
        'This pull request was read, or is being read, by another computer',
    });
    expect(saved).toEqual([]);
  });
});
