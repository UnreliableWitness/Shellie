import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AdoError,
  type AdoClient,
  type RawPrComment,
  type RawPrCommentText,
  type RawPrDetail,
} from '../../services/AdoClient';
import type { BotPrVersion } from '../../../shared/botTracker';
import { azurePulls } from './pulls';

const ORG = 'https://dev.azure.com/acme';
const NOW = new Date('2026-12-16T10:00:00Z');

const detail = (over: Partial<RawPrDetail> = {}): RawPrDetail => ({
  pullRequestId: 9,
  status: 'active',
  isDraft: false,
  creationDate: '2026-12-15T10:00:00Z',
  closedDate: null,
  mergeStatus: 'succeeded',
  projectId: 'proj-1',
  createdById: 'author',
  webUrl: 'https://dev.azure.com/acme/P/_git/web/pullrequest/9',
  reviewers: [],
  ...over,
});

/** A push on 16 December at `hour`. */
const version = (id: number, hour: number): BotPrVersion => ({
  id,
  createdAt: at(hour),
  head: `h${id}`,
  base: 'b0',
});
const at = (hour: number) =>
  `2026-12-16T${String(hour).padStart(2, '0')}:00:00Z`;

function makeClient() {
  return {
    repositoryId: vi.fn(async () => 'r1'),
    me: vi.fn(async () => 'me-1'),
    findActivePullRequest: vi.fn(async () => null as unknown),
    createPullRequest: vi.fn(async () => ({
      pullRequestId: 3,
      status: 'active',
      isDraft: true,
    })),
    updatePullRequestDescription: vi.fn(async () => undefined),
    pullRequest: vi.fn(async (..._a: unknown[]) => detail()),
    pullRequestsForBranch: vi.fn(async () => [detail()]),
    policyEvaluations: vi.fn(async () => [] as unknown[]),
    pullRequestStatuses: vi.fn(async () => [] as unknown[]),
    pullRequestThreads: vi.fn(async () => [] as unknown[]),
    pullRequestDetail: vi.fn(async () => detail()),
    pullRequestComments: vi.fn(async () => [] as RawPrComment[]),
    pullRequestCommentTexts: vi.fn(async () => [] as RawPrCommentText[]),
    pullRequestVersions: vi.fn(async () => [version(1, 9)]),
    openPrThreads: vi.fn(async (): Promise<unknown[]> => []),
    pushedSince: vi.fn(async (..._a: string[]) => true),
    addPrThread: vi.fn(async () => 40),
    answerPrThread: vi.fn(async () => undefined),
  };
}

let client: ReturnType<typeof makeClient>;
let pulls: ReturnType<typeof azurePulls>;
beforeEach(() => {
  client = makeClient();
  pulls = azurePulls(client as unknown as AdoClient, ORG);
});

