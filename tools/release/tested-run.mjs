// Whether the commit a release run is about to release already passed CI: the push to main ran every test on it
// (main never skips the Windows parts), so the scheduled or "Release now" run need not run them again.
//
//   node tools/release/tested-run.mjs <sha> [max wait minutes]
//
// Prints "true" when a push run of CI on that commit passed, waiting while one is still going (at most the given
// minutes, default 40); else "false", and the release run tests the commit itself as before.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

/**
 * @param {{ id: number, event: string, status: string, conclusion: string | null }[]} runs CI runs on the commit
 * @returns {{ state: 'green', id: number } | { state: 'pending' } | { state: 'none' }}
 */
export function judgePushRuns(runs) {
  const push = runs.filter((r) => r.event === 'push');
  const green = push.find(
    (r) => r.status === 'completed' && r.conclusion === 'success',
  );
  if (green) return { state: 'green', id: green.id };
  if (push.some((r) => r.status !== 'completed')) return { state: 'pending' };
  return { state: 'none' };
}

/**
 * Asks until a push run passed, none is left going, or the time is up.
 * @param {() => Promise<any[]> | any[]} listRuns
 * @param {{ maxWaitMs: number, pollMs: number, sleep?: (ms: number) => Promise<void>, now?: () => number }} o
 */
export async function waitForTestedRun(listRuns, o) {
  const sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const now = o.now ?? Date.now;
  const end = now() + o.maxWaitMs;
  for (;;) {
    const verdict = judgePushRuns(await listRuns());
    if (verdict.state !== 'pending') return verdict;
    if (now() + o.pollMs > end) return { state: 'none' };
    await sleep(o.pollMs);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [sha, minutes = '40'] = process.argv.slice(2);
  if (!/^[0-9a-f]{40}$/.test(sha ?? '')) {
    console.error(
      'usage: node tools/release/tested-run.mjs <full sha> [max wait minutes]',
    );
    process.exit(2);
  }
  const listRuns = () => {
    try {
      return JSON.parse(
        execFileSync(
          'gh',
          [
            'api',
            `repos/${process.env.GITHUB_REPOSITORY}/actions/workflows/ci.yml/runs?head_sha=${sha}&event=push&per_page=20`,
            '--jq',
            '[.workflow_runs[] | {id, event, status, conclusion}]',
          ],
          { encoding: 'utf8' },
        ),
      );
    } catch (e) {
      // GitHub not answering: test the commit here rather than release it untested
      console.error(`Could not list the CI runs: ${e}`);
      return [];
    }
  };
  const verdict = await waitForTestedRun(listRuns, {
    maxWaitMs: Number(minutes) * 60_000,
    pollMs: 30_000,
  });
  if (verdict.state === 'green')
    console.error(
      `CI run ${verdict.id} passed on ${sha.slice(0, 7)} (push): the tests need not run again.`,
    );
  console.log(String(verdict.state === 'green'));
}
