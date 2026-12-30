import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { customTags } from '../../shared/botTags';
import { startAdoServer, type AdoServer } from '../test-helpers/adoServer';
import { AdoClient, BUILD_READ_DENIED, WRITE_DENIED } from './AdoClient';
import {
  buildBotLookWiql,
  buildKeeperLookWiql,
  buildStaleClaimWiql,
  buildStaleKeeperClaimWiql,
} from '../trackers/azure/wiql';

let server: AdoServer;
let client: AdoClient;
beforeEach(async () => {
  server = await startAdoServer();
  client = new AdoClient(
    `${server.url}/unreliablewitness`,
    async () => 'secret-pat',
  );
});
afterEach(() => server.close());

const ORG = '/unreliablewitness';
const ITEM = `${ORG}/_apis/wit/workitems/7`;
const BATCH = `${ORG}/_apis/wit/workitems?ids=`;
const WIQL = `${ORG}/Shellie/_apis/wit/wiql`;
const SINCE = '2026-12-05T09:00:00Z';
/** What Azure DevOps answered a patch whose revision test failed, 2026-12-05. */
const MOVED = {
  status: 412,
  body: {
    message:
      'VS403351: Test Operation for path /rev failed, value 2 was not equal to test value 1.',
    typeKey: 'TestPatchOperationFailedException',
  },
};

const raw = (id: number, fields: Record<string, unknown> = {}, rev = 12) => ({
  id,
  rev,
  fields: {
    'System.TeamProject': 'Shellie',
    'System.WorkItemType': 'Issue',
    'System.Title': `Item ${id}`,
    'System.State': 'To Do',
    'System.CreatedDate': '2026-12-05T08:00:00Z',
    'System.ChangedDate': '2026-12-05T09:00:00Z',
    'System.ChangedBy': { displayName: 'Anna' },
    ...fields,
  },
});
const ids = (...n: number[]) => ({
  body: { workItems: n.map((id) => ({ id })) },
});
const patches = () => server.requests.filter((r) => r.method === 'PATCH');

describe('tags on listed work items', () => {
  it('carries the tags of each item', async () => {
    server.route('GET', BATCH, {
      body: {
        value: [raw(7, { 'System.Tags': 'triaged; size-m' }), raw(8)],
      },
    });
    const items = await client.workItems('Shellie', [7, 8]);
    expect(items.map((i) => i.tags)).toEqual([['triaged', 'size-m'], []]);
    expect(server.requests.at(-1)!.path).toContain('System.Tags');
  });
});

describe('bot reads and writes', () => {
  it('reads an item for a bot', async () => {
    server.route('GET', ITEM, {
      body: raw(7, { 'System.Title': 'T', 'System.Tags': 'a; Triaging' }),
    });
    expect(await client.workItemForBot('Shellie', 7)).toEqual({
      id: 7,
      rev: 12,
      project: 'Shellie',
      repo: null,
      type: 'Issue',
      title: 'T',
      state: 'To Do',
      tags: ['a', 'Triaging'],
      createdDate: '2026-12-05T08:00:00Z',
      changedDate: '2026-12-05T09:00:00Z',
      changedBy: 'Anna',
      closedDate: null,
    });
  });
  it('an item that is gone reads as null', async () => {
    server.route('GET', ITEM, { status: 404, body: {} });
    expect(await client.workItemForBot('Shellie', 7)).toBeNull();
  });
  it('an item that moved to another project reads as null', async () => {
    server.route('GET', ITEM, {
      body: raw(7, { 'System.TeamProject': 'Other' }),
    });
    expect(await client.workItemForBot('Shellie', 7)).toBeNull();
  });
  it('knows its project whatever the case it was typed in', async () => {
    server.route('GET', ITEM, { body: raw(7) });
    expect((await client.workItemForBot('shellie', 7))?.project).toBe(
      'Shellie',
    );
  });
  it('a 412 that is not the revision test is an error', async () => {
    server.route('PATCH', ITEM, {
      status: 412,
      body: { message: 'Precondition failed for another reason.' },
    });
    await expect(
      client.updateWorkItemTags(7, 1, ['triaging']),
    ).rejects.toMatchObject({ kind: 'http', status: 412 });
  });
  it('an item without a revision reads as null', async () => {
    server.route('GET', ITEM, { body: { id: 7, fields: {} } });
    expect(await client.workItemForBot('Shellie', 7)).toBeNull();
  });
  it('writes tags behind a revision test', async () => {
    server.route('PATCH', ITEM, { body: raw(7) });
    expect(await client.updateWorkItemTags(7, 12, ['a', 'triaging'])).toBe(
      'ok',
    );
    const req = patches().at(-1)!;
    expect(req.path).toBe(`${ITEM}?api-version=7.1`);
    expect(JSON.parse(req.body)).toEqual([
      { op: 'test', path: '/rev', value: 12 },
      { op: 'replace', path: '/fields/System.Tags', value: 'a; triaging' },
    ]);
  });
  it('clearing every tag replaces them: Azure DevOps ignores an add of nothing', async () => {
    server.route('PATCH', ITEM, { body: raw(7) });
    await client.updateWorkItemTags(7, 12, []);
    expect(JSON.parse(patches().at(-1)!.body)[1]).toEqual({
      op: 'replace',
      path: '/fields/System.Tags',
      value: '',
    });
  });
  it('another computer was first', async () => {
    server.route('PATCH', ITEM, MOVED);
    expect(await client.updateWorkItemTags(7, 1, ['triaging'])).toBe('moved');
  });
  it('the item is gone', async () => {
    server.route('PATCH', ITEM, { status: 404, body: {} });
    expect(await client.updateWorkItemTags(7, 1, ['triaging'])).toBe('gone');
  });
  it('a token that cannot write is not a lost claim', async () => {
    server.route('PATCH', ITEM, { status: 403, body: {} });
    await expect(
      client.updateWorkItemTags(7, 1, ['triaging']),
    ).rejects.toMatchObject({ kind: 'unauthorized', message: WRITE_DENIED });
  });
  it('another refusal is an error, not a lost claim', async () => {
    server.route('PATCH', ITEM, {
      status: 400,
      body: { message: 'TF401320: Rule Error for field Tags.' },
    });
    await expect(
      client.updateWorkItemTags(7, 1, ['triaging']),
    ).rejects.toMatchObject({ kind: 'http', status: 400 });
  });
  it('throttled twice is an error, not a lost claim', async () => {
    server.route('PATCH', ITEM, {
      status: 429,
      headers: { 'retry-after': '0' },
      body: {},
    });
    await expect(
      client.updateWorkItemTags(7, 1, ['triaging']),
    ).rejects.toMatchObject({ kind: 'http', status: 429 });
    expect(patches()).toHaveLength(2);
  });
});

