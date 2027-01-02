import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startAdoServer, type AdoServer } from '../test-helpers/adoServer';
import {
  AdoClient,
  AdoError,
  CODE_READ_DENIED,
  CODE_WRITE_DENIED,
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

const authFor = (pat: string) =>
  `Basic ${Buffer.from(`:${pat}`).toString('base64')}`;
const BOM = String.fromCharCode(0xfeff);

describe('AdoClient.verify', () => {
  it('returns the user and sends basic auth with the pat', async () => {
    server.route('GET', '/unreliablewitness/_apis/connectionData', {
      body: { authenticatedUser: { providerDisplayName: 'Dries Hoebeke' } },
    });
    server.route('GET', '/unreliablewitness/_apis/projects/Shellie', {
      body: { id: 'p', name: 'Shellie' },
    });
    expect(await client.verify('Shellie')).toEqual({
      user: 'Dries Hoebeke',
      uniqueName: null,
    });
    expect(server.requests[0].auth).toBe(authFor('secret-pat'));
    expect(server.requests[0].path).toContain('api-version=7.1-preview');
  });
  it('verify returns the unique name', async () => {
    server.route('GET', '/unreliablewitness/_apis/connectionData', {
      body: {
        authenticatedUser: {
          providerDisplayName: 'Me',
          properties: { Account: { $value: 'me@x.com' } },
        },
      },
    });
    server.route('GET', '/unreliablewitness/_apis/projects/Shellie', {
      body: { id: 'p', name: 'Shellie' },
    });
    expect(await client.verify('Shellie')).toEqual({
      user: 'Me',
      uniqueName: 'me@x.com',
    });
  });
  it('maps 401 to unauthorized', async () => {
    server.route('GET', '/unreliablewitness/_apis/connectionData', {
      status: 401,
      body: { message: 'nope' },
    });
    const err = await client.verify('Shellie').catch((e) => e);
    expect(err).toBeInstanceOf(AdoError);
    expect(err.kind).toBe('unauthorized');
    expect(err.message).not.toContain('secret-pat');
  });
  it('maps 203 with an html sign-in page to unauthorized', async () => {
    server.route('GET', '/unreliablewitness/_apis/connectionData', {
      status: 203,
      headers: { 'content-type': 'text/html' },
      raw: `${BOM}<!DOCTYPE html><html><title>Sign in</title></html>`,
    });
    const err = await client.verify('Shellie').catch((e) => e);
    expect(err.kind).toBe('unauthorized');
  });
  it('maps 403 with an html sign-in page to unauthorized', async () => {
    server.route('GET', '/unreliablewitness/_apis/connectionData', {
      status: 403,
      headers: { 'content-type': 'text/html' },
      raw: '<!DOCTYPE html><html><title>Sign in</title></html>',
    });
    const err = await client.verify('Shellie').catch((e) => e);
    expect(err).toBeInstanceOf(AdoError);
    expect(err.kind).toBe('unauthorized');
    expect(err.message).not.toContain('secret-pat');
  });
  it('maps a missing project to not-found', async () => {
    server.route('GET', '/unreliablewitness/_apis/connectionData', {
      body: { authenticatedUser: { providerDisplayName: 'D' } },
    });
    server.route('GET', '/unreliablewitness/_apis/projects/Nope', {
      status: 404,
      body: { message: 'TF200016' },
    });
    const err = await client.verify('Nope').catch((e) => e);
    expect(err.kind).toBe('not-found');
    expect(err.path).toContain('/_apis/projects/Nope');
  });
  it('maps a connection failure to unreachable', async () => {
    const dead = new AdoClient('http://127.0.0.1:1/org', async () => 'x');
    const err = await dead.verify('P').catch((e) => e);
    expect(err).toBeInstanceOf(AdoError);
    expect(err.kind).toBe('unreachable');
  });
  it('maps a server that never answers to unreachable after the timeout', async () => {
    server.route('GET', '/unreliablewitness/_apis/connectionData', {
      hang: true,
    });
    const slow = new AdoClient(
      `${server.url}/unreliablewitness`,
      async () => 'x',
      fetch,
      { timeoutMs: 200 },
    );
    const err = await slow.verify('P').catch((e) => e);
    expect(err).toBeInstanceOf(AdoError);
    expect(err.kind).toBe('unreachable');
    expect(err.message).toBe('Azure DevOps did not answer within 0.2 s');
  });
  it('retries once on 429 after Retry-After', async () => {
    let calls = 0;
    server.route('GET', '/unreliablewitness/_apis/connectionData', () =>
      ++calls === 1
        ? { status: 429, headers: { 'retry-after': '0' }, body: {} }
        : { body: { authenticatedUser: { providerDisplayName: 'D' } } },
    );
    server.route('GET', '/unreliablewitness/_apis/projects/Shellie', {
      body: { name: 'Shellie' },
    });
    expect(await client.verify('Shellie')).toEqual({
      user: 'D',
      uniqueName: null,
    });
    expect(calls).toBe(2);
  });
  it('strips a BOM before parsing JSON', async () => {
    const json = (text: string) =>
      ({
        status: 200,
        ok: true,
        headers: new Headers({ 'content-type': 'application/json' }),
        text: async () => text,
        type: 'basic',
      }) as unknown as Response;
    const fake = (async (url: string | URL | Request) =>
      String(url).includes('connectionData')
        ? json(BOM + '{"authenticatedUser":{"providerDisplayName":"D"}}')
        : json('{}')) as typeof fetch;
    const c = new AdoClient(
      'http://example.invalid/org',
      async () => 'x',
      fake,
    );
    expect(await c.verify('Shellie')).toEqual({ user: 'D', uniqueName: null });
  });
  it('maps a 302 redirect to unauthorized', async () => {
    server.route('GET', '/unreliablewitness/_apis/connectionData', {
      status: 302,
      headers: { location: '/signin' },
    });
    const err = await client.verify('Shellie').catch((e) => e);
    expect(err.kind).toBe('unauthorized');
  });
  it('maps a 200 text/html page to unauthorized', async () => {
    server.route('GET', '/unreliablewitness/_apis/connectionData', {
      headers: { 'content-type': 'text/html' },
      raw: '<html>Sign in</html>',
    });
    const err = await client.verify('Shellie').catch((e) => e);
    expect(err.kind).toBe('unauthorized');
  });
});

describe('AdoClient reads', () => {
  it('returns the current iteration or null', async () => {
    server.route(
      'GET',
      '/unreliablewitness/Shellie/_apis/work/teamsettings/iterations',
      {
        body: {
          value: [
            {
              id: 'it-1',
              name: 'Sprint 1',
              path: 'Shellie\\Sprint 1',
              attributes: {
                startDate: '2026-10-15T00:00:00Z',
                finishDate: '2026-10-28T00:00:00Z',
                timeFrame: 'current',
              },
            },
          ],
        },
      },
    );
    expect(await client.currentIteration('Shellie')).toEqual({
      id: 'it-1',
      path: 'Shellie\\Sprint 1',
      name: 'Sprint 1',
      startDate: '2026-10-15T00:00:00Z',
      finishDate: '2026-10-28T00:00:00Z',
      timeframe: 'current',
    });
    expect(server.requests.at(-1)?.path).toContain('$timeframe=current');
    server.route(
      'GET',
      '/unreliablewitness/Shellie/_apis/work/teamsettings/iterations',
      { body: { value: [] } },
    );
    expect(await client.currentIteration('Shellie')).toBeNull();
  });
  it('encodes special characters in a project name', async () => {
    server.route(
      'GET',
      '/unreliablewitness/A%23B/_apis/work/teamsettings/iterations',
      { body: { value: [] } },
    );
    expect(await client.currentIteration('A#B')).toBeNull();
  });
  it('searches: wiql then batch get, mapping fields and url', async () => {
    server.route('POST', '/unreliablewitness/Shellie/_apis/wit/wiql', {
      body: { workItems: [{ id: 12 }, { id: 7 }] },
    });
    server.route('GET', '/unreliablewitness/_apis/wit/workitems', {
      body: {
        value: [
          {
            id: 12,
            fields: {
              'System.WorkItemType': 'Issue',
              'System.Title': 'Save address',
              'System.State': 'To Do',
              'System.AreaPath': 'Shellie',
              'System.IterationPath': 'Shellie\\Sprint 1',
              'System.AssignedTo': { displayName: 'Dries Hoebeke' },
            },
            _links: {
              html: {
                href: 'https://dev.azure.com/unreliablewitness/Shellie/_workitems/edit/12',
              },
            },
          },
          {
            id: 7,
            fields: {
              'System.WorkItemType': 'Task',
              'System.Title': 'Tidy',
              'System.State': 'Doing',
              'System.AreaPath': 'Shellie',
              'System.IterationPath': 'Shellie\\Sprint 1',
            },
          },
        ],
      },
    });
    const items = await client.searchWorkItems({
      project: 'Shellie',
      scope: 'sprint',
      text: '',
      iterationPath: 'Shellie\\Sprint 1',
    });
    expect(items).toEqual([
      {
        id: '12',
        type: 'Issue',
        title: 'Save address',
        state: 'To Do',
        areaPath: 'Shellie',
        iterationPath: 'Shellie\\Sprint 1',
        assignedTo: 'Dries Hoebeke',
        url: 'https://dev.azure.com/unreliablewitness/Shellie/_workitems/edit/12',
        project: 'Shellie',
        tags: [],
      },
      {
        id: '7',
        type: 'Task',
        title: 'Tidy',
        state: 'Doing',
        areaPath: 'Shellie',
        iterationPath: 'Shellie\\Sprint 1',
        assignedTo: null,
        url: `${server.url}/unreliablewitness/Shellie/_workitems/edit/7`,
        project: 'Shellie',
        tags: [],
      },
    ]);
    const wiql = server.requests.find((r) => r.method === 'POST');
    expect(JSON.parse(wiql!.body).query).toContain(
      "[System.IterationPath] = 'Shellie\\Sprint 1'",
    );
    const batch = server.requests.find((r) =>
      r.path.includes('/_apis/wit/workitems?'),
    );
    expect(batch!.path).toContain('ids=12,7');
    expect(batch!.path).toContain('System.AssignedTo');
  });
  it('omits unreadable ids from the batch instead of failing', async () => {
    server.route('POST', '/unreliablewitness/Shellie/_apis/wit/wiql', {
      body: { workItems: [{ id: 1 }, { id: 2 }] },
    });
    server.route('GET', '/unreliablewitness/_apis/wit/workitems', {
      body: { value: [null, { id: 2, fields: { 'System.Title': 'Ok' } }] },
    });
    const items = await client.searchWorkItems({
      project: 'Shellie',
      scope: 'mine',
      text: '',
      iterationPath: null,
    });
    expect(items.map((i) => i.id)).toEqual(['2']);
    const batch = server.requests.find((r) =>
      r.path.includes('/_apis/wit/workitems?'),
    );
    expect(batch!.path).toContain('errorPolicy=omit');
  });
  it('returns [] without a batch call when wiql finds nothing', async () => {
    server.route('POST', '/unreliablewitness/Shellie/_apis/wit/wiql', {
      body: { workItems: [] },
    });
    expect(
      await client.searchWorkItems({
        project: 'Shellie',
        scope: 'mine',
        text: '',
        iterationPath: null,
      }),
    ).toEqual([]);
    expect(
      server.requests.some((r) => r.path.includes('/_apis/wit/workitems?')),
    ).toBe(false);
  });
  it('leaves out what a type of this project calls finished, and reads the types once', async () => {
    server.route('POST', '/unreliablewitness/Shellie/_apis/wit/wiql', {
      body: { workItems: [] },
    });
    server.route('GET', '/unreliablewitness/Shellie/_apis/wit/workitemtypes', {
      body: {
        value: [
          {
            name: 'Bug',
            states: [
              { name: 'New', category: 'Proposed' },
              { name: 'Resolved', category: 'Resolved' },
              { name: 'Accepted', category: 'Completed' },
              { name: 'Dropped', category: 'Removed' },
            ],
          },
        ],
      },
    });
    const all = () =>
      client.searchWorkItems({
        project: 'Shellie',
        scope: 'all',
        text: '',
        iterationPath: null,
      });
    await all();
    await all();
    const asked = server.requests.filter((r) => r.path.includes('/wit/wiql'));
    expect(JSON.stringify(asked[1].body)).toContain(
      "[System.State] IN ('Accepted', 'Dropped')",
    );
    expect(
      server.requests.filter((r) => r.path.includes('/workitemtypes')),
    ).toHaveLength(1);
  });
  it('still searches when the types cannot be read', async () => {
    server.route('POST', '/unreliablewitness/Shellie/_apis/wit/wiql', {
      body: { workItems: [] },
    });
    server.route('GET', '/unreliablewitness/Shellie/_apis/wit/workitemtypes', {
      status: 500,
      body: {},
    });
    expect(
      await client.searchWorkItems({
        project: 'Shellie',
        scope: 'all',
        text: '',
        iterationPath: null,
      }),
    ).toEqual([]);
  });
  it('asks for 50 of everything open, since a big project is refused without a limit', async () => {
    server.route('POST', '/unreliablewitness/Shellie/_apis/wit/wiql', {
      body: { workItems: [] },
    });
    await client.searchWorkItems({
      project: 'Shellie',
      scope: 'all',
      text: '',
      iterationPath: null,
    });
    expect(
      server.requests.find((r) => r.path.includes('/_apis/wit/wiql'))!.path,
    ).toContain('$top=50');
  });
  it('caps the batch at 50 ids', async () => {
    server.route('POST', '/unreliablewitness/Shellie/_apis/wit/wiql', {
      body: {
        workItems: Array.from({ length: 80 }, (_, i) => ({ id: i + 1 })),
      },
    });
    server.route('GET', '/unreliablewitness/_apis/wit/workitems', (req) => ({
      body: { value: [], echoed: req.path },
    }));
    await client.searchWorkItems({
      project: 'Shellie',
      scope: 'mine',
      text: '',
      iterationPath: null,
    });
    const batch = server.requests.find((r) =>
      r.path.includes('/_apis/wit/workitems?'),
    );
    expect(batch!.path.match(/ids=([^&]+)/)![1].split(',')).toHaveLength(50);
  });
  it('surfaces a malformed body as an http error, not a crash', async () => {
    server.route(
      'GET',
      '/unreliablewitness/Shellie/_apis/work/teamsettings/iterations',
      { raw: 'not json' },
    );
    const err = await client.currentIteration('Shellie').catch((e) => e);
    expect(err).toBeInstanceOf(AdoError);
    expect(err.kind).toBe('http');
  });
});

const ITERATIONS =
  '/unreliablewitness/Shellie/_apis/work/teamsettings/iterations';
const wi = (id: number, fields: Record<string, unknown> = {}) => ({
  id,
  fields: {
    'System.WorkItemType': 'Task',
    'System.Title': `Item ${id}`,
    'System.State': 'To Do',
    ...fields,
  },
});

describe('AdoClient sprint', () => {
  const current = (attributes: Record<string, unknown> = {}) =>
    server.route('GET', `${ITERATIONS}?`, {
      body: {
        value: [
          {
            id: 'it-1',
            name: 'Sprint 1',
            path: 'Shellie\\Sprint 1',
            attributes,
          },
        ],
      },
    });

  it('keeps null sprint dates as null', async () => {
    current({ startDate: null, finishDate: null, timeFrame: 'current' });
    expect(await client.currentIteration('Shellie')).toMatchObject({
      startDate: null,
      finishDate: null,
    });
  });
  it('reads the iteration work items as relations', async () => {
    server.route('GET', `${ITERATIONS}/it-1/workitems`, {
      body: {
        workItemRelations: [
          { rel: null, source: null, target: { id: 1 } },
          {
            rel: 'System.LinkTypes.Hierarchy-Forward',
            source: { id: 1 },
            target: { id: 5 },
          },
          { rel: null, source: null, target: null },
        ],
      },
    });
    expect(await client.iterationWorkItems('Shellie', 'it-1')).toEqual([
      { rel: null, source: null, target: { id: 1 } },
      {
        rel: 'System.LinkTypes.Hierarchy-Forward',
        source: { id: 1 },
        target: { id: 5 },
      },
    ]);
    expect(server.requests.at(-1)?.path).toBe(
      `${ITERATIONS}/it-1/workitems?api-version=7.1`,
    );
  });
  it('builds the sprint tree with remaining work, in backlog order', async () => {
    current();
    server.route('GET', `${ITERATIONS}/it-1/workitems`, {
      body: {
        workItemRelations: [
          { rel: null, source: null, target: { id: 2 } },
          { rel: null, source: null, target: { id: 1 } },
          {
            rel: 'System.LinkTypes.Hierarchy-Forward',
            source: { id: 1 },
            target: { id: 5 },
          },
        ],
      },
    });
    server.route('GET', '/unreliablewitness/_apis/wit/workitems', {
      body: {
        value: [
          wi(1, { 'System.WorkItemType': 'Issue' }),
          wi(5, { 'Microsoft.VSTS.Scheduling.RemainingWork': 3 }),
          wi(2),
        ],
      },
    });
    const sprint = await client.sprint('Shellie');
    expect(sprint.iteration?.name).toBe('Sprint 1');
    expect(
      sprint.rows.map((r) => [r.item.id, r.depth, r.item.remainingWork]),
    ).toEqual([
      ['2', 0, null],
      ['1', 0, null],
      ['5', 1, 3],
    ]);
    const batch = server.requests.find((r) =>
      r.path.includes('/_apis/wit/workitems?'),
    );
    expect(batch!.path).toContain('ids=2,1,5');
    expect(batch!.path).toContain('Microsoft.VSTS.Scheduling.RemainingWork');
    expect(batch!.path).toContain('errorPolicy=omit');
  });
  it('maps original estimate and completed work, null when absent', async () => {
    server.route('GET', '/unreliablewitness/_apis/wit/workitems', {
      body: {
        value: [
          wi(1, {
            'Microsoft.VSTS.Scheduling.OriginalEstimate': 8,
            'Microsoft.VSTS.Scheduling.CompletedWork': 2.5,
            'Microsoft.VSTS.Scheduling.RemainingWork': 5.5,
          }),
          wi(2),
        ],
      },
    });
    const items = await client.workItems('Shellie', [1, 2]);
    expect(
      items.map((i) => [i.originalEstimate, i.completedWork, i.remainingWork]),
    ).toEqual([
      [8, 2.5, 5.5],
      [null, null, null],
    ]);
    const path = server.requests.at(-1)!.path;
    expect(path).toContain('Microsoft.VSTS.Scheduling.OriginalEstimate');
    expect(path).toContain('Microsoft.VSTS.Scheduling.CompletedWork');
  });
  it('fetches the items in chunks of 200', async () => {
    current();
    server.route('GET', `${ITERATIONS}/it-1/workitems`, {
      body: {
        workItemRelations: Array.from({ length: 450 }, (_, i) => ({
          rel: null,
          source: null,
          target: { id: i + 1 },
        })),
      },
    });
    server.route('GET', '/unreliablewitness/_apis/wit/workitems', (req) => ({
      body: {
        value: req.path
          .match(/ids=([^&]+)/)![1]
          .split(',')
          .map((id) => wi(Number(id))),
      },
    }));
    const sprint = await client.sprint('Shellie');
    expect(sprint.rows).toHaveLength(450);
    expect(sprint.rows[449].item.id).toBe('450');
    const sizes = server.requests
      .filter((r) => r.path.includes('/_apis/wit/workitems?'))
      .map((r) => r.path.match(/ids=([^&]+)/)![1].split(',').length);
    expect(sizes).toEqual([200, 200, 50]);
  });
  it('returns no iteration and no rows without a current sprint', async () => {
    server.route('GET', `${ITERATIONS}?`, { body: { value: [] } });
    expect(await client.sprint('Shellie')).toEqual({
      iteration: null,
      rows: [],
    });
    expect(server.requests).toHaveLength(1);
  });
  it('lists every iteration of the team, with its timeframe', async () => {
    server.route('GET', `${ITERATIONS}?`, {
      body: {
        value: [
          {
            id: 'it-1',
            name: 'Sprint 1',
            path: 'Shellie\\Sprint 1',
            attributes: {
              startDate: '2026-10-01T00:00:00Z',
              timeFrame: 'past',
            },
          },
          {
            id: 'it-2',
            name: 'Sprint 2',
            path: 'Shellie\\Sprint 2',
            attributes: { timeFrame: 'current' },
          },
          { id: 'it-3', name: 'Sprint 3', path: 'Shellie\\Sprint 3' },
        ],
      },
    });
    expect(await client.iterations('Shellie')).toEqual([
      {
        id: 'it-1',
        name: 'Sprint 1',
        path: 'Shellie\\Sprint 1',
        startDate: '2026-10-01T00:00:00Z',
        finishDate: null,
        timeframe: 'past',
      },
      {
        id: 'it-2',
        name: 'Sprint 2',
        path: 'Shellie\\Sprint 2',
        startDate: null,
        finishDate: null,
        timeframe: 'current',
      },
      {
        id: 'it-3',
        name: 'Sprint 3',
        path: 'Shellie\\Sprint 3',
        startDate: null,
        finishDate: null,
      },
    ]);
    expect(server.requests.at(-1)?.path).toBe(`${ITERATIONS}?api-version=7.1`);
  });
  it('loads the work items of a chosen iteration', async () => {
    server.route('GET', `${ITERATIONS}?`, {
      body: {
        value: [
          { id: 'it-1', name: 'Sprint 1', path: 'Shellie\\Sprint 1' },
          { id: 'it-2', name: 'Sprint 2', path: 'Shellie\\Sprint 2' },
        ],
      },
    });
    server.route('GET', `${ITERATIONS}/it-2/workitems`, {
      body: {
        workItemRelations: [{ rel: null, source: null, target: { id: 7 } }],
      },
    });
    server.route('GET', '/unreliablewitness/_apis/wit/workitems', {
      body: { value: [wi(7)] },
    });
    const sprint = await client.sprint('Shellie', 'it-2');
    expect(sprint.iteration?.name).toBe('Sprint 2');
    expect(sprint.rows.map((r) => r.item.id)).toEqual(['7']);
    expect(
      server.requests.some((r) => r.path.includes('$timeframe=current')),
    ).toBe(false);
  });
  it('returns no iteration when the chosen one is gone', async () => {
    server.route('GET', `${ITERATIONS}?`, { body: { value: [] } });
    expect(await client.sprint('Shellie', 'it-9')).toEqual({
      iteration: null,
      rows: [],
    });
  });
  it("loads a chosen iteration from another team's scope", async () => {
    const team = '/unreliablewitness/Shellie/Team%20B/_apis/work/teamsettings';
    server.route('GET', `${team}/iterations?`, {
      body: {
        value: [{ id: 'it-7', name: 'B 7', path: 'Shellie\\B\\Sprint 7' }],
      },
    });
    server.route('GET', `${team}/iterations/it-7/workitems`, {
      body: {
        workItemRelations: [{ rel: null, source: null, target: { id: 7 } }],
      },
    });
    server.route('GET', '/unreliablewitness/_apis/wit/workitems', {
      body: { value: [wi(7)] },
    });
    const sprint = await client.sprint('Shellie', 'it-7', 'Team B');
    expect(sprint.iteration?.name).toBe('B 7');
    expect(sprint.rows.map((r) => r.item.id)).toEqual(['7']);
    expect(
      server.requests.some(
        (r) => r.path === `${team}/iterations/it-7/workitems?api-version=7.1`,
      ),
    ).toBe(true);
  });
  it('skips the batch call for an empty sprint', async () => {
    current();
    server.route('GET', `${ITERATIONS}/it-1/workitems`, {
      body: { workItemRelations: [] },
    });
    expect((await client.sprint('Shellie')).rows).toEqual([]);
    expect(
      server.requests.some((r) => r.path.includes('/_apis/wit/workitems?')),
    ).toBe(false);
  });
});

describe('AdoClient.allIterations', () => {
  const TEAMS = '/unreliablewitness/_apis/projects/Shellie/teams';
  const teamIterations = (team: string, value: unknown[], status?: number) =>
    server.route(
      'GET',
      `/unreliablewitness/Shellie/${team}/_apis/work/teamsettings/iterations?`,
      status ? { status, body: { message: 'no' } } : { body: { value } },
    );
  const it1 = {
    id: 'it-1',
    name: 'Sprint 1',
    path: 'Shellie\\A\\Sprint 1',
    attributes: { startDate: '2026-10-01T00:00:00Z' },
  };
  const it2 = {
    id: 'it-2',
    name: 'Sprint 2',
    path: 'Shellie\\B\\Sprint 2',
    attributes: { startDate: '2026-09-01T00:00:00Z' },
  };
  const two = () =>
    server.route('GET', TEAMS, {
      body: {
        value: [
          { id: 'ta', name: 'Team A' },
          { id: 'tb', name: 'Team B' },
        ],
      },
    });

  it("lists every one of my teams' sprints, tagged with the team, by start date", async () => {
    two();
    teamIterations('Team%20A', [it1, it2]);
    teamIterations('Team%20B', [it2]);
    const list = await client.allIterations('Shellie');
    expect(list.map((i) => [i.team?.name, i.id])).toEqual([
      ['Team A', 'it-2'],
      ['Team B', 'it-2'],
      ['Team A', 'it-1'],
    ]);
    expect(list[0].team).toEqual({ id: 'ta', name: 'Team A' });
  });
  it("returns the default team's plain list with one team", async () => {
    server.route('GET', TEAMS, {
      body: { value: [{ id: 'ta', name: 'Team A' }] },
    });
    server.route('GET', `${ITERATIONS}?`, { body: { value: [it1] } });
    const list = await client.allIterations('Shellie');
    expect(list.map((i) => i.id)).toEqual(['it-1']);
    expect(list[0].team).toBeUndefined();
  });
  it('returns the default list when my teams cannot be read', async () => {
    server.route('GET', TEAMS, { status: 403, body: { message: 'no' } });
    server.route('GET', `${ITERATIONS}?`, { body: { value: [it1] } });
    expect((await client.allIterations('Shellie')).map((i) => i.id)).toEqual([
      'it-1',
    ]);
  });
  it('skips a team whose sprints fail to load', async () => {
    two();
    teamIterations('Team%20A', [it1]);
    teamIterations('Team%20B', [], 500);
    const list = await client.allIterations('Shellie');
    expect(list.map((i) => [i.team?.name, i.id])).toEqual([['Team A', 'it-1']]);
  });
  it('throws when every team fails', async () => {
    two();
    teamIterations('Team%20A', [], 500);
    teamIterations('Team%20B', [], 500);
    await expect(client.allIterations('Shellie')).rejects.toBeInstanceOf(
      AdoError,
    );
  });
});

describe('AdoClient work item types', () => {
  it('returns colors, icon URLs and states, asking per type only when the list has none', async () => {
    server.route('GET', '/unreliablewitness/Shellie/_apis/wit/workitemtypes?', {
      body: {
        value: [
          {
            name: 'Task',
            color: 'A4880A',
            icon: { url: 'https://icons.example/icon_check_box?color=A4880A' },
            states: [
              { name: 'To Do', color: 'b2b2b2', category: 'Proposed' },
              { name: 'Done', color: '339933', category: 'Completed' },
            ],
          },
          { name: 'User Story', color: 'nonsense' },
          { name: 'Old', isDisabled: true },
        ],
      },
    });
    server.route(
      'GET',
      '/unreliablewitness/Shellie/_apis/wit/workitemtypes/User%20Story/states',
      {
        body: {
          value: [{ name: 'Active', color: '007acc', category: 'InProgress' }],
        },
      },
    );
    expect(await client.workItemTypes('Shellie')).toEqual([
      {
        name: 'Task',
        color: '#a4880a',
        iconUrl: 'https://icons.example/icon_check_box?color=A4880A',
        states: [
          { name: 'To Do', color: '#b2b2b2', category: 'Proposed' },
          { name: 'Done', color: '#339933', category: 'Completed' },
        ],
      },
      {
        name: 'User Story',
        color: null,
        iconUrl: null,
        states: [{ name: 'Active', color: '#007acc', category: 'InProgress' }],
      },
    ]);
  });
  it('keeps a type whose states cannot be read, with no states', async () => {
    server.route('GET', '/unreliablewitness/Shellie/_apis/wit/workitemtypes?', {
      body: { value: [{ name: 'Bug', color: 'CC293D' }] },
    });
    server.route(
      'GET',
      '/unreliablewitness/Shellie/_apis/wit/workitemtypes/Bug/states',
      { status: 500, body: {} },
    );
    expect(await client.workItemTypes('Shellie')).toEqual([
      { name: 'Bug', color: '#cc293d', iconUrl: null, states: [] },
    ]);
  });
});

describe('AdoClient.iconDataUrl', () => {
  const SVG = '<svg xmlns="http://www.w3.org/2000/svg"/>';
  type Call = { url: string; auth: string | undefined; redirect?: string };
  const fakeFetch = (
    reply: (call: Call) => { status?: number; type?: string; body?: string },
  ) => {
    const calls: Call[] = [];
    const impl = (async (url: string, init: RequestInit = {}) => {
      const headers = (init.headers ?? {}) as Record<string, string>;
      const call = {
        url,
        auth: headers.authorization,
        redirect: init.redirect,
      };
      calls.push(call);
      const r = reply(call);
      return new Response(r.body ?? SVG, {
        status: r.status ?? 200,
        headers: { 'content-type': r.type ?? 'image/svg+xml; charset=utf-8' },
      });
    }) as unknown as typeof fetch;
    return { calls, impl };
  };
  const dataUrl = `data:image/svg+xml;base64,${Buffer.from(SVG).toString('base64')}`;

  it('fetches an icon on another host without the PAT', async () => {
    const f = fakeFetch(() => ({}));
    const c = new AdoClient(
      'https://dev.azure.com/unreliablewitness',
      async () => 'secret-pat',
      f.impl,
    );
    expect(
      await c.iconDataUrl(
        'https://tfsprodweu11.visualstudio.com/_apis/wit/workItemIcons/icon_check_box?color=A4880A&v=2',
      ),
    ).toBe(dataUrl);
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0].auth).toBeUndefined();
  });
  it('sends the PAT to the organization host, without following redirects', async () => {
    const f = fakeFetch(() => ({}));
    const c = new AdoClient(
      'https://dev.azure.com/unreliablewitness',
      async () => 'secret-pat',
      f.impl,
    );
    expect(
      await c.iconDataUrl(
        'https://dev.azure.com/unreliablewitness/_apis/wit/workItemIcons/x',
      ),
    ).toBe(dataUrl);
    expect(f.calls).toEqual([
      {
        url: 'https://dev.azure.com/unreliablewitness/_apis/wit/workItemIcons/x',
        auth: authFor('secret-pat'),
        redirect: 'manual',
      },
    ]);
  });
  it('falls back to no auth when the authenticated fetch fails', async () => {
    const f = fakeFetch((call) => (call.auth ? { status: 401 } : {}));
    const c = new AdoClient(
      'https://dev.azure.com/unreliablewitness',
      async () => 'secret-pat',
      f.impl,
    );
    expect(
      await c.iconDataUrl(
        'https://dev.azure.com/unreliablewitness/_apis/wit/workItemIcons/x',
      ),
    ).toBe(dataUrl);
    expect(f.calls.map((x) => Boolean(x.auth))).toEqual([true, false]);
  });
  it('sends the PAT only under the organization itself, not to another org on the same host', async () => {
    const f = fakeFetch(() => ({}));
    const c = new AdoClient(
      'https://dev.azure.com/unreliablewitness',
      async () => 'secret-pat',
      f.impl,
    );
    for (const u of [
      'https://dev.azure.com/someone-else/_apis/wit/workItemIcons/x',
      'https://dev.azure.com/unreliablewitness-evil/_apis/wit/workItemIcons/x',
      'https://dev.azure.com/_apis/wit/workItemIcons/x',
    ])
      expect(await c.iconDataUrl(u)).toBe(dataUrl);
    expect(f.calls.every((x) => x.auth === undefined)).toBe(true);
    const old = fakeFetch(() => ({}));
    const vs = new AdoClient(
      'https://unreliablewitness.visualstudio.com',
      async () => 'secret-pat',
      old.impl,
    );
    await vs.iconDataUrl(
      'https://unreliablewitness.visualstudio.com/_apis/wit/workItemIcons/x',
    );
    await vs.iconDataUrl(
      'https://other.visualstudio.com/_apis/wit/workItemIcons/x',
    );
    expect(old.calls.map((x) => Boolean(x.auth))).toEqual([true, false]);
  });
  it('accepts only SVG and PNG', async () => {
    const c = (type: string) =>
      new AdoClient(
        'https://dev.azure.com/unreliablewitness',
        async () => 'secret-pat',
        fakeFetch(() => ({ type })).impl,
      );
    expect(await c('image/png').iconDataUrl('https://i.example/i')).toBe(
      `data:image/png;base64,${Buffer.from(SVG).toString('base64')}`,
    );
    for (const type of ['image/gif', 'image/webp', 'image/svg'])
      expect(await c(type).iconDataUrl('https://i.example/i')).toBeNull();
  });
  it('stops reading an icon once it passes the size limit', async () => {
    let pulled = 0;
    const chunk = new Uint8Array(64 * 1024);
    const impl = (async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          pull(ctl) {
            pulled++;
            if (pulled > 1000) ctl.close();
            else ctl.enqueue(chunk);
          },
        }),
        { status: 200, headers: { 'content-type': 'image/svg+xml' } },
      )) as unknown as typeof fetch;
    const c = new AdoClient(
      'https://dev.azure.com/unreliablewitness',
      async () => 'secret-pat',
      impl,
    );
    expect(await c.iconDataUrl('https://i.example/i')).toBeNull();
    expect(pulled).toBeLessThan(20);
  });
  it('refuses an icon whose declared length is over the limit without reading it', async () => {
    let read = false;
    const impl = (async () =>
      new Response(
        new ReadableStream<Uint8Array>(
          {
            pull(ctl) {
              read = true;
              ctl.close();
            },
          },
          { highWaterMark: 0 },
        ),
        {
          status: 200,
          headers: {
            'content-type': 'image/png',
            'content-length': String(10 * 1024 * 1024),
          },
        },
      )) as unknown as typeof fetch;
    const c = new AdoClient(
      'https://dev.azure.com/unreliablewitness',
      async () => 'secret-pat',
      impl,
    );
    expect(await c.iconDataUrl('https://i.example/i')).toBeNull();
    expect(read).toBe(false);
  });
  it('returns null for a non-image, an error, plain http elsewhere or a bad URL', async () => {
    const c = (reply: Parameters<typeof fakeFetch>[0]) =>
      new AdoClient(
        'https://dev.azure.com/unreliablewitness',
        async () => 'secret-pat',
        fakeFetch(reply).impl,
      );
    expect(
      await c(() => ({ type: 'text/html', body: '<html>' })).iconDataUrl(
        'https://icons.example/i',
      ),
    ).toBeNull();
    expect(
      await c(() => ({ status: 404 })).iconDataUrl('https://icons.example/i'),
    ).toBeNull();
    expect(
      await c(() => ({})).iconDataUrl('http://icons.example/i'),
    ).toBeNull();
    expect(await c(() => ({})).iconDataUrl('not a url')).toBeNull();
  });
});