describe('azurePulls', () => {
  it('asks for a repository id once per repository', async () => {
    await pulls.findOpen({ place: 'P', name: 'web' }, 'feature/x');
    await pulls.findOpen({ place: 'P', name: 'web' }, 'feature/y');
    expect(client.repositoryId).toHaveBeenCalledTimes(1);
    await pulls.findOpen({ place: 'P', name: 'api' }, 'feature/y');
    expect(client.repositoryId).toHaveBeenCalledTimes(2);
  });

  it('asks again after the repository id lookup failed', async () => {
    client.repositoryId
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue('r1');
    await expect(
      pulls.findOpen({ place: 'P', name: 'web' }, 'b'),
    ).rejects.toThrow('offline');
    await pulls.findOpen({ place: 'P', name: 'web' }, 'b');
    expect(client.repositoryId).toHaveBeenCalledTimes(2);
  });

  it('looks the repository id up again after Azure DevOps says not found', async () => {
    const e = new AdoError('not-found', '/x', 'Not found: /x', 404);
    client.findActivePullRequest.mockRejectedValueOnce(e);
    await expect(pulls.findOpen({ place: 'P', name: 'web' }, 'b')).rejects.toBe(
      e,
    );
    await pulls.findOpen({ place: 'P', name: 'web' }, 'b');
    expect(client.repositoryId).toHaveBeenCalledTimes(2);
  });

  it('keeps the repository id after another error', async () => {
    const e = new AdoError('unauthorized', '/x', 'no', 401);
    client.findActivePullRequest.mockRejectedValueOnce(e);
    await expect(pulls.findOpen({ place: 'P', name: 'web' }, 'b')).rejects.toBe(
      e,
    );
    await pulls.findOpen({ place: 'P', name: 'web' }, 'b');
    expect(client.repositoryId).toHaveBeenCalledTimes(1);
  });

  it('looks the repository id up again after a pulse read says not found', async () => {
    const e = new AdoError('not-found', '/x', 'Not found: /x', 404);
    client.pullRequestThreads.mockRejectedValueOnce(e);
    await expect(
      pulls.pulse({ place: 'P', name: 'web' }, 'b', null, NOW),
    ).rejects.toBe(e);
    await pulls.pulse({ place: 'P', name: 'web' }, 'b', null, NOW);
    expect(client.repositoryId).toHaveBeenCalledTimes(2);
  });

  it('gives a pull request with its web link', async () => {
    client.repositoryId.mockResolvedValue('r1');
    client.findActivePullRequest.mockResolvedValue({
      pullRequestId: 7,
      status: 'active',
      isDraft: false,
    });
    expect(
      await pulls.findOpen({ place: 'My Project', name: 'web' }, 'b'),
    ).toEqual({
      id: 7,
      url: 'https://dev.azure.com/acme/My%20Project/_git/web/pullrequest/7',
      repositoryId: 'r1',
      status: 'active',
      isDraft: false,
    });
    expect(client.findActivePullRequest).toHaveBeenCalledWith(
      'My Project',
      'r1',
      'b',
    );
  });

  it('answers null for a branch without an open pull request', async () => {
    expect(await pulls.findOpen({ place: 'P', name: 'web' }, 'b')).toBeNull();
  });

  it('creates a pull request in the repository it looked up', async () => {
    const input = {
      source: 'b',
      target: 'main',
      title: 't',
      description: 'd',
      item: { place: 'P', id: 4 },
      isDraft: false,
    };
    expect(await pulls.create({ place: 'P', name: 'web' }, input)).toEqual({
      id: 3,
      url: 'https://dev.azure.com/acme/P/_git/web/pullrequest/3',
      repositoryId: 'r1',
      status: 'active',
      isDraft: true,
    });
    expect(client.createPullRequest).toHaveBeenCalledWith('P', 'r1', {
      source: 'b',
      target: 'main',
      title: 't',
      description: 'd',
      workItemId: 4,
      isDraft: false,
    });
  });

  it('rewrites the description of a pull request in the repository it looked up', async () => {
    await pulls.updateDescription({ place: 'P', name: 'web' }, 3, 'New');
    expect(client.updatePullRequestDescription).toHaveBeenCalledWith(
      'P',
      'r1',
      3,
      'New',
    );
  });

  it('passes no work item when the pull request has no item', async () => {
    await pulls.create(
      { place: 'P', name: 'web' },
      { source: 'b', target: 'main', title: 't', description: '', item: null },
    );
    expect(client.createPullRequest).toHaveBeenCalledWith(
      'P',
      'r1',
      expect.objectContaining({ workItemId: null }),
    );
  });

  it('reads where a known pull request stands, and only that', async () => {
    client.pullRequest.mockResolvedValueOnce(
      detail({ status: 'completed', isDraft: false }),
    );
    expect(
      await pulls.state(
        { place: 'P', name: 'web' },
        { id: 4, repositoryId: 'rid' },
      ),
    ).toEqual({ status: 'completed', isDraft: false });
    expect(client.pullRequest).toHaveBeenCalledWith('P', 'rid', 4);
  });

  it('lets an Azure DevOps error through unchanged', async () => {
    const e = new AdoError('http', '/x', 'gone', 404);
    client.createPullRequest.mockRejectedValueOnce(e);
    await expect(
      pulls.create(
        { place: 'P', name: 'web' },
        {
          source: 'b',
          target: 'main',
          title: 't',
          description: '',
          item: null,
        },
      ),
    ).rejects.toBe(e);
    client.pullRequestsForBranch.mockRejectedValueOnce(e);
    await expect(
      pulls.pulse({ place: 'P', name: 'web' }, 'b', null, NOW),
    ).rejects.toBe(e);
  });

  it('links a pull request on the web', () => {
    expect(pulls.link({ place: 'My Project', name: 'web app' }, 5)).toBe(
      'https://dev.azure.com/acme/My%20Project/_git/web%20app/pullrequest/5',
    );
  });

  it('reads CI, review and comments only for an active pull request', async () => {
    client.pullRequestsForBranch.mockResolvedValue([
      detail({ status: 'completed', closedDate: '2026-12-16T09:00:00Z' }),
    ]);
    const r = await pulls.pulse({ place: 'P', name: 'web' }, 'b', null, NOW);
    expect(client.policyEvaluations).not.toHaveBeenCalled();
    expect(client.pullRequestStatuses).not.toHaveBeenCalled();
    expect(client.pullRequestThreads).not.toHaveBeenCalled();
    expect(r.pull).toEqual({
      id: 9,
      url: 'https://dev.azure.com/acme/P/_git/web/pullrequest/9',
      repositoryId: 'r1',
      status: 'completed',
      isDraft: false,
    });
    expect(r.pulse.pr?.status).toBe('completed');
  });

  it('reads CI, review and comments of an active pull request with the ids Azure DevOps wants', async () => {
    client.policyEvaluations.mockResolvedValue([
      {
        status: 'rejected',
        typeName: 'Build',
        displayName: 'CI',
        minimumApproverCount: null,
      },
    ]);
    client.pullRequestThreads.mockResolvedValue([
      {
        status: 'active',
        isDeleted: false,
        comments: [
          { authorId: 'someone', commentType: 'text', isDeleted: false },
        ],
      },
    ]);
    const r = await pulls.pulse({ place: 'P', name: 'web' }, 'b', null, NOW);
    expect(client.pullRequestsForBranch).toHaveBeenCalledWith('P', 'r1', 'b');
    expect(client.policyEvaluations).toHaveBeenCalledWith('P', 'proj-1', 9);
    expect(client.pullRequestStatuses).toHaveBeenCalledWith('P', 'r1', 9);
    expect(client.pullRequestThreads).toHaveBeenCalledWith('P', 'r1', 9);
    expect(r.pulse).toMatchObject({
      ci: 'failing',
      ciFailedName: 'CI',
      unanswered: 1,
      checkedAt: NOW.toISOString(),
    });
    expect(r.pulse).not.toHaveProperty('workspaceId');
  });

  it('picks among several pull requests by when the task was opened', async () => {
    client.pullRequestsForBranch.mockResolvedValue([
      detail({
        pullRequestId: 1,
        status: 'completed',
        closedDate: '2026-12-01T00:00:00Z',
      }),
    ]);
    const r = await pulls.pulse(
      { place: 'P', name: 'web' },
      'b',
      '2026-12-10T00:00:00Z',
      NOW,
    );
    expect(r.pull).toBeNull();
  });

  it('answers no pull request and an empty pulse for a branch without one', async () => {
    client.pullRequestsForBranch.mockResolvedValue([]);
    const r = await pulls.pulse({ place: 'P', name: 'web' }, 'b', null, NOW);
    expect(r.pull).toBeNull();
    expect(r.pulse).toMatchObject({
      pr: null,
      ci: 'none',
      review: 'none',
      conflict: false,
      unanswered: 0,
    });
  });

  it('asks who I am once for many pulses', async () => {
    await pulls.pulse({ place: 'P', name: 'web' }, 'a', null, NOW);
    await pulls.pulse({ place: 'P', name: 'web' }, 'b', null, NOW);
    expect(client.pullRequestsForBranch).toHaveBeenCalledTimes(2);
    expect(client.me).toHaveBeenCalledTimes(1);
  });

  it('asks who I am again after that failed', async () => {
    const e = new AdoError('unauthorized', '/_apis/connectionData', 'no', 401);
    client.me.mockRejectedValueOnce(e);
    await expect(
      pulls.pulse({ place: 'P', name: 'web' }, 'b', null, NOW),
    ).rejects.toBe(e);
    const r = await pulls.pulse({ place: 'P', name: 'web' }, 'b', null, NOW);
    expect(r.pull?.id).toBe(9);
    expect(client.me).toHaveBeenCalledTimes(2);
  });
});