describe('what a Triage bot looks at', () => {
  it('asks for new untouched items', () => {
    expect(buildBotLookWiql(SINCE)).toBe(
      "SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.State] NOT IN ('Closed', 'Removed', 'Done', 'Resolved') AND [System.CreatedDate] >= '2026-12-05T09:00:00.000Z' AND NOT [System.Tags] CONTAINS 'triaged' AND NOT [System.Tags] CONTAINS 'triaging' AND NOT [System.Tags] CONTAINS 'triage-failed' ORDER BY [System.CreatedDate] ASC",
    );
  });
  it('asks for claims', () => {
    expect(buildStaleClaimWiql(SINCE)).toBe(
      "SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.State] NOT IN ('Closed', 'Removed', 'Done', 'Resolved') AND [System.CreatedDate] >= '2026-12-05T09:00:00.000Z' AND [System.Tags] CONTAINS 'triaging' ORDER BY [System.ChangedDate] ASC",
    );
  });
  it('asks with the tags of the bot that looks', () => {
    const tags = customTags('scope-guard');
    expect(buildBotLookWiql(SINCE, [], tags)).toContain(
      "AND NOT [System.Tags] CONTAINS 'scope-guard-checked' AND NOT [System.Tags] CONTAINS 'scope-guard-checking' AND NOT [System.Tags] CONTAINS 'scope-guard-check-failed' ORDER BY",
    );
    expect(buildBotLookWiql(SINCE, [], tags)).not.toContain('triag');
    expect(buildStaleClaimWiql(SINCE, tags)).toContain(
      "[System.Tags] CONTAINS 'scope-guard-checking' ORDER BY",
    );
    expect(buildKeeperLookWiql(SINCE, [], tags)).toContain(
      "NOT [System.Tags] CONTAINS 'scope-guard-checked'",
    );
    expect(buildKeeperLookWiql(SINCE, [], tags)).not.toContain('brain-check');
    expect(buildStaleKeeperClaimWiql(SINCE, tags)).toContain(
      "[System.Tags] CONTAINS 'scope-guard-checking' ORDER BY",
    );
  });
  it('leaves out the items a computer is skipping', () => {
    expect(buildBotLookWiql(SINCE, [7, 9])).toContain(
      ' AND [System.Id] NOT IN (7, 9) ORDER BY [System.CreatedDate] ASC',
    );
    expect(() => buildBotLookWiql(SINCE, [1.5])).toThrow();
    expect(() => buildBotLookWiql(SINCE, [Number.NaN])).toThrow();
  });
  it('asks Azure DevOps for no more than it will read', async () => {
    server.route('POST', WIQL, ids());
    await client.botCandidates('Shellie', SINCE, [7]);
    await client.staleBotClaims('Shellie', SINCE, '2026-12-05T09:30:00Z');
    await client.recentWorkItems('Shellie', 500);
    const posts = server.requests.filter((r) => r.method === 'POST');
    expect(posts.map((r) => /\$top=(\d+)/.exec(r.path)?.[1])).toEqual([
      '20',
      '20',
      '200',
    ]);
    expect(JSON.parse(posts[0].body).query).toBe(buildBotLookWiql(SINCE, [7]));
  });
  it('a project typed in another case still finds its items', async () => {
    server.route('POST', `${ORG}/shellie/_apis/wit/wiql`, ids(7));
    server.route('GET', BATCH, { body: { value: [raw(7)] } });
    const items = await client.botCandidates('shellie', SINCE);
    expect(items.map((i) => i.id)).toEqual([7]);
  });
  it('a mark that is not a date is an error, not an empty list', async () => {
    server.route('POST', WIQL, ids(7));
    await expect(
      client.staleBotClaims('Shellie', SINCE, 'yesterday'),
    ).rejects.toThrow();
  });
  it('rejects a since that is not a date', () => {
    expect(() => buildBotLookWiql("x' OR 1=1")).toThrow();
    expect(() => buildStaleClaimWiql('')).toThrow();
  });
  it('lists candidates in the order of the query', async () => {
    server.route('POST', WIQL, ids(9, 7));
    server.route('GET', BATCH, { body: { value: [raw(7), raw(9)] } });
    const items = await client.botCandidates('Shellie', SINCE);
    expect(items.map((i) => [i.id, i.project])).toEqual([
      [9, 'Shellie'],
      [7, 'Shellie'],
    ]);
    const wiql = server.requests.find((r) => r.method === 'POST')!;
    expect(wiql.path).toContain('timePrecision=true');
    expect(JSON.parse(wiql.body).query).toBe(buildBotLookWiql(SINCE));
  });
  it('drops items from another project', async () => {
    server.route('POST', WIQL, ids(7, 9));
    server.route('GET', BATCH, {
      body: { value: [raw(7, { 'System.TeamProject': 'Other' }), raw(9)] },
    });
    const items = await client.botCandidates('Shellie', SINCE);
    expect(items.map((i) => i.id)).toEqual([9]);
  });
  it('filters again on what the items say now', async () => {
    server.route('POST', WIQL, ids(7, 8, 9, 10));
    server.route('GET', BATCH, {
      body: {
        value: [
          raw(7, { 'System.Tags': 'Triaged' }),
          raw(8, { 'System.Tags': 'triaging' }),
          raw(9, { 'System.Tags': 'Triage-Failed' }),
          raw(10, { 'System.Tags': 'not-triaged-yet' }),
        ],
      },
    });
    const items = await client.botCandidates('Shellie', SINCE);
    expect(items.map((i) => i.id)).toEqual([10]);
  });
  it('takes at most 20', async () => {
    const many = Array.from({ length: 30 }, (_, i) => i + 1);
    server.route('POST', WIQL, ids(...many));
    server.route('GET', BATCH, { body: { value: many.map((i) => raw(i)) } });
    const items = await client.botCandidates('Shellie', SINCE);
    expect(items).toHaveLength(20);
    const batch = server.requests.find((r) => r.path.startsWith(BATCH))!;
    expect(batch.path).toContain(`ids=${many.slice(0, 20).join(',')}&`);
  });
  it('nothing new is an empty list', async () => {
    server.route('POST', WIQL, { body: { workItems: [] } });
    expect(await client.botCandidates('Shellie', SINCE)).toEqual([]);
    expect(server.requests.some((r) => r.path.startsWith(BATCH))).toBe(false);
  });
  it('stale claims are older than the mark', async () => {
    server.route('POST', WIQL, ids(7, 8, 9));
    server.route('GET', BATCH, {
      body: {
        value: [
          raw(7, {
            'System.Tags': 'triaging',
            'System.ChangedDate': '2026-12-05T08:00:00Z',
          }),
          raw(8, {
            'System.Tags': 'triaging',
            'System.ChangedDate': '2026-12-05T09:50:00Z',
          }),
          raw(9, { 'System.ChangedDate': '2026-12-05T08:00:00Z' }),
        ],
      },
    });
    const items = await client.staleBotClaims(
      'Shellie',
      SINCE,
      '2026-12-05T09:30:00Z',
    );
    expect(items.map((i) => i.id)).toEqual([7]);
    const wiql = server.requests.find((r) => r.method === 'POST')!;
    expect(JSON.parse(wiql.body).query).toBe(buildStaleClaimWiql(SINCE));
  });
  it('lists the most recently changed items, closed ones too', async () => {
    const many = Array.from({ length: 250 }, (_, i) => i + 1);
    server.route('POST', WIQL, ids(...many));
    server.route('GET', BATCH, (req) => ({
      body: {
        value: /ids=([\d,]+)/
          .exec(req.path)![1]
          .split(',')
          .map((i) => raw(Number(i))),
      },
    }));
    const items = await client.recentWorkItems('Shellie', 500);
    expect(items).toHaveLength(200);
    const query = JSON.parse(
      server.requests.find((r) => r.method === 'POST')!.body,
    ).query as string;
    expect(query).toBe(
      'SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project ORDER BY [System.ChangedDate] DESC',
    );
  });
  it('reads comments oldest first', async () => {
    server.route('GET', `${ORG}/Shellie/_apis/wit/workItems/7/comments`, {
      body: {
        comments: [
          {
            text: 'second',
            createdBy: { displayName: 'Bram' },
            createdDate: '2026-12-05T10:00:00Z',
          },
          {
            text: 'first',
            createdBy: { displayName: 'Anna' },
            createdDate: '2026-12-05T09:00:00Z',
          },
          { createdBy: { displayName: 'Nobody' } },
        ],
      },
    });
    expect(await client.workItemComments('Shellie', 7)).toEqual([
      { author: 'Anna', createdDate: '2026-12-05T09:00:00Z', text: 'first' },
      { author: 'Bram', createdDate: '2026-12-05T10:00:00Z', text: 'second' },
    ]);
  });
  it('comments that cannot be read are an empty list', async () => {
    server.route('GET', `${ORG}/Shellie/_apis/wit/workItems/7/comments`, {
      status: 500,
      body: {},
    });
    expect(await client.workItemComments('Shellie', 7)).toEqual([]);
  });
});