describe('AdoClient writes', () => {
  it('adds a markdown comment and returns its id', async () => {
    server.route(
      'POST',
      '/unreliablewitness/Shellie/_apis/wit/workItems/7/comments',
      { body: { id: 991, text: 'x' } },
    );
    expect(await client.addComment('Shellie', 7, 'hello')).toEqual({ id: 991 });
    const req = server.requests.at(-1)!;
    expect(req.path).toBe(
      '/unreliablewitness/Shellie/_apis/wit/workItems/7/comments?format=markdown&api-version=7.1-preview.4',
    );
    expect(JSON.parse(req.body)).toEqual({ text: 'hello' });
  });
  it('explains a token without write scope', async () => {
    server.route('PATCH', '/unreliablewitness/_apis/wit/workitems/7', {
      status: 403,
      body: {},
    });
    await expect(
      client.updateWorkItem(7, { state: 'Active' }),
    ).rejects.toMatchObject({
      kind: 'unauthorized',
      message:
        'The token cannot write work items (needs Work Items: Read & write)',
    });
    server.route(
      'POST',
      '/unreliablewitness/Shellie/_apis/wit/workItems/7/comments',
      { status: 401, body: {} },
    );
    await expect(client.addComment('Shellie', 7, 'x')).rejects.toMatchObject({
      kind: 'unauthorized',
      message:
        'The token cannot write work items (needs Work Items: Read & write)',
    });
  });
});