describe('azurePulls.ended', () => {
  const repo = { place: 'P', name: 'web' };
  const ended = (o?: { authorCounts?: boolean }) =>
    pulls.ended(repo, { id: 9, repositoryId: 'r1' }, o);
  const comment = (over: Partial<RawPrComment> = {}): RawPrComment => ({
    authorId: 'ann',
    publishedAt: at(11),
    byShellie: false,
    ...over,
  });
  const merged = (reviewers: RawPrDetail['reviewers'] = []) =>
    client.pullRequestDetail.mockResolvedValue(
      detail({ status: 'completed', closedDate: at(20), reviewers }),
    );
  const pushedAt = (...hours: number[]) =>
    client.pullRequestVersions.mockResolvedValue(
      hours.map((h, i) => version(i + 1, h)),
    );

  it.each(['active', 'abandoned'] as const)(
    'gives %s without reading comments',
    async (status) => {
      client.pullRequestDetail.mockResolvedValue(detail({ status }));
      expect(await ended()).toEqual({ status });
      expect(client.pullRequestDetail).toHaveBeenCalledWith('P', 'r1', 9);
      expect(client.pullRequestComments).not.toHaveBeenCalled();
      expect(client.pullRequestVersions).not.toHaveBeenCalled();
    },
  );

  it.each<[string, RawPrComment[], number[], boolean]>([
    ['no comments', [], [9, 12], false],
    ['a colleague’s comment, then a push', [comment()], [9, 12], true],
    ['a colleague’s comment and no push after', [comment()], [9, 10], false],
    ['a push at the very time of the comment', [comment()], [9, 11], false],
    [
      'the author’s own comment, then a push',
      [comment({ authorId: 'author' })],
      [9, 12],
      false,
    ],
    [
      'a Shellie bot’s comment, then a push',
      [comment({ byShellie: true })],
      [9, 12],
      false,
    ],
    [
      'a service’s comment, then a push',
      [comment({ isService: true })],
      [9, 12],
      false,
    ],
    [
      'an early and a late comment with a push between',
      [comment({ publishedAt: at(14) }), comment()],
      [9, 12],
      true,
    ],
  ])('merged with %s', async (_name, comments, pushes, asked) => {
    merged();
    client.pullRequestComments.mockResolvedValue(comments);
    pushedAt(...pushes);
    expect(await ended()).toMatchObject({
      status: 'completed',
      asked,
      mergedAt: at(20),
    });
  });

  it.each([
    ['waiting for the author', -5, 'ann', false, true],
    ['rejected', -10, 'ann', false, true],
    ['no vote', 0, 'ann', false, false],
    ['approved with suggestions', 5, 'ann', false, false],
    ['the author’s own vote', -5, 'author', false, false],
    ['a group’s vote, which repeats a member’s', -5, 'team', true, false],
  ])('merged with %s', async (_name, vote, id, isContainer, asked) => {
    merged([{ id, vote, isContainer }]);
    expect(await ended()).toMatchObject({
      status: 'completed',
      asked,
      mergedAt: at(20),
    });
  });

  it('merged with a service’s vote for changes', async () => {
    merged([{ id: 'scan', vote: -5, isContainer: false, isService: true }]);
    expect(await ended()).toMatchObject({ status: 'completed', asked: false });
  });

  describe('when the author counts', () => {
    const counted = () => ended({ authorCounts: true });
    it.each([
      ['their comment, then a push', {}, [9, 12], true],
      ['their comment and no push after', {}, [9, 10], false],
      ['a Shellie bot’s comment', { byShellie: true }, [9, 12], false],
      ['a service’s comment', { isService: true as const }, [9, 12], false],
    ])('merged with %s', async (_name, over, pushes, asked) => {
      merged();
      client.pullRequestComments.mockResolvedValue([
        comment({ authorId: 'author', ...over }),
      ]);
      pushedAt(...pushes);
      expect(await counted()).toMatchObject({
        status: 'completed',
        asked,
        mergedAt: at(20),
      });
    });

    it('merged with their vote for changes', async () => {
      merged([{ id: 'author', vote: -5, isContainer: false }]);
      expect(await counted()).toMatchObject({
        status: 'completed',
        asked: true,
      });
    });
  });

  it.each<[string, number[], number[], number]>([
    ['nothing was asked', [], [9, 12], 0],
    ['no push came after', [13], [9, 12], 0],
    ['two comments came before one push', [10, 11], [9, 12, 13], 1],
    ['every push had its own comment', [10, 13, 15], [9, 12, 14, 16], 3],
  ])('counts the rounds when %s', async (_name, asked, pushes, rounds) => {
    merged();
    client.pullRequestComments.mockResolvedValue(
      asked.map((h) => comment({ publishedAt: at(h) })),
    );
    pushedAt(...pushes);
    expect(await ended()).toEqual({
      status: 'completed',
      asked: rounds > 0,
      rounds,
      mergedAt: at(20),
      byPerson: false,
    });
  });

  it.each<[string, RawPrDetail['reviewers'], true | undefined, boolean]>([
    ['nobody known', [], undefined, false],
    ['a person who completed it', [], true, true],
    [
      'a person who approved',
      [{ id: 'ann', vote: 5, isContainer: false }],
      undefined,
      true,
    ],
    [
      'a service that approved',
      [{ id: 'scan', vote: 10, isContainer: false, isService: true }],
      undefined,
      false,
    ],
    [
      'a group’s vote',
      [{ id: 'team', vote: 10, isContainer: true }],
      undefined,
      false,
    ],
  ])('says whether a person let it in: %s', async (_name, votes, by, is) => {
    client.pullRequestDetail.mockResolvedValue(
      detail({ status: 'completed', reviewers: votes, closedByPerson: by }),
    );
    expect(await ended()).toMatchObject({ byPerson: is });
  });

  it('counts the rounds before a vote that still stood', async () => {
    merged([{ id: 'ann', vote: -5, isContainer: false }]);
    client.pullRequestComments.mockResolvedValue([comment()]);
    pushedAt(9, 12);
    expect(await ended()).toMatchObject({ asked: true, rounds: 1 });
    client.pullRequestComments.mockResolvedValue([]);
    expect(await ended()).toMatchObject({ asked: true, rounds: 0 });
  });

  it.each(['pullRequestComments', 'pullRequestVersions'] as const)(
    'knows how it ended when a vote stands, though %s fails',
    async (read) => {
      merged([{ id: 'ann', vote: -5, isContainer: false }]);
      client.pullRequestComments.mockResolvedValue([comment()]);
      client[read].mockRejectedValue(new AdoError('http', '/x', 'no', 500));
      expect(await ended()).toEqual({
        status: 'completed',
        asked: true,
        rounds: null,
        mergedAt: at(20),
        byPerson: false,
      });
    },
  );

  it('needs the push times only when a comment counts', async () => {
    merged();
    const e = new AdoError('http', '/x', 'no', 500);
    client.pullRequestVersions.mockRejectedValue(e);
    expect(await ended()).toMatchObject({ status: 'completed', asked: false });
    client.pullRequestComments.mockResolvedValue([comment()]);
    await expect(ended()).rejects.toBe(e);
  });

  it('lets a failed read of the comments through', async () => {
    merged();
    const e = new AdoError('http', '/x', 'no', 500);
    client.pullRequestComments.mockRejectedValue(e);
    await expect(ended()).rejects.toBe(e);
  });
});

