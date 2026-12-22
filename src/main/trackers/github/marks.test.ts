import { describe, expect, it } from 'vitest';
import { customTags } from '../../../shared/botTags';
import { fakeGithub, type FakeAnswer } from '../../test-helpers/fakeGithub';
import { GitHubClient } from './GitHubClient';
import { githubMarks } from './marks';

const UPDATED = '2026-12-17T09:00:00Z';

const ghIssue = (
  repo: string,
  number: number,
  over: Record<string, unknown> = {},
) => ({
  number,
  title: `Issue ${number}`,
  html_url: `https://github.com/acme/${repo}/issues/${number}`,
  repository_url: `https://api.github.com/repos/acme/${repo}`,
  state: 'open',
  labels: [],
  created_at: '2026-12-16T08:00:00Z',
  updated_at: UPDATED,
  closed_at: null,
  ...over,
});

function make(
  rest: Record<string, FakeAnswer>,
  repos: string[] = ['web', 'api'],
  route?: Parameters<typeof fakeGithub>[2],
) {
  const gh = fakeGithub(rest, undefined, route);
  const client = new GitHubClient(async () => 't', gh.fetch);
  const marks = githubMarks(client, {
    owner: 'acme',
    repos: async () => repos,
  });
  /** The searches asked, as their query and options. */
  const searches = () =>
    gh.calls
      .filter((c) => c.path.startsWith('/search/issues'))
      .map((c) => new URL(`https://x${c.path}`).searchParams)
      .map((p) => ({
        q: p.get('q'),
        sort: p.get('sort'),
        order: p.get('order'),
        page: p.get('page'),
      }));
  return { marks, calls: gh.calls, searches };
}

const found = (items: unknown[]): FakeAnswer => ({
  body: { total_count: items.length, items },
});

