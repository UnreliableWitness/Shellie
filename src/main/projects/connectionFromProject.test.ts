import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ProjectFacts } from '../../shared/projectPages';
import type { ConnectionInput } from '../../shared/types';
import { ConnectionStore } from '../services/ConnectionStore';
import { fakeCrypto } from '../test-helpers/fakeCrypto';
import { fakeGithub, type FakeAnswer } from '../test-helpers/fakeGithub';
import { TrackerError } from '../trackers/TrackerError';
import {
  connectionForProject,
  type ConnectionForProjectDeps,
} from './connectionFromProject';

const azure = (organization: string, project: string): ProjectFacts => ({
  name: project,
  tracker: { kind: 'azure-devops', organization, project },
  signIns: [],
  bots: [],
});
const github = (owner: string, board: number | null): ProjectFacts => ({
  name: owner,
  tracker: { kind: 'github', owner, board },
  signIns: [],
  bots: [],
});

const BOARD_3 = {
  number: 3,
  id: 'PVT_3',
  title: 'Shop',
  closed: false,
  fields: {
    nodes: [
      { __typename: 'ProjectV2SingleSelectField', id: 'F_s', name: 'Status' },
      { __typename: 'ProjectV2IterationField', id: 'F_i', name: 'Sprint' },
    ],
  },
};
const boardsAnswer = (nodes: unknown[]) => (): FakeAnswer => ({
  body: {
    data: {
      repositoryOwner: { __typename: 'Organization', projectsV2: { nodes } },
    },
  },
});
const OWNERS = {
  'GET /user': { body: { login: 'anna-x' } },
  'GET /user/orgs': { body: [{ login: 'Acme' }] },
};

let dir: string;
let store: ConnectionStore;
/** The tokens the account check was given, to see which one a connection was made with. */
let checked: string[];
/** What the stand-in account check says: an error refuses the token. */
let refuse: Error | null;

const deps = (githubFetch?: typeof fetch): ConnectionForProjectDeps => {
  // The connect screens' path: the store's own refusals, then the token's account, then the save.
  const check = async (input: ConnectionInput) => {
    await store.assertCanSave(input);
    checked.push(input.pat);
    if (refuse) throw refuse;
  };
  return {
    connections: store,
    check,
    save: async (input) => {
      await check(input);
      return store.save(input);
    },
    githubFetch,
  };
};

