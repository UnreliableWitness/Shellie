import { describe, expect, it } from 'vitest';
import {
  createGitHub,
  isTransientGhError,
  startsImplement,
  withRetry,
} from './github.mjs';

// The pollers call these on the real client; the fakes in the other tests cannot catch a missing one.
describe('createGitHub', () => {
  it('has every call the pollers use', () => {
    const gh = createGitHub('o/r', 'token');
    for (const name of [
      'listOpenIssues',
      'listComments',
      'comment',
      'editComment',
      'addLabels',
      'removeLabel',
      'close',
      'listLabels',
      'createLabel',
      'listBranches',
      'listOpenPulls',
      'findIssueByLabel',
      'createIssue',
      'editIssueBody',
      'getIssue',
      'listPullFiles',
      'createReview',
      'getPull',
      'listCheckRuns',
      'listMainCiRuns',
      'deleteBranch',
      'listReviews',
      'listPrComments',
      'listPullFileStats',
      'listPullCommits',
      'updateBranch',
      'mergePull',
      'jobLogTail',
      'mainSha',
      'createPull',
      'listIssuesByLabel',
      'listRecentlyClosedByLabel',
      'reopen',
      'rerunFailedJobs',
      'getCommit',
      'commitFiles',
      'listReleases',
      'compare',
      'listRecentIssues',
      'listTaskRuns',
    ])
      expect(typeof (gh as Record<string, unknown>)[name], name).toBe(
        'function',
      );
  });
});

type Done = (err: Error | null, stdout: string, stderr: string) => void;

/** A stand-in for execFile: answers each gh call in turn, and records the arguments. */
function fakeExec(answers: ({ fail: string } | { ok: unknown })[]) {
  const calls: string[][] = [];
  const exec = (_cmd: string, args: string[], _o: unknown, done: Done) => {
    calls.push(args);
    const a = answers[Math.min(calls.length - 1, answers.length - 1)];
    setImmediate(() =>
      'fail' in a
        ? done(new Error('exit 1'), '', a.fail)
        : done(null, JSON.stringify(a.ok), ''),
    );
    return { stdin: { end: () => {} } };
  };
  return { calls, exec };
}

const noWait = async () => {};

describe('isTransientGhError', () => {
  it('retries any call on a 503 or when no server is available', () => {
    expect(isTransientGhError('gh: HTTP 503\n', true)).toBe(true);
    expect(
      isTransientGhError(
        'gh: No server is currently available to service your request.',
        true,
      ),
    ).toBe(true);
  });

  it('retries other 5xx only for reads: a write may have happened', () => {
    expect(isTransientGhError('gh: HTTP 502', false)).toBe(true);
    expect(isTransientGhError('gh: HTTP 500', false)).toBe(true);
    expect(isTransientGhError('gh: HTTP 502', true)).toBe(false);
  });

  it('never retries client errors', () => {
    expect(isTransientGhError('gh: Not Found (HTTP 404)', false)).toBe(false);
    expect(isTransientGhError('gh: HTTP 422', true)).toBe(false);
  });
});

describe('withRetry', () => {
  it('waits longer each time and gives up after the last wait', async () => {
    const waits: number[] = [];
    let n = 0;
    await expect(
      withRetry(
        async () => {
          n++;
          throw new Error('gh: HTTP 503');
        },
        { write: false, sleep: async (ms) => void waits.push(ms) },
      ),
    ).rejects.toThrow('HTTP 503');
    expect(n).toBe(4);
    expect(waits).toEqual([2000, 4000, 8000]);
  });

  it('does not retry an error that is not GitHub being unavailable', async () => {
    let n = 0;
    await expect(
      withRetry(
        async () => {
          n++;
          throw new Error('gh: HTTP 404');
        },
        { write: false, sleep: noWait },
      ),
    ).rejects.toThrow('404');
    expect(n).toBe(1);
  });
});

describe('createGitHub retries', () => {
  it('answers a read that failed with a 503 once', async () => {
    const { calls, exec } = fakeExec([
      { fail: 'gh: HTTP 503\n' },
      { ok: { number: 4 } },
    ]);
    const gh = createGitHub('o/r', 't', { exec: exec as never, sleep: noWait });
    expect(await gh.getIssue(4)).toEqual({ number: 4 });
    expect(calls).toHaveLength(2);
  });

  it('posts a comment once when GitHub answers 502: it may have been posted', async () => {
    const { calls, exec } = fakeExec([{ fail: 'gh: HTTP 502\n' }]);
    const gh = createGitHub('o/r', 't', { exec: exec as never, sleep: noWait });
    await expect(gh.comment(4, 'hi')).rejects.toThrow('HTTP 502');
    expect(calls).toHaveLength(1);
  });

  it('posts a comment again when no server was available', async () => {
    const { calls, exec } = fakeExec([
      { fail: 'No server is currently available to service your request.' },
      { ok: { id: 1 } },
    ]);
    const gh = createGitHub('o/r', 't', { exec: exec as never, sleep: noWait });
    expect(await gh.comment(4, 'hi')).toEqual({ id: 1 });
    expect(calls).toHaveLength(2);
  });
});

describe('createGitHub changes', () => {
  it('notes label and state changes, not comments or reads', async () => {
    const { exec } = fakeExec([{ ok: {} }]);
    const gh = createGitHub('o/r', 't', { exec: exec as never, sleep: noWait });
    await gh.comment(4, 'hi');
    await gh.getIssue(4);
    expect(gh.changes()).toEqual({ board: false, labelsAdded: [] });
    await gh.addLabels(4, ['agent:ready']);
    expect(gh.changes()).toEqual({ board: true, labelsAdded: ['agent:ready'] });
  });

  it('does not note a call that failed', async () => {
    const { exec } = fakeExec([{ fail: 'gh: HTTP 422' }]);
    const gh = createGitHub('o/r', 't', { exec: exec as never, sleep: noWait });
    await expect(gh.close(4, 'completed')).rejects.toThrow();
    expect(gh.changes().board).toBe(false);
  });
});

describe('startsImplement', () => {
  it('starts the implementer when an issue is ready or an agent PR stops counting', () => {
    for (const l of [
      'agent:ready',
      'agent:awaits-owner',
      'agent:hold-merge',
      'agent:merged',
    ])
      expect(startsImplement({ labelsAdded: [l] }), l).toBe(true);
    expect(
      startsImplement({ labelsAdded: ['agent:needs-info', 'kind:bug'] }),
    ).toBe(false);
  });
});