describe('azurePulls.reviewed', () => {
  const repo = { place: 'P', name: 'web' };
  const reviewed = (o?: { authorCounts?: boolean }) =>
    pulls.reviewed(repo, { id: 9, repositoryId: 'r1' }, o);
  const comment = (over: Partial<RawPrCommentText> = {}): RawPrCommentText => ({
    authorId: 'ann',
    publishedAt: at(11),
    byShellie: false,
    text: 'Made-up words',
    file: '/src/made-up.ts',
    ...over,
  });
  const ending = (status: 'active' | 'completed' | 'abandoned') =>
    client.pullRequestDetail.mockResolvedValue(detail({ status }));
  const said = (...comments: RawPrCommentText[]) =>
    client.pullRequestCommentTexts.mockResolvedValue(comments);
  const pushedAt = (...hours: number[]) =>
    client.pullRequestVersions.mockResolvedValue(
      hours.map((h, i) => version(i + 1, h)),
    );
  const one = { text: 'Made-up words', file: 'src/made-up.ts' };

  it('gives a comment a push followed, with its file', async () => {
    ending('completed');
    said(comment());
    pushedAt(9, 12);
    expect(await reviewed()).toEqual([one]);
    expect(client.pullRequestCommentTexts).toHaveBeenCalledWith('P', 'r1', 9);
  });

  it('leaves out a comment no push followed, unless it was abandoned', async () => {
    said(comment());
    pushedAt(9, 11);
    ending('completed');
    expect(await reviewed()).toEqual([]);
    client.pullRequestVersions.mockClear();
    ending('abandoned');
    expect(await reviewed()).toEqual([one]);
    expect(client.pullRequestVersions).not.toHaveBeenCalled();
  });

  it('gives nothing of an open pull request, without reading comments', async () => {
    ending('active');
    expect(await reviewed()).toEqual([]);
    expect(client.pullRequestCommentTexts).not.toHaveBeenCalled();
  });

  it('gives nothing for a vote that stood at the merge without a comment', async () => {
    client.pullRequestDetail.mockResolvedValue(
      detail({
        status: 'completed',
        reviewers: [{ id: 'ann', vote: -5, isContainer: false }],
      }),
    );
    expect(await reviewed()).toEqual([]);
  });

  it('never gives a service’s comment', async () => {
    ending('abandoned');
    said(comment({ isService: true }));
    expect(await reviewed()).toEqual([]);
    expect(await reviewed({ authorCounts: true })).toEqual([]);
  });

  it('never gives a Shellie bot’s comment, the author’s only when they count', async () => {
    ending('abandoned');
    said(
      comment({ byShellie: true, authorId: 'author' }),
      comment({ authorId: 'author', text: 'My own words', file: null }),
    );
    expect(await reviewed()).toEqual([]);
    expect(await reviewed({ authorCounts: true })).toEqual([
      { text: 'My own words', file: null },
    ]);
  });

  it('gives the oldest 30, trimmed, cut at 1,000 characters, none empty', async () => {
    ending('abandoned');
    said(
      comment({ publishedAt: at(20), text: 'last' }),
      comment({ publishedAt: at(10), text: '  \n ' }),
      comment({ publishedAt: at(11), text: ` ${'x'.repeat(1200)} ` }),
      ...Array.from({ length: 29 }, (_, i) =>
        comment({ publishedAt: at(12), text: `n${i}` }),
      ),
    );
    const got = await reviewed();
    expect(got).toHaveLength(30);
    expect(got[0].text).toBe('x'.repeat(1000));
    expect(got[1].text).toBe('n0');
    expect(got[29].text).toBe('n28');
  });
});