describe('work item state and pull request calls', () => {
  const P = '/unreliablewitness/Shellie/_apis';

  it('reads type, state and assignee, preferring the unique name', async () => {
    server.route('GET', '/unreliablewitness/_apis/wit/workitems/7', {
      body: {
        fields: {
          'System.WorkItemType': 'Task',
          'System.State': 'To Do',
          'System.AssignedTo': { uniqueName: 'a@b.c', displayName: 'Ann' },
        },
      },
    });
    expect(await client.workItemForStart(7)).toEqual({
      type: 'Task',
      state: 'To Do',
      assignedTo: 'a@b.c',
    });
    expect(server.requests.at(-1)!.path).toBe(
      '/unreliablewitness/_apis/wit/workitems/7?fields=System.WorkItemType,System.State,System.AssignedTo&api-version=7.1',
    );
  });
  it('reads every field, the links and the comments of a work item', async () => {
    server.route('GET', '/unreliablewitness/_apis/wit/workitems/7', {
      body: {
        id: 7,
        fields: {
          'System.TeamProject': 'Shellie',
          'System.Title': 'Seven',
          'Custom.Customer': 'Contoso',
        },
        relations: [
          {
            rel: 'System.LinkTypes.Hierarchy-Reverse',
            url: 'https://dev.azure.com/unreliablewitness/_apis/wit/workItems/3',
            attributes: { name: 'Parent' },
          },
          { rel: 'Hyperlink', url: 'https://example.com', attributes: {} },
        ],
        _links: { html: { href: 'https://dev.azure.com/x/_workitems/7' } },
      },
    });
    server.route('GET', `${P}/wit/workItems/7/comments`, {
      body: {
        comments: [
          {
            text: 'Newer',
            format: 'markdown',
            createdBy: { displayName: 'Ann' },
            createdDate: '2026-10-02T00:00:00Z',
          },
          {
            text: '<p>Older</p>',
            format: 'html',
            createdBy: { displayName: 'Bob' },
            createdDate: '2026-10-01T00:00:00Z',
          },
        ],
      },
    });
    expect(await client.workItemDetails(7)).toEqual({
      fields: {
        'System.TeamProject': 'Shellie',
        'System.Title': 'Seven',
        'Custom.Customer': 'Contoso',
      },
      url: 'https://dev.azure.com/x/_workitems/7',
      links: [{ name: 'Parent', id: '3' }],
      comments: [
        {
          author: 'Bob',
          createdDate: '2026-10-01T00:00:00Z',
          text: '<p>Older</p>',
          html: true,
        },
        {
          author: 'Ann',
          createdDate: '2026-10-02T00:00:00Z',
          text: 'Newer',
          html: false,
        },
      ],
    });
    expect(server.requests.map((r) => r.path)).toEqual([
      '/unreliablewitness/_apis/wit/workitems/7?$expand=all&api-version=7.1',
      `${P}/wit/workItems/7/comments?format=markdown&order=desc&$top=200&api-version=7.1-preview.4`,
    ]);
  });
  it('returns no comments when the comments call fails', async () => {
    server.route('GET', '/unreliablewitness/_apis/wit/workitems/7', {
      body: { fields: { 'System.TeamProject': 'Shellie' } },
    });
    server.route('GET', `${P}/wit/workItems/7/comments`, {
      status: 500,
      body: {},
    });
    const d = await client.workItemDetails(7);
    expect(d.comments).toEqual([]);
    expect(d.fields).toEqual({ 'System.TeamProject': 'Shellie' });
    expect(d.url).toBeNull();
  });
  it('fails when the work item cannot be read', async () => {
    server.route('GET', '/unreliablewitness/_apis/wit/workitems/7', {
      status: 401,
      body: {},
    });
    await expect(client.workItemDetails(7)).rejects.toBeInstanceOf(AdoError);
  });
  it('reads the type and the estimate fields of one work item', async () => {
    server.route('GET', '/unreliablewitness/_apis/wit/workitems/7', {
      body: {
        fields: {
          'System.WorkItemType': 'Task',
          'Microsoft.VSTS.Scheduling.RemainingWork': 4,
          'Microsoft.VSTS.Scheduling.CompletedWork': 1.5,
        },
      },
    });
    expect(await client.workItemEstimate(7)).toEqual({
      type: 'Task',
      originalEstimate: null,
      remainingWork: 4,
      completedWork: 1.5,
    });
    expect(server.requests.at(-1)!.path).toBe(
      '/unreliablewitness/_apis/wit/workitems/7?fields=System.WorkItemType,Microsoft.VSTS.Scheduling.OriginalEstimate,Microsoft.VSTS.Scheduling.RemainingWork,Microsoft.VSTS.Scheduling.CompletedWork&api-version=7.1',
    );
  });
  it('falls back to the display name, then to null', async () => {
    server.route('GET', '/unreliablewitness/_apis/wit/workitems/7', {
      body: {
        fields: {
          'System.WorkItemType': 'Task',
          'System.State': 'To Do',
          'System.AssignedTo': { displayName: 'Ann' },
        },
      },
    });
    expect((await client.workItemForStart(7)).assignedTo).toBe('Ann');
    server.route('GET', '/unreliablewitness/_apis/wit/workitems/7', {
      body: { fields: { 'System.WorkItemType': 'Task', 'System.State': 'x' } },
    });
    expect((await client.workItemForStart(7)).assignedTo).toBeNull();
  });
  it('lists the states of a type with their category', async () => {
    server.route('GET', `${P}/wit/workitemtypes/User%20Story/states`, {
      body: {
        value: [{ name: 'New', category: 'Proposed' }, { name: 'Odd' }],
      },
    });
    expect(await client.typeStates('Shellie', 'User Story')).toEqual([
      { name: 'New', category: 'Proposed' },
      { name: 'Odd', category: null },
    ]);
    expect(server.requests.at(-1)!.path).toBe(
      `${P}/wit/workitemtypes/User%20Story/states?api-version=7.1`,
    );
  });
  it('patches state and assignee, and skips an empty change', async () => {
    server.route('PATCH', '/unreliablewitness/_apis/wit/workitems/7', {
      body: { id: 7 },
    });
    await client.updateWorkItem(7, { state: 'Active', assignedTo: 'a@b.c' });
    const req = server.requests.at(-1)!;
    expect(req.path).toBe(
      '/unreliablewitness/_apis/wit/workitems/7?api-version=7.1',
    );
    expect(JSON.parse(req.body)).toEqual([
      { op: 'add', path: '/fields/System.State', value: 'Active' },
      { op: 'add', path: '/fields/System.AssignedTo', value: 'a@b.c' },
    ]);
    const count = server.requests.length;
    await client.updateWorkItem(7, {});
    expect(server.requests.length).toBe(count);
  });
  it('makes a work item, its text where the form of its type shows it', async () => {
    const at = '/unreliablewitness/My%20Shop/_apis/wit';
    server.route('GET', `${at}/workitemtypes/Bug/fields`, {
      body: {
        value: [
          { referenceName: 'System.Description' },
          { referenceName: 'Microsoft.VSTS.TCM.ReproSteps' },
        ],
      },
    });
    server.route('GET', `${at}/workitemtypes/Task/fields`, {
      body: { value: [{ referenceName: 'System.Description' }] },
    });
    server.route('POST', `${at}/workitems/`, { body: { id: 41 } });
    const o = { title: 'A <b> & c', text: 'One <i>\nTwo\n\nThree' };
    const html = '<p>One &lt;i&gt;<br>Two</p><p>Three</p>';
    expect(
      await client.createWorkItem('My Shop', { ...o, type: 'Bug' }),
    ).toEqual({ id: 41 });
    const made = server.requests.at(-1)!;
    expect(made.path).toBe(`${at}/workitems/$Bug?api-version=7.1`);
    expect(JSON.parse(made.body)).toEqual([
      { op: 'add', path: '/fields/System.Title', value: 'A <b> & c' },
      {
        op: 'add',
        path: '/fields/Microsoft.VSTS.TCM.ReproSteps',
        value: html,
      },
    ]);
    await client.createWorkItem('My Shop', {
      ...o,
      type: 'Bug',
      assignTo: 'a@b.c',
    });
    // In the call that makes it: nobody else can start on it in between.
    expect(server.requests.at(-1)!.method).toBe('POST');
    expect(JSON.parse(server.requests.at(-1)!.body)).toContainEqual({
      op: 'add',
      path: '/fields/System.AssignedTo',
      value: 'a@b.c',
    });
    await client.createWorkItem('My Shop', { ...o, type: 'Task' });
    expect(JSON.parse(server.requests.at(-1)!.body)[1]).toEqual({
      op: 'add',
      path: '/fields/System.Description',
      value: html,
    });
  });
  it('says what a type asks for beside the title and the text, and sends what was filled in', async () => {
    const at = '/unreliablewitness/My%20Shop/_apis/wit';
    const REPRO = 'Microsoft.VSTS.TCM.ReproSteps';
    const always = (referenceName: string, name: string, more = {}) => ({
      referenceName,
      name,
      alwaysRequired: true,
      allowedValues: [],
      defaultValue: null,
      ...more,
    });
    const value = [
      always('System.Title', 'Title'),
      always('System.AreaId', 'Area ID'),
      always('System.State', 'State', { defaultValue: 'New' }),
      always(REPRO, 'Repro Steps'),
      always('System.Tags', 'Tags'),
      always('Custom.Kind', 'Kind', { allowedValues: ['Code', 'Data'] }),
      always('Custom.Rank', 'Rank', { allowedValues: [1, 2], defaultValue: 2 }),
      { referenceName: 'Custom.Found-in', name: 'Found in' },
    ];
    server.route('GET', `${at}/workitemtypes/Bug/fields`, { body: { value } });
    server.route('POST', `${at}/workitems/`, { body: { id: 41 } });
    expect(await client.itemFields('My Shop', 'Bug')).toEqual([
      { id: 'System.Tags', name: 'Tags', required: true, values: [] },
      {
        id: 'Custom.Kind',
        name: 'Kind',
        required: true,
        values: ['Code', 'Data'],
      },
      {
        id: 'Custom.Rank',
        name: 'Rank',
        required: false,
        values: ['1', '2'],
      },
      { id: 'Custom.Found-in', name: 'Found in', required: false, values: [] },
    ]);
    expect(server.requests.at(-1)!.path).toBe(
      `${at}/workitemtypes/Bug/fields?$expand=all&api-version=7.1`,
    );
    await client.createWorkItem('My Shop', {
      title: 'T',
      text: 'x',
      type: 'Bug',
      fields: { 'Custom.Kind': 'Data', 'System.State': 'Done', 'a/b': 'c' },
    });
    // Only what the form can ask: not the state, and no field the type does not have.
    expect(JSON.parse(server.requests.at(-1)!.body)).toEqual([
      { op: 'add', path: '/fields/System.Title', value: 'T' },
      { op: 'add', path: `/fields/${REPRO}`, value: '<p>x</p>' },
      { op: 'add', path: '/fields/Custom.Kind', value: 'Data' },
    ]);
  });
  it('takes the assignee off, only while the item is at a revision', async () => {
    server.route('PATCH', '/unreliablewitness/_apis/wit/workitems/7', {
      body: { id: 7 },
    });
    await client.updateWorkItem(7, { unassign: 'a@b.c', rev: 4 });
    expect(JSON.parse(server.requests.at(-1)!.body)).toEqual([
      { op: 'test', path: '/rev', value: 4 },
      { op: 'add', path: '/fields/System.AssignedTo', value: '' },
    ]);
  });
  it('reports a write denial and ADO rule errors on update', async () => {
    server.route('PATCH', '/unreliablewitness/_apis/wit/workitems/7', {
      status: 403,
      body: {},
    });
    await expect(
      client.updateWorkItem(7, { state: 'Active' }),
    ).rejects.toMatchObject({ message: WRITE_DENIED });
    server.route('PATCH', '/unreliablewitness/_apis/wit/workitems/7', {
      status: 400,
      raw: '{"message":"TF401320: Rule Error for field State"}',
    });
    const e = await client
      .updateWorkItem(7, { state: 'Nope' })
      .catch((x: unknown) => x);
    expect(e).toBeInstanceOf(AdoError);
    expect((e as AdoError).message).toContain(
      'TF401320: Rule Error for field State',
    );
  });
  it('resolves a repository id', async () => {
    server.route('GET', `${P}/git/repositories/my%20repo`, {
      body: { id: 'guid-1' },
    });
    expect(await client.repositoryId('Shellie', 'my repo')).toBe('guid-1');
    expect(server.requests.at(-1)!.path).toBe(
      `${P}/git/repositories/my%20repo?api-version=7.1`,
    );
  });
  it('finds the first active pull request or null', async () => {
    server.route('GET', `${P}/git/repositories/r1/pullrequests`, {
      body: {
        value: [{ pullRequestId: 5, status: 'active', isDraft: true }],
      },
    });
    expect(
      await client.findActivePullRequest('Shellie', 'r1', 'feature/1-x'),
    ).toEqual({ pullRequestId: 5, status: 'active', isDraft: true });
    expect(server.requests.at(-1)!.path).toBe(
      `${P}/git/repositories/r1/pullrequests?searchCriteria.sourceRefName=${encodeURIComponent('refs/heads/feature/1-x')}&searchCriteria.status=active&api-version=7.1`,
    );
    server.route('GET', `${P}/git/repositories/r1/pullrequests`, {
      body: { value: [] },
    });
    expect(await client.findActivePullRequest('Shellie', 'r1', 'b')).toBeNull();
  });
  it('creates a draft pull request linked to the work item', async () => {
    server.route('POST', `${P}/git/repositories/r1/pullrequests`, {
      body: { pullRequestId: 9, status: 'active', isDraft: true },
    });
    const pr = await client.createPullRequest('Shellie', 'r1', {
      source: 'feature/1-x',
      target: 'main',
      title: 'T',
      description: 'D',
      workItemId: 1,
    });
    expect(pr.pullRequestId).toBe(9);
    const req = server.requests.at(-1)!;
    expect(req.path).toBe(
      `${P}/git/repositories/r1/pullrequests?api-version=7.1`,
    );
    expect(JSON.parse(req.body)).toEqual({
      sourceRefName: 'refs/heads/feature/1-x',
      targetRefName: 'refs/heads/main',
      title: 'T',
      description: 'D',
      isDraft: true,
      workItemRefs: [{ id: '1' }],
    });
  });
  it('patches the description of a pull request', async () => {
    server.route('PATCH', `${P}/git/repositories/r1/pullrequests/9`, {
      body: { pullRequestId: 9, status: 'active', isDraft: true },
    });
    await client.updatePullRequestDescription('Shellie', 'r1', 9, 'New text');
    const req = server.requests.at(-1)!;
    expect(req.path).toBe(
      `${P}/git/repositories/r1/pullrequests/9?api-version=7.1`,
    );
    expect(JSON.parse(req.body)).toEqual({ description: 'New text' });
  });
  it('sends no work item refs without a work item, and names the Code scope on 403', async () => {
    server.route('POST', `${P}/git/repositories/r1/pullrequests`, {
      body: { pullRequestId: 9, status: 'active', isDraft: true },
    });
    const input = {
      source: 'a',
      target: 'main',
      title: 'T',
      description: 'D',
      workItemId: null,
    };
    await client.createPullRequest('Shellie', 'r1', input);
    expect(JSON.parse(server.requests.at(-1)!.body).workItemRefs).toEqual([]);
    server.route('POST', `${P}/git/repositories/r1/pullrequests`, {
      status: 403,
      body: {},
    });
    await expect(
      client.createPullRequest('Shellie', 'r1', input),
    ).rejects.toMatchObject({
      kind: 'unauthorized',
      message: CODE_WRITE_DENIED,
    });
  });
  it('reads a pull request', async () => {
    server.route('GET', `${P}/git/repositories/r1/pullrequests/9`, {
      body: { pullRequestId: 9, status: 'completed', isDraft: false },
    });
    expect(await client.pullRequest('Shellie', 'r1', 9)).toEqual({
      pullRequestId: 9,
      status: 'completed',
      isDraft: false,
    });
  });
  it('names the Code scope when a repository or pull request read is denied', async () => {
    const reads: [string, () => Promise<unknown>][] = [
      [`${P}/git/repositories/r1`, () => client.repositoryId('Shellie', 'r1')],
      [
        `${P}/git/repositories/r1/pullrequests`,
        () => client.findActivePullRequest('Shellie', 'r1', 'b'),
      ],
      [
        `${P}/git/repositories/r1/pullrequests/9`,
        () => client.pullRequest('Shellie', 'r1', 9),
      ],
    ];
    for (const status of [401, 403])
      for (const [route, call] of reads) {
        server.route('GET', route, { status, body: {} });
        await expect(call()).rejects.toMatchObject({
          kind: 'unauthorized',
          message: CODE_READ_DENIED,
        });
      }
    expect(CODE_READ_DENIED).toBe(
      'The token cannot read repositories or pull requests (needs Code: Read & write)',
    );
  });
  it('maps an unknown PR status to active and a missing isDraft to false', async () => {
    server.route('GET', `${P}/git/repositories/r1/pullrequests/9`, {
      body: { pullRequestId: 9, status: 'notSet' },
    });
    expect(await client.pullRequest('Shellie', 'r1', 9)).toEqual({
      pullRequestId: 9,
      status: 'active',
      isDraft: false,
    });
    server.route('GET', `${P}/git/repositories/r1/pullrequests`, {
      body: {
        value: [{ pullRequestId: 5, status: 'abandoned', isDraft: 'yes' }],
      },
    });
    expect(await client.findActivePullRequest('Shellie', 'r1', 'b')).toEqual({
      pullRequestId: 5,
      status: 'abandoned',
      isDraft: false,
    });
    server.route('POST', `${P}/git/repositories/r1/pullrequests`, {
      body: { pullRequestId: 11, status: 42, isDraft: true },
    });
    expect(
      await client.createPullRequest('Shellie', 'r1', {
        source: 'a',
        target: 'main',
        title: 'T',
        description: 'D',
        workItemId: null,
      }),
    ).toEqual({ pullRequestId: 11, status: 'active', isDraft: true });
  });
  it('rejects a pull request response without a numeric id', async () => {
    server.route('GET', `${P}/git/repositories/r1/pullrequests/9`, {
      body: { status: 'active' },
    });
    await expect(client.pullRequest('Shellie', 'r1', 9)).rejects.toThrow(
      /pull request id/,
    );
  });
});

