import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BOT_KINDS, type BotPage } from '../../shared/bots';
import { GitClient } from '../services/GitClient';
import { runWithInput } from '../services/prSummary';
import { fakeGithub, type FakeAnswer } from '../test-helpers/fakeGithub';
import { NO_WIKI_CLONES } from '../test-helpers/trackerParts';
import { fakeOpencode } from '../test-helpers/fakeOpencode';
import {
  addOrigin,
  cleanupTempRepos,
  commitFile,
  makeRepo,
} from '../test-helpers/gitRepo';
import { GitHubClient } from '../trackers/github/GitHubClient';
import { GitHubTracker } from '../trackers/GitHubTracker';
import { BotStore } from './BotStore';
import { botCall } from './opencodeBot';
import { prepareRun } from './prepare';
import { triageItem, type TriageDeps } from './triage';

/**
 * Triage on a GitHub project, end to end: the real GitHub tracker over a stand-in api.github.com that keeps its
 * issues, labels and comments, and a stand-in agent. Issue #3 is in two repositories; only the one asked is touched.
 */

const MODEL = 'opencode/glm-5.3';
const bot: BotPage = {
  id: 'triage',
  name: 'Triage',
  kind: 'triage',
  since: '2026-12-05',
  job: BOT_KINDS.triage.defaultJob,
};
const report = {
  size: 'l',
  risk: 'medium',
  summary: 'The upload reads the whole file into memory.',
  brain: [],
  code: [{ repo: 'api', file: 'upload.ts', lines: [1, 2], says: 'The read.' }],
  closeTo: [{ id: 412, why: 'Same upload.' }],
  missing: [],
};

type Issue = {
  repo: string;
  number: number;
  title: string;
  labels: string[];
  comments: string[];
  updated: number;
};

/** api.github.com for the owner `acme`, as far as Triage asks it. */
function github() {
  let clock = Date.parse('2026-12-16T08:00:00Z');
  const issues = new Map<string, Issue>();
  const repoLabels = new Map<string, Set<string>>();
  const writes: string[] = [];
  const add = (repo: string, number: number, title: string) =>
    issues.set(`${repo}#${number}`, {
      repo,
      number,
      title,
      labels: [],
      comments: [],
      updated: (clock += 1000),
    });
  const rest = (i: Issue) => ({
    number: i.number,
    title: i.title,
    body: '',
    html_url: `https://github.com/acme/${i.repo}/issues/${i.number}`,
    repository_url: `https://api.github.com/repos/acme/${i.repo}`,
    state: 'open',
    labels: i.labels.map((name) => ({ name })),
    created_at: '2026-12-16T07:00:00Z',
    updated_at: new Date(i.updated).toISOString(),
    closed_at: null,
  });
  const route = (
    method: string,
    full: string,
    body: unknown,
  ): FakeAnswer | undefined => {
    const p = full.split('?')[0];
    if (method === 'GET' && p === '/search/issues') {
      const all = [...issues.values()].sort((a, b) => b.updated - a.updated);
      return { body: { total_count: all.length, items: all.map(rest) } };
    }
    const label = /^\/repos\/acme\/([^/]+)\/labels(?:\/(.+))?$/.exec(p);
    if (label) {
      const set = repoLabels.get(label[1]) ?? new Set<string>();
      repoLabels.set(label[1], set);
      if (method === 'POST') {
        const name = String((body as { name: string }).name);
        set.add(name);
        return { status: 201, body: { name } };
      }
      if (method === 'DELETE' && label[2]) {
        set.delete(decodeURIComponent(label[2]));
        writes.push(`${label[1]}: label ${decodeURIComponent(label[2])} gone`);
        return { status: 204 };
      }
    }
    const m =
      /^\/repos\/acme\/([^/]+)\/issues\/(\d+)(\/labels|\/comments)?$/.exec(p);
    if (!m) return undefined;
    const i = issues.get(`${m[1]}#${m[2]}`);
    if (!i) return { status: 404, body: { message: 'Not Found' } };
    const at = `${i.repo}#${i.number}`;
    if (!m[3] && method === 'GET') return { body: rest(i) };
    if (m[3] === '/labels' && method === 'PUT') {
      i.labels = (body as { labels: string[] }).labels;
      i.updated = clock += 1000;
      writes.push(`${at}: labels ${i.labels.join(', ')}`);
      return { body: i.labels.map((name) => ({ name })) };
    }
    if (m[3] === '/comments' && method === 'GET')
      return {
        body: i.comments.map((text, n) => ({
          id: n + 1,
          user: { login: 'dries' },
          created_at: '2026-12-16T09:00:00Z',
          body: text,
        })),
      };
    if (m[3] === '/comments' && method === 'POST') {
      i.comments.push(String((body as { body: string }).body));
      i.updated = clock += 1000;
      writes.push(`${at}: comment`);
      return { status: 201, body: { id: i.comments.length } };
    }
    return undefined;
  };
  const gh = fakeGithub({}, undefined, route);
  const tracker = new GitHubTracker(
    new GitHubClient(async () => 't', gh.fetch),
    {
      owner: 'acme',
      ownerKind: 'organization',
      board: null,
      repos: async () => ['web', 'api'],
    },
    NO_WIKI_CLONES,
  );
  return { tracker, issues, add, writes, repoLabels };
}

