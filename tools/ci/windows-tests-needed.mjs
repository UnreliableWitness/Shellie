// Whether a pull request needs the Windows test parts: not when every file it changes is renderer code (jsdom tests,
// the same on both systems, and macOS runs them) or text that no test reads. Pushes to main and tags always run them;
// the workflow only asks this on pull requests.
//
//   node tools/ci/windows-tests-needed.mjs <pr number>    prints "true" or "false" (needs gh and GH_TOKEN)
//
// When the list cannot be read, or is cut off, the answer is true.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const NO_WINDOWS_TESTS = [
  /^src\/renderer\//,
  /^reader\/site\//,
  /^docs\//,
  /^design\//,
  /^\.claude\//,
  /^[^/]+\.md$/,
  /^LICENSE$/,
];

/** GitHub lists at most 3000 files of a pull request. */
export const MAX_FILES = 3000;

/** @param {string[]} files changed paths @returns {boolean} */
export function windowsTestsNeeded(files) {
  if (!files.length || files.length >= MAX_FILES) return true;
  return files.some((f) => !NO_WINDOWS_TESTS.some((re) => re.test(f)));
}

/**
 * Asks a question about the files of the pull request on the command line, and prints the answer.
 * @param {(files: string[]) => boolean} isNeeded
 */
export function answerForPullRequest(isNeeded) {
  let answer = true;
  try {
    const files = execFileSync(
      'gh',
      [
        'api',
        '--paginate',
        `repos/${process.env.GITHUB_REPOSITORY}/pulls/${process.argv[2]}/files?per_page=100`,
        '--jq',
        '.[].filename',
      ],
      { encoding: 'utf8' },
    )
      .split('\n')
      .filter(Boolean);
    answer = isNeeded(files);
    console.error(`${files.length} changed files`);
  } catch (e) {
    console.error(`Could not list the changed files, running the tests: ${e}`);
  }
  console.log(String(answer));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  answerForPullRequest(windowsTestsNeeded);