const seed = (input: Partial<ConnectionInput> & { project: string }) =>
  store.save({
    organizationUrl: 'https://dev.azure.com/contoso',
    pat: 'stored-pat',
    provider: 'azure-devops',
    ...input,
  });

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'shellie-cfp-'));
  store = new ConnectionStore(path.join(dir, 'connections.json'), fakeCrypto());
  await store.load();
  checked = [];
  refuse = null;
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('connectionForProject on Azure DevOps', () => {
  it('uses a connection that is already there, the organization compared as names', async () => {
    const shop = await seed({
      organizationUrl: 'https://contoso.visualstudio.com',
      project: 'Shop',
    });
    expect(
      await connectionForProject(deps(), azure('Contoso', 'shop'), null),
    ).toEqual({ state: 'there', connectionId: shop.id });
    expect(store.list()).toHaveLength(1);
    expect(checked).toEqual([]);
  });

  it('makes the connection with the token already stored for that organization', async () => {
    const other = await seed({ project: 'Intranet' });
    const r = await connectionForProject(
      deps(),
      azure('contoso', 'Shop'),
      null,
    );
    expect(r).toMatchObject({ state: 'made', note: null });
    if (r.state !== 'made') throw new Error('not made');
    const made = store.get(r.connectionId);
    expect(made).toMatchObject({
      organizationUrl: 'https://dev.azure.com/contoso',
      project: 'Shop',
      provider: 'azure-devops',
    });
    expect(made.id).not.toBe(other.id);
    expect(await store.token(made.id)).toBe('stored-pat');
    expect(checked).toEqual(['stored-pat']);
  });

  it('builds the address from the bare organization name with the token given', async () => {
    const r = await connectionForProject(deps(), azure('fabrikam', 'Shop'), {
      pat: ' new-pat ',
    });
    if (r.state !== 'made') throw new Error(`not made: ${r.state}`);
    expect(store.get(r.connectionId).organizationUrl).toBe(
      'https://dev.azure.com/fabrikam',
    );
    expect(await store.token(r.connectionId)).toBe('new-pat');
  });

  it('needs a sign-in when no token for that organization is here', async () => {
    await seed({
      organizationUrl: 'https://dev.azure.com/fabrikam',
      project: 'Shop',
    });
    expect(
      await connectionForProject(deps(), azure('contoso', 'Shop'), null),
    ).toEqual({
      state: 'needs-sign-in',
      for: 'azure-devops',
      where: 'contoso on Azure DevOps',
    });
    expect(store.list()).toHaveLength(1);
  });

  it('a page naming another organization does not match a connection with the same project name', async () => {
    const theirs = await seed({
      organizationUrl: 'https://dev.azure.com/fabrikam',
      project: 'Shop',
    });
    const r = await connectionForProject(deps(), azure('contoso', 'Shop'), {
      pat: 'p',
    });
    expect(r.state).toBe('made');
    if (r.state !== 'made') return;
    expect(r.connectionId).not.toBe(theirs.id);
    expect(store.list()).toHaveLength(2);
  });

  it('never sends a token stored for another organization, even when named', async () => {
    const theirs = await seed({
      organizationUrl: 'https://dev.azure.com/fabrikam',
      project: 'Intranet',
    });
    expect(
      await connectionForProject(deps(), azure('contoso', 'Shop'), {
        connectionId: theirs.id,
      }),
    ).toMatchObject({ state: 'needs-sign-in' });
    expect(checked).toEqual([]);
  });

  it('a refused token makes nothing and its message never holds the token', async () => {
    refuse = new Error('Azure DevOps refused the token secret-pat (401).');
    const r = await connectionForProject(deps(), azure('contoso', 'Shop'), {
      pat: 'secret-pat',
    });
    expect(r.state).toBe('refused');
    if (r.state !== 'refused') return;
    expect(r.message).not.toContain('secret-pat');
    expect(store.list()).toEqual([]);
  });

  it('dry: says what would be made and makes nothing', async () => {
    await seed({ project: 'Intranet' });
    expect(
      await connectionForProject(deps(), azure('contoso', 'Shop'), null, {
        dry: true,
      }),
    ).toEqual({ state: 'would-be-made', note: null });
    expect(store.list()).toHaveLength(1);
    expect(checked).toEqual(['stored-pat']);
  });

  it('dry: a refused token is refused', async () => {
    refuse = new Error('No such project.');
    expect(
      await connectionForProject(
        deps(),
        azure('contoso', 'Shop'),
        {
          pat: 'pat-1234',
        },
        { dry: true },
      ),
    ).toEqual({ state: 'refused', message: 'No such project.' });
  });
});

