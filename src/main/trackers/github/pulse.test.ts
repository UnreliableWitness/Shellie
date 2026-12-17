import { describe, expect, it } from 'vitest';
import { toPulse, type GraphContext, type GraphPull } from './pulse';

const NOW = new Date('2026-12-17T10:00:00Z');

const run = (
  name: string,
  status: string,
  conclusion: string | null = null,
): GraphContext => ({ __typename: 'CheckRun', name, status, conclusion });
const status = (context: string, state: string): GraphContext => ({
  __typename: 'StatusContext',
  context,
  state,
});

function pull(
  over: Partial<GraphPull> = {},
  contexts: GraphContext[] = [],
): GraphPull {
  return {
    number: 7,
    url: 'https://github.com/acme/web/pull/7',
    state: 'OPEN',
    isDraft: false,
    createdAt: '2026-12-16T10:00:00Z',
    closedAt: null,
    mergedAt: null,
    mergeable: 'MERGEABLE',
    reviewDecision: null,
    latestReviews: { nodes: [] },
    reviewThreads: { nodes: [] },
    commits: {
      nodes: [
        { commit: { statusCheckRollup: { contexts: { nodes: contexts } } } },
      ],
    },
    ...over,
  };
}

const p = (pr: GraphPull, prev: { conflict: boolean } | null = null) =>
  toPulse(pr, 'me', prev, NOW);

describe('toPulse', () => {
  it('gives the empty pulse without a pull request', () => {
    expect(toPulse(null, 'me', null, NOW)).toEqual({
      pr: null,
      ci: 'none',
      ciFailedName: null,
      review: 'none',
      approvals: { have: 0, need: null },
      conflict: false,
      unanswered: 0,
      checkedAt: NOW.toISOString(),
    });
  });

  it('maps the pull request and its states', () => {
    expect(p(pull()).pr).toEqual({
      id: 7,
      url: 'https://github.com/acme/web/pull/7',
      status: 'active',
      isDraft: false,
      createdAt: '2026-12-16T10:00:00Z',
      closedAt: null,
    });
    const merged = p(pull({ state: 'MERGED', mergedAt: 'M', closedAt: 'C' }));
    expect(merged.pr).toMatchObject({ status: 'completed', closedAt: 'M' });
    expect(p(pull({ state: 'CLOSED', closedAt: 'C' })).pr).toMatchObject({
      status: 'abandoned',
      closedAt: 'C',
    });
  });

  it('has CI none without contexts, passing with passes', () => {
    expect(p(pull()).ci).toBe('none');
    expect(
      p(
        pull({}, [
          run('a', 'COMPLETED', 'SUCCESS'),
          run('b', 'COMPLETED', 'NEUTRAL'),
          run('c', 'COMPLETED', 'SKIPPED'),
          status('d', 'SUCCESS'),
        ]),
      ).ci,
    ).toBe('passing');
  });

  it('has CI running for a pending check or status', () => {
    expect(p(pull({}, [run('a', 'IN_PROGRESS')])).ci).toBe('running');
    expect(p(pull({}, [status('a', 'PENDING')])).ci).toBe('running');
    expect(p(pull({}, [status('a', 'EXPECTED')])).ci).toBe('running');
  });

  it('has CI failing with the first failed name, before running', () => {
    const got = p(
      pull({}, [
        run('slow', 'IN_PROGRESS'),
        run('lint', 'COMPLETED', 'TIMED_OUT'),
        status('ci/x', 'ERROR'),
      ]),
    );
    expect(got.ci).toBe('failing');
    expect(got.ciFailedName).toBe('lint');
    for (const c of ['FAILURE', 'CANCELLED', 'ACTION_REQUIRED'])
      expect(p(pull({}, [run('a', 'COMPLETED', c)])).ci).toBe('failing');
    expect(p(pull({}, [status('s', 'FAILURE')])).ciFailedName).toBe('s');
  });

  it('reads the review', () => {
    expect(p(pull({ reviewDecision: 'CHANGES_REQUESTED' })).review).toBe(
      'changes-asked',
    );
    expect(p(pull({ reviewDecision: 'APPROVED' })).review).toBe('approved');
    expect(p(pull({ reviewDecision: 'REVIEW_REQUIRED' })).review).toBe(
      'waiting',
    );
    expect(p(pull()).review).toBe('waiting');
    expect(p(pull({ isDraft: true })).review).toBe('none');
  });

  it('counts approvals from the latest reviews', () => {
    const got = p(
      pull({
        latestReviews: {
          nodes: [
            { state: 'APPROVED', author: { login: 'a' } },
            { state: 'COMMENTED', author: { login: 'b' } },
            { state: 'APPROVED', author: null },
          ],
        },
      }),
    );
    expect(got.approvals).toEqual({ have: 2, need: null });
  });

  it('reads conflict, keeping the previous value while GitHub works it out', () => {
    expect(
      p(pull({ mergeable: 'CONFLICTING' }), { conflict: false }).conflict,
    ).toBe(true);
    expect(
      p(pull({ mergeable: 'MERGEABLE' }), { conflict: true }).conflict,
    ).toBe(false);
    expect(p(pull({ mergeable: 'UNKNOWN' }), { conflict: true }).conflict).toBe(
      true,
    );
    expect(
      p(pull({ mergeable: 'UNKNOWN' }), { conflict: false }).conflict,
    ).toBe(false);
    expect(p(pull({ mergeable: 'UNKNOWN' })).conflict).toBe(false);
  });

  it('counts unresolved threads whose last comment is not mine', () => {
    const thread = (isResolved: boolean, login: string | null) => ({
      isResolved,
      comments: { nodes: login ? [{ author: { login } }] : [] },
    });
    const got = p(
      pull({
        reviewThreads: {
          nodes: [
            thread(false, 'someone'),
            thread(false, 'Me'),
            thread(true, 'someone'),
            thread(false, null),
          ],
        },
      }),
    );
    expect(got.unanswered).toBe(1);
  });

  it('leaves details out for a pull request that is no longer open', () => {
    const got = p(
      pull(
        {
          state: 'MERGED',
          reviewDecision: 'APPROVED',
          mergeable: 'CONFLICTING',
        },
        [run('a', 'COMPLETED', 'FAILURE')],
      ),
    );
    expect(got).toMatchObject({ ci: 'none', review: 'none', conflict: false });
  });
});
