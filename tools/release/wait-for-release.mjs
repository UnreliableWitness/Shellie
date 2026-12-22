// macos-release builds beside windows-release, and windows-release makes the GitHub release; the macOS files may only
// be added once that release exists, and only to the release of this very commit. Its tag is usually the planned
// one, but windows-release takes the next free version when another release run took the planned one meanwhile, so
// the release is found by its commit (`gh release create --target <sha>` sets target_commitish).
//
//   node tools/release/wait-for-release.mjs <planned tag> <sha> [max wait minutes]
//
// Prints the release's tag once a release of <sha> exists (its tag checked to point at <sha>); exits 1 when this
// run's windows-release ended without success, or when the time is up (default 45 min).
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

/**
 * @param {{ releases: { tag_name: string, target_commitish: string }[],
 *   windowsJob: { status: string, conclusion: string | null } | null }} seen
 * @param {string} sha
 * @param {string} planned
 * @returns {{ state: 'found', tag: string } | { state: 'wait' } | { state: 'fail', reason: string }}
 */
export function judgeRelease(seen, sha, planned) {
  const mine = seen.releases.filter((r) => r.target_commitish === sha);
  if (mine.length)
    return {
      state: 'found',
      tag: (mine.find((r) => r.tag_name === planned) ?? mine[0]).tag_name,
    };
  const w = seen.windowsJob;
  if (w && w.status === 'completed' && w.conclusion !== 'success')
    return {
      state: 'fail',
      reason: `windows-release ended ${w.conclusion ?? 'without a result'}, so no release of this commit was made`,
    };
  return { state: 'wait' };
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
      '[.[] | {tag_name, target_commitish}]',
    );
    const jobs = process.env.GITHUB_RUN_ID
      ? api(
          `repos/${repo}/actions/runs/${process.env.GITHUB_RUN_ID}/attempts/${process.env.GITHUB_RUN_ATTEMPT ?? 1}/jobs?per_page=100`,
          '[.jobs[] | select(.name == "windows-release") | {status, conclusion}]',
        )
      : null;
    return {
      releases: releases ? JSON.parse(releases) : [],
      windowsJob: jobs ? (JSON.parse(jobs)[0] ?? null) : null,
    };
  };
  const end = Date.now() + Number(minutes) * 60_000;
  for (;;) {
    const verdict = judgeRelease(look(), sha, planned);
    if (verdict.state === 'found') {
      const tagSha = api(`repos/${repo}/commits/${verdict.tag}`, '.sha');
      if (tagSha === sha) {
        console.error(
          `Release ${verdict.tag} is there, at ${sha.slice(0, 7)}.`,
        );
        console.log(verdict.tag);
        process.exit(0);
      }
      console.error(
        `Release ${verdict.tag} names ${sha.slice(0, 7)}, but its tag is ${String(tagSha).slice(0, 7)}: not adding to it.`,
      );
      process.exit(1);
    }
    if (verdict.state === 'fail') {
      console.error(`Not adding the macOS build: ${verdict.reason}.`);
      process.exit(1);
    }
    if (Date.now() > end) {
      console.error(`No release of ${sha.slice(0, 7)} within ${minutes} min.`);
      process.exit(1);
    }
    await new Promise((r) => setTimeout(r, 30_000));
  }
}
