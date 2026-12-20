import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { Connection, SprintItem } from '../../shared/types';
import { AdoError, type RawHomePr } from '../services/AdoClient';
import { TokenUnavailableError } from '../services/ConnectionStore';
import { NO_WIKI_CLONES } from '../test-helpers/trackerParts';
import { fakeGithub } from '../test-helpers/fakeGithub';
import { adoHomeRow } from '../trackers/azure/pulls';
import { GitHubClient } from '../trackers/github/GitHubClient';
import { GitHubTracker } from '../trackers/GitHubTracker';
import type { HomePrRow } from '../trackers/Tracker';
import { TrackerError } from '../trackers/TrackerError';
import { HomeService, type HomeDeps, type HomeTracker } from './HomeService';

/** Home's tracker reads, flat, so a test overrides one by name. */
type HomeClient = {
  myId: HomeTracker['repos']['myId'];
  myTeams: HomeTracker['repos']['myTeams'];
  current: NonNullable<HomeTracker['sprints']>['current'];
  mine: NonNullable<HomeTracker['sprints']>['mine'];
  active: HomeTracker['pulls']['active'];
};

const asTracker = (f: HomeClient): HomeTracker => ({
  sprints: { current: f.current, mine: f.mine },
  pulls: { active: f.active },
  repos: { myId: f.myId, myTeams: f.myTeams },
});

const conn = (id: string): Connection => ({
  id,
  name: id,
  organizationUrl: `https://dev.azure.com/${id}`,
  project: 'P',
  user: null,
  status: 'ok',
  checkedAt: null,
  userUniqueName: null,
  provider: 'azure-devops' as const,
  workItemOnStart: {
    moveToInProgress: true,
    assignToMe: true,
    stateOverrides: {},
  },
});

const item = (
  id: number,
  iterationPath: string,
  state = 'To Do',
): SprintItem => ({
  id: String(id),
  type: 'Issue',
  title: `Item ${id}`,
  state,
  areaPath: 'P',
  iterationPath,
  assignedTo: 'Me',
  url: `https://x/${id}`,
  project: null,
  tags: [],
  remainingWork: null,
  originalEstimate: null,
  completedWork: null,
});

/** An Azure DevOps pull request as its tracker gives it to Home. */
const pr = (id: number, over: Partial<RawHomePr> = {}): HomePrRow =>
  adoHomeRow(
    {
      pullRequestId: id,
      title: `PR ${id}`,
      creationDate: `2026-10-${10 + id}T00:00:00Z`,
      repository: { name: 'web' },
      createdBy: { id: 'anna', displayName: 'Anna' },
      reviewers: [],
      ...over,
    },
    'https://dev.azure.com/a',
    'P',
  )!;

/** A client where every call works; tests override single methods. */
function fakeClient(over: Partial<HomeClient> = {}): HomeClient {
  return {
    myId: async () => 'me',
    myTeams: async () => [{ id: 't1', name: 'Team 1' }],
    current: async () => ({
      id: 'i1',
      name: 'Sprint 1',
      path: 'P\\Sprint 1',
      startDate: null,
      finishDate: '2026-10-23T00:00:00Z',
    }),
    mine: async () => [1, 2].map((id) => item(id, 'P\\Sprint 1')),
    active: async () => [],
    ...over,
  };
}

function service(
  connections: Connection[],
  clients: Record<string, HomeClient>,
  file = path.join(
    mkdtempSync(path.join(os.tmpdir(), 'shellie-home-')),
    'home.json',
  ),
  extra: Partial<HomeDeps> = {},
) {
  const built: {
    connections: number;
    failed: number;
    failures: { kind: string }[];
  }[] = [];
  const home = new HomeService({
    file,
    connections: () => connections,
    tracker: (id) => asTracker(clients[id]),
    now: () => new Date('2026-10-17T09:12:00Z'),
    timeoutMs: 200,
    onBuilt: (_s, info) => built.push(info),
    ...extra,
  });
  return { home, file, built };
}

