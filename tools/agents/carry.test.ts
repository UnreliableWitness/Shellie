import { describe, expect, it } from 'vitest';
import { carriedReview, carriedVerification, isMergeOfMain } from './carry.mjs';

/** GitHub's own merge of main into a PR branch, as its API returns it: signed by GitHub, committed by web-flow. */
const signed = (first: string, second = 'main9') => ({
  sha: `m-${first}`,
  parents: [{ sha: first }, { sha: second }],
  author: { login: 'shellie-agents[bot]' },
  committer: { login: 'web-flow' },
  commit: {
    message: "Merge branch 'main' into agent/issues/4-breaks",
    committer: { name: 'GitHub', email: 'noreply@github.com' },
    verification: { verified: true, reason: 'valid' },
  },
});
const unsigned = (first: string) => {
  const c = signed(first);
  return {
    ...c,
    commit: {
      ...c.commit,
      verification: { verified: false, reason: 'unsigned' },
    },
  };
};
const otherEmail = (first: string) => {
  const c = signed(first);
  return {
    ...c,
    commit: {
      ...c.commit,
      committer: { name: 'GitHub', email: 'bot@example.com' },
    },
  };
};
const otherLogin = (first: string) => ({
  ...signed(first),
  committer: { login: 'shellie-agents[bot]' },
});

const ghWith = (head: unknown, onMain = ['main9']) => ({
  async getCommit(sha: string) {
    if (sha === 'h2') return head;
    throw new Error(`no commit ${sha}`);
  },
  async compare(_base: string, sha: string) {
    return { ahead_by: onMain.includes(sha) ? 0 : 1, behind_by: 0 };
  },
});
const reviews = { h1: { verdict: 'approve', items: [] } };
const verify = {
  h1: { verdict: 'pass', at: '2026-12-17T10:00:00Z', summary: 's', items: [] },
};

describe('isMergeOfMain', () => {
  it('is true only for a merge of main that GitHub made and signed', () => {
    expect(isMergeOfMain(signed('h1'))).toBe(true);
    expect(isMergeOfMain(unsigned('h1'))).toBe(false);
    const noVerification = signed('h1') as Record<string, any>;
    delete noVerification.commit.verification;
    expect(isMergeOfMain(noVerification)).toBe(false);
    expect(isMergeOfMain(otherEmail('h1'))).toBe(false);
    expect(isMergeOfMain(otherLogin('h1'))).toBe(false);
    expect(
      isMergeOfMain({
        ...signed('h1'),
        commit: {
          ...signed('h1').commit,
          committer: { name: 'Dries', email: 'noreply@github.com' },
        },
      }),
    ).toBe(false);
    expect(isMergeOfMain({ ...signed('h1'), parents: [{ sha: 'h1' }] })).toBe(
      false,
    );
    expect(
      isMergeOfMain({
        ...signed('h1'),
        commit: { ...signed('h1').commit, message: 'Merge pull request #3' },
      }),
    ).toBe(false);
  });
});

describe('carriedReview and carriedVerification', () => {
  it('carry over a signed merge of main as before', async () => {
    const gh = ghWith(signed('h1'));
    expect(await carriedReview(gh, 'h2', reviews)).toEqual({
      sha: 'h1',
      review: reviews.h1,
    });
    expect(await carriedVerification(gh, 'h2', verify, ['h1'])).toEqual({
      sha: 'h1',
      result: verify.h1,
      used: ['h1'],
    });
  });

  it('carry nothing over a merge-shaped commit GitHub did not sign, or not as web-flow with its own email', async () => {
    for (const head of [unsigned('h1'), otherEmail('h1'), otherLogin('h1')]) {
      const gh = ghWith(head);
      expect(await carriedReview(gh, 'h2', reviews)).toBeNull();
      expect(await carriedVerification(gh, 'h2', verify, ['h1'])).toBeNull();
    }
  });
});
