import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readyBot, type BotPage } from '../../../shared/bots';
import { prKey } from '../../../shared/botPr';
import type { BotPr } from '../../../shared/botTracker';
import { GitClient, GitError } from '../../services/GitClient';
import { fakeGithub } from '../../test-helpers/fakeGithub';
import {
  addOrigin,
  cleanupTempRepos,
  commitFile,
  git,
  makeRepo,
} from '../../test-helpers/gitRepo';
import { GitHubClient } from '../../trackers/github/GitHubClient';
import { githubWiki } from '../../trackers/github/wiki';
import { BotStore } from '../BotStore';
import { preparePr } from '../pr/prepare';
import { TrackerError } from '../../trackers/TrackerError';
import { lookMerged, mergedItem, tryMerged, type MergedDeps } from './merged';

/**
 * The Wiki keeper on a GitHub project: the real GitHub wiki part over local wiki repositories, and stand-ins for
 * the pull requests, the marks and the agent. Both repositories have a pull request 3.
 */
const keeper: BotPage = {
  ...readyBot('wiki-keeper')!,
  since: '2026-12-06T00:00:00.000Z',
  blocks: {
    ...readyBot('wiki-keeper')!.blocks!,
    reads: ['pull-requests', 'wiki'],
  },
};
const HOUR = 60 * 60_000;
const THREE = {
  page: '/Uploads',
  find: 'An upload is tried twice.',
  replace: 'An upload is tried three times.',
  why: 'The pull request made it three tries.',
};

let data: string;
let store: BotStore;
let clock: number;
/** The colleague's clones, by repository. */
let code: Record<string, string>;
/** A colleague's clone of each wiki and the remote it pushes to; a repository without one has no wiki remote. */
let wikis: Record<string, { clone: string; bare: string }>;
let hasWiki: Record<string, boolean>;
/** What else GitHub says of a repository, or that it fails. */
let about: Record<string, object>;
let answers: Record<string, number>;
/** The repositories GitHub was asked about. */
let asked: string[];
let prs: BotPr[];
let refs: string[];
let prompts: string[];
let cloned: string[];
/** What git says when it clones a repository's wiki, instead of cloning it. */
let gitSays: Record<string, string>;
let agent: (work: string, out: string) => void;
let deps: MergedDeps;

const codeRepo = (name: string) => {
  const repo = makeRepo(name);
  commitFile(repo, 'upload.ts', 'export const tries = 2;\n');
  addOrigin(repo);
  git(repo, 'checkout', '-q', '-b', 'feature');
  commitFile(repo, 'upload.ts', 'export const tries = 3;\n');
  git(repo, 'checkout', '-q', 'main');
  git(repo, 'merge', '-q', '--no-ff', '-m', 'Merged #3', 'feature');
  git(repo, 'push', '-q', 'origin', 'main');
  return repo;
};
const makeWiki = (name: string) => {
  const clone = makeRepo(`${name}-wiki`);
  commitFile(clone, 'Uploads.md', 'An upload is tried twice.\n');
  const bare = addOrigin(clone);
  git(bare, 'symbolic-ref', 'HEAD', 'refs/heads/main');
  wikis[name] = { clone, bare };
};
const pageOf = (repo: string, file = 'Uploads.md') =>
  git(wikis[repo].bare, 'show', `main:${file}`);
const pr = (repo: string, over: Partial<BotPr> = {}): BotPr => ({
  id: 3,
  repo,
  repoId: repo,
  keyRepo: repo,
  title: `Retry uploads in ${repo}`,
  description: '',
  author: 'bram',
  source: 'feature',
  target: 'main',
  isDraft: false,
  createdAt: '2026-12-15T10:00:00Z',
  head: null,
  closedAt: '2026-12-16T10:00:00Z',
  merged: { commit: git(code[repo], 'rev-parse', 'main').trim(), onto: null },
  url: `https://github.com/acme/${repo}/pull/3`,
  ...over,
});
const look = () =>
  lookMerged(deps, { place: 'acme', bot: keeper, skip: [] as string[] });
const job = (repo: string) => ({
  project: 'g1',
  place: 'acme',
  bot: keeper,
  itemId: prKey(3),
  repo,
  model: 'claude-code:haiku',
  signal: new AbortController().signal,
});
const found = (repo: string, id = 3) => ({
  itemId: prKey(id),
  takeOver: false,
  repo,
});

