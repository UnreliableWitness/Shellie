import { describe, expect, it } from 'vitest';
import { taskSourceProblem } from './task-source.mjs';

const repo = 'UnreliableWitness/Shellie';
const run = (over: Record<string, unknown> = {}) => ({
  path: '.github/workflows/agents-pr.yml',
  event: 'schedule',
  head_branch: 'main',
  head_repository: { full_name: repo },
  ...over,
});

describe('taskSourceProblem', () => {
  it('accepts the PR poller of this repository, whatever started it', () => {
    for (const event of [
      'schedule',
      'workflow_dispatch',
      'workflow_run',
      'pull_request_review',
      'issue_comment',
    ])
      expect(taskSourceProblem(run({ event }), repo), event).toBeNull();
  });

  it("accepts a run started by a review, which carries the PR's branch", () => {
    // like run 50996136577: an owner review on an agent PR
    expect(
      taskSourceProblem(
        run({
          event: 'pull_request_review',
          head_branch: 'agent/issues/603-project-report-loads',
        }),
        repo,
      ),
    ).toBeNull();
  });

  it('refuses another workflow, another event or a fork', () => {
    expect(
      taskSourceProblem(run({ path: '.github/workflows/ci.yml' }), repo),
    ).toMatch(/not the PR poller/);
    expect(taskSourceProblem(run({ event: 'push' }), repo)).toMatch(
      /started by push/,
    );
    expect(
      taskSourceProblem(
        run({ head_repository: { full_name: 'someone/Shellie' } }),
        repo,
      ),
    ).toMatch(/someone\/Shellie/);
    expect(taskSourceProblem(run({ head_repository: null }), repo)).toMatch(
      /no repository/,
    );
    expect(taskSourceProblem({}, repo)).toMatch(/not the PR poller/);
  });
});