describe('AdoClient.projects and whoAmI', () => {
  const org = '/unreliablewitness';
  it('lists the projects the token can see', async () => {
    server.route('GET', `${org}/_apis/projects`, {
      body: {
        count: 3,
        value: [
          { id: 'p1', name: 'Shellie', state: 'wellFormed' },
          { id: 'p2', name: 'Webshop' },
          { name: 'no id' },
        ],
      },
    });
    expect(await client.projects()).toEqual([
      { id: 'p1', name: 'Shellie' },
      { id: 'p2', name: 'Webshop' },
    ]);
    expect(server.requests.at(-1)?.path).toMatch(
      /^\/unreliablewitness\/_apis\/projects\?/,
    );
  });
  it('maps a 403 on projects to unauthorized with the status', async () => {
    server.route('GET', `${org}/_apis/projects`, { status: 403, body: {} });
    const err = await client.projects().catch((e) => e);
    expect(err).toBeInstanceOf(AdoError);
    expect(err.kind).toBe('unauthorized');
    expect(err.status).toBe(403);
  });
  it('whoAmI returns the user without a project', async () => {
    server.route('GET', `${org}/_apis/connectionData`, {
      body: {
        authenticatedUser: {
          providerDisplayName: 'Dries Hoebeke',
          properties: { Account: { $value: 'dries@example.com' } },
        },
      },
    });
    expect(await client.whoAmI()).toEqual({
      user: 'Dries Hoebeke',
      uniqueName: 'dries@example.com',
    });
    expect(server.requests).toHaveLength(1);
  });
});