describe('githubMarks.updateItemTags', () => {
  it('creates the labels the issue lacks and replaces its labels', async () => {
    const { marks, calls } = make({
      'GET /repos/acme/web/issues/3': {
        body: ghIssue('web', 3, { labels: [{ name: 'keep' }] }),
      },
      'POST /repos/acme/web/labels': {
        status: 422,
        body: {
          message: 'Validation Failed',
          errors: [{ resource: 'Label', code: 'already_exists' }],
        },
      },
      'PUT /repos/acme/web/issues/3/labels': { body: [] },
    });
    await expect(
      marks.updateItemTags(
        3,
        Date.parse(UPDATED),
        ['keep', 'triaging', 'triaging-3fa9c1'],
        'web',
      ),
    ).resolves.toBe('ok');
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'GET /repos/acme/web/issues/3',
      'POST /repos/acme/web/labels',
      'POST /repos/acme/web/labels',
      'GET /repos/acme/web/issues/3',
      'PUT /repos/acme/web/issues/3/labels',
    ]);
  });

  it("does not put a claim beside another computer's live claim, and writes nothing", async () => {
    const { marks, calls } = make({
      'GET /repos/acme/web/issues/3': {
        body: ghIssue('web', 3, {
          labels: [{ name: 'triaging' }, { name: 'triaging-0a0b0c' }],
        }),
      },
    });
    await expect(
      marks.updateItemTags(
        3,
        Date.parse(UPDATED),
        ['triaging', 'triaging-3fa9c1'],
        'web',
      ),
    ).resolves.toBe('moved');
    expect(calls.map((c) => c.method)).toEqual(['GET']);
  });

  it('claims beside a lone mark with no claim tag: no claim is live', async () => {
    const { marks } = make({
      'GET /repos/acme/web/issues/3': {
        body: ghIssue('web', 3, { labels: [{ name: 'triaging-0a0b0c' }] }),
      },
      'POST /repos/acme/web/labels': { body: {} },
      'PUT /repos/acme/web/issues/3/labels': { body: [] },
      'DELETE /repos/acme/web/labels/triaging-0a0b0c': { status: 204 },
    });
    await expect(
      marks.updateItemTags(
        3,
        Date.parse(UPDATED),
        ['triaging', 'triaging-3fa9c1'],
        'web',
      ),
    ).resolves.toBe('ok');
  });

  it('is moved when the issue changed since the read, and writes nothing', async () => {
    const { marks, calls } = make({
      'GET /repos/acme/web/issues/3': {
        body: ghIssue('web', 3, { updated_at: '2026-12-17T09:00:05Z' }),
      },
    });
    await expect(
      marks.updateItemTags(3, Date.parse(UPDATED), ['triaging'], 'web'),
    ).resolves.toBe('moved');
    expect(calls.map((c) => c.method)).toEqual(['GET']);
  });

  it('is gone for a deleted, missing or moved issue, and without a repository', async () => {
    const { marks, calls } = make({
      'GET /repos/acme/web/issues/4': {
        status: 410,
        body: { message: 'This issue was deleted' },
      },
      'GET /repos/acme/web/issues/6': { body: ghIssue('other', 6) },
    });
    const rev = Date.parse(UPDATED);
    expect(await marks.updateItemTags(4, rev, [], 'web')).toBe('gone');
    expect(await marks.updateItemTags(5, rev, [], 'web')).toBe('gone');
    expect(await marks.updateItemTags(6, rev, [], 'web')).toBe('gone');
    expect(await marks.updateItemTags(3, rev, [], null)).toBe('gone');
    expect(calls.map((c) => c.method)).toEqual(['GET', 'GET', 'GET']);
  });

  it('writes #3 of each repository in its own repository', async () => {
    const { marks, calls } = make({
      'GET /repos/acme/web/issues/3': { body: ghIssue('web', 3) },
      'GET /repos/acme/api/issues/3': {
        body: ghIssue('api', 3, { labels: [{ name: 'triaged' }] }),
      },
      'POST /repos/acme/web/labels': { status: 201, body: {} },
      'PUT /repos/acme/web/issues/3/labels': { body: [] },
      'PUT /repos/acme/api/issues/3/labels': { body: [] },
    });
    const rev = Date.parse(UPDATED);
    expect(await marks.updateItemTags(3, rev, ['triaged'], 'web')).toBe('ok');
    expect(await marks.updateItemTags(3, rev, ['triaged'], 'api')).toBe('ok');
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'GET /repos/acme/web/issues/3',
      'POST /repos/acme/web/labels',
      'GET /repos/acme/web/issues/3',
      'PUT /repos/acme/web/issues/3/labels',
      'GET /repos/acme/api/issues/3',
      'PUT /repos/acme/api/issues/3/labels',
    ]);
  });

  it('tests the revision again after making labels, right before the write', async () => {
    let reads = 0;
    const gh = fakeGithub({ 'POST /repos/acme/web/labels': { status: 201 } });
    const client = new GitHubClient(async () => 't', (async (
      input: string,
      init?: RequestInit,
    ) => {
      const res = await gh.fetch(input, init);
      if (input.endsWith('/issues/3') && (init?.method ?? 'GET') === 'GET')
        return new Response(
          JSON.stringify(
            ghIssue('web', 3, {
              // Someone else wrote while the labels were made.
              updated_at: reads++ === 0 ? UPDATED : '2026-12-17T09:00:01Z',
            }),
          ),
        );
      return res;
    }) as unknown as typeof fetch);
    const marks = githubMarks(client, { owner: 'acme', repos: async () => [] });
    await expect(
      marks.updateItemTags(
        3,
        Date.parse(UPDATED),
        ['triaging', 'triaging-3fa9c1'],
        'web',
      ),
    ).resolves.toBe('moved');
    expect(gh.calls.map((c) => c.method)).toEqual([
      'GET',
      'POST',
      'POST',
      'GET',
    ]);
  });

  it('deletes a claim mark from the repository once it is off the issue, whatever the answer', async () => {
    const { marks, calls } = make({
      'GET /repos/acme/web/issues/3': {
        body: ghIssue('web', 3, {
          labels: [
            { name: 'keep' },
            { name: 'triaging' },
            { name: 'triaging-3fa9c1' },
            { name: 'brain-checking-0a0b0c' },
          ],
        }),
      },
      'PUT /repos/acme/web/issues/3/labels': { body: [] },
      'DELETE /repos/acme/web/labels/triaging-3fa9c1': { status: 404 },
      'DELETE /repos/acme/web/labels/brain-checking-0a0b0c': { status: 500 },
    });
    await expect(
      marks.updateItemTags(3, Date.parse(UPDATED), ['keep'], 'web'),
    ).resolves.toBe('ok');
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'GET /repos/acme/web/issues/3',
      'PUT /repos/acme/web/issues/3/labels',
      'DELETE /repos/acme/web/labels/triaging-3fa9c1',
      'DELETE /repos/acme/web/labels/brain-checking-0a0b0c',
    ]);
  });

  it('deletes a custom bot’s claim mark with its claim tag, never a person’s look-alike label', async () => {
    const { marks, calls } = make({
      'GET /repos/acme/web/issues/3': {
        body: ghIssue('web', 3, {
          labels: [
            { name: 'scope-guard-checking' },
            { name: 'scope-guard-checking-0a0b0c' },
            { name: 'double-checking-abcdef' },
          ],
        }),
      },
      'PUT /repos/acme/web/issues/3/labels': { body: [] },
      'DELETE /repos/acme/web/labels/scope-guard-checking-0a0b0c': {
        status: 204,
      },
    });
    await marks.updateItemTags(3, Date.parse(UPDATED), [], 'web');
    expect(
      calls.filter((c) => c.method === 'DELETE').map((c) => c.path),
    ).toEqual(['/repos/acme/web/labels/scope-guard-checking-0a0b0c']);
  });

  it('keeps a claim mark that stays on, and asks the lock to settle', async () => {
    const { marks, calls } = make({
      'GET /repos/acme/web/issues/3': {
        body: ghIssue('web', 3, {
          labels: [{ name: 'triaging' }, { name: 'triaging-3fa9c1' }],
        }),
      },
      'POST /repos/acme/web/labels': { status: 201 },
      'PUT /repos/acme/web/issues/3/labels': { body: [] },
    });
    await marks.updateItemTags(
      3,
      Date.parse(UPDATED),
      ['triaging', 'triaging-3fa9c1', 'triaged'],
      'web',
    );
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    expect(marks.claimSettleMs).toBe(3000);
  });

  it('throws a refused write, so the claim is not taken for won', async () => {
    const { marks } = make({
      'GET /repos/acme/web/issues/3': {
        body: ghIssue('web', 3, { labels: [{ name: 'triaging' }] }),
      },
      'PUT /repos/acme/web/issues/3/labels': {
        status: 403,
        body: { message: 'Resource not accessible by personal access token' },
      },
    });
    await expect(
      marks.updateItemTags(3, Date.parse(UPDATED), ['triaging'], 'web'),
    ).rejects.toThrow('Resource not accessible');
  });
});

