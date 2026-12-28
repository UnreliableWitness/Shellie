// Whose test reports the weekly gardener reads: only CI runs of a push to main in this repository, whose code was
// merged. Used by .github/workflows/agents-weekly.yml, as task-source.mjs is for the fix and verify runs.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const MAX_RUNS = 25;

/**
 * @param {{ id: number, path?: string, event?: string, head_branch?: string | null,
 *   head_repository?: { full_name?: string } | null }[]} runs workflow runs from the GitHub API, newest first
 * @param {string} repo owner/name of this repository
 * @returns {number[]}
 */
export function testRunIds(runs, repo) {
  return runs
    .filter(
      (r) =>
        r.path === '.github/workflows/ci.yml' &&
        r.event === 'push' &&
        r.head_branch === 'main' &&
        r.head_repository?.full_name === repo,
    )
    .slice(0, MAX_RUNS)
    .map((r) => r.id);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  // the answer of `gh api repos/<repo>/actions/workflows/ci.yml/runs`, on stdin
  const { workflow_runs: runs } = JSON.parse(readFileSync(0, 'utf8'));
  for (const id of testRunIds(runs, process.env.GITHUB_REPOSITORY ?? ''))
    console.log(id);
}