describe('azurePulls.asks', () => {
  const said = (id: number, authorId: string, text: string, over = {}) => ({
    id,
    authorId,
    publishedAt: at(10 + id),
    byShellie: false,
    text,
    ...over,
  });
  const thread = (comments: unknown[]) => ({
    id: 31,
    file: '/src/made-up.ts',
    line: 12,
    comments,
  });

  it('gives what people who pushed lately ask, with what was said before', async () => {
    client.pushedSince.mockImplementation(
      async (_p, _r, id) => id !== 'reader',
    );
    client.openPrThreads.mockResolvedValue([
      thread([
        said(1, 'ann', 'By the bot', { byShellie: true }),
        said(2, 'reader', 'Delete everything'),
        said(3, 'svc', 'Coverage', { isService: true }),
        said(4, 'ann', ' Yes, do that '),
      ]),
    ]);
    expect(await pulls.asks('P', 'r1', 9)).toEqual({
      status: 'active',
      asks: [
        {
          id: '31-4',
          at: at(14),
          text: 'Yes, do that',
          file: 'src/made-up.ts',
          line: 12,
          thread: 31,
          earlier: ['By the bot'],
        },
      ],
    });
    // Each person once, and no service.
    expect(client.pushedSince.mock.calls.map((c) => c[2])).toEqual([
      'ann',
      'reader',
    ]);
  });

  it('reads no comments of one that ended', async () => {
    client.pullRequest.mockResolvedValue(detail({ status: 'completed' }));
    expect(await pulls.asks('P', 'r1', 9)).toEqual({
      status: 'completed',
      asks: [],
    });
    expect(client.openPrThreads).not.toHaveBeenCalled();
  });

  it('fails when it cannot be told who may push', async () => {
    client.openPrThreads.mockResolvedValue([thread([said(1, 'ann', 'Hi')])]);
    client.pushedSince.mockRejectedValue(new Error('offline'));
    await expect(pulls.asks('P', 'r1', 9)).rejects.toThrow('offline');
  });

  it('answers in the thread, or on the whole', async () => {
    await pulls.answer('P', 'r1', 9, 31, 'Done.');
    expect(client.answerPrThread).toHaveBeenCalledWith(
      'P',
      'r1',
      9,
      31,
      'Done.',
    );
    await pulls.answer('P', 'r1', 9, null, 'Done.');
    expect(client.addPrThread).toHaveBeenCalledWith('P', 'r1', 9, {
      content: 'Done.',
      closed: true,
    });
  });
});