describe('connectionForProject on GitHub', () => {
  const seedGithub = (board: number | null, pat = 'ghp_stored') =>
    store.save({
      provider: 'github',
      organizationUrl: 'https://github.com/acme',
      project: 'x',
      pat,
      github: {
        owner: 'acme',
        ownerKind: 'organization',
        board:
          board === null
            ? null
            : {
                number: board,
                id: `PVT_${board}`,
                title: 'Old',
                statusFieldId: null,
                iterationFieldId: null,
              },
      },
    });

  it('uses the connection for the owner and board', async () => {
    const there = await seedGithub(3);
    const gh = fakeGithub(OWNERS);
    expect(
      await connectionForProject(deps(gh.fetch), github('ACME', 3), null),
    ).toEqual({ state: 'there', connectionId: there.id });
    expect(gh.calls).toEqual([]);
  });

  it('makes the connection with the board read by its number', async () => {
    const gh = fakeGithub(OWNERS, boardsAnswer([BOARD_3]));
    const r = await connectionForProject(deps(gh.fetch), github('acme', 3), {
      pat: 'ghp_new',
    });
    expect(r).toMatchObject({ state: 'made', note: null });
    if (r.state !== 'made') return;
    expect(store.get(r.connectionId)).toMatchObject({
      provider: 'github',
      organizationUrl: 'https://github.com/Acme',
      project: 'Shop',
      github: {
        owner: 'Acme',
        ownerKind: 'organization',
        board: {
          number: 3,
          id: 'PVT_3',
          title: 'Shop',
          statusFieldId: 'F_s',
          iterationFieldId: 'F_i',
        },
      },
    });
    expect(gh.calls.every((c) => c.auth === 'Bearer ghp_new')).toBe(true);
  });

  it('a board that is gone: a connection without a board, and a note', async () => {
    const gh = fakeGithub(OWNERS, boardsAnswer([{ ...BOARD_3, number: 4 }]));
    const r = await connectionForProject(deps(gh.fetch), github('acme', 3), {
      pat: 'ghp_new',
    });
    expect(r.state).toBe('made');
    if (r.state !== 'made') return;
    expect(r.note).toBe(
      'GitHub has no open board 3 for Acme, so the project is connected without a board.',
    );
    expect(store.get(r.connectionId).github?.board).toBeNull();
  });

  it('dry: the same note, nothing made', async () => {
    const gh = fakeGithub(OWNERS, boardsAnswer([]));
    expect(
      await connectionForProject(
        deps(gh.fetch),
        github('acme', 3),
        { pat: 'ghp_new' },
        { dry: true },
      ),
    ).toEqual({
      state: 'would-be-made',
      note: 'GitHub has no open board 3 for Acme, so the project is connected without a board.',
    });
    expect(store.list()).toEqual([]);
  });

  it('a user owner is read as a user', async () => {
    const gh = fakeGithub(
      {
        'GET /user': { body: { login: 'anna-x' } },
        'GET /user/orgs': { body: [] },
      },
      boardsAnswer([]),
    );
    const r = await connectionForProject(
      deps(gh.fetch),
      github('anna-x', null),
      {
        pat: 'ghp_new',
      },
    );
    if (r.state !== 'made') throw new Error(`not made: ${r.state}`);
    expect(r.note).toBeNull();
    expect(store.get(r.connectionId).github).toEqual({
      owner: 'anna-x',
      ownerKind: 'user',
      board: null,
    });
    // No board on the page: the boards are never asked.
    expect(gh.calls.some((c) => c.path === '/graphql')).toBe(false);
  });

  it('a refused token is refused, nothing made, the token not in the message', async () => {
    const gh = fakeGithub({ 'GET /user': { status: 401, body: {} } });
    const r = await connectionForProject(deps(gh.fetch), github('acme', 3), {
      pat: 'ghp_secret',
    });
    expect(r.state).toBe('refused');
    if (r.state !== 'refused') return;
    expect(r.message).not.toContain('ghp_secret');
    expect(store.list()).toEqual([]);
  });

  it('a token that cannot reach the owner is refused', async () => {
    const gh = fakeGithub({
      'GET /user': { body: { login: 'anna-x' } },
      'GET /user/orgs': { body: [] },
    });
    expect(
      await connectionForProject(deps(gh.fetch), github('acme', 3), {
        pat: 'ghp_new',
      }),
    ).toEqual({
      state: 'refused',
      message:
        'This sign-in cannot reach acme on GitHub. Sign in as an account that can.',
    });
  });

  it('a fine-grained token is refused before GitHub is asked', async () => {
    const gh = fakeGithub(OWNERS);
    const r = await connectionForProject(deps(gh.fetch), github('acme', 3), {
      pat: 'github_pat_x',
    });
    expect(r.state).toBe('refused');
    expect(gh.calls).toEqual([]);
  });

  it('needs a sign-in without a token for the owner', async () => {
    expect(
      await connectionForProject(
        deps(fakeGithub({}).fetch),
        github('acme', 3),
        null,
      ),
    ).toEqual({
      state: 'needs-sign-in',
      for: 'github',
      where: 'acme on GitHub',
    });
  });

  it("reuses the token of another of the owner's boards", async () => {
    await seedGithub(5);
    const gh = fakeGithub(OWNERS, boardsAnswer([BOARD_3]));
    const r = await connectionForProject(
      deps(gh.fetch),
      github('acme', 3),
      null,
    );
    expect(r.state).toBe('made');
    expect(gh.calls.every((c) => c.auth === 'Bearer ghp_stored')).toBe(true);
    expect(store.list()).toHaveLength(2);
  });

  it('a board that is gone when the owner has a connection without a board: that one is used', async () => {
    const there = await seedGithub(null);
    const gh = fakeGithub(OWNERS, boardsAnswer([]));
    expect(
      await connectionForProject(deps(gh.fetch), github('acme', 3), null),
    ).toEqual({ state: 'there', connectionId: there.id });
    expect(store.list()).toHaveLength(1);
  });

  it('an unreachable GitHub is refused with its message', async () => {
    const failing = (async () => {
      throw new TrackerError('unreachable', 'GitHub cannot be reached.');
    }) as unknown as typeof fetch;
    const r = await connectionForProject(deps(failing), github('acme', 3), {
      pat: 'ghp_new',
    });
    expect(r.state).toBe('refused');
  });
});