describe('Home calls', () => {
  const org = '/unreliablewitness';
  it('me reads the authenticated user id', async () => {
    server.route('GET', `${org}/_apis/connectionData`, {
      body: { authenticatedUser: { id: 'me-1' } },
    });
    expect(await client.me()).toBe('me-1');
  });
  it('myTeams asks for my teams only', async () => {
    server.route('GET', `${org}/_apis/projects/Shellie/teams`, {
      body: { value: [{ id: 't1', name: 'Shellie Team' }] },
    });
    expect(await client.myTeams('Shellie')).toEqual([
      { id: 't1', name: 'Shellie Team' },
    ]);
    expect(server.requests.at(-1)?.path).toContain('$mine=true');
  });
  it('currentIteration takes a team', async () => {
    server.route(
      'GET',
      `${org}/Shellie/Web%20Team/_apis/work/teamsettings/iterations`,
      {
        body: {
          value: [
            {
              id: 'i1',
              name: 'Sprint 3',
              path: 'Shellie\\Sprint 3',
              attributes: {
                startDate: '2026-10-12T00:00:00Z',
                finishDate: '2026-10-23T00:00:00Z',
              },
            },
          ],
        },
      },
    );
    expect(await client.currentIteration('Shellie', 'Web Team')).toEqual({
      id: 'i1',
      name: 'Sprint 3',
      path: 'Shellie\\Sprint 3',
      startDate: '2026-10-12T00:00:00Z',
      finishDate: '2026-10-23T00:00:00Z',
    });
  });
  it('assignedInIterations queries my items in the given iterations', async () => {
    server.route('POST', `${org}/Shellie/_apis/wit/wiql`, {
      body: { workItems: [{ id: 4 }, { id: 9 }] },
    });
    expect(
      await client.assignedInIterations('Shellie', [
        'Shellie\\Sprint 1',
        "Shellie\\It's 2",
      ]),
    ).toEqual([4, 9]);
    const q = JSON.parse(server.requests.at(-1)!.body).query as string;
    expect(q).toContain('[System.AssignedTo] = @Me');
    expect(q).toContain(
      "[System.IterationPath] IN ('Shellie\\Sprint 1', 'Shellie\\It''s 2')",
    );
  });
  it('assignedInIterations without paths makes no call', async () => {
    expect(await client.assignedInIterations('Shellie', [])).toEqual([]);
    expect(server.requests).toHaveLength(0);
  });
  it('activePullRequests filters by reviewer or creator', async () => {
    server.route('GET', `${org}/Shellie/_apis/git/pullrequests`, {
      body: { value: [{ pullRequestId: 7 }] },
    });
    expect(
      await client.activePullRequests('Shellie', { reviewerId: 'me-1' }),
    ).toEqual([{ pullRequestId: 7 }]);
    expect(server.requests.at(-1)?.path).toContain(
      'searchCriteria.reviewerId=me-1',
    );
    expect(server.requests.at(-1)?.path).toContain(
      'searchCriteria.status=active',
    );
    await client.activePullRequests('Shellie', { creatorId: 'me-1' });
    expect(server.requests.at(-1)?.path).toContain(
      'searchCriteria.creatorId=me-1',
    );
  });
  it('activePullRequests reports a missing Code scope', async () => {
    server.route('GET', `${org}/Shellie/_apis/git/pullrequests`, {
      status: 401,
    });
    await expect(
      client.activePullRequests('Shellie', { reviewerId: 'me-1' }),
    ).rejects.toThrow(CODE_READ_DENIED);
  });

  describe('wiki', () => {
    it('wikis lists both kinds with their git url', async () => {
      server.route('GET', '/unreliablewitness/P/_apis/wiki/wikis', {
        body: {
          value: [
            {
              id: 'w1',
              name: 'P.wiki',
              type: 'projectWiki',
              repositoryId: 'w1',
              mappedPath: '/',
              versions: [{ version: 'wikiMaster' }],
              remoteUrl: 'https://dev.azure.com/x/P/_wiki/wikis/w1',
            },
            {
              id: 'w2',
              name: 'docs',
              type: 'codeWiki',
              repositoryId: 'r9',
              mappedPath: '/docs',
              versions: [{ version: 'main' }],
            },
          ],
        },
      });
      server.route('GET', '/unreliablewitness/P/_apis/git/repositories/w1', {
        body: { remoteUrl: 'A' },
      });
      server.route('GET', '/unreliablewitness/P/_apis/git/repositories/r9', {
        body: { remoteUrl: 'B' },
      });
      expect(await client.wikis('P')).toEqual([
        {
          id: 'w1',
          name: 'P.wiki',
          type: 'projectWiki',
          repositoryId: 'w1',
          version: 'wikiMaster',
          mappedPath: '/',
          gitUrl: 'A',
        },
        {
          id: 'w2',
          name: 'docs',
          type: 'codeWiki',
          repositoryId: 'r9',
          version: 'main',
          mappedPath: '/docs',
          gitUrl: 'B',
        },
      ]);
    });
    it('wikis defaults the version and skips a wiki whose repository lookup fails', async () => {
      server.route('GET', '/unreliablewitness/P/_apis/wiki/wikis', {
        body: {
          value: [
            {
              id: 'w1',
              name: 'P.wiki',
              type: 'projectWiki',
              repositoryId: 'w1',
              mappedPath: '/',
              versions: [],
            },
            {
              id: 'w2',
              name: 'docs',
              type: 'codeWiki',
              repositoryId: 'r9',
              mappedPath: '/docs',
              versions: [],
            },
            {
              id: 'w3',
              name: 'gone',
              type: 'codeWiki',
              repositoryId: 'r10',
              mappedPath: '/',
              versions: [{ version: 'main' }],
            },
          ],
        },
      });
      server.route('GET', '/unreliablewitness/P/_apis/git/repositories/w1', {
        body: { remoteUrl: 'A' },
      });
      server.route('GET', '/unreliablewitness/P/_apis/git/repositories/r9', {
        body: { remoteUrl: 'B' },
      });
      server.route('GET', '/unreliablewitness/P/_apis/git/repositories/r10', {
        status: 500,
        body: {},
      });
      const wikis = await client.wikis('P');
      expect(wikis.map((w) => [w.id, w.version, w.gitUrl])).toEqual([
        ['w1', 'wikiMaster', 'A'],
        ['w2', 'main', 'B'],
      ]);
    });
    it('wikis lists nothing when the project has no wikis', async () => {
      server.route('GET', '/unreliablewitness/P/_apis/wiki/wikis', {
        body: {},
      });
      expect(await client.wikis('P')).toEqual([]);
    });
    it('wikis reports a missing Code scope instead of an empty list', async () => {
      server.route('GET', '/unreliablewitness/P/_apis/wiki/wikis', {
        body: {
          value: [
            {
              id: 'w1',
              name: 'P.wiki',
              type: 'projectWiki',
              repositoryId: 'w1',
              versions: [],
            },
          ],
        },
      });
      server.route('GET', '/unreliablewitness/P/_apis/git/repositories/w1', {
        status: 401,
      });
      await expect(client.wikis('P')).rejects.toThrow(CODE_READ_DENIED);
    });
    it('wikiPages flattens the tree depth-first without the root', async () => {
      server.route('GET', '/unreliablewitness/P/_apis/wiki/wikis/w1/pages', {
        body: {
          path: '/',
          gitItemPath: '/',
          subPages: [
            {
              path: '/Customers',
              gitItemPath: '/Customers.md',
              subPages: [
                {
                  path: '/Customers/Acme',
                  gitItemPath: '/Customers/Acme.md',
                  subPages: [
                    {
                      path: '/Customers/Acme/Second brain',
                      gitItemPath: '/Customers/Acme/Second-brain.md',
                    },
                  ],
                },
              ],
            },
            { path: '/Home', gitItemPath: '/Home.md' },
          ],
        },
      });
      expect(await client.wikiPages('P', 'w1')).toEqual([
        { path: '/Customers', gitItemPath: '/Customers.md' },
        {
          path: '/Customers/Acme',
          gitItemPath: '/Customers/Acme.md',
        },
        {
          path: '/Customers/Acme/Second brain',
          gitItemPath: '/Customers/Acme/Second-brain.md',
        },
        { path: '/Home', gitItemPath: '/Home.md' },
      ]);
      expect(server.requests.at(-1)!.path).toBe(
        '/unreliablewitness/P/_apis/wiki/wikis/w1/pages?path=/&recursionLevel=full&api-version=7.1',
      );
    });
  });
});

