import { describe, expect, it } from 'vitest';
import { TrackerError, TrackerRateLimited } from '../TrackerError';
import { brainAccessList, brainReaders, giveBrainAccess } from './brainAccess';
import type { GitHubClient } from './GitHubClient';

const ORG = 'contoso';
const BRAIN = 'webshop-brain';
const PAGE = 'https://github.com/contoso/webshop-brain/settings/access';

const WRITE = { pull: true, triage: true, push: true };
const READ = { pull: true, triage: true, push: false };
const team = (slug: string, more: object = { permissions: WRITE }) => ({
  slug,
  name: slug.toUpperCase(),
  ...more,
});
const person = (login: string, permissions: object = WRITE) => ({
  login,
  permissions,
});
const teamsOf = (repo: string) => `/repos/contoso/${repo}/teams`;
const peopleOf = (repo: string) =>
  `/repos/contoso/${repo}/collaborators?affiliation=direct`;
/** Everyone who can open the brain's repo, however they came by it. */
const ON_BRAIN = `/repos/contoso/${BRAIN}/collaborators?affiliation=all`;
const INVITED = `/repos/contoso/${BRAIN}/invitations`;

const refused = () => new TrackerError('http', 'Forbidden', 403);
const gone = () => new TrackerError('not-found', 'Not Found', 404);

/** A GitHub that answers by path; an Error is thrown, a list not named is empty. */
const github = (answers: Record<string, unknown> = {}) => {
  const calls: string[] = [];
  const sent: unknown[] = [];
  const answer = (key: string, fallback: unknown) => {
    calls.push(key);
    const a = key in answers ? answers[key] : fallback;
    if (a instanceof Error) throw a;
    return a;
  };
  const client = {
    restAll: async (at: string) => answer(at, []),
    rest: async (method: string, at: string, body?: unknown) => {
      if (body !== undefined) sent.push(body);
      if (method !== 'GET') return answer(`${method} ${at}`, undefined);
      return answer(at, at === '/user' ? { login: 'Me' } : {});
    },
  } as unknown as GitHubClient;
  const puts = () => calls.filter((c) => c.startsWith('PUT '));
  return { client, calls, sent, puts };
};

const scope = (
  repos: string[],
  ownerKind: 'organization' | 'user' = 'organization',
) => ({ owner: ORG, ownerKind, repos: async () => repos });

const rowsOf = async (
  client: GitHubClient,
  repos = ['webshop'],
  ownerKind: 'organization' | 'user' = 'organization',
) => {
  const list = await brainAccessList(client, scope(repos, ownerKind), BRAIN);
  if (list.status !== 'ok') throw new Error(list.status);
  return list.rows;
};