describe('the Brain keeper’s look', () => {
  const closed = (id: number, at: string, fields: object = {}) =>
    raw(id, {
      'System.State': 'Done',
      'Microsoft.VSTS.Common.ClosedDate': at,
      ...fields,
    });

  it('asks for items closed since, without the keeper’s tags, oldest closed first', () => {
    const q = buildKeeperLookWiql(SINCE, [3, 4]);
    expect(q).toContain(
      "[Microsoft.VSTS.Common.ClosedDate] >= '2026-12-05T09:00:00.000Z'",
    );
    for (const tag of ['brain-checked', 'brain-checking', 'brain-check-failed'])
      expect(q).toContain(`NOT [System.Tags] CONTAINS '${tag}'`);
    expect(q).toContain('[System.Id] NOT IN (3, 4)');
    expect(q).toMatch(/ORDER BY \[Microsoft\.VSTS\.Common\.ClosedDate\] ASC$/);
    // Closed is what has a closing time: no state name is asked for (Basic says Done, Agile Closed).
    expect(q).not.toContain('System.State');
    // Nothing of Triage decides what the keeper takes.
    expect(q).not.toMatch(/triag/i);
    expect(() => buildKeeperLookWiql('yesterday')).toThrow();
    expect(() => buildKeeperLookWiql(SINCE, [0])).toThrow();
  });

  it('gives the closed items with their closing time, and leaves out one tagged since the query', async () => {
    server.route('POST', WIQL, ids(7, 8, 9));
    server.route('GET', BATCH, {
      body: {
        value: [
          closed(7, '2026-12-05T10:00:00Z', { 'System.Tags': 'triaged' }),
          closed(8, '2026-12-05T11:00:00Z', {
            'System.Tags': 'Brain-Checking; brain-checking-00c1a1',
          }),
          closed(9, '2026-12-05T12:00:00Z', {
            'System.TeamProject': 'Other',
          }),
        ],
      },
    });
    const found = await client.keeperCandidates('Shellie', SINCE);
    expect(found.map((i) => [i.id, i.closedDate])).toEqual([
      [7, '2026-12-05T10:00:00Z'],
    ]);
    const asked = server.requests.find((r) => r.method === 'POST')!;
    expect(asked.path).toContain('timePrecision=true');
    expect(asked.path).toContain('$top=20');
  });

  it('an open item has no closing time', async () => {
    server.route('GET', ITEM, { body: raw(7) });
    expect((await client.workItemForBot('Shellie', 7))?.closedDate).toBeNull();
  });

  it('finds the keeper’s claims nobody finished', async () => {
    expect(buildStaleKeeperClaimWiql(SINCE)).toContain(
      "[System.Tags] CONTAINS 'brain-checking'",
    );
    server.route('POST', WIQL, ids(7, 8));
    server.route('GET', BATCH, {
      body: {
        value: [
          closed(7, '2026-12-05T10:00:00Z', {
            'System.Tags': 'brain-checking; brain-checking-00c1a1',
            'System.ChangedDate': '2026-12-05T10:00:00Z',
          }),
          closed(8, '2026-12-05T10:00:00Z', {
            'System.Tags': 'brain-checking; brain-checking-00c1a2',
            'System.ChangedDate': '2026-12-05T11:30:00Z',
          }),
        ],
      },
    });
    const stale = await client.staleKeeperClaims(
      'Shellie',
      SINCE,
      '2026-12-05T11:00:00Z',
    );
    expect(stale.map((i) => i.id)).toEqual([7]);
  });
});