describe('githubMarks.botCandidates', () => {
  it('searches new open issues without the three tags across the repositories, oldest first', async () => {
    const { marks, searches } = make({
      'GET /search/issues': found([
        ghIssue('web', 3),
        ghIssue('api', 3),
        // A tag landed after the search.
        ghIssue('web', 4, { labels: [{ name: 'Triaged' }] }),
      ]),
    });
    const items = await marks.botCandidates(
      'Shellie',
      '2026-12-01T00:00:00.000Z',
    );
    expect(items.map((i) => [i.repo, i.id])).toEqual([
      ['web', 3],
      ['api', 3],
    ]);
    expect(searches()).toEqual([
      {
        q: 'is:issue is:open created:>=2026-12-01T00:00:00Z -label:triaged -label:triaging -label:triage-failed repo:acme/web repo:acme/api',
        sort: 'created',
        order: 'asc',
        page: '1',
      },
    ]);
    expect(items[0]).toMatchObject({
      rev: Date.parse(UPDATED),
      project: 'web',
      type: 'Issue',
      state: 'Open',
      changedBy: null,
      closedDate: null,
    });
  });

  it('leaves out the skipped keys of one repository only', async () => {
    const { marks } = make({
      'GET /search/issues': found([ghIssue('web', 3), ghIssue('api', 3)]),
    });
    const items = await marks.botCandidates('Shellie', '2026-12-01T00:00:00Z', [
      'web#3',
    ]);
    expect(items.map((i) => [i.repo, i.id])).toEqual([['api', 3]]);
  });

  it('uses a custom bot’s tags', async () => {
    const { marks, searches } = make({ 'GET /search/issues': found([]) });
    await marks.botCandidates(
      'Shellie',
      '2026-12-01T00:00:00Z',
      [],
      customTags('scope-guard'),
    );
    expect(searches()[0].q).toContain(
      '-label:scope-guard-checked -label:scope-guard-checking -label:scope-guard-check-failed',
    );
  });

  it('pages on when skipped issues fill a page, and stops at twenty', async () => {
    const page = (from: number) =>
      Array.from({ length: 100 }, (_, i) => ghIssue('web', from + i));
    const { marks, searches } = make(
      {
        'GET /search/issues?q=is%3Aissue%20is%3Aopen%20created%3A%3E%3D2026-12-01T00%3A00%3A00Z%20-label%3Atriaged%20-label%3Atriaging%20-label%3Atriage-failed%20repo%3Aacme%2Fweb&sort=created&order=asc&per_page=100&page=1':
          found(page(1)),
        'GET /search/issues?q=is%3Aissue%20is%3Aopen%20created%3A%3E%3D2026-12-01T00%3A00%3A00Z%20-label%3Atriaged%20-label%3Atriaging%20-label%3Atriage-failed%20repo%3Aacme%2Fweb&sort=created&order=asc&per_page=100&page=2':
          found(page(101)),
      },
      ['web'],
    );
    const skip = Array.from({ length: 95 }, (_, i) => `web#${i + 1}`);
    const items = await marks.botCandidates(
      'Shellie',
      '2026-12-01T00:00:00Z',
      skip,
    );
    expect(items.map((i) => i.id)).toEqual(
      Array.from({ length: 20 }, (_, i) => 96 + i),
    );
    expect(searches().map((s) => s.page)).toEqual(['1', '2']);
  });

  it('asks in groups of ten repositories and merges them oldest first', async () => {
    const repos = Array.from({ length: 12 }, (_, i) => `r${i}`);
    const gh = fakeGithub({});
    const answers = [
      found([ghIssue('r0', 1, { created_at: '2026-12-16T10:00:00Z' })]),
      found([ghIssue('r11', 1, { created_at: '2026-12-16T09:00:00Z' })]),
    ];
    let n = 0;
    const client = new GitHubClient(async () => 't', (async (
      input: string,
      init?: RequestInit,
    ) => {
      await gh.fetch(input, init);
      return new Response(JSON.stringify(answers[n++].body));
    }) as unknown as typeof fetch);
    const marks = githubMarks(client, {
      owner: 'acme',
      repos: async () => repos,
    });
    const items = await marks.botCandidates('S', '2026-12-01T00:00:00Z');
    expect(items.map((i) => i.repo)).toEqual(['r11', 'r0']);
    const qs = gh.calls.map(
      (c) => new URL(`https://x${c.path}`).searchParams.get('q') ?? '',
    );
    expect(qs[0]).toContain('repo:acme/r9');
    expect(qs[0]).not.toContain('repo:acme/r10');
    expect(qs[1]).toContain('repo:acme/r10 repo:acme/r11');
  });

  it('asks nothing without repositories, and refuses a time that is not one', async () => {
    const { marks, calls } = make({}, []);
    expect(await marks.botCandidates('S', '2026-12-01T00:00:00Z')).toEqual([]);
    expect(calls).toEqual([]);
    await expect(
      make({}).marks.botCandidates('S', '2026-12-01 OR is:closed'),
    ).rejects.toThrow('Not a date');
  });
});

