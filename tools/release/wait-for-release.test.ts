import { describe, expect, it } from 'vitest';
import { judgeRelease } from './wait-for-release.mjs';

const sha = 'a'.repeat(40);
const other = 'b'.repeat(40);
const running = { status: 'in_progress', conclusion: null };
const rel = (tag_name: string, target_commitish: string) => ({
  tag_name,
  target_commitish,
});

describe('judgeRelease', () => {
  it('finds the release of this commit under the planned tag', () => {
    expect(
      judgeRelease(
        {
          releases: [rel('v1.5.0', sha), rel('v1.4.0', other)],
          windowsJob: running,
        },
        sha,
        'v1.5.0',
      ),
    ).toEqual({ state: 'found', tag: 'v1.5.0' });
  });

  it('finds it under a later tag when another run took the planned one', () => {
    expect(
      judgeRelease(
        {
          releases: [rel('v1.6.0', sha), rel('v1.5.0', other)],
          windowsJob: running,
        },
        sha,
        'v1.5.0',
      ),
    ).toEqual({ state: 'found', tag: 'v1.6.0' });
  });

  it('waits while windows-release is still making it, also when the planned tag is another commit', () => {
    expect(
      judgeRelease(
        { releases: [rel('v1.5.0', other)], windowsJob: running },
        sha,
        'v1.5.0',
      ),
    ).toEqual({ state: 'wait' });
    expect(
      judgeRelease({ releases: [], windowsJob: null }, sha, 'v1.5.0'),
    ).toEqual({ state: 'wait' });
  });

  it('stops when windows-release ended without making a release of this commit', () => {
    for (const conclusion of ['failure', 'cancelled', 'skipped'])
      expect(
        judgeRelease(
          {
            releases: [rel('v1.5.0', other)],
            windowsJob: { status: 'completed', conclusion },
          },
          sha,
          'v1.5.0',
        ),
      ).toMatchObject({ state: 'fail' });
  });
});
