// Whether a pull request needs the real Codex to try to get out of a closed run (src/main/agents/codexLimits.test.ts) or
// of a brain's terminal (codexTerminalLimits.test.ts beside it), or does a brain's work
// (src/main/brain/codexBrain.real.test.ts): only when it changes what such a run is made of. On main it always runs; the
// workflow asks this on pull requests.
//
//   node tools/ci/codex-limits-needed.mjs <pr number>    prints "true" or "false" (needs gh and GH_TOKEN)
//
// When the list cannot be read, or is cut off, the answer is true.
import { pathToFileURL } from 'node:url';
import { answerForPullRequest, MAX_FILES } from './windows-tests-needed.mjs';

const CLOSED_RUN = [
  /^src\/main\/agents\//,
  /^src\/main\/platform\//,
  /^src\/main\/(paths|fsRetry|async)\.ts$/,
  // reads the session a run leaves
  /^src\/main\/budget\/codexSessions\.ts$/,
  // what the terminal of a brain is given
  /^src\/main\/services\/codexProfile\.ts$/,
  /^src\/main\/brain\/(codexTerminal|templates)\.ts$/,
  // what the work of a brain may touch, and the test itself
  /^src\/main\/brain\/(codexBrain(\.real\.test)?|skillText|scaffold)\.ts$/,
  /^src\/main\/brain\/project\/secretPaths\.ts$/,
  /^src\/shared\/claudeProtected\.ts$/,
  // the history that its tool reads
  /^src\/main\/brain\/share\/gitUtil\.ts$/,
  /^src\/main\/services\/(GitClient|gitBinary)\.ts$/,
  // starts and ends the process of a bot's run
  /^src\/main\/bots\/opencodeBot\.ts$/,
  // finds Codex on this computer
  /^src\/main\/bots\/codexHere\.ts$/,
  /^src\/main\/test-helpers\/(codex|codexStandIn|codexTries|gitRepo)\.ts$/,
  /^tools\/ci\/(codex-limits-needed|windows-tests-needed)\.mjs$/,
  /^\.github\/workflows\/ci\.yml$/,
  // zod reads what Codex asks of Shellie's tools, and vitest runs the test
  /^(package|package-lock)\.json$/,
  /^vitest\.config\.mts$/,
];

/** @param {string[]} files changed paths @returns {boolean} */
export function codexLimitsNeeded(files) {
  if (!files.length || files.length >= MAX_FILES) return true;
  return files.some((f) => CLOSED_RUN.some((re) => re.test(f)));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  answerForPullRequest(codexLimitsNeeded);