let data: string;
let repo: string;
let brain: string;
let store: BotStore;
let fake: ReturnType<typeof fakeOpencode> | null = null;

beforeEach(async () => {
  repo = makeRepo('api');
  commitFile(repo, 'upload.ts', 'one\ntwo\nthree\n');
  addOrigin(repo);
  brain = makeRepo('brain');
  data = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-gh-triage-')),
  );
  store = new BotStore(data);
  await store.load();
});
afterEach(() => {
  fake?.dispose();
  fake = null;
  cleanupTempRepos();
  fs.rmSync(data, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 200,
  });
});

describe('Triage on a GitHub project', () => {
  it('claims issue web#3 with labels, comments, and leaves the done labels; api#3 is not touched', async () => {
    const gh = github();
    gh.add('web', 3, 'Export fails for files over 2 GB');
    gh.add('api', 3, 'Rename the export setting');
    gh.add('web', 412, 'Show progress');
    fake = fakeOpencode([{ sessionId: 'ses_1', report }]);
    const git = new GitClient();
    let n = 0;
    const deps: TriageDeps = {
      tracker: gh.tracker,
      store,
      prepare: (o) =>
        prepareRun(
          { git, baseBranch: async () => 'main' },
          {
            root: path.join(data, 'bots', 'g1'),
            brainDir: brain,
            repos: [{ name: 'api', path: repo }],
            ...o,
          },
        ),
      call: (o) =>
        botCall(
          {
            platform: fake!.platform,
            run: runWithInput,
            sessionModels: () => [MODEL],
          },
          { project: 'g1', ...o },
        ),
      usage: () => ({ tokens: 1234, eur: 0.02 }),
      // As startBots makes it: the item's address in its repository.
      workItemUrl: (id, r) => gh.tracker.items.link({ place: r ?? 'acme', id }),
      // The claim's settle wait (3 s on GitHub) passes at once here.
      wait: async () => undefined,
      random: () => 0,
      now: () => Date.parse('2026-12-16T10:00:00Z') + (n += 1000),
      newId: () => `run-${(n += 1)}`,
      claimToken: () => '00c1a1',
    };
    const r = await triageItem(deps, {
      project: 'g1',
      place: 'acme',
      bot,
      itemId: 3,
      repo: 'web',
      model: MODEL,
      signal: new AbortController().signal,
    });
    expect(r.outcome).toBe('posted');
    expect(gh.writes).toEqual([
      'web#3: labels triaging, triaging-00c1a1',
      'web#3: comment',
      'web#3: labels triaged, size-l, risk-medium',
      // The claim's own mark leaves the repository with the claim.
      'web: label triaging-00c1a1 gone',
    ]);
    const web = gh.issues.get('web#3')!;
    expect(web.labels).toEqual(['triaged', 'size-l', 'risk-medium']);
    expect(web.comments).toHaveLength(1);
    expect(web.comments[0]).toContain(
      '**Close to:** [#412](https://github.com/acme/web/issues/412): Same upload.',
    );
    expect(gh.issues.get('api#3')).toMatchObject({
      labels: [],
      comments: [],
    });
    expect(store.run('g1', r.runId!)).toMatchObject({
      outcome: 'posted',
      itemId: 3,
      repo: 'web',
      itemTitle: 'Export fails for files over 2 GB',
    });
  });
});
