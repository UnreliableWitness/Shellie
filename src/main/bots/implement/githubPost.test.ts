import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BotPage } from '../../../shared/bots';
import { fakeGithub, type FakeAnswer } from '../../test-helpers/fakeGithub';
import { NO_WIKI_CLONES } from '../../test-helpers/trackerParts';
import { GitHubClient } from '../../trackers/github/GitHubClient';
import { GitHubTracker } from '../../trackers/GitHubTracker';
import { BotStore } from '../BotStore';
import { STALE_CLAIM_MS } from '../run/itemLock';
import { postClearTry, tryClear, type ImplementDeps } from './clear';

/**
 * Posting the questions of a try on GitHub, over the real labels and comments of the tracker: GitHub refuses a claim
 * beside the one an earlier press left behind, which Azure DevOps replaces in the same write.
 */
const bot: BotPage = {
  id: 'implementer',
  name: 'Implementer',
  kind: 'implementer',
  since: '2026-12-01T00:00:00Z',
  job: 'Work as we do here.',
};
const READY = ['triaged', 'size-s', 'risk-low'];
const LEFT_BEHIND = [
  ...READY,
  'implementer-checking',
  'implementer-checking-00c1a1',
];

let data: string;
let store: BotStore;
let time: number;
let issue: { labels: string[]; comments: string[]; updated: number };

const route = (
  method: string,
  full: string,
  body: unknown,
): FakeAnswer | undefined => {
  const p = full.split('?')[0];
  if (p === '/search/issues') return { body: { total_count: 0, items: [] } };
  if (p.startsWith('/repos/acme/web/labels'))
    return { status: method === 'POST' ? 201 : 204 };
  const m = /^\/repos\/acme\/web\/issues\/3(\/labels|\/comments)?$/.exec(p);
  if (!m) return undefined;
  if (m[1] === '/labels') {
    issue.labels = (body as { labels: string[] }).labels;
    issue.updated = time += 1000;
    return { body: [] };
  }
  if (m[1] === '/comments') {
    if (method === 'GET')
      return {
        body: issue.comments.map((text, n) => ({
          id: n + 1,
          user: { login: 'an' },
          created_at: '2026-12-22T09:00:00Z',
          body: text,
        })),
      };
    issue.comments.push((body as { body: string }).body);
    issue.updated = time += 1000;
    return { status: 201, body: { id: 1 } };
  }
  return {
    body: {
      number: 3,
      title: 'The total is wrong',
      body: '',
      html_url: 'https://github.com/acme/web/issues/3',
      repository_url: 'https://api.github.com/repos/acme/web',
      state: 'open',
      labels: issue.labels.map((name) => ({ name })),
      created_at: '2026-12-22T07:00:00Z',
      updated_at: new Date(issue.updated).toISOString(),
      closed_at: null,
    },
  };
};

/** This computer; `off`: it goes off right after the comment, so the tag write that follows never returns. */
function deps(token: string, off?: () => void): ImplementDeps {
  const real = new GitHubTracker(
    new GitHubClient(async () => 't', fakeGithub({}, undefined, route).fetch),
    {
      owner: 'acme',
      ownerKind: 'organization',
      board: null,
      repos: async () => ['web'],
    },
    NO_WIKI_CLONES,
  );
  const out = path.join(data, 'out');
  return {
    tracker: {
      repos: { isPublic: async () => false },
      items: {
        ...real.items,
        // Read through GraphQL, and no part of what is tested here.
        forStart: async () => ({
          type: 'Issue',
          state: 'Open',
          assignedTo: null,
        }),
        typeStates: async () => [],
        pullRequests: async () => [],
      },
      marks: {
        ...real.marks,
        // The wait before the read-back is real time.
        claimSettleMs: 0,
        updateItemTags: (
          ...a: Parameters<typeof real.marks.updateItemTags>
        ) => {
          if (!off || issue.comments.length === 0)
            return real.marks.updateItemTags(...a);
          off();
          return new Promise<never>(() => undefined);
        },
      },
    } as unknown as ImplementDeps['tracker'],
    store,
    me: 'an',
    github: true,
    brain: true,
    hasTask: () => false,
    workRepositories: async () => [
      { name: 'web', here: true, place: 'web', path: '/code' },
    ],
    prepare: async () => {
      fs.mkdirSync(out, { recursive: true });
      return {
        work: data,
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
      };
    },
    call: async (o) => {
      fs.writeFileSync(
        path.join(o.out, 'report.json'),
        JSON.stringify({
          verdict: 'unclear',
          questions: [{ question: 'Which list?', why: 'w', otherwise: 'o' }],
        }),
      );
      return { sessionId: 'ses-1', others: [] };
    },
    usage: () => ({ tokens: 10, eur: 0.01 }),
    workItemUrl: (id) => `https://github.com/acme/web/issues/${id}`,
    wait: async () => undefined,
    random: () => 0,
    now: () => time,
    newId: () => 'run-1',
    claimToken: () => token,
  };
}

beforeEach(async () => {
  time = Date.parse('2026-12-22T10:00:00Z');
  issue = { labels: READY, comments: [], updated: time };
  data = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-gh-post-')),
  );
  store = new BotStore(data);
  await store.load();
});
afterEach(() =>
  fs.rmSync(data, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 200,
  }),
);

describe('a post on GitHub that was cut short after the comment', () => {
  const o = { project: 'g1', place: 'acme', runId: 'run-1' };

  it('is finished by pressing Post again once its claim is stale, with one comment', async () => {
    const tried = await tryClear(deps('00c1a1'), {
      project: 'g1',
      place: 'acme',
      bot,
      itemId: 3,
      repo: 'web',
      model: 'opencode/glm-5.3',
      signal: new AbortController().signal,
      shadow: true,
    });
    expect(tried.outcome).toBe('tried');
    await new Promise<void>((off) => {
      void postClearTry(deps('00c1a1', off), o);
    });
    expect(issue.labels).toEqual(LEFT_BEHIND);
    expect(issue.comments).toHaveLength(1);

    // Not stale: it may be another computer that is at work.
    expect(await postClearTry(deps('beef00'), o)).toEqual({
      ok: false,
      reason: 'Another computer is checking the item now',
    });
    expect(issue.labels).toEqual(LEFT_BEHIND);

    time += STALE_CLAIM_MS + 1000;
    expect(await postClearTry(deps('beef00'), o)).toEqual({ ok: true });
    expect(issue.labels).toEqual([...READY, 'implementer-asked']);
    expect(issue.comments).toHaveLength(1);
    expect(store.run('g1', 'run-1')).toMatchObject({
      outcome: 'posted',
      implement: { asked: true },
    });
  });
});