describe('githubMarks stale claims and the keeper', () => {
  it('finds open claimed issues untouched since the time, the longest untouched first', async () => {
    const { marks, searches } = make({
      'GET /search/issues': found([
        ghIssue('web', 3, {
          labels: [{ name: 'triaging' }],
          updated_at: '2026-12-17T08:00:00Z',
        }),
        // Touched after the time: the search and the read are two moments.
        ghIssue('api', 3, {
          labels: [{ name: 'triaging' }],
          updated_at: '2026-12-17T09:40:00Z',
        }),
        ghIssue('api', 4, { updated_at: '2026-12-17T08:00:00Z' }),
      ]),
    });
    const items = await marks.staleBotClaims(
      'S',
      '2026-12-01T00:00:00Z',
      '2026-12-17T09:30:00Z',
    );
    expect(items.map((i) => [i.repo, i.id])).toEqual([['web', 3]]);
    expect(searches()[0]).toMatchObject({
      q: 'is:issue is:open created:>=2026-12-01T00:00:00Z label:triaging updated:<2026-12-17T09:30:00Z repo:acme/web repo:acme/api',
      sort: 'updated',
      order: 'asc',
    });
  });

  it('gives the keeper issues closed as completed since the time, oldest closed first', async () => {
    const closed = (repo: string, n: number, at: string) =>
      ghIssue(repo, n, { state: 'closed', closed_at: at });
    const { marks, searches } = make({
      'GET /search/issues': found([
        closed('web', 3, '2026-12-10T00:00:00Z'),
        closed('api', 3, '2026-12-05T00:00:00Z'),
        closed('api', 4, '2026-12-07T00:00:00Z'),
      ]),
    });
    const items = await marks.keeperCandidates('S', '2026-12-01T00:00:00Z', [
      'api#4',
    ]);
    expect(items.map((i) => [i.repo, i.id, i.closedDate])).toEqual([
      ['api', 3, '2026-12-05T00:00:00Z'],
      ['web', 3, '2026-12-10T00:00:00Z'],
    ]);
    expect(items[0].state).toBe('Closed');
    expect(searches()[0].q).toBe(
      'is:issue is:closed reason:completed closed:>=2026-12-01T00:00:00Z -label:brain-checked -label:brain-checking -label:brain-check-failed repo:acme/web repo:acme/api',
    );
  });

  it('finds the keeper’s stale claims on closed issues', async () => {
    const { marks, searches } = make({
      'GET /search/issues': found([
        ghIssue('web', 3, {
          state: 'closed',
          closed_at: '2026-12-10T00:00:00Z',
          labels: [{ name: 'brain-checking' }],
          updated_at: '2026-12-17T08:00:00Z',
        }),
      ]),
    });
    const items = await marks.staleKeeperClaims(
      'S',
      '2026-12-01T00:00:00Z',
      '2026-12-17T09:30:00Z',
    );
    expect(items.map((i) => i.id)).toEqual([3]);
    expect(searches()[0]).toMatchObject({
      q: 'is:issue is:closed closed:>=2026-12-01T00:00:00Z label:brain-checking updated:<2026-12-17T09:30:00Z repo:acme/web repo:acme/api',
      sort: 'updated',
      order: 'asc',
    });
  });
});