describe('brainAccessList', () => {
  it('gives a team and a person on two repos one row each, with both repo names', async () => {
    const { client } = github({
      [teamsOf('webshop')]: [team('dev')],
      [teamsOf('api')]: [team('dev', { permissions: READ })],
      [peopleOf('webshop')]: [person('bert', READ), person('me')],
      [peopleOf('api')]: [person('Bert')],
    });
    expect(
      await brainAccessList(client, scope(['webshop', 'api']), BRAIN),
    ).toEqual({
      status: 'ok',
      partial: false,
      pageUrl: PAGE,
      rows: [
        {
          id: 'team:contoso/dev',
          kind: 'team',
          name: 'DEV',
          writes: ['webshop'],
          reads: ['api'],
          has: null,
        },
        {
          id: 'user:bert',
          kind: 'person',
          name: 'bert',
          writes: ['api'],
          reads: ['webshop'],
          has: null,
        },
      ],
    });
  });

  it.each([
    ['no repos', []],
    ['the brain as its only repo', ['Webshop-Brain']],
  ])('has nobody to list with %s, and asks nothing', async (_, repos) => {
    const { client, calls } = github();
    expect(await brainAccessList(client, scope(repos), BRAIN)).toEqual({
      status: 'noRepos',
      pageUrl: PAGE,
    });
    expect(calls).toEqual([]);
  });

  it("does not take the brain's own repo as a source of rows", async () => {
    const { client } = github({ [peopleOf(BRAIN)]: [person('only-on-brain')] });
    expect(await rowsOf(client, ['webshop', BRAIN])).toEqual([]);
  });

  it.each([
    ['refused', refused()],
    ['not found', gone()],
  ])('cannot list when every repo is %s', async (_, error) => {
    const { client } = github({
      [teamsOf('webshop')]: error,
      [peopleOf('webshop')]: error,
      [teamsOf('api')]: error,
      [peopleOf('api')]: error,
    });
    expect(
      await brainAccessList(client, scope(['webshop', 'api']), BRAIN),
    ).toEqual({ status: 'cannotList', pageUrl: PAGE });
  });

  it("keeps the other repos' rows when one repo is refused", async () => {
    const { client } = github({
      [teamsOf('webshop')]: refused(),
      [peopleOf('webshop')]: refused(),
      [peopleOf('api')]: [person('bert')],
    });
    expect(await rowsOf(client, ['webshop', 'api'])).toMatchObject([
      { id: 'user:bert', writes: ['api'], reads: [] },
    ]);
  });

  it.each([
    ['teams are not found', { [teamsOf('api')]: gone() }],
    ['people are refused', { [peopleOf('api')]: refused() }],
  ])(
    "says the list may not be whole when one repo's %s",
    async (_, answers) => {
      const { client } = github({
        [peopleOf('webshop')]: [person('bert')],
        ...answers,
      });
      expect(
        await brainAccessList(client, scope(['webshop', 'api']), BRAIN),
      ).toMatchObject({ status: 'ok', partial: true });
    },
  );

  it("is whole under a person's account, which has no teams to read", async () => {
    const { client } = github({
      [teamsOf('webshop')]: gone(),
      [peopleOf('webshop')]: [person('bert')],
    });
    expect(
      await brainAccessList(client, scope(['webshop'], 'user'), BRAIN),
    ).toMatchObject({ status: 'ok', partial: false });
  });

  // 4: GitHub's secondary limit answers a burst of calls with a refusal.
  it('reads the repos a few at a time', async () => {
    let running = 0;
    let most = 0;
    const client = {
      restAll: async () => {
        most = Math.max(most, ++running);
        await new Promise((r) => setTimeout(r, 1));
        running--;
        return [];
      },
    } as unknown as GitHubClient;
    const repos = Array.from({ length: 20 }, (_, i) => `repo-${i}`);
    await brainAccessList(client, scope(repos), BRAIN);
    // Four repos, two lists each.
    expect(most).toBe(8);
  });

  it.each([
    ['a bad token', new TrackerError('unauthorized', 'Sign in again.', 401)],
    ['no answer', new TrackerError('unreachable', 'Could not reach GitHub.')],
    ['the request limit', new TrackerRateLimited('Try again later.', 403)],
  ])('throws on %s', async (_, error) => {
    const { client } = github({ [peopleOf('webshop')]: error });
    await expect(
      brainAccessList(client, scope(['webshop']), BRAIN),
    ).rejects.toBe(error);
  });

  it("asks for no teams under a person's account", async () => {
    const { client, calls } = github({
      [peopleOf('webshop')]: [person('bert')],
    });
    await rowsOf(client, ['webshop'], 'user');
    expect(calls.filter((c) => c.endsWith('/teams'))).toEqual([]);
  });

  it("says what each has on the brain's repo now", async () => {
    const { client } = github({
      [peopleOf('webshop')]: ['ann', 'bert', 'cas', 'dee'].map((l) =>
        person(l),
      ),
      [teamsOf('webshop')]: ['a', 'b', 'c', 'd'].map((s) => team(s)),
      [ON_BRAIN]: [person('Ann'), person('bert', READ)],
      [INVITED]: [{ invitee: { login: 'Cas' }, permissions: 'write' }],
      [teamsOf(BRAIN)]: [
        team('a', { permission: 'admin' }),
        team('b', { permission: 'triage' }),
        team('c', { permission: 'custom', permissions: WRITE }),
      ],
    });
    expect((await rowsOf(client)).map((r) => [r.id, r.has])).toEqual([
      ['team:contoso/a', 'write'],
      ['team:contoso/b', 'read'],
      ['team:contoso/c', 'write'],
      ['team:contoso/d', null],
      ['user:ann', 'write'],
      ['user:bert', 'read'],
      ['user:cas', 'invited'],
      ['user:dee', null],
    ]);
  });

  it('counts what someone has through the organization or a team, not only what was given to them', async () => {
    // Nobody here was added to the brain's repo itself: GitHub still says what each of them may do there.
    const { client, puts } = github({
      [peopleOf('webshop')]: ['owner', 'member', 'new'].map((l) => person(l)),
      [ON_BRAIN]: [person('owner', { admin: true }), person('member', READ)],
    });
    expect((await rowsOf(client)).map((r) => [r.id, r.has])).toEqual([
      ['user:member', 'read'],
      ['user:new', null],
      ['user:owner', 'write'],
    ]);
    expect(
      await giveBrainAccess(client, scope(['webshop']), BRAIN, [
        'user:owner',
        'user:member',
      ]),
    ).toEqual([
      { id: 'user:owner', ok: true, invited: false },
      { id: 'user:member', ok: true, invited: false },
    ]);
    expect(puts()).toEqual([
      `PUT /repos/contoso/${BRAIN}/collaborators/member`,
    ]);
  });

  it('names the people and teams before a later call can fail', async () => {
    const error = new TrackerError('unreachable', 'Could not reach GitHub.');
    const { client } = github({
      [teamsOf('webshop')]: [team('dev')],
      [peopleOf('webshop')]: [person('bert')],
      '/user': error,
    });
    const named: string[] = [];
    await expect(
      brainAccessList(client, scope(['webshop']), BRAIN, (v) =>
        named.push(...v),
      ),
    ).rejects.toBe(error);
    expect(named.sort()).toEqual(['DEV', 'bert', 'dev']);
  });
});