beforeEach(async () => {
  data = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-ghwiki-')),
  );
  store = new BotStore(data);
  await store.load();
  clock = Date.parse('2026-12-16T12:00:00Z');
  code = { api: codeRepo('api'), web: codeRepo('web') };
  wikis = {};
  makeWiki('api');
  hasWiki = { api: true, web: false };
  about = {};
  answers = {};
  asked = [];
  prs = [pr('web'), pr('api')];
  refs = [];
  prompts = [];
  cloned = [];
  gitSays = {};
  agent = (_work, out) =>
    fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(THREE));
  const real = new GitClient();
  const remoteUrl = (repo: string) =>
    wikis[repo]?.bare ?? path.join(data, `${repo}.wiki.git`);
  let n = 0;
  deps = {
    wikiPerRepo: { noPages: new Map() },
    tracker: {
      pulls: {
        closed: async () => prs,
        forBot: async (_p, id, repo) =>
          prs.find((p) => p.id === id && p.repo === repo) ?? null,
        workItems: async () => [],
      },
      items: {
        details: async () => {
          throw new Error('not asked');
        },
      },
      marks: {
        createRef: async (_p, repo, name) => {
          if (refs.includes(`${repo} ${name}`)) return false;
          refs.push(`${repo} ${name}`);
          return true;
        },
        deleteRef: async (_p, repo, name) => {
          refs = refs.filter((r) => r !== `${repo} ${name}`);
          return true;
        },
        refsUnder: async (_p, repo, prefix) =>
          refs
            .filter((r) => r.startsWith(`${repo} refs/${prefix}`))
            .map((r) => r.slice(`${repo} refs/`.length)),
      },
      wiki: githubWiki(
        new GitHubClient(
          async () => 't',
          fakeGithub({}, undefined, (_m, p) => {
            const repo = /^\/repos\/acme\/(\w+)$/.exec(p)?.[1];
            if (repo) asked.push(repo);
            return repo
              ? {
                  status: answers[repo] ?? 200,
                  body: { has_wiki: hasWiki[repo], ...about[repo] },
                }
              : undefined;
          }).fetch,
        ),
        { owner: 'acme', repos: async () => ['web', 'api'] },
        async () => 'ada',
        {
          git: {
            run: async (cwd, args, o) => {
              const at = args.indexOf('clone');
              if (at !== -1) {
                const repo = path.basename(args[args.length - 1]);
                cloned.push(repo);
                if (gitSays[repo]) throw new GitError(args, gitSays[repo], 128);
              }
              return real.run(cwd, args, o);
            },
          },
          dir: path.join(data, 'github-wikis'),
          token: async () => 't',
          remoteUrl,
          now: () => clock,
        },
      ),
    },
    store,
    clone: async (name) => code[name] ?? null,
    prepare: (o) =>
      preparePr(
        { git: real },
        { root: path.join(data, 'merged'), brainDir: null, ...o },
      ),
    call: async (o) => {
      prompts.push(o.prompt);
      agent(o.work, o.out);
      return { sessionId: 's1', others: [] };
    },
    usage: () => ({ tokens: 900, eur: 0.01 }),
    wait: async () => undefined,
    random: () => 0,
    now: () => clock,
    newId: () => `run-${(n += 1)}`,
    person: 'Ada',
  };
});
afterEach(() => {
  fs.rmSync(data, { recursive: true, force: true, maxRetries: 5 });
  cleanupTempRepos();
});

