import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startAdoServer, type AdoServer } from '../test-helpers/adoServer';
import {
  AdoClient,
  buildBotLookWiql,
  buildStaleClaimWiql,
  WRITE_DENIED,
} from './AdoClient';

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
      type: 'Issue',
      title: 'T',
      state: 'To Do',
      tags: ['a', 'Triaging'],
      createdDate: '2026-12-05T08:00:00Z',
      changedDate: '2026-12-05T09:00:00Z',
      changedBy: 'Anna',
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