describe('the pull requests of a work item', () => {
  // The ids and the shape of the relation as the real Azure DevOps gave them, 2026-12-06.
  const P = '3df5cb38-6eb8-4ea4-8152-551cfbcfa763';
  const R = '278bb66d-4ee5-4c16-bf8f-b585f91fff70';
  const link = (id: number) => ({
    rel: 'ArtifactLink',
    attributes: { name: 'Pull Request' },
    url: `vstfs:///Git/PullRequestId/${P}%2f${R}%2f${id}`,
  });
  const pr = (id: number, over: object = {}) => ({
    pullRequestId: id,
    title: `PR ${id}`,
    description: 'What it does.',
    status: 'completed',
    closedDate: '2026-12-06T07:37:21.2436881Z',
    repository: { id: R, name: 'api' },
    lastMergeTargetCommit: { commitId: 'a'.repeat(40) },
    lastMergeCommit: { commitId: 'b'.repeat(40) },
    ...over,
  });
  const PRS = `${ORG}/${P}/_apis/git/repositories/${R}/pullrequests/`;

  it('gives each linked pull request once, merged or not, with the commits its change lies between', async () => {
    server.route('GET', ITEM, {
      body: {
        ...raw(7),
        relations: [
          {
            rel: 'ArtifactLink',
            attributes: { name: 'Fixed in Commit' },
            url: `vstfs:///Git/Commit/${P}%2f${R}%2fabc`,
          },
          link(8),
          link(8),
          { ...link(9), url: link(9).url.replaceAll('%2f', '%2F') },
          link(10),
          link(11),
          { rel: 'System.LinkTypes.Hierarchy-Reverse', url: 'https://x/1' },
        ],
      },
    });
    server.route('GET', `${PRS}8`, { body: pr(8) });
    server.route('GET', `${PRS}9`, {
      body: pr(9, { status: 'abandoned', lastMergeCommit: undefined }),
    });
    server.route('GET', `${PRS}10`, {
      body: pr(10, { status: 'active', closedDate: undefined }),
    });
    server.route('GET', `${PRS}11`, { status: 404, body: {} });
    const found = await client.itemPullRequests('Shellie', 7);
    expect(found).toEqual([
      {
        id: 8,
        repo: 'api',
        repoId: R,
        title: 'PR 8',
        description: 'What it does.',
        merged: true,
        closedDate: '2026-12-06T07:37:21.2436881Z',
        base: 'a'.repeat(40),
        head: 'b'.repeat(40),
      },
      expect.objectContaining({ id: 9, merged: false, head: null }),
      expect.objectContaining({ id: 10, merged: false, closedDate: null }),
    ]);
    expect(
      server.requests.find((r) => r.path.includes('/workitems/7'))!.path,
    ).toContain('$expand=relations');
  });

  it('an item without relations has none, and one of another project is not read', async () => {
    server.route('GET', ITEM, { body: raw(7) });
    expect(await client.itemPullRequests('Shellie', 7)).toEqual([]);
    server.route('GET', ITEM, {
      body: {
        ...raw(7, { 'System.TeamProject': 'Other' }),
        relations: [link(8)],
      },
    });
    expect(await client.itemPullRequests('Shellie', 7)).toEqual([]);
  });

  it('a pull request that cannot be read for another reason is not passed over', async () => {
    server.route('GET', ITEM, { body: { ...raw(7), relations: [link(8)] } });
    server.route('GET', `${PRS}8`, { status: 500, body: {} });
    await expect(client.itemPullRequests('Shellie', 7)).rejects.toThrow();
  });
});