describe('AdoClient repo calls', () => {
  const org = '/unreliablewitness';
  const P1 = '6ce954b1-ce1f-45d1-b94d-e6bf2464ba2c';
  it('creates a repository in a project named by its name, with the id Azure DevOps wants', async () => {
    server.route('GET', `${org}/_apis/projects/Webshop`, {
      body: { id: P1, name: 'Webshop' },
    });
    server.route('POST', `${org}/${P1}/_apis/git/repositories`, {
      body: { id: 'r1', name: 'brain', remoteUrl: 'https://x/_git/brain' },
    });
    expect(await client.createRepository('Webshop', 'brain')).toEqual({
      id: 'r1',
      remoteUrl: 'https://x/_git/brain',
    });
    const req = server.requests.at(-1)!;
    expect(req.path).toBe(
      `${org}/${P1}/_apis/git/repositories?api-version=7.1`,
    );
    expect(JSON.parse(req.body)).toEqual({
      name: 'brain',
      project: { id: P1 },
    });
  });
  it('creates a repository in a project by its id', async () => {
    server.route('POST', `${org}/${P1}/_apis/git/repositories`, {
      body: { id: 'r1', name: 'brain', remoteUrl: 'https://x/_git/brain' },
    });
    expect(await client.createRepository(P1, 'brain')).toEqual({
      id: 'r1',
      remoteUrl: 'https://x/_git/brain',
    });
    const req = server.requests.at(-1)!;
    expect(req.path).toBe(
      `${org}/${P1}/_apis/git/repositories?api-version=7.1`,
    );
    expect(JSON.parse(req.body)).toEqual({
      name: 'brain',
      project: { id: P1 },
    });
  });
  it('maps a 409 on create to a conflict', async () => {
    server.route('POST', `${org}/${P1}/_apis/git/repositories`, {
      status: 409,
      body: { message: 'exists' },
    });
    const err = await client.createRepository(P1, 'brain').catch((e) => e);
    expect(err).toBeInstanceOf(AdoError);
    expect(err.kind).toBe('conflict');
    expect(err.message).toBe(`A repo with that name already exists in ${P1}`);
  });
  it('gives the code-write message on a 403 on create', async () => {
    server.route('POST', `${org}/${P1}/_apis/git/repositories`, {
      status: 403,
      body: {},
    });
    const err = await client.createRepository(P1, 'brain').catch((e) => e);
    expect(err.kind).toBe('unauthorized');
    expect(err.message).toBe(CODE_WRITE_DENIED);
  });
  it('lists repositories with their default branch or null for an empty repo', async () => {
    server.route('GET', `${org}/p1/_apis/git/repositories`, {
      body: {
        value: [
          {
            id: 'r1',
            name: 'brain',
            remoteUrl: 'u1',
            defaultBranch: 'refs/heads/main',
          },
          { id: 'r2', name: 'empty', remoteUrl: 'u2' },
        ],
      },
    });
    expect(await client.repositories('p1')).toEqual([
      {
        id: 'r1',
        name: 'brain',
        remoteUrl: 'u1',
        defaultBranch: 'refs/heads/main',
      },
      { id: 'r2', name: 'empty', remoteUrl: 'u2', defaultBranch: null },
    ]);
    expect(server.requests.at(-1)!.path).toBe(
      `${org}/p1/_apis/git/repositories?api-version=7.1`,
    );
  });
  it('reads a repository by id with its project name', async () => {
    server.route('GET', `${org}/_apis/git/repositories/r1`, {
      body: {
        id: 'r1',
        name: 'brain',
        remoteUrl: 'u1',
        project: { id: 'p1', name: 'Home' },
      },
    });
    expect(await client.repositoryById('r1')).toEqual({
      id: 'r1',
      name: 'brain',
      remoteUrl: 'u1',
      project: 'Home',
      defaultBranch: null,
    });
    expect(server.requests.at(-1)!.path).toBe(
      `${org}/_apis/git/repositories/r1?api-version=7.1`,
    );
  });
  it('reads a file as text from the default branch', async () => {
    server.route('GET', `${org}/p1/_apis/git/repositories/r1/items`, {
      body: { path: '/share.json', content: '{"format":1}' },
    });
    expect(await client.itemText('p1', 'r1', '/share.json')).toBe(
      '{"format":1}',
    );
    expect(server.requests.at(-1)!.path).toBe(
      `${org}/p1/_apis/git/repositories/r1/items?path=%2Fshare.json&includeContent=true&${'api-version=7.1'}`,
    );
  });
  it('returns null for a missing file or an empty repo', async () => {
    server.route('GET', `${org}/p1/_apis/git/repositories/r2/items`, {
      status: 404,
      body: {},
    });
    expect(await client.itemText('p1', 'r2', '/share.json')).toBeNull();
  });
});

