// macos-release builds beside windows-release, and windows-release makes the GitHub release; the macOS files may only
// be added once that release exists, and only to the release of this very commit. Its tag is usually the planned
// one, but windows-release takes the next free version when another release run took the planned one meanwhile, so
// the release is found by its commit (`gh release create --target <sha>` sets target_commitish).
//
// Only the release this run's own windows-release made counts: another run of the same commit may have made one too
// (v1.225.0 and v1.226.0), and its macOS files are not ours to add. And only once it is published: a draft, which it
// is while its files upload, is listed with its commit but has no tag yet.
//
//   node tools/release/wait-for-release.mjs <planned tag> <sha> [max wait minutes]
//
// Prints the release's tag once it exists (its tag checked to point at <sha>); prints nothing and exits 0 when
// windows-release found that no release is needed any more; exits 1 when windows-release ended without success, or
// when the time is up (default 45 min).
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

/**
 * @param {{ releases: { tag_name: string, target_commitish: string, draft: boolean }[],
 *   windowsJob: { status: string, conclusion: string | null, release: string | null } | null }} seen
 *   release: how windows-release's step "Release" ended, null while it has not
 * @param {string} sha
 * @param {string} planned
 * @returns {{ state: 'found', tag: string } | { state: 'wait' } | { state: 'none' } | { state: 'fail', reason: string }}
 */
export function judgeRelease(seen, sha, planned) {
  const w = seen.windowsJob;
  if (w?.release === 'success') {
    const mine = seen.releases.filter(
      (r) => r.target_commitish === sha && !r.draft,
    );
    const best = mine.find((r) => r.tag_name === planned) ?? mine[0];
    return best ? { state: 'found', tag: best.tag_name } : { state: 'wait' };
  }
  if (w?.status !== 'completed') return { state: 'wait' };
  if (w.conclusion !== 'success')
    return {
      state: 'fail',
      reason: `windows-release ended ${w.conclusion ?? 'without a result'}, so no release of this commit was made`,
    };
  return w.release === 'skipped' ? { state: 'none' } : { state: 'wait' };
}

/**
 * Looks until the release is there with its tag, there will be none, or the time is up.
 * @param {{ look: () => Parameters<typeof judgeRelease>[0], tagSha: (tag: string) => string | null,
 *   sha: string, planned: string, maxWaitMs: number, pollMs?: number,
 *   sleep?: (ms: number) => Promise<void>, now?: () => number }} o
 * @returns {Promise<{ state: 'found', tag: string } | { state: 'none' } | { state: 'fail', reason: string }>}
 */
export async function waitForRelease(o) {
  const sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const now = o.now ?? Date.now;
  const end = now() + o.maxWaitMs;
  for (;;) {
    const verdict = judgeRelease(o.look(), o.sha, o.planned);
    if (verdict.state === 'found') {
      const at = o.tagSha(verdict.tag);
      if (at === o.sha) return verdict;
      // no answer: the tag is not visible yet, so look again
      if (at)
        return {
          state: 'fail',
          reason: `release ${verdict.tag} names ${o.sha.slice(0, 7)}, but its tag is ${at.slice(0, 7)}`,
        };
    } else if (verdict.state !== 'wait') return verdict;
    if (now() > end)
      return {
        state: 'fail',
        reason: `no release of ${o.sha.slice(0, 7)} within ${o.maxWaitMs / 60_000} min`,
      };
    await sleep(o.pollMs ?? 30_000);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [planned, sha, minutes = '45'] = process.argv.slice(2);
  if (
    !/^v\d+\.\d+\.\d+$/.test(planned ?? '') ||
    !/^[0-9a-f]{40}$/.test(sha ?? '')
  ) {
    console.error(
      'usage: node tools/release/wait-for-release.mjs <planned vX.Y.Z> <full sha> [max wait minutes]',
    );
    process.exit(2);
  }
  const repo = process.env.GITHUB_REPOSITORY;
  const api = (path, jq) => {
    try {
      return execFileSync('gh', ['api', path, '--jq', jq], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    } catch {
      return null;
    }
  };
  const look = () => {
    const releases = api(
      `repos/${repo}/releases?per_page=10`,
      '[.[] | {tag_name, target_commitish, draft}]',
    );
    const jobs = process.env.GITHUB_RUN_ID
      ? api(
          `repos/${repo}/actions/runs/${process.env.GITHUB_RUN_ID}/attempts/${process.env.GITHUB_RUN_ATTEMPT ?? 1}/jobs?per_page=100`,
          '[.jobs[] | select(.name == "windows-release") | {status, conclusion, release: ([.steps[]? | select(.name == "Release") | .conclusion][0])}]',
        )
      : null;
    return {
      releases: releases ? JSON.parse(releases) : [],
      windowsJob: jobs ? (JSON.parse(jobs)[0] ?? null) : null,
    };
  };
  const verdict = await waitForRelease({
    look,
    tagSha: (tag) => api(`repos/${repo}/commits/${tag}`, '.sha'),
    sha,
    planned,
    maxWaitMs: Number(minutes) * 60_000,
  });
  if (verdict.state === 'fail') {
    console.error(`Not adding the macOS build: ${verdict.reason}.`);
    process.exit(1);
  }
  if (verdict.state === 'none')
    console.error('windows-release made no release: nothing to add to.');
  else {
    console.error(`Release ${verdict.tag} is there, at ${sha.slice(0, 7)}.`);
    console.log(verdict.tag);
  }
}