describe('pull requests for a bot', () => {
  const PRS = `${ORG}/Shellie/_apis/git/pullrequests`;
  const PR = `${ORG}/Shellie/_apis/git/repositories/r1/pullrequests/9`;

  it('lists the open pull requests that are not drafts', async () => {
    server.route('GET', PRS, {
      body: {
        value: [
          {
            pullRequestId: 9,
            title: 'Retry uploads',
            description: 'Three times.',
            isDraft: false,
            creationDate: '2026-12-06T10:00:00Z',
            sourceRefName: 'refs/heads/feature/retry',
            targetRefName: 'refs/heads/main',
            createdBy: { displayName: 'Anna Peeters' },
            repository: { id: 'r1', name: 'fenix export' },
            lastMergeSourceCommit: { commitId: 'c'.repeat(40) },
          },
          {
            pullRequestId: 10,
            isDraft: true,
            repository: { id: 'r1', name: 'fenix export' },
          },
          { pullRequestId: 11, repository: {} },
        ],
      },
    });
    expect(await client.openPullRequests('Shellie')).toEqual([
      {
        id: 9,
        repo: 'fenix export',
        repoId: 'r1',
        keyRepo: null,
        title: 'Retry uploads',
        description: 'Three times.',
        author: 'Anna Peeters',
        source: 'feature/retry',
        target: 'main',
        isDraft: false,
        createdAt: '2026-12-06T10:00:00Z',
        head: 'c'.repeat(40),
        url: expect.stringContaining('/_git/fenix%20export/pullrequest/9'),
      },
    ]);
    expect(server.requests.at(-1)?.path).toContain(
      'searchCriteria.status=active',
    );
  });

  it('reads the versions, the linked work items and the statuses with their ids', async () => {
    server.route('GET', `${PR}/iterations`, {
      body: {
        value: [
          {
            id: 1,
            createdDate: '2026-12-06T10:00:00Z',
            sourceRefCommit: { commitId: 'a'.repeat(40) },
            commonRefCommit: { commitId: 'b'.repeat(40) },
          },
          { id: 2, createdDate: '2026-12-06T11:00:00Z' },
        ],
      },
    });
    server.route('GET', `${PR}/workitems`, {
      body: { value: [{ id: '12' }, { id: 'x' }] },
    });
    server.route('GET', `${PR}/statuses`, {
      body: {
        value: [
          {
            id: 4,
            state: 'pending',
            description: 'checking ab12cd',
            context: { genre: 'shellie-bot', name: 'pr-reviewer' },
            iterationId: 2,
            creationDate: '2026-12-06T11:01:00Z',
          },
          { id: 5, state: 'succeeded', context: { name: 'build' } },
        ],
      },
    });
    expect(await client.pullRequestVersions('Shellie', 'r1', 9)).toEqual([
      {
        id: 1,
        createdAt: '2026-12-06T10:00:00Z',
        head: 'a'.repeat(40),
        base: 'b'.repeat(40),
      },
      { id: 2, createdAt: '2026-12-06T11:00:00Z', head: null, base: null },
    ]);
    expect(await client.pullRequestWorkItems('Shellie', 'r1', 9)).toEqual([12]);
    expect(await client.botPrStatuses('Shellie', 'r1', 9)).toEqual([
      {
        id: 4,
        genre: 'shellie-bot',
        name: 'pr-reviewer',
        state: 'pending',
        description: 'checking ab12cd',
        version: 2,
        createdAt: '2026-12-06T11:01:00Z',
      },
      {
        id: 5,
        genre: '',
        name: 'build',
        state: 'succeeded',
        description: '',
        version: null,
        createdAt: '',
      },
    ]);
  });

  it('posts and takes away a status, and posts threads on the pull request and on a line', async () => {
    server.route('POST', `${PR}/statuses`, { body: { id: 6 } });
    server.route('DELETE', `${PR}/statuses/6`, { status: 204, raw: '' });
    server.route('POST', `${PR}/threads`, { body: { id: 31 } });
    expect(
      await client.addPrStatus('Shellie', 'r1', 9, {
        genre: 'shellie-bot',
        name: 'pr-reviewer',
        state: 'pending',
        description: 'checking ab12cd',
        version: 2,
      }),
    ).toBe(6);
    expect(JSON.parse(server.requests.at(-1)!.body)).toEqual({
      state: 'pending',
      description: 'checking ab12cd',
      context: { genre: 'shellie-bot', name: 'pr-reviewer' },
      iterationId: 2,
    });
    await client.deletePrStatus('Shellie', 'r1', 9, 6);
    expect(server.requests.at(-1)).toMatchObject({ method: 'DELETE' });
    expect(
      await client.addPrThread('Shellie', 'r1', 9, {
        content: 'Summary',
        closed: true,
      }),
    ).toBe(31);
    expect(JSON.parse(server.requests.at(-1)!.body)).toEqual({
      comments: [{ parentCommentId: 0, content: 'Summary', commentType: 1 }],
      status: 4,
    });
    await client.addPrThread('Shellie', 'r1', 9, {
      content: 'This retries forever.',
      closed: false,
      at: { file: 'src/upload.ts', line: 12, version: 2 },
    });
    expect(JSON.parse(server.requests.at(-1)!.body)).toMatchObject({
      status: 1,
      threadContext: {
        filePath: '/src/upload.ts',
        rightFileStart: { line: 12, offset: 1 },
        rightFileEnd: { line: 12, offset: 1 },
      },
      pullRequestThreadContext: {
        iterationContext: {
          firstComparingIteration: 2,
          secondComparingIteration: 2,
        },
      },
    });
  });

  it('reads open threads only, and answers in one', async () => {
    const c = (id: number, over = {}) => ({
      id,
      content: 'Made-up words',
      publishedDate: '2026-12-16T10:00:00Z',
      author: { id: 'ann' },
      commentType: 'text',
      ...over,
    });
    server.route('GET', `${PR}/threads`, {
      body: {
        value: [
          {
            id: 31,
            status: 'active',
            threadContext: { filePath: '/a.ts', rightFileStart: { line: 4 } },
            comments: [c(1), c(2, { isDeleted: true })],
          },
          { id: 32, status: 'closed', comments: [c(1)] },
          { id: 33, status: 'fixed', comments: [c(1)] },
          { id: 34, comments: [c(1, { commentType: 'system' })] },
        ],
      },
    });
    expect(await client.openPrThreads('Shellie', 'r1', 9)).toEqual([
      {
        id: 31,
        file: '/a.ts',
        line: 4,
        comments: [
          {
            id: 1,
            authorId: 'ann',
            publishedAt: '2026-12-16T10:00:00Z',
            byShellie: false,
            text: 'Made-up words',
          },
        ],
      },
      { id: 34, file: null, line: null, comments: [] },
    ]);
    server.route('POST', `${PR}/threads/31/comments`, { body: { id: 2 } });
    await client.answerPrThread('Shellie', 'r1', 9, 31, 'Done.');
    expect(JSON.parse(server.requests.at(-1)!.body)).toEqual({
      parentCommentId: 1,
      content: 'Done.',
      commentType: 1,
    });
  });

  it('takes nobody for someone who pushed without a push of theirs', async () => {
    const ann = '11111111-1111-4111-8111-111111111111';
    const since = '2026-09-26T00:00:00.000Z';
    const pushed = (id: string) =>
      client.pushedSince('Shellie', 'r1', id, since);
    const answer = (value: unknown[]) =>
      server.route('GET', `${ORG}/Shellie/_apis/git/repositories/r1/pushes`, {
        body: { value },
      });
    answer([{ pushedBy: { id: ann } }]);
    expect(await pushed(ann)).toBe(true);
    answer([]);
    expect(await pushed(ann)).toBe(false);
    // The filter was not obeyed.
    answer([{ pushedBy: { id: 'someone' } }]);
    expect(await pushed(ann)).toBe(false);
    const before = server.requests.length;
    expect(await pushed('')).toBe(false);
    expect(server.requests).toHaveLength(before);
  });

  it('reads the first comment of each thread that is still there', async () => {
    server.route('GET', `${PR}/threads`, {
      body: {
        value: [
          {
            id: 31,
            comments: [{ content: 'Summary' }, { content: 'A reply' }],
          },
          {
            id: 32,
            threadContext: {
              filePath: '/src/upload.ts',
              rightFileStart: { line: 12, offset: 1 },
            },
            comments: [{ content: 'On a line' }],
          },
          { id: 33, isDeleted: true, comments: [{ content: 'Gone' }] },
          { id: 34, comments: [] },
        ],
      },
    });
    expect(await client.prThreadTexts('Shellie', 'r1', 9)).toEqual([
      { id: 31, text: 'Summary', file: null, line: null },
      { id: 32, text: 'On a line', file: '/src/upload.ts', line: 12 },
    ]);
  });
});

