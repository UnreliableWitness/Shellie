// macos-release builds beside windows-release, and windows-release makes the GitHub release; the macOS files may only
// be added once that release exists, and only to a release of this very commit (two release runs close together
// could otherwise put this build into the other run's release).
//
//   node tools/release/wait-for-release.mjs <tag> <sha> [max wait minutes]
//
// Exits 0 once the release <tag> exists and its tag is <sha>; 1 when its tag is another commit, when this run's
// windows-release ended without success, or when the time is up (default 45 min).
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

/**
 * @param {{ release: boolean, tagSha: string | null, windowsJob: { status: string, conclusion: string | null } | null }} seen
 * @param {string} sha
 * @returns {{ state: 'ready' } | { state: 'wait' } | { state: 'fail', reason: string }}
 */
export function judgeRelease(seen, sha) {
  if (seen.release && seen.tagSha) {
    if (seen.tagSha === sha) return { state: 'ready' };
    return {
      state: 'fail',
      reason: `its tag is ${seen.tagSha.slice(0, 7)}, not this run's ${sha.slice(0, 7)}: another release run took this version`,
    };
  }
  const w = seen.windowsJob;
  if (w && w.status === 'completed' && w.conclusion !== 'success')
    return {
      state: 'fail',
      reason: `windows-release ended ${w.conclusion ?? 'without a result'}, so no release was made`,
    };
  return { state: 'wait' };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [tag, sha, minutes = '45'] = process.argv.slice(2);
  if (
    !/^v\d+\.\d+\.\d+$/.test(tag ?? '') ||
    !/^[0-9a-f]{40}$/.test(sha ?? '')
  ) {
    console.error(
      'usage: node tools/release/wait-for-release.mjs <vX.Y.Z> <full sha> [max wait minutes]',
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
    const release = api(`repos/${repo}/releases/tags/${tag}`, '.id') !== null;
    const tagSha = release ? api(`repos/${repo}/commits/${tag}`, '.sha') : null;
    const jobs = process.env.GITHUB_RUN_ID
      ? api(
          `repos/${repo}/actions/runs/${process.env.GITHUB_RUN_ID}/attempts/${process.env.GITHUB_RUN_ATTEMPT ?? 1}/jobs?per_page=100`,
          '[.jobs[] | select(.name == "windows-release") | {status, conclusion}]',
        )
      : null;
    return {
      release,
      tagSha,
      windowsJob: jobs ? (JSON.parse(jobs)[0] ?? null) : null,
    };
  };
  const end = Date.now() + Number(minutes) * 60_000;
  for (;;) {
    const verdict = judgeRelease(look(), sha);
    if (verdict.state === 'ready') {
      console.log(`Release ${tag} is there, at ${sha.slice(0, 7)}.`);
      process.exit(0);
    }
    if (verdict.state === 'fail') {
      console.error(`Not adding the macOS build to ${tag}: ${verdict.reason}.`);
      process.exit(1);
    }
    if (Date.now() > end) {
      console.error(`Release ${tag} did not appear within ${minutes} min.`);
      process.exit(1);
    }
    await new Promise((r) => setTimeout(r, 30_000));
  }
}