describe('AdoClient pull request pulse reads', () => {
  const P = '/unreliablewitness/Shellie/_apis';
  const PR = `${P}/git/repositories/r1/pullrequests`;

  it('lists every pull request of a branch with detail', async () => {
    server.route('GET', PR, {
      body: {
        value: [
          {
            pullRequestId: 7,
            status: 'completed',
            isDraft: false,
            creationDate: '2026-11-01T10:00:00Z',
            closedDate: '2026-11-02T10:00:00Z',
            mergeStatus: 'succeeded',
            repository: { project: { id: 'proj-1' } },
            createdBy: { id: 'me-1' },
            _links: { web: { href: 'https://example/pr/7' } },
            reviewers: [
              { id: 'u1', vote: 10, isContainer: false },
              { id: 'g1' },
            ],
          },
          {
            pullRequestId: 5,
            creationDate: '2026-10-01T10:00:00Z',
            repository: { name: 'Repo One' },
          },
        ],
      },
    });
    const prs = await client.pullRequestsForBranch('Shellie', 'r1', 'feat/x');
    expect(server.requests.at(-1)!.path).toBe(
      `${PR}?searchCriteria.sourceRefName=refs%2Fheads%2Ffeat%2Fx&searchCriteria.status=all&api-version=7.1`,
    );
    expect(prs[0]).toEqual({
      pullRequestId: 7,
      status: 'completed',
      isDraft: false,
      creationDate: '2026-11-01T10:00:00Z',
      closedDate: '2026-11-02T10:00:00Z',
      mergeStatus: 'succeeded',
      projectId: 'proj-1',
      createdById: 'me-1',
      webUrl: 'https://example/pr/7',
      reviewers: [
        { id: 'u1', vote: 10, isContainer: false },
        { id: 'g1', vote: 0, isContainer: false },
      ],
    });
    expect(prs[1]).toMatchObject({
      pullRequestId: 5,
      status: 'active',
      closedDate: null,
      mergeStatus: null,
      createdById: null,
      projectId: '',
      webUrl: `${server.url}/unreliablewitness/Shellie/_git/Repo%20One/pullrequest/5`,
      reviewers: [],
    });
  });

  it('reads policy evaluations by artifact id with the preview version', async () => {
    server.route('GET', `${P}/policy/evaluations`, {
      body: {
        value: [
          {
            status: 'rejected',
            configuration: {
              type: { displayName: 'Build' },
              settings: { displayName: 'fallback' },
            },
            context: { buildDefinitionName: 'CI' },
          },
          {
            status: 'approved',
            configuration: {
              type: { displayName: 'Minimum number of reviewers' },
              settings: { minimumApproverCount: 2 },
            },
          },
        ],
      },
    });
    const ev = await client.policyEvaluations('Shellie', 'proj-1', 9);
    expect(server.requests.at(-1)!.path).toBe(
      `${P}/policy/evaluations?artifactId=${encodeURIComponent('vstfs:///CodeReview/CodeReviewId/proj-1/9')}&api-version=7.1-preview.1`,
    );
    expect(ev).toEqual([
      {
        status: 'rejected',
        typeName: 'Build',
        displayName: 'CI',
        minimumApproverCount: null,
      },
      {
        status: 'approved',
        typeName: 'Minimum number of reviewers',
        displayName: null,
        minimumApproverCount: 2,
      },
    ]);
  });

  it('reads statuses and threads', async () => {
    server.route('GET', `${PR}/9/statuses`, {
      body: {
        value: [
          {
            state: 'failed',
            context: { name: 'lint', genre: 'ci' },
            description: 'bad',
            creationDate: '2026-11-01T00:00:00Z',
          },
        ],
      },
    });
    expect(await client.pullRequestStatuses('Shellie', 'r1', 9)).toEqual([
      {
        state: 'failed',
        context: 'ci/lint',
        description: 'bad',
        creationDate: '2026-11-01T00:00:00Z',
      },
    ]);
    server.route('GET', `${PR}/9/threads`, {
      body: {
        value: [
          {
            status: 'active',
            isDeleted: false,
            comments: [
              { author: { id: 'a' }, commentType: 'text', isDeleted: false },
            ],
          },
        ],
      },
    });
    expect(await client.pullRequestThreads('Shellie', 'r1', 9)).toEqual([
      {
        status: 'active',
        isDeleted: false,
        comments: [{ authorId: 'a', commentType: 'text', isDeleted: false }],
      },
    ]);
  });

  it('reads one pull request with its author and votes', async () => {
    server.route('GET', `${PR}/9`, {
      body: {
        pullRequestId: 9,
        status: 'completed',
        createdBy: { id: 'author' },
        reviewers: [{ id: 'u1', vote: -5 }],
      },
    });
    expect(await client.pullRequestDetail('Shellie', 'r1', 9)).toMatchObject({
      pullRequestId: 9,
      status: 'completed',
      createdById: 'author',
      reviewers: [{ id: 'u1', vote: -5, isContainer: false }],
    });
  });

  it('reads who commented and when, never the text', async () => {
    const said = (over: Record<string, unknown> = {}) => ({
      author: { id: 'ann' },
      commentType: 'text',
      publishedDate: '2026-12-16T11:00:00Z',
      content: 'Made-up words',
      ...over,
    });
    server.route('GET', `${PR}/9/threads`, {
      body: {
        value: [
          {
            comments: [
              said(),
              said({ isDeleted: true }),
              said({ content: 'Looks fine\n\nReviewer, by Shellie' }),
            ],
          },
          { isDeleted: true, comments: [said()] },
          { comments: [said({ commentType: 'system' })] },
          {},
        ],
      },
    });
    const got = await client.pullRequestComments('Shellie', 'r1', 9);
    const one = { authorId: 'ann', publishedAt: '2026-12-16T11:00:00Z' };
    expect(got).toEqual([
      { ...one, byShellie: false },
      { ...one, byShellie: true },
    ]);
  });

  it('gives the comments with their text and the thread’s file when asked', async () => {
    server.route('GET', `${PR}/9/threads`, {
      body: {
        value: [
          {
            threadContext: { filePath: '/src/made-up.ts' },
            comments: [
              {
                author: { id: 'ann' },
                publishedDate: '2026-12-16T11:00:00Z',
                commentType: 'text',
                content: 'Made-up words',
              },
              { isDeleted: true, content: 'Gone' },
              { commentType: 'system', content: 'Voted' },
            ],
          },
          { isDeleted: true, comments: [{ content: 'Gone' }] },
        ],
      },
    });
    expect(await client.pullRequestCommentTexts('Shellie', 'r1', 9)).toEqual([
      {
        authorId: 'ann',
        publishedAt: '2026-12-16T11:00:00Z',
        byShellie: false,
        text: 'Made-up words',
        file: '/src/made-up.ts',
      },
    ]);
  });

  it('tells a service from a person by its descriptor', async () => {
    const by = (id: string, descriptor?: string) => ({ id, descriptor });
    const who = [
      by('build', 'svc.bWFkZS11cA'),
      by('app', 'aadsp.bWFkZS11cA'),
      by('ann', 'aad.bWFkZS11cA'),
      by('bob'),
    ];
    server.route('GET', `${PR}/9/threads`, {
      body: { value: [{ comments: who.map((author) => ({ author })) }] },
    });
    const services = [true, true, undefined, undefined];
    expect(
      (await client.pullRequestComments('Shellie', 'r1', 9)).map(
        (c) => c.isService,
      ),
    ).toEqual(services);
    server.route('GET', `${PR}/9`, {
      body: {
        pullRequestId: 9,
        status: 'completed',
        reviewers: who.map((w) => ({ ...w, vote: -5 })),
      },
    });
    expect(
      (await client.pullRequestDetail('Shellie', 'r1', 9)).reviewers.map(
        (r) => r.isService,
      ),
    ).toEqual(services);
    const closed = [];
    for (const closedBy of [...who, undefined]) {
      server.route('GET', `${PR}/9`, {
        body: { pullRequestId: 9, status: 'completed', closedBy },
      });
      const pr = await client.pullRequestDetail('Shellie', 'r1', 9);
      closed.push(pr.closedByPerson);
    }
    expect(closed).toEqual([undefined, undefined, true, true, undefined]);
  });

  it('names the Code scope when any of the four is denied', async () => {
    const reads: [string, () => Promise<unknown>][] = [
      [PR, () => client.pullRequestsForBranch('Shellie', 'r1', 'b')],
      [
        `${P}/policy/evaluations`,
        () => client.policyEvaluations('Shellie', 'p', 1),
      ],
      [
        `${PR}/1/statuses`,
        () => client.pullRequestStatuses('Shellie', 'r1', 1),
      ],
      [`${PR}/1/threads`, () => client.pullRequestThreads('Shellie', 'r1', 1)],
    ];
    for (const [route, call] of reads) {
      server.route('GET', route, { status: 401, body: {} });
      await expect(call()).rejects.toMatchObject({
        kind: 'unauthorized',
        message: CODE_READ_DENIED,
      });
    }
  });
});

