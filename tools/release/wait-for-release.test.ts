import { describe, expect, it } from 'vitest';
import { judgeRelease } from './wait-for-release.mjs';

const sha = 'a'.repeat(40);
const running = { status: 'in_progress', conclusion: null };

describe('judgeRelease', () => {
  it('is ready once the release exists at this commit', () => {
    expect(
      judgeRelease({ release: true, tagSha: sha, windowsJob: running }, sha),
    ).toEqual({ state: 'ready' });
  });

  it('waits while windows-release is still making it', () => {
    expect(
      judgeRelease({ release: false, tagSha: null, windowsJob: running }, sha),
    ).toEqual({ state: 'wait' });
    expect(
      judgeRelease({ release: false, tagSha: null, windowsJob: null }, sha),
    ).toEqual({ state: 'wait' });
  });

  it('refuses a release of another commit', () => {
    expect(
      judgeRelease(
        { release: true, tagSha: 'b'.repeat(40), windowsJob: running },
        sha,
      ),
    ).toMatchObject({
      state: 'fail',
      reason: expect.stringContaining('bbbbbbb'),
    });
  });

  it('stops when windows-release ended without making the release', () => {
    for (const conclusion of ['failure', 'cancelled', 'skipped'])
      expect(
        judgeRelease(
          {
            release: false,
            tagSha: null,
            windowsJob: { status: 'completed', conclusion },
          },
          sha,
        ),
      ).toMatchObject({ state: 'fail' });
  });
});
