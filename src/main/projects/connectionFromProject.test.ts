import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ProjectFacts } from '../../shared/projectPages';
import type { ConnectionInput } from '../../shared/types';
import { ConnectionStore } from '../services/ConnectionStore';
import { fakeCrypto } from '../test-helpers/fakeCrypto';
import { fakeGithub, type FakeAnswer } from '../test-helpers/fakeGithub';
import { AdoError } from '../services/AdoClient';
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

  it('a refused token names every permission the join needs, not only Work Items', async () => {
    refuse = new AdoError(
      'unauthorized',
      '/_apis/connectionData',
      'Azure DevOps rejected the token (check that it is valid and has Work Items read scope)',
      401,
    );
    expect(
      await connectionForProject(deps(), azure('contoso', 'Shop'), {
        pat: 'pat-1234',
      }),
    ).toEqual({
      state: 'refused',
      message:
        "Azure DevOps refused this token for contoso. The join needs a token with Code (Read), for the brain and the repositories, and Work Items (Read), for the project's work.",
    });
  });

  it('a token without access to the project says so, not that the name is wrong', async () => {
    refuse = new AdoError(
      'not-found',
      '/_apis/projects/Shop',
      'Azure DevOps has no project named "Shop" in that organization. Check the name.',
      404,
    );
    expect(
      await connectionForProject(deps(), azure('contoso', 'Shop'), {
        pat: 'pat-1234',
      }),
    ).toEqual({
      state: 'refused',
      message: 'This sign-in has no access to the project Shop in contoso.',
    });
  });

  it('an organization that is not a plain name is refused, nothing asked', async () => {
    await seed({ project: 'Intranet' });
    expect(
      await connectionForProject(deps(), azure('contoso/Shop', 'Shop'), {
        pat: 'pat-1234',
      }),
    ).toEqual({
      state: 'refused',
      message:
        'The project page\'s organization, "contoso/Shop", is not an Azure DevOps organization name. Write the name alone, as in https://dev.azure.com/name.',
    });
    expect(checked).toEqual([]);
    expect(store.list()).toHaveLength(1);
  });

  it('an organization given as its address is its name, and a second join finds what the first made', async () => {
    const first = await connectionForProject(
      deps(),
      azure('https://dev.azure.com/contoso', 'Shop'),
      { pat: 'pat-1234' },
    );
    if (first.state !== 'made') throw new Error(`not made: ${first.state}`);
    expect(
      await connectionForProject(
        deps(),
        azure('https://dev.azure.com/contoso', 'Shop'),
        { pat: 'pat-1234' },
      ),
    ).toEqual({ state: 'there', connectionId: first.connectionId });
    expect(store.list()).toHaveLength(1);
  });

  it('two connections of one project (two addresses of the organization): nothing made, both named', async () => {
    const a = await seed({ project: 'Shop' });
    const b = await seed({
      organizationUrl: 'https://contoso.visualstudio.com',
      project: 'Shop',
    });
    expect(
      await connectionForProject(deps(), azure('contoso', 'Shop'), null),
    ).toEqual({
      state: 'several',
      connections: [
        { id: a.id, name: 'Shop in contoso' },
        { id: b.id, name: 'Shop in contoso' },
      ],
    });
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

  it('saves a connection made with the GitHub sign-in in Shellie as a sign-in, a typed token as a token', async () => {
    const ways: (string | undefined)[] = [];
    const withWays = (gh: typeof fetch): ConnectionForProjectDeps => {
      const d = deps(gh);
      return {
        ...d,
        save: async (input, way) => {
          ways.push(way);
          return d.save(input, way);
        },
      };
    };
    const gh = fakeGithub(OWNERS, boardsAnswer([BOARD_3]));
    await connectionForProject(withWays(gh.fetch), github('acme', 3), {
      pat: 'ghp_signed',
      way: 'sign-in',
    });
    await store.remove(store.list()[0].id);
    await connectionForProject(withWays(gh.fetch), github('acme', 3), {
      pat: 'ghp_typed',
    });
    expect(ways).toEqual(['sign-in', 'token']);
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
      as: 'anna-x',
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
    // GitHub's answer carries the token, so the message would too without the scrub.
    const gh = fakeGithub({
      'GET /user': {
        status: 403,
        body: { message: 'Token ghp_secret is blocked.' },
      },
    });
    const r = await connectionForProject(deps(gh.fetch), github('acme', 3), {
      pat: 'ghp_secret',
    });
    expect(r).toEqual({
      state: 'refused',
      message: 'Token [token] is blocked.',
    });
    expect(store.list()).toEqual([]);
  });

  it('a revoked token is refused', async () => {
    const gh = fakeGithub({ 'GET /user': { status: 401, body: {} } });
    expect(
      await connectionForProject(deps(gh.fetch), github('acme', 3), {
        pat: 'ghp_secret',
      }),
    ).toMatchObject({ state: 'refused' });
    expect(store.list()).toEqual([]);
  });

  it('a page without a board uses the connection of its owner, whatever its board', async () => {
    const there = await seedGithub(3);
    expect(
      await connectionForProject(
        deps(fakeGithub({}).fetch),
        github('acme', null),
        null,
      ),
    ).toEqual({ state: 'there', connectionId: there.id });
  });

  it('several connections fit the page: nothing made, their names to choose from', async () => {
    const three = await seedGithub(3);
    const five = await seedGithub(5);
    const r = await connectionForProject(
      deps(fakeGithub({}).fetch),
      github('acme', null),
      { pat: 'ghp_new' },
    );
    expect(r).toEqual({
      state: 'several',
      connections: [
        { id: three.id, name: 'Old in acme' },
        { id: five.id, name: 'Old in acme' },
      ],
    });
    expect(store.list()).toHaveLength(2);
  });

  describe('a page that names the repository', () => {
    const page = (repository: string): ProjectFacts => ({
      ...github('acme', null),
      tracker: { kind: 'github', owner: 'acme', board: null, repository },
    });
    const seedRepository = (repository: string) =>
      store.save({
        provider: 'github',
        organizationUrl: 'https://github.com/acme',
        project: repository,
        pat: 'ghp_stored',
        github: {
          owner: 'acme',
          ownerKind: 'organization',
          board: null,
          repository,
        },
      });

    it('uses the project made from it, never another of the owner', async () => {
      await seedRepository('droog');
      const kwito = await seedRepository('kwito');
      expect(
        await connectionForProject(
          deps(fakeGithub({}).fetch),
          page('Kwito'),
          null,
        ),
      ).toEqual({ state: 'there', connectionId: kwito.id });
    });

    it('makes that project when only another one is here', async () => {
      await seedRepository('droog');
      const r = await connectionForProject(
        deps(fakeGithub(OWNERS).fetch),
        { ...page('kwito'), name: 'Coffee' },
        null,
      );
      if (r.state !== 'made') throw new Error(`not made: ${r.state}`);
      expect(store.get(r.connectionId)).toMatchObject({
        project: 'Coffee',
        github: { owner: 'Acme', repository: 'kwito', board: null },
      });
    });

    it('calls it as its repository when a project of that owner has the name', async () => {
      await seedRepository('droog');
      const r = await connectionForProject(
        deps(fakeGithub(OWNERS).fetch),
        { ...page('kwito'), name: 'Droog' },
        null,
      );
      if (r.state !== 'made') throw new Error(`not made: ${r.state}`);
      expect(store.get(r.connectionId).project).toBe('kwito');
    });

    it('an older page with several fitting projects asks which', async () => {
      await seedRepository('droog');
      await seedRepository('kwito');
      expect(
        await connectionForProject(
          deps(fakeGithub({}).fetch),
          github('acme', null),
          null,
        ),
      ).toMatchObject({ state: 'several' });
    });
  });

  it('boards single sign-on hides: refused, nothing made, the link given', async () => {
    const gh = fakeGithub(OWNERS, () => ({
      status: 200,
      body: {
        errors: [
          {
            type: 'FORBIDDEN',
            message:
              'Resource protected by organization SAML enforcement. Visit https://github.com/orgs/Acme/sso?authorization_request=x',
          },
        ],
      },
    }));
    for (const dry of [false, true]) {
      const r = await connectionForProject(
        deps(gh.fetch),
        github('acme', 3),
        { pat: 'ghp_new' },
        { dry },
      );
      expect(r).toEqual({
        state: 'refused',
        message:
          "This sign-in cannot see the owner's boards. It needs the project and read:org permissions, and for a company organization it must be authorised for single sign-on. Authorise it here: https://github.com/orgs/Acme/sso?authorization_request=x",
      });
    }
    expect(store.list()).toEqual([]);
  });

  it('boards GitHub refuses with 403: refused, nothing made', async () => {
    const gh = fakeGithub(OWNERS, () => ({
      status: 403,
      body: { message: 'Forbidden' },
    }));
    expect(
      await connectionForProject(deps(gh.fetch), github('acme', 3), {
        pat: 'ghp_new',
      }),
    ).toEqual({
      state: 'refused',
      message:
        "This sign-in cannot see the owner's boards. It needs the project and read:org permissions, and for a company organization it must be authorised for single sign-on.",
    });
    expect(store.list()).toEqual([]);
  });

  it('a token without the project permission is refused before the boards are asked', async () => {
    const gh = fakeGithub(OWNERS, boardsAnswer([]));
    gh.token.scopes = 'repo, read:org';
    expect(
      await connectionForProject(deps(gh.fetch), github('acme', 3), {
        pat: 'ghp_new',
      }),
    ).toEqual({
      state: 'refused',
      message:
        'This sign-in cannot see the boards of Acme. It lacks the project permission.',
    });
    expect(gh.calls.some((c) => c.path === '/graphql')).toBe(false);
    expect(store.list()).toEqual([]);
  });

  it('a missing read:org is named when the owner cannot be reached', async () => {
    const gh = fakeGithub({
      'GET /user': { body: { login: 'anna-x' } },
      'GET /user/orgs': { status: 403, body: {} },
    });
    gh.token.scopes = 'repo, project';
    expect(
      await connectionForProject(deps(gh.fetch), github('acme', 3), {
        pat: 'ghp_new',
      }),
    ).toEqual({
      state: 'refused',
      message:
        'This sign-in cannot reach acme on GitHub. It lacks the read:org permission, which GitHub needs to show the organizations it belongs to.',
    });
  });

  it('an owner that is not a plain name is refused before anything is asked', async () => {
    const gh = fakeGithub(OWNERS);
    expect(
      await connectionForProject(deps(gh.fetch), github('acme/x', 3), {
        pat: 'ghp_new',
      }),
    ).toEqual({
      state: 'refused',
      message:
        'The project page\'s owner, "acme/x", is not a GitHub owner name.',
    });
    expect(gh.calls).toEqual([]);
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

  it('takes the sign-in just made before a stored one, when it reaches the owner', async () => {
    await seedGithub(5);
    checked = [];
    const gh = fakeGithub(OWNERS, boardsAnswer([BOARD_3]));
    const held = { ...deps(gh.fetch), heldGithub: () => 'held-token' };
    expect(
      await connectionForProject(held, github('acme', 3), null, { dry: true }),
    ).toEqual({ state: 'would-be-made', note: null, as: 'anna-x' });
    expect(checked).toEqual(['held-token']);
    // One that does not reach the owner gives way to the stored one.
    const out = fakeGithub({ ...OWNERS, 'GET /user/orgs': { body: [] } });
    const byToken = ((url: string, init?: RequestInit) =>
      (new Headers(init?.headers).get('authorization')?.endsWith('held-token')
        ? out
        : gh
      ).fetch(url, init)) as typeof fetch;
    checked = [];
    expect(
      await connectionForProject(
        { ...deps(byToken), heldGithub: () => 'held-token' },
        github('acme', 3),
        null,
        { dry: true },
      ),
    ).toMatchObject({ state: 'would-be-made' });
    expect(checked).not.toContain('held-token');
  });

  it('makes it with the sign-in just made in Shellie, which never goes to Azure DevOps', async () => {
    const gh = fakeGithub(OWNERS, boardsAnswer([BOARD_3]));
    const held = { ...deps(gh.fetch), heldGithub: () => 'held-token' };
    expect(
      await connectionForProject(held, azure('contoso', 'Shop'), null),
    ).toMatchObject({ state: 'needs-sign-in' });
    expect(checked).toEqual([]);
    expect(
      await connectionForProject(held, github('acme', 3), null, { dry: true }),
    ).toMatchObject({ state: 'would-be-made' });
    expect(checked).toEqual(['held-token']);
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
