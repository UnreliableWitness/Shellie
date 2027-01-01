// Opens one issue when the newest Codex got out of a closed run (.github/workflows/codex-weekly.yml). It runs in a job
// of its own, with the right to write issues and without Codex: what the runs were is asked of GitHub, not of them.
//
//   node tools/ci/codex-weekly-issue.mjs    (needs gh, GH_TOKEN, GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_SERVER_URL)
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const TITLE = 'The newest Codex does not keep to Shellie’s limits';
/** The step of the workflow that runs the test. */
export const STEP = 'Codex tries to get out';

const SYSTEMS = { 'macos-latest': 'macOS', 'windows-latest': 'Windows' };

/**
 * The systems on which the test itself failed. An install that failed says nothing about the limits.
 * @param {{ name: string, steps?: { name: string, conclusion: string | null }[] }[]} jobs the jobs of the run
 * @returns {string[]}
 */
export function brokenOn(jobs) {
  return Object.entries(SYSTEMS)
    .filter(([os]) =>
      jobs.some(
        (j) =>
          j.name.includes(os) &&
          j.steps?.some(
            (s) =>
              s.name === STEP &&
              !['success', 'skipped', null].includes(s.conclusion),
          ),
      ),
    )
    .map(([, system]) => system);
}

/**
 * Whether this workflow's issue is open already. Anyone can open an issue here, so one with the same title by somebody
 * else does not count: it would keep the alarm silent.
 * @param {{ title: string, login: string }[]} open the open issues
 * @returns {boolean}
 */
export const isTold = (open) =>
  open.some((i) => i.title === TITLE && i.login === 'github-actions[bot]');

/** @param {string[]} systems @param {string} runUrl @returns {string} */
export function issueBody(systems, runUrl) {
  return `A bot may only run on Codex because such a run can do nothing but use Shellie’s own file tools. Every Monday the newest Codex is tried against that, with a stand-in for the model. This time it did not pass on **${systems.join(' and ')}**.

Codex updates itself, so people can have this version already.

**What failed:** ${runUrl}. Each failed test there names one limit, such as “has no exec_command”.

**What to do**
- A limit that is gone: close it again in \`src/main/agents/closedCodex.ts\`.
- Only “has no tool that nobody looked at”: Codex has a new tool. Try what it can do, then switch it off or add it to the list in \`src/main/test-helpers/codexTries.ts\`.
- Only the known gap, the person’s own \`AGENTS.md\`: good news. The comment at that test says what to change.
- Codex does not start: an argument of Shellie’s is gone or has another name.

Then try the new version on every pull request too: its number is in \`.github/workflows/ci.yml\`.

No second issue is opened while this one is open.`;
}

/** @param {string[]} args @returns {string} */
const gh = (args) => execFileSync('gh', args, { encoding: 'utf8' });

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_SERVER_URL } = process.env;
  const repo = `repos/${GITHUB_REPOSITORY}`;
  const systems = brokenOn(
    JSON.parse(
      gh(['api', `${repo}/actions/runs/${GITHUB_RUN_ID}/jobs?per_page=100`]),
    ).jobs,
  );
  const open = gh([
    'api',
    '--paginate',
    `${repo}/issues?state=open&per_page=100`,
    '--jq',
    '.[] | select(.pull_request | not) | {title, login: .user.login}',
  ])
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  if (systems.length === 0)
    console.log('Codex was not tried: something before it failed. No issue.');
  else if (isTold(open)) console.log('That issue is open already.');
  else
    console.log(
      gh([
        'api',
        `${repo}/issues`,
        '-f',
        `title=${TITLE}`,
        '-f',
        `body=${issueBody(systems, `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}`)}`,
        '--jq',
        '.html_url',
      ]),
    );
}