describe('what a bot that starts on a failed build asks', () => {
  const BUILDS = `${ORG}/Shellie/_apis/build/builds`;
  const REFS = `${ORG}/Shellie/_apis/git/repositories/r1/refs`;
  const build = (over: Record<string, unknown> = {}) => ({
    id: 31,
    buildNumber: '20261206.3',
    result: 'failed',
    finishTime: '2026-12-06T17:38:50Z',
    sourceBranch: 'refs/heads/main',
    sourceVersion: 'a'.repeat(40),
    definition: { id: 4, name: 'CI' },
    repository: { id: 'r1', name: 'api', type: 'TfsGit' },
    _links: { web: { href: 'https://ado.example/build/31' } },
    ...over,
  });

  it('lists failed builds of branches and of pull requests, and leaves the others', async () => {
    server.route('GET', BUILDS, {
      body: {
        value: [
          build(),
          build({
            id: 32,
            sourceBranch: 'refs/pull/9/merge',
            sourceVersion: 'c'.repeat(40),
            triggerInfo: { 'pr.number': '9' },
          }),
          // A tag's build, a build of a pull request that is over, an older one of the same branch, and one of a
          // repository on GitHub.
          build({ id: 33, sourceBranch: 'refs/tags/v1' }),
          build({ id: 34, sourceBranch: 'refs/pull/10/merge' }),
          build({ id: 30 }),
          build({ id: 36, sourceBranch: 'refs/pull/11/merge' }),
          build({ id: 35, repository: { id: 'x', name: 'x', type: 'GitHub' } }),
        ],
      },
    });
    // As Azure DevOps has it (seen 2026-12-06): the build names the pull request's number and the merge it ran on.
    const PRS = `${ORG}/Shellie/_apis/git/repositories/r1/pullrequests`;
    server.route('GET', `${PRS}/9`, {
      body: {
        status: 'active',
        sourceRefName: 'refs/heads/feature/retry',
        createdBy: { id: 'id-of-ada', displayName: 'Ada' },
      },
    });
    // A pull request from a fork: its branch is not in this repository.
    server.route('GET', `${PRS}/11`, {
      body: {
        status: 'active',
        sourceRefName: 'refs/heads/theirs',
        forkSource: { repository: { id: 'f1' } },
      },
    });
    server.route('GET', `${PRS}/10`, {
      body: { status: 'completed', sourceRefName: 'refs/heads/done' },
    });
    server.route(
      'GET',
      `${ORG}/Shellie/_apis/git/repositories/r1/commits/${'c'.repeat(40)}`,
      { body: { parents: ['d'.repeat(40), 'b'.repeat(40)] } },
    );
    expect(await client.failedBuilds('Shellie', SINCE)).toEqual([
      {
        id: 31,
        number: '20261206.3',
        pipelineId: 4,
        pipeline: 'CI',
        repo: 'api',
        repoId: 'r1',
        branch: 'main',
        commit: 'a'.repeat(40),
        prId: null,
        prAuthorId: null,
        finishedAt: '2026-12-06T17:38:50Z',
        url: 'https://ado.example/build/31',
      },
      expect.objectContaining({
        id: 32,
        branch: 'feature/retry',
        commit: 'b'.repeat(40),
        prId: 9,
        prAuthorId: 'id-of-ada',
      }),
    ]);
    const asked =
      server.requests.find((r) => r.path.includes('/build/builds'))?.path ?? '';
    expect(asked).toContain('resultFilter=failed');
    expect(asked).toContain(`minTime=${encodeURIComponent(SINCE)}`);
  });

  it('reads the members of every team of the project, by identity id', async () => {
    const TEAMS = `${ORG}/_apis/projects/Shellie/teams`;
    server.route('GET', TEAMS, {
      body: {
        value: [
          { id: 't1', name: 'Shellie Team' },
          { id: 't2', name: 'Ops' },
        ],
      },
    });
    server.route('GET', `${TEAMS}/t1/members`, {
      body: {
        value: [
          { identity: { id: 'id-of-ada', displayName: 'Ada' } },
          { identity: { id: 'id-of-bo', displayName: 'Bo' } },
        ],
      },
    });
    server.route('GET', `${TEAMS}/t2/members`, {
      body: { value: [{ identity: { id: 'id-of-bo', displayName: 'Bo' } }] },
    });
    expect((await client.teamMemberIds('Shellie')).sort()).toEqual([
      'id-of-ada',
      'id-of-bo',
    ]);
    // One request for the teams and one per team: bounded.
    expect(
      server.requests.filter((r) => r.path.includes('/teams')),
    ).toHaveLength(3);
  });

  it('says whether a build is the newest of its pipeline on its branch', async () => {
    server.route('GET', BUILDS, { body: { value: [{ id: 40 }] } });
    const about = { pipelineId: 4, ref: 'refs/heads/main' };
    expect(
      await client.isNewestBuild('Shellie', { ...about, buildId: 40 }),
    ).toBe(true);
    expect(
      await client.isNewestBuild('Shellie', { ...about, buildId: 31 }),
    ).toBe(false);
    expect(server.requests.at(-1)?.path).toContain(
      'definitions=4&branchName=refs%2Fheads%2Fmain',
    );
  });

  it('reads the failed steps in order, and a step’s log', async () => {
    server.route('GET', `${BUILDS}/31/timeline`, {
      body: {
        records: [
          { type: 'Job', name: 'Job', result: 'failed', order: 1 },
          {
            type: 'Task',
            name: 'Run tests',
            result: 'failed',
            order: 4,
            log: { id: 6 },
            issues: [{ type: 'error', message: 'Bash exited with code 1.' }],
          },
          { type: 'Task', name: 'Lint', result: 'failed', order: 3 },
          { type: 'Task', name: 'Checkout', result: 'succeeded', order: 2 },
        ],
      },
    });
    server.route('GET', `${BUILDS}/31/logs/6`, {
      body: { count: 2, value: ['one', 'two'] },
    });
    expect(await client.failedBuildSteps('Shellie', 31)).toEqual([
      { name: 'Lint', logId: null, issues: [] },
      { name: 'Run tests', logId: 6, issues: ['Bash exited with code 1.'] },
    ]);
    expect(await client.buildLog('Shellie', 31, 6)).toEqual(['one', 'two']);
  });

  it('a token without Build (read) is told so', async () => {
    server.route('GET', BUILDS, { status: 403, body: {} });
    await expect(client.failedBuilds('Shellie', SINCE)).rejects.toThrow(
      BUILD_READ_DENIED,
    );
  });

  it('makes a mark as a ref that must not be there, and lists the marks', async () => {
    let answer = 'succeeded';
    server.route('POST', REFS, () => ({
      body: { value: [{ updateStatus: answer }] },
    }));
    const name = 'refs/shellie/bots/ci-fixer/build-31';
    expect(await client.createRef('Shellie', 'r1', name, 'a'.repeat(40))).toBe(
      true,
    );
    expect(JSON.parse(server.requests.at(-1)?.body ?? '')).toEqual([
      { name, oldObjectId: '0'.repeat(40), newObjectId: 'a'.repeat(40) },
    ]);
    answer = 'staleOldObjectId';
    expect(await client.createRef('Shellie', 'r1', name, 'a'.repeat(40))).toBe(
      false,
    );
    answer = 'forcePushRequired';
    await expect(
      client.createRef('Shellie', 'r1', name, 'a'.repeat(40)),
    ).rejects.toThrow('did not make the mark');
    // Taken back only while it still holds what this computer wrote.
    answer = 'succeeded';
    expect(await client.deleteRef('Shellie', 'r1', name, 'a'.repeat(40))).toBe(
      true,
    );
    expect(JSON.parse(server.requests.at(-1)?.body ?? '')).toEqual([
      { name, oldObjectId: 'a'.repeat(40), newObjectId: '0'.repeat(40) },
    ]);
    answer = 'staleOldObjectId';
    expect(await client.deleteRef('Shellie', 'r1', name, 'a'.repeat(40))).toBe(
      false,
    );
    server.route('GET', REFS, {
      body: {
        value: [{ name }, { name: 'refs/shellie/bots/ci-fixer/build-32' }],
      },
    });
    expect(
      await client.refsUnder('Shellie', 'r1', 'shellie/bots/ci-fixer/'),
    ).toEqual([
      { name: 'shellie/bots/ci-fixer/build-31', creator: null },
      { name: 'shellie/bots/ci-fixer/build-32', creator: null },
    ]);
  });
});

