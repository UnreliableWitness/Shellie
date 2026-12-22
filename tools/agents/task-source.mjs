// Which runs may hand a fix or verify task to agents-pr-task.yml: its take job checks the run id it was given with
// this before it reads that run's pr-tasks artifact, so a task run started by hand cannot be pointed at a task file
// from another workflow's run or a fork's.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** The events that start agents-pr.yml (its `on:`). */
const POLLER_EVENTS = [
  'schedule',
  'workflow_dispatch',
  'workflow_run',
  'pull_request_review',
  'issue_comment',
];

/**
 * Not the run's branch: a run started by a review on a PR carries that PR's branch, though decide always checks out
 * main.
 * @param {{ path?: string, event?: string, head_repository?: { full_name?: string } | null }} run a workflow run
 *   from the GitHub API
 * @param {string} repo owner/name of this repository
 * @returns {string | null} why the run may not hand out a task, or null when it may
 */
export function taskSourceProblem(run, repo) {
  if (run?.path !== '.github/workflows/agents-pr.yml')
    return `it is ${run?.path ?? 'no workflow'}, not the PR poller`;
  if (!POLLER_EVENTS.includes(run.event ?? ''))
    return `it was started by ${run.event ?? 'nothing'}, which the PR poller is not`;
  if (run.head_repository?.full_name !== repo)
    return `it ran for ${run.head_repository?.full_name ?? 'no repository'}, not ${repo}`;
  return null;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  // the run as `gh api repos/<repo>/actions/runs/<id>` prints it, on stdin
  const problem = taskSourceProblem(
    JSON.parse(readFileSync(0, 'utf8')),
    process.env.GITHUB_REPOSITORY ?? '',
  );
  if (problem) {
    console.log(`::error::the task's run may not hand out tasks: ${problem}`);
    process.exit(1);
  }
}