describe('the Wiki keeper on a GitHub project', () => {
  it('changes the wiki of the repository that has one, and notes the one that has none', async () => {
    expect(await look()).toEqual({
      found: [found('api')],
      notFor: 'Not for web: this repository has no wiki.',
    });
    const r = await mergedItem(deps, job('api'));
    expect(r.outcome).toBe('posted');
    expect(pageOf('api')).toBe('An upload is tried three times.\n');
    expect(store.run('g1', r.runId!)?.wiki).toMatchObject({
      pr: { id: 3, repo: 'api' },
      wiki: { id: 'api' },
      url: 'https://github.com/acme/api/wiki/Uploads',
    });
    expect(refs).toEqual(['api refs/shellie/bots/wiki-keeper/pr-3']);
    // The other is not claimed, and no agent starts on it.
    expect((await mergedItem(deps, job('web'))).outcome).toBe('lost-claim');
    expect(refs).toHaveLength(1);
    expect(prompts).toHaveLength(1);
  });

  it('each pull request 3 changes its own repository’s wiki', async () => {
    makeWiki('web');
    hasWiki.web = true;
    expect(await look()).toEqual({ found: [found('api'), found('web')] });
    expect((await mergedItem(deps, job('web'))).outcome).toBe('posted');
    expect(pageOf('web')).toContain('three times');
    expect(pageOf('api')).toContain('twice');
    expect((await mergedItem(deps, job('api'))).outcome).toBe('posted');
    expect(pageOf('api')).toContain('three times');
  });

  it('a wiki without pages is noted, not cloned again at every look, and read once it has one', async () => {
    hasWiki.web = true;
    const noted = {
      found: [found('api')],
      notFor: "Not for web: this repository's wiki has no pages yet.",
    };
    expect(await look()).toEqual(noted);
    clock += 5 * 60_000;
    expect(await look()).toEqual(noted);
    expect(cloned.filter((r) => r === 'web')).toHaveLength(1);
    expect((await mergedItem(deps, job('web'))).outcome).toBe('lost-claim');
    expect(refs).toEqual([]);
    expect(prompts).toEqual([]);
    makeWiki('web');
    clock += HOUR;
    expect(await look()).toEqual({ found: [found('api'), found('web')] });
  });

  it('a project where no repository has a wiki says so per repository', async () => {
    hasWiki.api = false;
    expect(await look()).toEqual({
      found: [],
      notFor:
        'Not for api: this repository has no wiki. Not for web: this repository has no wiki.',
    });
  });

  it('a wiki that cannot be reached leaves the other repositories their turn, and is asked again', async () => {
    makeWiki('web');
    hasWiki.web = true;
    gitSays.web = 'fatal: could not resolve host: github.com';
    expect(await look()).toEqual({
      found: [found('api')],
      notFor:
        'Not for web: could not reach GitHub. Check your connection and try again.',
    });
    gitSays = {};
    expect((await look()).found).toHaveLength(2);
  });

  it.each([
    [
      'archived',
      { archived: true, permissions: { push: true } },
      'this repository is archived, so its wiki cannot change.',
    ],
    [
      'not writable',
      { permissions: { push: false } },
      "your GitHub sign-in may not change this repository's wiki.",
    ],
  ])(
    'a repository that is %s is never claimed, run on or counted as a failure',
    async (_what, says, why) => {
      makeWiki('web');
      hasWiki.web = true;
      about.web = says;
      expect(await look()).toEqual({
        found: [found('api')],
        notFor: `Not for web: ${why}`,
      });
      // Also when it changed after the look: no failure, so nothing for the scheduler to count.
      expect(await mergedItem(deps, job('web'))).toEqual({
        outcome: 'lost-claim',
        runId: null,
      });
      expect((await tryMerged(deps, job('web'))).reason?.toLowerCase()).toBe(
        why.toLowerCase(),
      );
      expect(refs).toEqual([]);
      expect(prompts).toEqual([]);
      expect(cloned).not.toContain('web');
      expect(store.runs('g1')).toEqual([]);
      expect(store.setup('g1').failures).toBe(0);
    },
  );

  it('one repository GitHub fails on is left alone; a refused sign-in fails the look', async () => {
    makeWiki('web');
    hasWiki.web = true;
    answers.web = 500;
    const got = await look();
    expect(got.found).toEqual([found('api')]);
    expect(got.notFor).toMatch(/^Not for web: .+[^.]\.$/);
    answers.web = 401;
    await expect(look()).rejects.toThrow('GitHub rejected the token');
  });

  it.each([
    [
      "fatal: Authentication failed for 'https://github.com/acme/web.wiki.git/'",
      'GitHub rejected the token',
    ],
    ['The requested URL returned error: 429', 'request limit is reached'],
  ])(
    'a refused token or the request limit fails the look: %s',
    async (stderr, why) => {
      makeWiki('web');
      hasWiki.web = true;
      gitSays.web = stderr;
      await expect(look()).rejects.toThrow(why);
    },
  );

  it('reads all of a rebased pull request, and says when a part may be missing', async () => {
    const repo = code.api;
    const onto = git(repo, 'rev-parse', 'main').trim();
    commitFile(repo, 'first.ts', 'export const first = 1;\n');
    commitFile(repo, 'second.ts', 'export const second = 2;\n');
    const commit = git(repo, 'rev-parse', 'main').trim();
    let diff = '';
    agent = (work, out) => {
      diff = fs.readFileSync(path.join(work, 'change.diff'), 'utf8');
      fs.writeFileSync(path.join(out, 'report.json'), '{ "nothing": true }');
    };
    prs = [pr('api', { merged: { commit, onto } })];
    const whole = await mergedItem(deps, job('api'));
    expect(diff).toContain('first.ts');
    expect(diff).toContain('second.ts');
    expect(store.run('g1', whole.runId!)?.notes).toEqual([]);
    refs = [];
    prs = [pr('api', { merged: { commit, onto: null, unsure: true } })];
    const part = await mergedItem(deps, job('api'));
    expect(store.run('g1', part.runId!)?.notes).toEqual([
      'How this pull request was merged could not be told for certain: the bot may have read only a part of it',
    ]);
  });

  it('a look and a run ask GitHub only about the repositories they read', async () => {
    makeWiki('web');
    hasWiki.web = true;
    prs = [pr('web')];
    expect(await look()).toEqual({ found: [found('web')] });
    expect(asked).toEqual(['web']);
    asked = [];
    expect((await mergedItem(deps, job('web'))).outcome).toBe('posted');
    expect(asked).toEqual(['web']);
  });

  it('a busy repository without a wiki does not push the others out of the look', async () => {
    prs = [
      ...Array.from({ length: 60 }, (_, i) => pr('web', { id: 100 + i })),
      pr('api'),
    ];
    expect((await look()).found).toEqual([found('api')]);
  });

  it('a try on a repository without a usable wiki says why and runs nothing', async () => {
    expect(await tryMerged(deps, job('web'))).toEqual({
      outcome: 'failed',
      reason: 'This repository has no wiki.',
      runId: null,
    });
    hasWiki.web = true;
    expect((await tryMerged(deps, job('web'))).reason).toBe(
      "This repository's wiki has no pages yet.",
    );
    expect(prompts).toEqual([]);
  });

  it('a colleague’s edit to another line while the bot worked stays, beside the bot’s', async () => {
    const write = agent;
    agent = (work, out) => {
      const { clone } = wikis.api;
      commitFile(
        clone,
        'Uploads.md',
        'An upload is tried twice.\n\nFiles are kept a year.\n',
      );
      git(clone, 'push', '-q', 'origin', 'main');
      write(work, out);
    };
    expect((await mergedItem(deps, job('api'))).outcome).toBe('posted');
    expect(pageOf('api')).toBe(
      'An upload is tried three times.\n\nFiles are kept a year.\n',
    );
  });

  it('a save the wiki refuses is the pull request’s own failure, not a run every hour', async () => {
    deps.tracker.wiki.saveWikiPage = async () => {
      throw new TrackerError('http', 'The wiki could not be written.', 403);
    };
    expect(await mergedItem(deps, job('api'))).toMatchObject({
      outcome: 'failed',
      kind: 'item',
      reason: 'The wiki could not be written.',
    });
    expect(refs).toEqual(['api refs/shellie/bots/wiki-keeper/pr-3']);
    expect((await look()).found).toEqual([]);
  });

  it('another page pushed at the same moment does not lose the change', async () => {
    const save = deps.tracker.wiki.saveWikiPage;
    let saves = 0;
    deps.tracker.wiki.saveWikiPage = async (...a) => {
      saves += 1;
      // What the part answers when another computer's push was first.
      return saves === 1 ? { saved: false } : save(...a);
    };
    expect((await mergedItem(deps, job('api'))).outcome).toBe('posted');
    expect(pageOf('api')).toContain('three times');
    // It never gets in: given back for later, not the pull request's own failure.
    refs = [];
    agent = (_work, out) =>
      fs.writeFileSync(
        path.join(out, 'report.json'),
        JSON.stringify({ page: '/Uploads', append: 'More.', why: 'w' }),
      );
    deps.tracker.wiki.saveWikiPage = async () => ({ saved: false });
    expect(await mergedItem(deps, job('api'))).toMatchObject({
      outcome: 'failed',
      kind: 'setup',
    });
    expect(refs).toEqual([]);
  });
});
