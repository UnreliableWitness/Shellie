import { describe, expect, it } from 'vitest';
import type { RawHomePr } from '../services/AdoClient';
import { adoHomeRow } from '../trackers/azure/pulls';
import { homeRowOf } from '../trackers/github/pulls';
import { toHomePr } from './homePr';

const ctx = { me: 'me-1' };
/** Azure DevOps' answer through its tracker's row, as Home gets it. */
const ado = (raw: RawHomePr, c: { me: string }) => {
  const row = adoHomeRow(raw, 'https://dev.azure.com/uw', 'Shellie');
  return row && toHomePr(row, c.me);
};

describe('toHomePr of an Azure DevOps pull request', () => {
  it('maps the fields, my vote and the vote summary', () => {
    expect(
      ado(
        {
          pullRequestId: 12,
          title: 'Add audit log',
          creationDate: '2026-10-15T08:00:00Z',
          isDraft: true,
          mergeStatus: 'conflicts',
          repository: { name: 'web' },
          createdBy: { id: 'anna', displayName: 'Anna' },
          reviewers: [
            { id: 'me-1', vote: 0 },
            { id: 'tom', vote: 10 },
            { id: 'eve', vote: 5 },
            { id: 'bob', vote: -5 },
            { id: 'team', vote: -10, isContainer: true },
          ],
        },
        ctx,
      ),
    ).toEqual({
      id: 12,
      repo: 'web',
      title: 'Add audit log',
      author: 'Anna',
      authorId: 'anna',
      createdAt: '2026-10-15T08:00:00Z',
      isDraft: true,
      conflicts: true,
      myVote: 0,
      votes: { approved: 2, waiting: 1, rejected: 1 },
      url: 'https://dev.azure.com/uw/Shellie/_git/web/pullrequest/12',
    });
  });
  it('has no vote of mine when I am not a named reviewer', () => {
    expect(
      ado({ pullRequestId: 3, repository: { name: 'web' }, reviewers: [] }, ctx)
        ?.myVote,
    ).toBeNull();
  });
  it('drops a PR without an id or repo', () => {
    expect(ado({ title: 'x' }, ctx)).toBeNull();
  });
});

describe('toHomePr of a GitHub pull request', () => {
  const searched = {
    number: 4,
    title: 'Fix login',
    url: 'https://github.com/acme/web/pull/4',
    createdAt: '2026-12-15T08:00:00Z',
    isDraft: false,
    mergeable: 'UNKNOWN' as const,
    repository: { name: 'web' },
    author: { login: 'anna', name: 'Anna B' },
  };
  it('a review asked of me and not given is waiting; asked again after one, still waiting', () => {
    const row = homeRowOf({
      ...searched,
      reviewRequests: {
        nodes: [
          { requestedReviewer: { __typename: 'User', login: 'me-1' } },
          {
            requestedReviewer: { __typename: 'Team', combinedSlug: 'acme/web' },
          },
        ],
      },
      latestReviews: {
        nodes: [{ state: 'APPROVED', author: { login: 'me-1' } }],
      },
    });
    expect(row?.reviewers).toEqual([
      { id: 'me-1', vote: 'waiting' },
      { id: 'acme/web', vote: 'waiting' },
    ]);
    expect(toHomePr(row!, 'me-1')).toEqual({
      id: 4,
      repo: 'web',
      title: 'Fix login',
      author: 'Anna B',
      authorId: 'anna',
      createdAt: '2026-12-15T08:00:00Z',
      isDraft: false,
      conflicts: false,
      myVote: 0,
      votes: { approved: 0, waiting: 0, rejected: 0 },
      url: 'https://github.com/acme/web/pull/4',
    });
  });
  it('my approval and my changes requested are my vote; a dismissed review is none', () => {
    const vote = (state: string) =>
      toHomePr(
        homeRowOf({
          ...searched,
          latestReviews: { nodes: [{ state, author: { login: 'me-1' } }] },
        })!,
        'me-1',
      );
    expect(vote('APPROVED')).toMatchObject({
      myVote: 10,
      votes: { approved: 1, waiting: 0, rejected: 0 },
    });
    expect(vote('CHANGES_REQUESTED')).toMatchObject({
      myVote: -5,
      votes: { approved: 0, waiting: 1, rejected: 0 },
    });
    expect(vote('DISMISSED').myVote).toBeNull();
  });
  it('a deleted author is nobody; a login without a name is its own name', () => {
    expect(homeRowOf({ ...searched, author: null })?.author).toEqual({
      id: '',
      name: '',
    });
    expect(
      homeRowOf({ ...searched, author: { login: 'bob', name: null } })?.author,
    ).toEqual({ id: 'bob', name: 'bob' });
  });
  it('drops a result that is not a pull request', () => {
    expect(homeRowOf({})).toBeNull();
  });
});