describe('HomeService', () => {
  it('builds a sprint card per iteration holding my items', async () => {
    const { home } = service([conn('a')], { a: fakeClient() });
    const s = await home.refresh();
    expect(s.connections[0]).toMatchObject({
      connectionId: 'a',
      status: 'ok',
      error: null,
      fetchedAt: '2026-10-17T09:12:00.000Z',
      sprintsError: null,
    });
    expect(s.connections[0].sprints).toHaveLength(1);
    expect(s.connections[0].sprints[0].items.map((i) => i.id)).toEqual([
      '1',
      '2',
    ]);
  });

  describe('a GitHub connection', () => {
    const gh: Connection = {
      ...conn('g'),
      organizationUrl: 'https://github.com/acme',
      project: 'Shellie Test',
      provider: 'github',
      github: { owner: 'acme', ownerKind: 'organization', board: null },
    };
    const sprint2 = {
      id: 'it2',
      name: 'Sprint 2',
      path: 'it2',
      startDate: '2026-10-12',
      finishDate: '2026-10-25',
    };
    /** GitHub's tracker: no teams and no pull requests unless a test says. */
    const githubClient = (over: Partial<HomeClient> = {}): HomeClient =>
      fakeClient({
        myTeams: async () => [],
        current: async () => sprint2,
        mine: async () => [
          item(7, 'it2'),
          item(8, 'it2', 'Closed'),
          item(9, 'it1'),
        ],
        ...over,
      });

    it('shows beside an Azure DevOps one: its current sprint of no team and my items', async () => {
      const asked: { current: unknown[]; mine: string[][] } = {
        current: [],
        mine: [],
      };
      const through: string[] = [];
      const { home, built } = service(
        [conn('a'), gh],
        {
          a: fakeClient(),
          g: githubClient({
            current: async (...args) => {
              asked.current.push(args);
              return sprint2;
            },
            mine: async (_p, sprints) => {
              asked.mine.push(sprints.map((s) => s.path));
              return [item(7, 'it2'), item(8, 'it2', 'Closed')];
            },
          }),
        },
        undefined,
        {
          withConnection: (id, run) => {
            through.push(id);
            return run();
          },
        },
      );
      const s = await home.refresh();
      expect(s.connections.map((c) => c.connectionId)).toEqual(['a', 'g']);
      const g = s.connections[1];
      expect(g).toMatchObject({
        connectionId: 'g',
        name: 'g',
        project: 'Shellie Test',
        status: 'ok',
        error: null,
        sprintsError: null,
        reviews: [],
        teamReviews: [],
        myPrs: [],
        prsError: null,
      });
      expect(g.sprints).toEqual([
        {
          iterationId: 'it2',
          name: 'Sprint 2',
          path: 'it2',
          startDate: '2026-10-12',
          finishDate: '2026-10-25',
          items: [item(7, 'it2'), item(8, 'it2', 'Closed')],
        },
      ]);
      // No team: GitHub's current sprint is the board's.
      expect(asked.current).toEqual([['Shellie Test']]);
      expect(asked.mine).toEqual([['it2']]);
      expect(through.filter((id) => id === 'g')).toHaveLength(2);
      expect(built[0]).toMatchObject({
        connections: 2,
        failed: 0,
        failures: [],
      });
    });

    it('with no sprints part shows with no sprints and reads only its pull requests', async () => {
      const through: string[] = [];
      const { home, built } = service([gh], {}, undefined, {
        tracker: () => ({
          ...asTracker(
            githubClient({
              active: async (_p, c) =>
                'creatorId' in c
                  ? [pr(5, { createdBy: { id: 'me', displayName: 'Me' } })]
                  : [],
            }),
          ),
          sprints: null,
        }),
        withConnection: (id, run) => {
          through.push(id);
          return run();
        },
      });
      const g = (await home.refresh()).connections[0];
      expect(g).toMatchObject({
        status: 'ok',
        sprints: [],
        sprintsError: null,
        prsError: null,
      });
      expect(g.myPrs.map((p) => p.id)).toEqual([5]);
      expect(through).toEqual([]);
      expect(built[0].failures).toEqual([]);
    });

    it('lists a review request, a team review request and my pull request from GitHub', async () => {
      const searched: string[] = [];
      const pull = (n: number, repo: string, over: object = {}) => ({
        number: n,
        title: `PR ${n}`,
        url: `https://github.com/acme/${repo}/pull/${n}`,
        createdAt: `2026-10-1${n}T00:00:00Z`,
        isDraft: false,
        mergeable: 'MERGEABLE',
        repository: { name: repo },
        author: { login: 'anna', name: 'Anna' },
        reviewRequests: { nodes: [] },
        latestReviews: { nodes: [] },
        ...over,
      });
      const gh2 = fakeGithub(
        {
          'GET /user': { body: { login: 'me' } },
          'GET /user/teams': {
            body: [
              { name: 'Web', slug: 'web', organization: { login: 'acme' } },
              { name: 'Else', slug: 'x', organization: { login: 'other' } },
            ],
          },
        },
        (_q, v) => {
          const q = String(v.q);
          searched.push(q);
          const nodes = q.includes('team-review-requested:acme/web')
            ? [
                pull(3, 'api', {
                  reviewRequests: {
                    nodes: [
                      {
                        requestedReviewer: {
                          __typename: 'Team',
                          combinedSlug: 'acme/web',
                        },
                      },
                    ],
                  },
                }),
                // I am asked by name too: it is in my reviews, not the team's.
                pull(1, 'web', {
                  reviewRequests: {
                    nodes: [
                      {
                        requestedReviewer: { __typename: 'User', login: 'me' },
                      },
                    ],
                  },
                }),
              ]
            : q.includes('user-review-requested:me')
              ? [
                  // Asked of my team only: GitHub may still answer it here; it is the team's.
                  pull(3, 'api', {
                    reviewRequests: {
                      nodes: [
                        {
                          requestedReviewer: {
                            __typename: 'Team',
                            combinedSlug: 'acme/web',
                          },
                        },
                      ],
                    },
                  }),
                  pull(1, 'web', {
                    mergeable: 'CONFLICTING',
                    reviewRequests: {
                      nodes: [
                        {
                          requestedReviewer: {
                            __typename: 'User',
                            login: 'me',
                          },
                        },
                      ],
                    },
                  }),
                ]
              : q.includes('author:me')
                ? [
                    pull(2, 'web', {
                      isDraft: true,
                      author: { login: 'me', name: null },
                      latestReviews: {
                        nodes: [
                          { state: 'APPROVED', author: { login: 'tom' } },
                          {
                            state: 'CHANGES_REQUESTED',
                            author: { login: 'eve' },
                          },
                        ],
                      },
                    }),
                  ]
                : [];
          return { body: { data: { search: { nodes } } } };
        },
      );
      const tracker = new GitHubTracker(
        new GitHubClient(async () => 't', gh2.fetch),
        {
          owner: 'acme',
          ownerKind: 'organization',
          board: null,
          repos: async () => ['web', 'api'],
        },
        NO_WIKI_CLONES,
      );
      const { home } = service([gh], {}, undefined, {
        tracker: () => tracker,
      });
      const g = (await home.refresh()).connections[0];
      expect(g).toMatchObject({
        status: 'ok',
        provider: 'github',
        prsError: null,
        sprints: [],
      });
      expect(g.reviews).toEqual([
        {
          id: 1,
          repo: 'web',
          title: 'PR 1',
          author: 'Anna',
          authorId: 'anna',
          createdAt: '2026-10-11T00:00:00Z',
          isDraft: false,
          conflicts: true,
          myVote: 0,
          votes: { approved: 0, waiting: 0, rejected: 0 },
          url: 'https://github.com/acme/web/pull/1',
        },
      ]);
      expect(g.teamReviews).toEqual([
        expect.objectContaining({
          id: 3,
          repo: 'api',
          myVote: null,
          url: 'https://github.com/acme/api/pull/3',
        }),
      ]);
      expect(g.myPrs).toEqual([
        expect.objectContaining({
          id: 2,
          author: 'me',
          authorId: 'me',
          isDraft: true,
          votes: { approved: 1, waiting: 1, rejected: 0 },
        }),
      ]);
      // Only the project's repositories, and only my teams of the owner.
      expect(searched.sort()).toEqual([
        'is:pr is:open author:me repo:acme/web repo:acme/api',
        'is:pr is:open team-review-requested:acme/web repo:acme/web repo:acme/api',

        'is:pr is:open user-review-requested:me repo:acme/web repo:acme/api',
      ]);
    });

    it('a failing pull request read sets prsError and keeps the connection and the lists shown before', async () => {
      let fail = false;
      const through: string[] = [];
      const { home, built } = service(
        [gh],
        {
          g: githubClient({
            active: async (_p, c) => {
              if (fail) throw new TrackerError('http', 'Search failed');
              return 'creatorId' in c
                ? [pr(5, { createdBy: { id: 'me', displayName: 'Me' } })]
                : [];
            },
          }),
        },
        undefined,
        {
          withConnection: (id, run) => {
            through.push(id);
            return run();
          },
        },
      );
      await home.refresh();
      fail = true;
      const g = (await home.refresh()).connections[0];
      expect(g).toMatchObject({ status: 'ok', prsError: 'Search failed' });
      expect(g.myPrs.map((p) => p.id)).toEqual([5]);
      expect(g.sprints.map((s) => s.path)).toEqual(['it2']);
      // A step that failed, as on Azure DevOps; the connection is not failed.
      expect(built[1]).toMatchObject({
        failed: 0,
        failures: [{ kind: 'step' }],
      });
      // Only the board reads mark the connection: two per rebuild.
      expect(through).toHaveLength(4);
    });

    it('teams that cannot be read keep the team reviews shown before; the other lists still come', async () => {
      let teamsFail = false;
      const { home } = service([gh], {
        g: githubClient({
          myTeams: async () => {
            if (teamsFail) throw new TrackerError('http', 'No read:org');
            return [{ id: 'acme/web', name: 'Web' }];
          },
          active: async (_p, c) =>
            'creatorId' in c
              ? []
              : c.reviewerId === 'acme/web'
                ? [pr(3)]
                : teamsFail
                  ? [pr(1, { reviewers: [{ id: 'me', vote: 0 }] })]
                  : [],
        }),
      });
      expect(
        (await home.refresh()).connections[0].teamReviews.map((p) => p.id),
      ).toEqual([3]);
      teamsFail = true;
      const g = (await home.refresh()).connections[0];
      expect(g.prsError).toBeNull();
      expect(g.teamReviews.map((p) => p.id)).toEqual([3]);
      expect(g.reviews.map((p) => p.id)).toEqual([1]);
    });

    it('between sprints shows no sprint and does not ask for my items', async () => {
      let mineCalls = 0;
      const { home } = service([gh], {
        g: githubClient({
          current: async () => null,
          mine: async () => {
            mineCalls++;
            return [];
          },
        }),
      });
      const g = (await home.refresh()).connections[0];
      expect(g).toMatchObject({
        status: 'ok',
        sprints: [],
        sprintsError: null,
      });
      expect(mineCalls).toBe(0);
    });

    it('an unreachable board read fails the connection and keeps the earlier sprints as stale', async () => {
      let fail = false;
      const { home, built } = service([gh], {
        g: githubClient({
          current: async () => {
            if (fail)
              throw new TrackerError('unreachable', 'Could not reach GitHub');
            return sprint2;
          },
        }),
      });
      await home.refresh();
      fail = true;
      const g = (await home.refresh()).connections[0];
      expect(g).toMatchObject({
        status: 'stale',
        error: 'Could not reach GitHub',
        sprintsError: null,
      });
      expect(g.sprints.map((s) => s.path)).toEqual(['it2']);
      expect(built[1].failures).toEqual([{ kind: 'unreachable' }]);
    });

    it('a refused or unreadable token fails the connection in its own kind', async () => {
      const { home, built } = service([gh, { ...gh, id: 'k' }], {
        g: githubClient({
          current: async () => {
            throw new TrackerError('unauthorized', 'GitHub refused the token');
          },
        }),
        k: githubClient({
          current: async () => {
            throw new TokenUnavailableError(
              'Stored token could not be decrypted; enter it again',
            );
          },
        }),
      });
      const [g, k] = (await home.refresh()).connections;
      expect(g).toMatchObject({
        status: 'error',
        error: 'GitHub refused the token',
        sprints: [],
      });
      expect(k.status).toBe('error');
      expect(built[0].failures.map((f) => f.kind).sort()).toEqual([
        'token',
        'unauthorized',
      ]);
      expect(built[0].failed).toBe(2);
    });

    it('a hanging board read times out in GitHub’s name', async () => {
      const { home } = service([gh], {
        g: githubClient({ current: () => new Promise(() => undefined) }),
      });
      const g = (await home.refresh()).connections[0];
      expect(g.status).toBe('error');
      expect(g.error).toMatch(/^GitHub did not answer within/);
    });
  });

  it('an Azure DevOps connection with no sprints part shows with no sprints and still reads its pull requests', async () => {
    const { home } = service([conn('a')], {}, undefined, {
      tracker: () => ({
        ...asTracker(
          fakeClient({
            active: async (_p, c) =>
              'creatorId' in c
                ? [pr(5, { createdBy: { id: 'me', displayName: 'Me' } })]
                : [],
          }),
        ),
        sprints: null,
      }),
    });
    const c = (await home.refresh()).connections[0];
    expect(c).toMatchObject({
      status: 'ok',
      sprints: [],
      sprintsError: null,
      prsError: null,
    });
    expect(c.myPrs.map((p) => p.id)).toEqual([5]);
  });

  it('deduplicates iterations shared by two of my teams', async () => {
    const calls: string[] = [];
    const { home } = service([conn('a')], {
      a: fakeClient({
        myTeams: async () => [
          { id: 't1', name: 'Team 1' },
          { id: 't2', name: 'Team 2' },
        ],
        mine: async (_p, sprints) => {
          calls.push(...sprints.map((i) => i.path));
          return [item(1, 'P\\Sprint 1')];
        },
      }),
    });
    const s = await home.refresh();
    expect(calls).toEqual(['P\\Sprint 1']);
    expect(s.connections[0].sprints).toHaveLength(1);
  });

  it('leaves out iterations with nothing of mine', async () => {
    const { home } = service([conn('a')], {
      a: fakeClient({ mine: async () => [] }),
    });
    expect((await home.refresh()).connections[0].sprints).toEqual([]);
  });

  it('splits named and team reviews and skips my own PRs', async () => {
    const { home } = service([conn('a')], {
      a: fakeClient({
        active: async (_p, c) => {
          if ('creatorId' in c)
            return [pr(9, { createdBy: { id: 'me', displayName: 'Me' } })];
          if (c.reviewerId === 'me')
            return [
              pr(1, { reviewers: [{ id: 'me', vote: 0 }] }),
              pr(2, { reviewers: [{ id: 'me', vote: 10 }] }),
            ];
          return [
            pr(1, {
              reviewers: [
                { id: 'me', vote: 0 },
                { id: 't1', vote: 0 },
              ],
            }),
            pr(3, { reviewers: [{ id: 't1', vote: 0 }] }),
            pr(9, {
              createdBy: { id: 'me', displayName: 'Me' },
              reviewers: [{ id: 't1', vote: 0 }],
            }),
          ];
        },
      }),
    });
    const c = (await home.refresh()).connections[0];
    expect(c.reviews.map((p) => p.id)).toEqual([1]);
    expect(c.teamReviews.map((p) => p.id)).toEqual([3]);
    expect(c.myPrs.map((p) => p.id)).toEqual([9]);
  });

  it('keeps stale data for a refused connection while another updates', async () => {
    let refuse = false;
    const a = fakeClient({
      myId: async () => {
        if (refuse)
          throw new AdoError(
            'unauthorized',
            '/x',
            'Azure DevOps rejected the token',
          );
        return 'me';
      },
    });
    let bItems = [1];
    const b = fakeClient({
      mine: async () => bItems.map((id) => item(id, 'P\\Sprint 1')),
    });
    const { home } = service([conn('a'), conn('b')], { a, b });
    await home.refresh();
    refuse = true;
    bItems = [1, 2];
    const s = await home.refresh();
    expect(s.connections[0]).toMatchObject({
      status: 'stale',
      error: 'Azure DevOps rejected the token',
      fetchedAt: '2026-10-17T09:12:00.000Z',
    });
    expect(s.connections[0].sprints[0].items).toHaveLength(2);
    expect(s.connections[1].status).toBe('ok');
    expect(s.connections[1].sprints[0].items).toHaveLength(2);
  });

  it('marks a connection that never worked as error', async () => {
    const { home } = service([conn('a')], {
      a: fakeClient({
        myId: async () => {
          throw new AdoError('unreachable', '/x', 'Could not reach');
        },
      }),
    });
    expect((await home.refresh()).connections[0]).toMatchObject({
      status: 'error',
      error: 'Could not reach',
      fetchedAt: null,
      sprints: [],
    });
  });

  it('a failing PR call keeps the sprints and the earlier PRs', async () => {
    let fail = false;
    const { home } = service([conn('a')], {
      a: fakeClient({
        active: async (_p, c) => {
          if (fail) throw new AdoError('unauthorized', '/x', 'no code scope');
          return 'creatorId' in c
            ? [pr(5, { createdBy: { id: 'me', displayName: 'Me' } })]
            : [];
        },
      }),
    });
    await home.refresh();
    fail = true;
    const c = (await home.refresh()).connections[0];
    expect(c.status).toBe('ok');
    expect(c.prsError).toBe('no code scope');
    expect(c.myPrs.map((p) => p.id)).toEqual([5]);
    expect(c.sprints).toHaveLength(1);
  });

  it('PR calls do not go through withConnection, so a missing scope never flips the connection', async () => {
    const wrapped: string[] = [];
    const { home } = service(
      [conn('a')],
      {
        a: fakeClient({
          active: async () => {
            throw new AdoError('unauthorized', '/x', 'no code scope');
          },
        }),
      },
      undefined,
      {
        withConnection: async (_id, run) => {
          wrapped.push('call');
          return run();
        },
      },
    );
    const c = (await home.refresh()).connections[0];
    expect(c.prsError).toBe('no code scope');
    expect(wrapped.length).toBeGreaterThan(0);
    // myId, myTeams, current, mine only
    expect(wrapped).toHaveLength(4);
  });

  it('refresh still resolves when onBuilt throws or connections() throws', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { home } = service([conn('a')], { a: fakeClient() }, undefined, {
      onBuilt: () => {
        throw new Error('telemetry broke');
      },
    });
    expect((await home.refresh()).connections).toHaveLength(1);
    const broken = service([conn('a')], { a: fakeClient() }, undefined, {
      connections: () => {
        throw new Error('store broke');
      },
    });
    expect((await broken.home.refresh()).connections).toEqual([]);
    spy.mockRestore();
  });

  it('reports a failure kind per non-ok connection, without names', async () => {
    const { home, built } = service(
      [conn('a'), conn('b'), conn('c'), conn('d')],
      {
        a: fakeClient({
          myId: async () => {
            throw new AdoError('unauthorized', '/x', 'rejected');
          },
        }),
        b: fakeClient({
          myId: async () => {
            throw new AdoError('unreachable', '/x', 'down');
          },
        }),
        c: fakeClient({ myId: () => new Promise<string>(() => undefined) }),
        d: fakeClient({
          active: async () => {
            throw new AdoError('not-found', '/x', 'nope');
          },
        }),
      },
    );
    await home.refresh();
    expect(built[0].failures.map((f) => f.kind).sort()).toEqual([
      'step',
      'timeout',
      'unauthorized',
      'unreachable',
    ]);
    expect(built[0].failed).toBe(3);
  });

  it('reports a token that cannot be read as kind token, not unreachable', async () => {
    const { home, built } = service([conn('a')], {
      a: fakeClient({
        myId: async () => {
          throw new TokenUnavailableError(
            'Stored token could not be decrypted; enter it again',
          );
        },
      }),
    });
    const c = (await home.refresh()).connections[0];
    expect(built[0].failures).toEqual([{ kind: 'token' }]);
    expect(c.error).toMatch(/enter it again/);
  });

  it('times out a connection that hangs', async () => {
    const { home } = service([conn('a')], {
      a: fakeClient({ myId: () => new Promise<string>(() => undefined) }),
    });
    const c = (await home.refresh()).connections[0];
    expect(c.status).toBe('error');
    expect(c.error).toMatch(/did not answer within/);
  });

  it('joins a refresh requested during a rebuild', async () => {
    let calls = 0;
    const { home } = service([conn('a')], {
      a: fakeClient({
        myId: async () => {
          calls++;
          return 'me';
        },
      }),
    });
    const [x, y] = await Promise.all([home.refresh(), home.refresh()]);
    expect(x).toBe(y);
    expect(calls).toBe(1);
  });

  it('drops a removed connection and writes the snapshot to disk', async () => {
    const list = [conn('a'), conn('b')];
    const { home, file, built } = service(list, {
      a: fakeClient(),
      b: fakeClient(),
    });
    await home.refresh();
    list.pop();
    const s = await home.refresh();
    expect(s.connections.map((c) => c.connectionId)).toEqual(['a']);
    expect(JSON.parse(readFileSync(file, 'utf8')).connections).toHaveLength(1);
    expect(built.at(-1)).toEqual({
      connections: 1,
      failed: 0,
      failures: [],
      durationMs: expect.any(Number),
    });
  });

  it('reads a snapshot kept from before cards named their provider as Azure DevOps', async () => {
    const first = service([conn('a')], { a: fakeClient() });
    expect((await first.home.refresh()).connections[0].provider).toBe(
      'azure-devops',
    );
    const kept = JSON.parse(readFileSync(first.file, 'utf8'));
    delete kept.connections[0].provider;
    writeFileSync(first.file, JSON.stringify(kept));
    const again = service([conn('a')], { a: fakeClient() }, first.file);
    expect((await again.home.get())?.connections[0].provider).toBe(
      'azure-devops',
    );
  });

  it('serves the snapshot from disk after a restart', async () => {
    const first = service([conn('a')], { a: fakeClient() });
    await first.home.refresh();
    const again = service([conn('a')], { a: fakeClient() }, first.file);
    expect((await again.home.get())?.connections[0].sprints).toHaveLength(1);
  });

  it('keeps status error when a never-worked connection fails again', async () => {
    const { home } = service([conn('a')], {
      a: fakeClient({
        myId: async () => {
          throw new AdoError('unreachable', '/x', 'Could not reach');
        },
      }),
    });
    await home.refresh();
    expect((await home.refresh()).connections[0]).toMatchObject({
      status: 'error',
      fetchedAt: null,
      sprints: [],
    });
  });

  it('one team failing its iteration still counts the other team', async () => {
    const { home } = service([conn('a')], {
      a: fakeClient({
        myTeams: async () => [
          { id: 't1', name: 'Team 1' },
          { id: 't2', name: 'Team 2' },
        ],
        current: async (_p, team) => {
          if (team === 'Team 2')
            throw new AdoError('http', '/x', 'team 2 broke');
          return {
            id: 'i1',
            name: 'Sprint 1',
            path: 'P\\Sprint 1',
            startDate: null,
            finishDate: null,
          };
        },
        active: async (_p, c) =>
          'creatorId' in c
            ? [pr(5, { createdBy: { id: 'me', displayName: 'Me' } })]
            : [],
      }),
    });
    const c = (await home.refresh()).connections[0];
    expect(c.status).toBe('ok');
    expect(c.sprints).toHaveLength(1);
    expect(c.sprintsError).toBe('team 2 broke');
    expect(c.prsError).toBeNull();
    expect(c.myPrs.map((p) => p.id)).toEqual([5]);
  });

  it('a failing myTeams fails only the sprints part', async () => {
    let fail = false;
    const { home } = service([conn('a')], {
      a: fakeClient({
        myTeams: async () => {
          if (fail) throw new AdoError('http', '/x', 'teams broke');
          return [{ id: 't1', name: 'Team 1' }];
        },
        active: async (_p, c) => {
          if ('creatorId' in c)
            return [pr(5, { createdBy: { id: 'me', displayName: 'Me' } })];
          return c.reviewerId === 'me'
            ? [pr(1, { reviewers: [{ id: 'me', vote: 0 }] })]
            : [];
        },
      }),
    });
    await home.refresh();
    fail = true;
    const c = (await home.refresh()).connections[0];
    expect(c.status).toBe('ok');
    expect(c.sprintsError).toBe('teams broke');
    expect(c.sprints).toHaveLength(1);
    expect(c.reviews.map((p) => p.id)).toEqual([1]);
    expect(c.myPrs.map((p) => p.id)).toEqual([5]);
  });
});