describe('githubMarks search limits', () => {
  it('quotes a label with a colon and refuses one with a quote', async () => {
    const { marks, searches } = make({ 'GET /search/issues': found([]) });
    await marks.markedItems('S', ['type:bug'], '2026-12-10T00:00:00Z');
    expect(searches()[0].q).toContain('label:"type:bug"');
    await expect(
      marks.markedItems('S', ['say "hi"'], '2026-12-10T00:00:00Z'),
    ).rejects.toThrow('cannot be searched');
  });

  it('reads at most three pages for the keeper in one look', async () => {
    const full = found(
      Array.from({ length: 100 }, (_, i) =>
        ghIssue('web', i + 1, {
          state: 'closed',
          closed_at: '2026-12-10T00:00:00Z',
        }),
      ),
    );
    const { marks, searches } = make({ 'GET /search/issues': full }, ['web']);
    await marks.keeperCandidates('S', '2026-12-01T00:00:00Z');
    expect(searches().map((s) => s.page)).toEqual(['1', '2', '3']);
  });
});

describe('githubMarks.markedItems', () => {
  it('finds issues carrying any of the tags changed since the time, newest first', async () => {
    const { marks, searches } = make({
      'GET /search/issues': found([
        ghIssue('web', 3, { labels: [{ name: 'triaged' }] }),
      ]),
    });
    const items = await marks.markedItems(
      'S',
      ['triaged', 'brain-checked', 'needs review'],
      '2026-12-10T00:00:00Z',
    );
    expect(items.map((i) => i.tags)).toEqual([['triaged']]);
    expect(searches()[0]).toMatchObject({
      q: 'is:issue updated:>=2026-12-10T00:00:00Z label:triaged,brain-checked,"needs review" repo:acme/web repo:acme/api',
      sort: 'updated',
      order: 'desc',
    });
  });

  it('asks nothing without tags', async () => {
    const { marks, calls } = make({});
    expect(await marks.markedItems('S', [], '2026-12-10T00:00:00Z')).toEqual(
      [],
    );
    expect(calls).toEqual([]);
  });
});