describe('AdoClient.taggedItems', () => {
  const ORG = '/unreliablewitness';
  const WIQL = `${ORG}/Shellie/_apis/wit/wiql`;
  const BATCH = `${ORG}/_apis/wit/workitems?ids=`;
  const LOOK = {
    all: ['triaged', 'size-s'],
    none: ['implementer-checked', "o'brien"],
    createdSince: '2026-12-05T09:00:00Z',
  };
  const raw = (id: number, tags: string) => ({
    id,
    rev: 12,
    fields: {
      'System.TeamProject': 'Shellie',
      'System.WorkItemType': 'Issue',
      'System.Title': `Item ${id}`,
      'System.State': 'To Do',
      'System.Tags': tags,
      'System.CreatedDate': '2026-12-05T10:00:00Z',
      'System.ChangedDate': '2026-12-05T10:00:00Z',
    },
  });
  const found = (...items: ReturnType<typeof raw>[]) => {
    server.route('POST', WIQL, {
      body: { workItems: items.map((i) => ({ id: i.id })) },
    });
    server.route('GET', BATCH, { body: { value: items } });
  };
  const query = () =>
    JSON.parse(server.requests.find((r) => r.method === 'POST')!.body)
      .query as string;

  it('asks for open items with every tag and without the others, oldest first', async () => {
    found(raw(7, 'triaged; size-s'));
    expect(await client.taggedItems('Shellie', LOOK)).toEqual([
      expect.objectContaining({
        id: 7,
        rev: 12,
        repo: null,
        tags: ['triaged', 'size-s'],
      }),
    ]);
    expect(query()).toContain("[System.State] NOT IN ('");
    expect(query()).toContain(
      "[System.CreatedDate] >= '2026-12-05T09:00:00.000Z'",
    );
    expect(query()).toContain(
      "[System.Tags] CONTAINS 'triaged' AND [System.Tags] CONTAINS 'size-s'",
    );
    expect(query()).toContain(
      "NOT [System.Tags] CONTAINS 'implementer-checked' AND NOT [System.Tags] CONTAINS 'o''brien'",
    );
    expect(query()).toContain('ORDER BY [System.CreatedDate] ASC');
    expect(query()).not.toContain('[System.Id] NOT IN');
    expect(server.requests[0].path).toContain('$top=100&');
  });

  it('drops an item whose tags changed between the query and the read', async () => {
    found(
      raw(1, 'triaged; size-s'),
      raw(2, 'triaged; size-s; Implementer-Checked'),
      raw(3, 'triaged'),
    );
    const items = await client.taggedItems('Shellie', LOOK);
    expect(items.map((i) => i.id)).toEqual([1]);
  });

  it('matches whole tags only', async () => {
    found(
      raw(1, 'triaged; size-s; x-implementer-checked'),
      raw(2, 'not-triaged; size-s'),
    );
    const items = await client.taggedItems('Shellie', LOOK);
    expect(items.map((i) => i.id)).toEqual([1]);
  });

  // An empty answer would read as "nothing to do".
  it('throws when the query fails', async () => {
    server.route('POST', WIQL, { status: 500, body: {} });
    await expect(client.taggedItems('Shellie', LOOK)).rejects.toBeInstanceOf(
      AdoError,
    );
  });

  it('leaves out what the caller skips', async () => {
    found(raw(8, 'triaged; size-s'));
    await client.taggedItems('Shellie', LOOK, [7, 9]);
    expect(query()).toContain('[System.Id] NOT IN (7, 9)');
  });
});

describe('AdoClient.projectIsPublic', () => {
  const PROJECT = '/unreliablewitness/_apis/projects/Shellie';

  it.each([
    ['public', true],
    ['private', false],
    ['organization', false],
    ['unchanged', null],
    ['', null],
    [undefined, null],
  ])('reads visibility %s as %s', async (visibility, expected) => {
    server.route('GET', PROJECT, { body: { id: 'p', visibility } });
    expect(await client.projectIsPublic('Shellie')).toBe(expected);
  });

  it('throws when the project cannot be read', async () => {
    server.route('GET', PROJECT, { status: 500, body: {} });
    await expect(client.projectIsPublic('Shellie')).rejects.toBeInstanceOf(
      AdoError,
    );
  });
});
