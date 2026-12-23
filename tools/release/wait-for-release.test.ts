import { describe, expect, it } from 'vitest';
import { judgeRelease, waitForRelease } from './wait-for-release.mjs';

const sha = 'a'.repeat(40);
const other = 'b'.repeat(40);
const job = (
  status: string,
  conclusion: string | null,
  release: string | null,
) => ({ status, conclusion, release });
const running = job('in_progress', null, null);
const made = job('completed', 'success', 'success');
const rel = (tag_name: string, target_commitish: string, draft = false) => ({
  tag_name,
  target_commitish,
  draft,
});

describe('judgeRelease', () => {
  it('finds the release of this commit under the planned tag', () => {
    const releases = [rel('v1.5.0', sha), rel('v1.4.0', other)];
    for (const windowsJob of [made, job('in_progress', null, 'success')])
      expect(judgeRelease({ releases, windowsJob }, sha, 'v1.5.0')).toEqual({
        state: 'found',
        tag: 'v1.5.0',
      });
  });

  it('finds it under a later tag when another run took the planned one', () => {
    expect(
      judgeRelease(
        {
          releases: [rel('v1.6.0', sha), rel('v1.5.0', other)],
          windowsJob: made,
        },
        sha,
        'v1.5.0',
      ),
    ).toEqual({ state: 'found', tag: 'v1.6.0' });
  });

  it('waits while windows-release is still making it, or its state is unknown', () => {
    for (const windowsJob of [running, null])
      expect(
        judgeRelease(
          { releases: [rel('v1.5.0', other)], windowsJob },
          sha,
          'v1.5.0',
        ),
      ).toEqual({ state: 'wait' });
  });

  it('leaves alone the release another run made of the same commit', () => {
    const releases = [rel('v1.5.0', sha)];
    expect(
      judgeRelease({ releases, windowsJob: running }, sha, 'v1.5.0'),
    ).toEqual({ state: 'wait' });
    expect(
      judgeRelease(
        { releases, windowsJob: job('completed', 'success', 'skipped') },
        sha,
        'v1.5.0',
      ),
    ).toEqual({ state: 'none' });
  });

  it('waits while the release is a draft or not listed yet', () => {
    for (const releases of [[rel('v1.5.0', sha, true)], []])
      expect(
        judgeRelease({ releases, windowsJob: made }, sha, 'v1.5.0'),
      ).toEqual({ state: 'wait' });
  });

  it('stops when windows-release ended without making a release of this commit', () => {
    for (const conclusion of ['failure', 'cancelled', 'skipped'])
      expect(
        judgeRelease(
          {
            releases: [rel('v1.5.0', other)],
            windowsJob: job('completed', conclusion, null),
          },
          sha,
          'v1.5.0',
        ),
      ).toMatchObject({ state: 'fail' });
  });
});

describe('waitForRelease', () => {
  const wait = (tagShas: (string | null)[]) => {
    let t = 0;
    let asked = 0;
    return waitForRelease({
      look: () => ({ releases: [rel('v1.5.0', sha)], windowsJob: made }),
      tagSha: () => tagShas[Math.min(asked++, tagShas.length - 1)],
      sha,
      planned: 'v1.5.0',
      maxWaitMs: 300_000,
      sleep: async (ms) => void (t += ms),
      now: () => t,
    });
  };

  it('looks again while the tag is not visible yet', async () => {
    expect(await wait([null, null, sha])).toEqual({
      state: 'found',
      tag: 'v1.5.0',
    });
  });

  it('stops at a tag of another commit, and when the time is up', async () => {
    expect(await wait([other])).toMatchObject({ state: 'fail' });
    expect(await wait([null])).toMatchObject({
      state: 'fail',
      reason: 'no release of aaaaaaa within 5 min',
    });
  });
});
