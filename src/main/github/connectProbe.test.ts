import { describe, expect, it } from 'vitest';
import { fakeGithub, type FakeAnswer } from '../test-helpers/fakeGithub';
import { TrackerError } from '../trackers/TrackerError';
import { blockedBy, connectProbe } from './connectProbe';

const ME = { 'GET /user': { body: { login: 'anna-x', name: 'Anna' } } };

const board = (
  number: number,
  title: string,
  fields: unknown[],
  closed = false,
) => ({
  number,
  id: `PVT_${number}`,
  title,
  closed,
  fields: { nodes: fields },
});
const STATUS = {
  __typename: 'ProjectV2SingleSelectField',
  id: 'F_status',
  name: 'Status',
};
const SPRINT = {
  __typename: 'ProjectV2IterationField',
  id: 'F_sprint',
  name: 'Sprint',
};

const boardsOf = (nodes: unknown[]) => (): FakeAnswer => ({
  body: {
    data: {
      repositoryOwner: {
        __typename: 'Organization',
        projectsV2: { nodes },
      },
    },
  },
});

describe('connectProbe', () => {
  it('refuses a fine-grained token before asking GitHub anything', () => {
    const gh = fakeGithub(ME);
    let thrown: unknown;
    try {
      connectProbe('github_pat_11ABC', gh.fetch);
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(TrackerError);
    expect(thrown).toMatchObject({
      kind: 'http',
      message:
        'This is a fine-grained token. Shellie needs a classic token, because fine-grained tokens cannot reach every Projects board.',
    });
    expect(gh.calls).toEqual([]);
  });

  it('a revoked token is an error for the boards, not a note', async () => {
    const gh = fakeGithub(ME, () => ({ status: 401, body: {} }));
    await expect(
      connectProbe('ghp_x', gh.fetch).boards('acme'),
    ).rejects.toMatchObject({ kind: 'unauthorized' });
  });

  it('lists the user first, then the organizations, with the token on every call', async () => {
    const gh = fakeGithub({
      ...ME,
      'GET /user/orgs': { body: [{ login: 'acme' }, { login: 'globex' }] },
    });
    expect(await connectProbe('ghp_x', gh.fetch).owners()).toEqual({
      login: 'anna-x',
      owners: [
        { login: 'anna-x', kind: 'user' },
        { login: 'acme', kind: 'organization' },
        { login: 'globex', kind: 'organization' },
      ],
      missingScopes: [],
    });
    expect(gh.calls.every((c) => c.auth === 'Bearer ghp_x')).toBe(true);
  });

  it('says who the person is, with the address GitHub keeps for who hides theirs', async () => {
    const who = (body: object) =>
      connectProbe(
        'ghp_x',
        fakeGithub({ 'GET /user': { body } }).fetch,
      ).person();
    expect(
      await who({ id: 7, login: 'anna-x', name: 'Anna', email: 'a@b.be' }),
    ).toEqual({ name: 'Anna', email: 'a@b.be' });
    expect(
      await who({ id: 7, login: 'anna-x', name: null, email: null }),
    ).toEqual({
      name: 'anna-x',
      email: '7+anna-x@users.noreply.github.com',
    });
  });

  it('says which scopes the token lacks', async () => {
    const gh = fakeGithub({ ...ME, 'GET /user/orgs': { body: [] } });
    gh.token.scopes = 'repo, read:project';
    expect(
      (await connectProbe('ghp_x', gh.fetch).owners()).missingScopes,
    ).toEqual(['project', 'read:org']);
  });

  it('asks read:org when the scopes lack it, even when the organizations were listed', async () => {
    const gh = fakeGithub({ ...ME, 'GET /user/orgs': { body: [] } });
    gh.token.scopes = 'repo, project';
    expect(
      (await connectProbe('ghp_x', gh.fetch).owners()).missingScopes,
    ).toEqual(['read:org']);
    gh.token.scopes = 'repo, project, admin:org';
    expect(
      (await connectProbe('ghp_x', gh.fetch).owners()).missingScopes,
    ).toEqual([]);
    gh.token.scopes = 'repo, project, write:org';
    expect(
      (await connectProbe('ghp_x', gh.fetch).owners()).missingScopes,
    ).toEqual([]);
  });

  it('asks read:org when listing organizations was refused, and still lists the user', async () => {
    const gh = fakeGithub({
      ...ME,
      'GET /user/orgs': { status: 403, body: { message: 'Forbidden' } },
    });
    gh.token.scopes = 'repo, project';
    expect(await connectProbe('ghp_x', gh.fetch).owners()).toEqual({
      login: 'anna-x',
      owners: [{ login: 'anna-x', kind: 'user' }],
      missingScopes: ['read:org'],
    });
  });

  it('finds nothing missing when GitHub names no scopes', async () => {
    const gh = fakeGithub({ ...ME, 'GET /user/orgs': { body: [] } });
    gh.token.scopes = null;
    expect(
      (await connectProbe('ghp_x', gh.fetch).owners()).missingScopes,
    ).toEqual([]);
  });

  it('a rejected token is an error, not an empty list', async () => {
    const gh = fakeGithub({ 'GET /user': { status: 401, body: {} } });
    await expect(connectProbe('ghp_x', gh.fetch).owners()).rejects.toThrow(
      /rejected the token/,
    );
  });

  it("lists the owner's open boards with their Status and iteration fields", async () => {
    let asked: Record<string, unknown> = {};
    const gh = fakeGithub(ME, (_q, v) => {
      asked = v;
      return boardsOf([
        board(3, 'Shellie Test', [
          { __typename: 'ProjectV2Field' },
          SPRINT,
          { ...SPRINT, id: 'F_later', name: 'Later' },
          STATUS,
        ]),
        board(4, 'Old', [STATUS], true),
        board(5, 'Plain', [{ ...STATUS, id: 'F_prio', name: 'Priority' }]),
        null,
      ])();
    });
    expect(await connectProbe('ghp_x', gh.fetch).boards('acme')).toEqual({
      boards: [
        {
          number: 3,
          id: 'PVT_3',
          title: 'Shellie Test',
          statusFieldId: 'F_status',
          iterationFieldId: 'F_sprint',
        },
        {
          number: 5,
          id: 'PVT_5',
          title: 'Plain',
          statusFieldId: null,
          iterationFieldId: null,
        },
      ],
      note: null,
    });
    expect(asked).toEqual({ login: 'acme' });
  });

  it('says to authorise the token when single sign-on refuses it', async () => {
    const gh = fakeGithub(ME, () => ({
      body: {
        data: { repositoryOwner: null },
        errors: [
          {
            type: 'FORBIDDEN',
            message:
              'Resource protected by organization SAML enforcement. You must grant your OAuth token access to this organization.',
          },
        ],
      },
    }));
    expect(await connectProbe('ghp_x', gh.fetch).boards('acme')).toEqual({
      boards: [],
      note: 'Authorise this token for acme, then try again: https://github.com/orgs/acme/sso',
    });
  });

  it('uses the address GitHub gives for single sign-on', async () => {
    const gh = fakeGithub(ME, () => ({
      status: 403,
      body: { message: 'Forbidden' },
      headers: {
        'x-github-sso':
          'required; url=https://github.com/orgs/acme/sso?authorization_request=abc',
      },
    }));
    expect((await connectProbe('ghp_x', gh.fetch).boards('acme')).note).toBe(
      'Authorise this token for acme, then try again: https://github.com/orgs/acme/sso?authorization_request=abc',
    );
  });

  it("gives GitHub's message for another refusal", async () => {
    const gh = fakeGithub(ME, () => ({
      body: {
        data: null,
        errors: [
          {
            type: 'INSUFFICIENT_SCOPES',
            message:
              "Your token has not been granted the required scopes to execute this query. The 'projectsV2' field requires one of the following scopes: ['read:project'].",
          },
        ],
      },
    }));
    expect(await connectProbe('ghp_x', gh.fetch).boards('acme')).toEqual({
      boards: [],
      note: 'The token is missing these scopes: read:project. Make a token with them, then update it.',
    });
  });

  it('an unreachable GitHub is an error, not a note', async () => {
    const fetchImpl = (async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    await expect(
      connectProbe('ghp_x', fetchImpl).boards('acme'),
    ).rejects.toThrow(/Could not reach GitHub/);
  });
});

describe('repositories', () => {
  const repo = (name: string, over: Record<string, unknown> = {}) => ({
    name,
    owner: { login: 'acme', type: 'Organization' },
    private: true,
    clone_url: `https://github.com/acme/${name}.git`,
    default_branch: 'main',
    has_issues: true,
    archived: false,
    pushed_at: '2026-12-30T10:00:00Z',
    ...over,
  });
  const LIST =
    'GET /user/repos?affiliation=owner,collaborator,organization_member&sort=pushed&per_page=100';

  it('lists what the sign-in reaches, without archived ones', async () => {
    const gh = fakeGithub({
      [LIST]: {
        body: [
          repo('kwito'),
          repo('shop-brain', { topics: ['shellie-brain'] }),
          repo('old', { archived: true }),
          repo('new', {
            has_issues: false,
            private: false,
            pushed_at: null,
            owner: { login: 'anna-x', type: 'User' },
          }),
        ],
      },
    });
    const r = await connectProbe('ghp_x', gh.fetch).repositories();
    expect(r).toEqual({
      more: false,
      repositories: [
        {
          owner: 'acme',
          ownerKind: 'organization',
          name: 'kwito',
          private: true,
          address: 'https://github.com/acme/kwito.git',
          defaultBranch: 'main',
          issues: true,
          mayPush: false,
          pushedAt: '2026-12-30T10:00:00Z',
          brain: false,
        },
        expect.objectContaining({ name: 'shop-brain', brain: true }),
        expect.objectContaining({
          owner: 'anna-x',
          ownerKind: 'user',
          private: false,
          issues: false,
          pushedAt: null,
        }),
      ],
    });
  });

  it('gives the brains of an owner, and how many it could not read', async () => {
    const gh = fakeGithub({
      'GET /orgs/acme/repos?type=all&per_page=100': {
        body: [
          repo('kwito'),
          repo('shop-brain', { topics: ['shellie-brain'] }),
          repo('shut-brain', { topics: ['shellie-brain'] }),
          repo('empty', { topics: ['shellie-brain'] }),
        ],
      },
      'GET /repos/acme/shop-brain/contents/brain/origin.json': {
        body: {
          content: Buffer.from(
            JSON.stringify({
              format: 1,
              organizationUrl: 'https://github.com/acme',
              project: 'Shop',
              name: 'Shop brain',
              keeper: { installId: 'i', name: 'Ann' },
              sharedAt: '2027-01-01T09:00:00.000Z',
            }),
          ).toString('base64'),
        },
      },
      'GET /repos/acme/shut-brain/contents/brain/origin.json': { status: 502 },
    });
    const r = await connectProbe('ghp_x', gh.fetch).brains(
      'acme',
      'organization',
    );
    expect(r.unread).toBe(1);
    expect(r.brains.map((b) => b.name)).toEqual(['Shop brain']);
  });

  it('says when there are more than it shows', async () => {
    let page = 0;
    const gh = fakeGithub({}, undefined, () => ({
      body: Array.from({ length: 100 }, (_, i) => repo(`r${page * 100 + i}`)),
      headers: {
        link: `<https://api.github.com/user/repos?page=${++page + 1}>; rel="next"`,
      },
    }));
    const r = await connectProbe('ghp_x', gh.fetch).repositories();
    expect(r.repositories).toHaveLength(1000);
    expect(r.more).toBe(true);
  });

  it('gives one repository as GitHub names it now', async () => {
    const gh = fakeGithub({
      'GET /repos/acme/old-name': { body: repo('kwito') },
    });
    expect(
      await connectProbe('ghp_x', gh.fetch).repository('acme', 'old-name'),
    ).toMatchObject({ owner: 'acme', name: 'kwito' });
  });

  it('says that it is not there, or not to be seen', async () => {
    const gh = fakeGithub({});
    await expect(
      connectProbe('ghp_x', gh.fetch).repository('acme', 'gone'),
    ).rejects.toMatchObject({
      kind: 'not-found',
      message:
        'GitHub has no repository acme/gone, or this sign-in cannot see it.',
    });
  });

  it('keeps the page that authorises the token for single sign-on', async () => {
    const gh = fakeGithub({
      'GET /repos/acme/kwito': {
        status: 403,
        headers: {
          'x-github-sso': 'required; url=https://github.com/orgs/acme/sso?x=1',
        },
        body: { message: 'Resource protected by organization SAML' },
      },
    });
    await expect(
      connectProbe('ghp_x', gh.fetch).repository('acme', 'kwito'),
    ).rejects.toMatchObject({
      hint: 'sso',
      message: expect.stringContaining('https://github.com/orgs/acme/sso'),
    });
  });
});

describe('an organization that keeps Shellie out', () => {
  const RESTRICTED = {
    status: 403,
    body: {
      message:
        'Although you appear to have the correct authorization credentials, the `acme` organization has enabled OAuth App access restrictions, meaning that data access to third-parties is limited.',
    },
  };
  const SSO = {
    status: 403,
    headers: {
      'x-github-sso': 'required; url=https://github.com/orgs/corp/sso?a=1',
    },
    body: { message: 'Resource protected by organization SAML enforcement.' },
  };

  it('tells an approval from a company sign-in, and leaves the others out', async () => {
    const gh = fakeGithub({
      'GET /orgs/acme/repos?per_page=1': RESTRICTED,
      'GET /orgs/corp/repos?per_page=1': SSO,
      'GET /orgs/open/repos?per_page=1': { body: [] },
      'GET /orgs/odd/repos?per_page=1': {
        status: 500,
        body: { message: 'Oops' },
      },
    });
    expect(
      await connectProbe('ghp_x', gh.fetch).blocked([
        'acme',
        'corp',
        'open',
        'odd',
      ]),
    ).toEqual([
      { owner: 'acme', why: 'approval', url: null },
      {
        owner: 'corp',
        why: 'sign-in',
        url: 'https://github.com/orgs/corp/sso?a=1',
      },
    ]);
  });

  it('says it of one repository too', async () => {
    const gh = fakeGithub({
      'GET /repos/acme/kwito': RESTRICTED,
      'GET /repos/corp/site': SSO,
    });
    const why = (owner: string, name: string) =>
      connectProbe('ghp_x', gh.fetch)
        .repository(owner, name)
        .then(
          () => null,
          (e: unknown) => blockedBy(e, owner),
        );
    expect(await why('acme', 'kwito')).toEqual({
      owner: 'acme',
      why: 'approval',
      url: null,
    });
    expect((await why('corp', 'site'))?.why).toBe('sign-in');
    expect(await why('acme', 'gone')).toBeNull();
  });
});