describe('giveBrainAccess', () => {
  const give = (
    client: GitHubClient,
    ids: string[],
    ownerKind: 'organization' | 'user' = 'organization',
  ) => giveBrainAccess(client, scope(['webshop'], ownerKind), BRAIN, ids);

  const putTeam = (slug: string) =>
    `PUT /orgs/contoso/teams/${slug}/repos/contoso/${BRAIN}`;
  const putPerson = (login: string) =>
    `PUT /repos/contoso/${BRAIN}/collaborators/${login}`;

  it('gives a team and a person the right to write', async () => {
    const { client, puts, sent } = github({
      [teamsOf('webshop')]: [team('dev')],
      [peopleOf('webshop')]: [person('bert')],
    });
    expect(await give(client, ['user:bert', 'team:contoso/dev'])).toEqual([
      { id: 'user:bert', ok: true, invited: false },
      { id: 'team:contoso/dev', ok: true, invited: false },
    ]);
    expect(puts()).toEqual([putPerson('bert'), putTeam('dev')]);
    expect(sent).toEqual([{ permission: 'push' }, { permission: 'push' }]);
  });

  it('gives each its own result, in the order asked, when one fails', async () => {
    const { client } = github({
      [peopleOf('webshop')]: ['ann', 'bert', 'cas'].map((l) => person(l)),
      [putPerson('bert')]: refused(),
      [putPerson('cas')]: new TrackerError('conflict', 'No seats left', 422),
    });
    expect(await give(client, ['user:cas', 'user:bert', 'user:ann'])).toEqual([
      { id: 'user:cas', ok: false, message: 'No seats left' },
      {
        id: 'user:bert',
        ok: false,
        message:
          'GitHub did not let you give this access. You need to be an admin of contoso/webshop-brain.',
      },
      { id: 'user:ann', ok: true, invited: false },
    ]);
  });

  it('says that an outside person is invited', async () => {
    const { client } = github({
      [peopleOf('webshop')]: [person('guest')],
      [putPerson('guest')]: { id: 12 },
    });
    expect(await give(client, ['user:guest'])).toEqual([
      { id: 'user:guest', ok: true, invited: true },
    ]);
  });

  it('sends nothing for someone who has write or more', async () => {
    const { client, puts } = github({
      [peopleOf('webshop')]: [person('ann'), person('cas')],
      [teamsOf('webshop')]: [team('dev')],
      [ON_BRAIN]: [person('ann', { admin: true })],
      [INVITED]: [{ invitee: { login: 'cas' }, permissions: 'admin' }],
      [teamsOf(BRAIN)]: [team('dev', { permission: 'maintain' })],
    });
    expect(
      await give(client, ['user:ann', 'user:cas', 'team:contoso/dev']),
    ).toEqual([
      { id: 'user:ann', ok: true, invited: false },
      { id: 'user:cas', ok: true, invited: true },
      { id: 'team:contoso/dev', ok: true, invited: false },
    ]);
    expect(puts()).toEqual([]);
  });

  it('raises someone who may only read, and keeps them invited', async () => {
    const { client, puts } = github({
      [peopleOf('webshop')]: [person('cas')],
      [teamsOf('webshop')]: [team('dev')],
      [INVITED]: [{ invitee: { login: 'cas' }, permissions: 'read' }],
      [teamsOf(BRAIN)]: [team('dev', { permission: 'triage' })],
    });
    expect(await give(client, ['user:cas', 'team:contoso/dev'])).toEqual([
      { id: 'user:cas', ok: true, invited: true },
      { id: 'team:contoso/dev', ok: true, invited: false },
    ]);
    expect(puts()).toEqual([putPerson('cas'), putTeam('dev')]);
  });

  it('invites anew someone whose invitation has run out', async () => {
    const { client, puts } = github({
      [peopleOf('webshop')]: [person('cas')],
      [INVITED]: [
        { invitee: { login: 'cas' }, permissions: 'write', expired: true },
      ],
      [putPerson('cas')]: { id: 13 },
    });
    expect(await give(client, ['user:cas'])).toEqual([
      { id: 'user:cas', ok: true, invited: true },
    ]);
    expect(puts()).toEqual([putPerson('cas')]);
  });

  it('sends nothing to someone who may read and has an invitation to write', async () => {
    const { client, puts } = github({
      [peopleOf('webshop')]: [person('cas')],
      [ON_BRAIN]: [person('cas', READ)],
      [INVITED]: [{ invitee: { login: 'cas' }, permissions: 'admin' }],
    });
    expect((await rowsOf(client)).map((r) => r.has)).toEqual(['invited']);
    expect(await give(client, ['user:cas'])).toEqual([
      { id: 'user:cas', ok: true, invited: true },
    ]);
    expect(puts()).toEqual([]);
  });

  // 3: a list that was refused says nothing about who is on the project.
  const NOT_LISTED =
    "GitHub did not list this project's people just now. Try again.";

  it.each([
    ['every list is refused', ['webshop']],
    ["one repo's list is refused", ['webshop', 'api']],
  ])('does not say someone has gone when %s', async (_, repos) => {
    const { client, puts } = github({
      [teamsOf('webshop')]: refused(),
      [peopleOf('webshop')]: refused(),
    });
    expect(
      await giveBrainAccess(client, scope(repos), BRAIN, ['user:bert']),
    ).toEqual([{ id: 'user:bert', ok: false, message: NOT_LISTED }]);
    expect(puts()).toEqual([]);
  });

  // 5: after either, every further call would fail too, and a rate limit grows longer by asking.
  it.each([
    ['the request limit', new TrackerRateLimited('Try again at 12:00.', 403)],
    ['a bad token', new TrackerError('unauthorized', 'Sign in again.', 401)],
  ])('stops calling after %s', async (_, error) => {
    const { client, puts } = github({
      [peopleOf('webshop')]: ['ann', 'bert', 'cas'].map((l) => person(l)),
      [putPerson('bert')]: error,
    });
    const failed = (id: string) => ({ id, ok: false, message: error.message });
    expect(await give(client, ['user:ann', 'user:bert', 'user:cas'])).toEqual([
      { id: 'user:ann', ok: true, invited: false },
      failed('user:bert'),
      failed('user:cas'),
    ]);
    expect(puts()).toEqual([putPerson('ann'), putPerson('bert')]);
  });

  // 2: the one not seen may be past the cut, with more than would be sent.
  const full = <T>(make: (i: number) => T) =>
    Array.from({ length: 10_000 }, (_, i) => make(i));

  it.each([
    ['people', { [ON_BRAIN]: full((i) => person(`p${i}`)) }, 'user:bert'],
    [
      'invitations',
      { [INVITED]: full((i) => ({ invitee: { login: `p${i}` } })) },
      'user:bert',
    ],
    [
      'teams',
      { [teamsOf(BRAIN)]: full((i) => team(`t${i}`)) },
      'team:contoso/dev',
    ],
  ])(
    "sends nothing when the list of the brain's %s is cut short",
    async (_, answers, id) => {
      const { client, puts } = github({
        [peopleOf('webshop')]: [person('bert')],
        [teamsOf('webshop')]: [team('dev')],
        ...answers,
      });
      expect(await give(client, [id])).toEqual([
        { id, ok: false, message: UNREAD },
      ]);
      expect(puts()).toEqual([]);
    },
  );

  const UNREAD =
    'Shellie could not see what access they have now, so it left it as it is.';

  it.each([
    ['their collaborators', { [ON_BRAIN]: refused() }, 'user:bert'],
    ['their invitations', { [INVITED]: gone() }, 'user:bert'],
    [
      'whether a reader was invited to more',
      { [ON_BRAIN]: [person('bert', READ)], [INVITED]: refused() },
      'user:bert',
    ],
    ['its teams', { [teamsOf(BRAIN)]: refused() }, 'team:contoso/dev'],
    [
      "the team's right",
      { [teamsOf(BRAIN)]: [team('dev', { permission: 'custom' })] },
      'team:contoso/dev',
    ],
  ])(
    "sends nothing when the brain's repo does not tell %s",
    async (_, answers, id) => {
      const { client, puts } = github({
        [peopleOf('webshop')]: [person('bert')],
        [teamsOf('webshop')]: [team('dev')],
        ...answers,
      });
      expect(await give(client, [id])).toEqual([
        { id, ok: false, message: UNREAD },
      ]);
      expect(puts()).toEqual([]);
    },
  );

  it('sends nothing for an id that is not in the list, and takes each id once', async () => {
    const { client, puts } = github({
      [peopleOf('webshop')]: [person('bert'), person('me')],
    });
    const not = (id: string) => ({
      id,
      ok: false,
      message: "Not one of this project's people any more",
    });
    expect(
      await give(client, [
        'user:mallory',
        'user:me',
        'team:contoso/other',
        'user:bert/../../x',
        'user:bert',
        'user:bert',
      ]),
    ).toEqual([
      not('user:mallory'),
      not('user:me'),
      not('team:contoso/other'),
      not('user:bert/../../x'),
      { id: 'user:bert', ok: true, invited: false },
    ]);
    expect(puts()).toEqual([putPerson('bert')]);
  });

  it('encodes what goes into a path', async () => {
    const { client, puts } = github({
      [peopleOf('webshop')]: [person('a b')],
      [teamsOf('webshop')]: [team('x/y')],
    });
    await give(client, ['user:a b', 'team:contoso/x/y']);
    expect(puts()).toEqual([putPerson('a%20b'), putTeam('x%2Fy')]);
  });
});

describe('brainReaders', () => {
  const org = (answer: unknown) =>
    brainReaders(github({ '/orgs/contoso': answer }).client, {
      owner: ORG,
      ownerKind: 'organization',
    });

  it("is by invitation under a person's account", async () => {
    const { client, calls } = github();
    expect(
      await brainReaders(client, { owner: 'dries', ownerKind: 'user' }),
    ).toEqual({ invited: true });
    expect(calls).toEqual([]);
  });

  it('is by invitation where members get no right by default', async () => {
    expect(await org({ default_repository_permission: 'none' })).toEqual({
      invited: true,
    });
  });

  it('is everyone where members may read by default', async () => {
    expect(await org({ default_repository_permission: 'read' })).toEqual({
      everyone: ORG,
    });
  });

  it.each([
    ['GitHub does not say', { login: ORG }],
    ['GitHub says null', { default_repository_permission: null }],
    ['the call fails', refused()],
  ])('is unknown when %s', async (_, answer) => {
    expect(await org(answer)).toEqual({ unknown: ORG });
  });
});