describe('what the team view asks', () => {
  const PRS = `${ORG}/Shellie/_apis/git/pullrequests`;
  it('pull requests closed this week, checked here too against an older server', async () => {
    server.route('GET', PRS, {
      body: {
        value: [
          {
            pullRequestId: 9,
            status: 'completed',
            closedDate: '2026-12-06T10:00:00Z',
            creationDate: '2026-12-01T10:00:00Z',
            title: 'Retry',
            createdBy: { displayName: 'Bram' },
            sourceRefName: 'refs/heads/bot/ci-fix-31',
            targetRefName: 'refs/heads/main',
            repository: { id: 'r1', name: 'api' },
          },
          {
            pullRequestId: 3,
            status: 'abandoned',
            closedDate: '2026-11-01T10:00:00Z',
            repository: { id: 'r1', name: 'api' },
          },
        ],
      },
    });
    const closed = await client.closedPullRequests('Shellie', SINCE);
    expect(closed.map((p) => [p.id, p.source, p.closedAt])).toEqual([
      [9, 'bot/ci-fix-31', '2026-12-06T10:00:00Z'],
    ]);
    const asked = server.requests.at(-1)?.path ?? '';
    expect(asked).toContain('searchCriteria.queryTimeRangeType=closed');
    expect(asked).toContain(
      `searchCriteria.minTime=${encodeURIComponent(SINCE)}`,
    );
  });

  it('marks with who made them, builds by id, and the items the bots marked in one query', async () => {
    server.route('GET', `${ORG}/Shellie/_apis/git/repositories/r1/refs`, {
      body: {
        value: [
          {
            name: 'refs/shellie/bots/ci-fixer/build-31',
            creator: { displayName: 'Dries', id: 'x' },
          },
          { name: 'refs/shellie/bots/ci-fixer/build-32' },
        ],
      },
    });
    expect(await client.refsUnder('Shellie', 'r1', 'shellie/bots/')).toEqual([
      { name: 'shellie/bots/ci-fixer/build-31', creator: 'Dries' },
      { name: 'shellie/bots/ci-fixer/build-32', creator: null },
    ]);
    server.route('GET', `${ORG}/Shellie/_apis/build/builds`, {
      body: {
        value: [
          {
            id: 31,
            buildNumber: '20261206.3',
            definition: { name: 'CI' },
            finishTime: '2026-12-06T17:38:50Z',
            _links: { web: { href: 'https://ado.example/build/31' } },
          },
        ],
      },
    });
    expect(await client.buildsByIds('Shellie', [31, 32])).toEqual([
      {
        id: 31,
        number: '20261206.3',
        pipeline: 'CI',
        finishedAt: '2026-12-06T17:38:50Z',
        url: 'https://ado.example/build/31',
      },
    ]);
    expect(server.requests.at(-1)?.path).toContain('buildIds=31,32');
    server.route('POST', WIQL, ids(7));
    server.route('GET', BATCH, {
      body: { value: [raw(7, { 'System.Tags': 'triaged; size-m' })] },
    });
    const items = await client.markedItems(
      'Shellie',
      ['triaged', 'brain-checked'],
      SINCE,
    );
    expect(items.map((i) => i.id)).toEqual([7]);
    const query = JSON.parse(
      server.requests.find((r) => r.method === 'POST')?.body ?? '{}',
    ).query as string;
    expect(query).toContain(
      "([System.Tags] CONTAINS 'triaged' OR [System.Tags] CONTAINS 'brain-checked')",
    );
    expect(query).toContain('[System.ChangedDate] >= ');
  });
});