describe('githubMarks ref marks', () => {
  /** A repository's refs and tags as GitHub keeps them, shared by every computer that asks. */
  function repository() {
    const refs = new Map<string, { sha: string; type: string }>();
    const tags = new Map<string, { commit: string; tagger: string }>();
    let made = 0;
    const route = (
      method: string,
      path: string,
      body: unknown,
    ): FakeAnswer | undefined => {
      const b = body as Record<string, unknown>;
      const p = path.split('?')[0];
      if (method === 'POST' && p === '/repos/acme/web/git/tags') {
        const sha = `tag${++made}`;
        tags.set(sha, {
          commit: String(b.object),
          tagger: (b.tagger as { name: string }).name,
        });
        return { status: 201, body: { sha } };
      }
      if (method === 'POST' && p === '/repos/acme/web/git/refs') {
        const ref = String(b.ref);
        if (refs.has(ref))
          return {
            status: 422,
            body: { message: 'Reference already exists' },
          };
        refs.set(ref, { sha: String(b.sha), type: 'tag' });
        return { status: 201, body: { ref } };
      }
      const matching = /^\/repos\/acme\/web\/git\/matching-refs\/(.+)$/.exec(p);
      if (method === 'GET' && matching)
        return {
          body: [...refs]
            .filter(([r]) => r.startsWith(`refs/${matching[1]}`))
            .map(([ref, o]) => ({ ref, object: o })),
        };
      const tag = /^\/repos\/acme\/web\/git\/tags\/(.+)$/.exec(p);
      if (method === 'GET' && tag) {
        const t = tags.get(tag[1]);
        return t
          ? {
              body: {
                object: { sha: t.commit, type: 'commit' },
                tagger: { name: t.tagger, date: '2026-12-17T09:00:00Z' },
              },
            }
          : { status: 404, body: { message: 'Not Found' } };
      }
      const one = /^\/repos\/acme\/web\/git\/refs?\/(.+)$/.exec(p);
      if (one && (method === 'GET' || method === 'DELETE')) {
        const ref = `refs/${one[1]}`;
        const o = refs.get(ref);
        if (!o) return { status: 404, body: { message: 'Not Found' } };
        if (method === 'DELETE') {
          refs.delete(ref);
          return { status: 204 };
        }
        return { body: { ref, object: o } };
      }
      return undefined;
    };
    const computer = (login: string) => {
      const gh = fakeGithub({}, undefined, route);
      const client = new GitHubClient(async () => 't', gh.fetch);
      return {
        marks: githubMarks(
          client,
          { owner: 'acme', repos: async () => ['web'] },
          async () => login,
        ),
        calls: gh.calls,
      };
    };
    return { refs, tags, route, computer };
  }

  const MARK = 'refs/shellie/bots/ci-fixer/build-1003';

  it('makes a mark once at a tag naming who made it: of two computers at once, one makes it', async () => {
    const repo = repository();
    const a = repo.computer('ann');
    const b = repo.computer('bo');
    const got = await Promise.all([
      a.marks.createRef('S', 'web', MARK, 'c0ffee'),
      b.marks.createRef('S', 'web', MARK, 'c0ffee'),
    ]);
    expect(got.filter(Boolean)).toHaveLength(1);
    const winner = got[0] ? 'ann' : 'bo';
    expect(await a.marks.refsWithCreator('S', 'web', 'shellie/bots/')).toEqual([
      { name: 'shellie/bots/ci-fixer/build-1003', creator: winner },
    ]);
    // The tag points at the build's commit.
    const tagSha = repo.refs.get(MARK)?.sha ?? '';
    expect(repo.tags.get(tagSha)?.commit).toBe('c0ffee');
    expect(await a.marks.createRef('S', 'web', MARK, 'c0ffee')).toBe(false);
  });

  it('lists the refs under a prefix without refs/, the prefix with or without it', async () => {
    const repo = repository();
    const { marks, calls } = repo.computer('ann');
    await marks.createRef('S', 'web', MARK, 'c0ffee');
    await marks.createRef(
      'S',
      'web',
      'refs/shellie/bots/ci-fixer/build-10031',
      'c0ffee',
    );
    await marks.createRef(
      'S',
      'web',
      'refs/shellie/bots/wiki-keeper/pr-8',
      'beef',
    );
    expect(
      await marks.refsUnder('S', 'web', 'shellie/bots/ci-fixer/build-'),
    ).toEqual([
      'shellie/bots/ci-fixer/build-1003',
      'shellie/bots/ci-fixer/build-10031',
    ]);
    expect(calls.at(-1)?.path).toBe(
      '/repos/acme/web/git/matching-refs/shellie/bots/ci-fixer/build-?per_page=100',
    );
    expect(
      await marks.refsUnder('S', 'web', 'refs/shellie/bots/wiki-keeper/'),
    ).toEqual(['shellie/bots/wiki-keeper/pr-8']);
  });

  it('reads the tagger only of the refs a pick keeps', async () => {
    const repo = repository();
    const { marks, calls } = repo.computer('ann');
    await marks.createRef('S', 'web', MARK, 'c0ffee');
    await marks.createRef(
      'S',
      'web',
      'refs/shellie/bots/pr-reviewer/pr-web-3-abc',
      'beef',
    );
    const before = calls.length;
    expect(
      await marks.refsWithCreator('S', 'web', 'shellie/bots/', (names) =>
        names.filter((n) => n.includes('/build-')),
      ),
    ).toEqual([{ name: 'shellie/bots/ci-fixer/build-1003', creator: 'ann' }]);
    // The list, and one tag.
    expect(calls.slice(before).map((c) => c.path.split('?')[0])).toEqual([
      '/repos/acme/web/git/matching-refs/shellie/bots/',
      expect.stringMatching(/^\/repos\/acme\/web\/git\/tags\//),
    ]);
  });

  it('deletes a mark only while its tag is on the commit it was made for', async () => {
    const repo = repository();
    const { marks } = repo.computer('ann');
    await marks.createRef('S', 'web', MARK, 'c0ffee');
    // Another build's mark that starts the same is not this one.
    await marks.createRef(
      'S',
      'web',
      'refs/shellie/bots/ci-fixer/build-10031',
      'beef',
    );
    expect(await marks.deleteRef('S', 'web', MARK, 'beef')).toBe(false);
    expect(repo.refs.has(MARK)).toBe(true);
    expect(await marks.deleteRef('S', 'web', MARK, 'c0ffee')).toBe(true);
    expect(repo.refs.has(MARK)).toBe(false);
    expect(repo.refs.has('refs/shellie/bots/ci-fixer/build-10031')).toBe(true);
    expect(await marks.deleteRef('S', 'web', MARK, 'c0ffee')).toBe(false);
  });

  it('a ref at a bare commit names nobody, and is deleted when it is that commit', async () => {
    const repo = repository();
    repo.refs.set(MARK, { sha: 'c0ffee', type: 'commit' });
    const { marks } = repo.computer('ann');
    expect(await marks.refsWithCreator('S', 'web', 'shellie/bots/')).toEqual([
      { name: 'shellie/bots/ci-fixer/build-1003', creator: null },
    ]);
    expect(await marks.deleteRef('S', 'web', MARK, 'c0ffee')).toBe(true);
  });

  it('names the signed-in login when no one is given', async () => {
    const repo = repository();
    const gh = fakeGithub(
      { 'GET /user': { body: { login: 'dries' } } },
      undefined,
      repo.route,
    );
    const marks = githubMarks(new GitHubClient(async () => 't', gh.fetch), {
      owner: 'acme',
      repos: async () => ['web'],
    });
    expect(await marks.createRef('S', 'web', MARK, 'c0ffee')).toBe(true);
    expect([...repo.tags.values()]).toEqual([
      { commit: 'c0ffee', tagger: 'dries' },
    ]);
  });
});

describe('githubMarks.taggedItems', () => {
  const LOOK = {
    all: ['triaged', 'size s'],
    none: ['implementer-checked', 'implementer-asked'],
    createdSince: '2026-12-05T09:00:00.000Z',
  };
  const tagged = (number: number, ...labels: string[]) =>
    ghIssue('web', number, { labels: labels.map((name) => ({ name })) });

  it('searches open issues with every label and without the others, oldest first', async () => {
    const { marks, searches } = make({
      'GET /search/issues': found([tagged(3, 'Triaged', 'size s')]),
    });
    expect(await marks.taggedItems('S', LOOK)).toEqual([
      expect.objectContaining({
        id: 3,
        repo: 'web',
        tags: ['Triaged', 'size s'],
      }),
    ]);
    expect(searches()).toEqual([
      {
        q: 'is:issue is:open created:>=2026-12-05T09:00:00Z label:triaged label:"size s" -label:implementer-checked -label:implementer-asked repo:acme/web repo:acme/api',
        sort: 'created',
        order: 'asc',
        page: '1',
      },
    ]);
  });

  it('drops an issue whose labels changed since the search', async () => {
    const { marks } = make({
      'GET /search/issues': found([
        tagged(1, 'triaged', 'size s'),
        tagged(2, 'triaged', 'size s', 'implementer-asked'),
        tagged(3, 'triaged'),
      ]),
    });
    expect((await marks.taggedItems('S', LOOK)).map((i) => i.id)).toEqual([1]);
  });

  it('matches whole labels only', async () => {
    const { marks } = make({
      'GET /search/issues': found([
        tagged(1, 'triaged', 'size s', 'x-implementer-checked'),
        tagged(2, 'not-triaged', 'size s'),
      ]),
    });
    expect((await marks.taggedItems('S', LOOK)).map((i) => i.id)).toEqual([1]);
  });

  it('skips by key, so #3 of one repository does not hide #3 of another, and reads on for the rest', async () => {
    const page = (from: number) =>
      Array.from({ length: 100 }, (_, i) =>
        tagged(from + i, 'triaged', 'size s'),
      );
    const skip = page(1).map((i) => `web#${i.number}`);
    const second = found([
      tagged(101, 'triaged', 'size s'),
      ghIssue('api', 3, { labels: [{ name: 'triaged' }, { name: 'size s' }] }),
    ]);
    const { marks, searches } = make({}, undefined, (_method, path) =>
      path.endsWith('&page=1') ? found(page(1)) : second,
    );
    const items = await marks.taggedItems('S', LOOK, skip);
    expect(items.map((i) => `${i.repo}#${i.id}`).sort()).toEqual([
      'api#3',
      'web#101',
    ]);
    expect(searches().map((s) => s.page)).toEqual(['1', '2']);
  });

  it('gives at most 100', async () => {
    const { marks, searches } = make(
      {
        'GET /search/issues': found(
          Array.from({ length: 100 }, (_, i) =>
            tagged(i + 1, 'triaged', 'size s'),
          ),
        ),
      },
      ['web'],
    );
    expect(await marks.taggedItems('S', LOOK)).toHaveLength(100);
    expect(searches()).toHaveLength(1);
  });

  it('refuses a label that cannot be searched', async () => {
    const { marks, calls } = make({});
    await expect(
      marks.taggedItems('S', { ...LOOK, none: ['a"b'] }),
    ).rejects.toThrow('A label with a quote');
    expect(calls).toEqual([]);
  });
});
