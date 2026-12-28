import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parse } from 'yaml';
import { testRunIds } from './test-runs.mjs';

const repo = 'UnreliableWitness/Shellie';
const run = (id: number, over: Record<string, unknown> = {}) => ({
  id,
  path: '.github/workflows/ci.yml',
  event: 'push',
  head_branch: 'main',
  head_repository: { full_name: repo },
  ...over,
});

it('takes test reports only from CI runs of a push to main in this repository', () => {
  expect(
    testRunIds(
      [
        run(1),
        run(2, { event: 'pull_request' }),
        run(3, { head_branch: 'some-branch' }),
        run(4, { head_repository: { full_name: 'someone/Shellie' } }),
        run(5, { head_repository: null }),
        run(6, { path: '.github/workflows/other.yml' }),
        run(7, { head_branch: 'v1.2.3' }),
        run(8),
      ],
      repo,
    ),
  ).toEqual([1, 8]);
});

it('takes at most 25, newest first as GitHub gives them', () => {
  const runs = Array.from({ length: 40 }, (_, i) => run(i));
  expect(testRunIds(runs, repo)).toEqual(runs.slice(0, 25).map((r) => r.id));
});

it('is what the weekly workflow downloads by', () => {
  const steps = parse(
    readFileSync(
      new URL('../../.github/workflows/agents-weekly.yml', import.meta.url),
      'utf8',
    ),
  ).jobs.issues.steps as { run?: string }[];
  const step = steps.find((s) => s.run?.includes('gh run download'))!.run!;
  expect(step).toContain('node tools/agents/test-runs.mjs');
  expect(step).not.toContain('gh run list');
});