describe('what a bot that keeps the wiki asks', () => {
  const PAGES = `${ORG}/Shellie/_apis/wiki/wikis/w1/pages`;
  it('a completed pull request carries the commit its merge left and the one it landed on', async () => {
    server.route('GET', `${ORG}/Shellie/_apis/git/pullrequests/8`, {
      body: {
        pullRequestId: 8,
        status: 'completed',
        closedDate: '2026-12-16T10:00:00Z',
        creationDate: '2026-12-15T10:00:00Z',
        title: 'Retry',
        sourceRefName: 'refs/heads/feature/retry',
        targetRefName: 'refs/heads/main',
        repository: { id: 'r1', name: 'api' },
        lastMergeCommit: { commitId: 'a'.repeat(40) },
        lastMergeTargetCommit: { commitId: 'b'.repeat(40) },
      },
    });
    expect(await client.botPullRequest('Shellie', 8)).toMatchObject({
      id: 8,
      repo: 'api',
      merged: { commit: 'a'.repeat(40), onto: 'b'.repeat(40) },
    });
    expect(await client.botPullRequest('Shellie', 99)).toBeNull();
  });

  it('a page comes with its text and ETag; a missing page is null', async () => {
    server.route('GET', PAGES, (req) =>
      req.path.includes('path=%2FUploads')
        ? {
            headers: { etag: '"abc"' },
            body: {
              path: '/Uploads',
              content: '# Uploads\n',
              remoteUrl: 'https://ado.example/wiki/Uploads',
            },
          }
        : { status: 404, body: { message: 'WikiPageNotFoundException' } },
    );
    expect(await client.wikiPage('Shellie', 'w1', '/Uploads')).toEqual({
      path: '/Uploads',
      content: '# Uploads\n',
      etag: '"abc"',
      url: 'https://ado.example/wiki/Uploads',
    });
    expect(server.requests.at(-1)?.path).toContain('includeContent=true');
    expect(await client.wikiPage('Shellie', 'w1', '/Nowhere')).toBeNull();
  });

  it('a save names the text it was made on, and says who in the page’s history', async () => {
    let status = 200;
    let message = '';
    server.route('PUT', PAGES, () =>
      status === 200
        ? { body: { path: '/Uploads', remoteUrl: 'https://ado.example/w' } }
        : { status, body: { message } },
    );
    const save = (etag: string | null) =>
      client.saveWikiPage('Shellie', 'w1', '/Uploads', '# New\n', {
        etag,
        comment: 'Wiki keeper (Shellie bot) for pull request 8',
      });
    expect(await save('"abc"')).toEqual({
      saved: true,
      url: 'https://ado.example/w',
    });
    const req = server.requests.at(-1);
    expect(req?.path).toContain('path=%2FUploads');
    expect(req?.path).toContain(
      `comment=${encodeURIComponent('Wiki keeper (Shellie bot) for pull request 8')}`,
    );
    expect(JSON.parse(req?.body ?? '')).toEqual({ content: '# New\n' });
    // Someone saved the page meanwhile (412), or two saves landed at once (400): nothing was written.
    status = 412;
    message = 'WikiPageHasConflictsException';
    expect(await save('"abc"')).toEqual({ saved: false });
    status = 400;
    expect(await save('"abc"')).toEqual({ saved: false });
    // A new page where one already is.
    status = 500;
    message = "The page '/Uploads' already exists.";
    expect(await save(null)).toEqual({ saved: false });
    // Anything else is an error, as is a 400 on a new page.
    message = 'Something broke';
    await expect(save('"abc"')).rejects.toThrow(/500/);
    status = 400;
    await expect(save(null)).rejects.toThrow(/400/);
  });

  it('a token without the wiki scope is said in those words', async () => {
    server.route('PUT', PAGES, { status: 403, body: {} });
    server.route('GET', PAGES, { status: 401, body: {} });
    await expect(
      client.saveWikiPage('Shellie', 'w1', '/A', 'x', {
        etag: null,
        comment: 'c',
      }),
    ).rejects.toThrow('Wiki: Read & write');
    await expect(client.wikiPage('Shellie', 'w1', '/A')).rejects.toThrow(
      'needs Wiki: Read',
    );
  });
});
