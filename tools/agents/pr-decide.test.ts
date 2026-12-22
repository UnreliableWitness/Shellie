import { describe, expect, it } from 'vitest';
import { parseConfig } from './config.mjs';
import {
  baseIsStale,
  decideDependabot,
  decidePr,
  dependabotUpdateType,
  mainState,
  ownerStepped,
  prBookkeeping,
  runningTask,
  taskRunState,
  taskRunTitle,
} from './pr-decide.mjs';

const sha = 'h1';
const finding = {
  file: 'src/a.ts',
  line: 3,
  severity: 'important',
  problem: 'p',
  scenario: 's',
};
const input = (
  over: Record<string, unknown> = {},
  pr: Record<string, unknown> = {},
  prState: Record<string, unknown> = {},
) => ({
  pr: {
    number: 9,
    labels: [{ name: 'agent-pr' }, { name: 'kind:bug' }, { name: 'risk:low' }],
    mergeable_state: 'clean',
    head: { sha },
    ...pr,
  },
  prState: {
    v: 1,
    kind: 'pr',
    issue: 4,
    reviews: { [sha]: { verdict: 'approve', items: [] } },
    fixRounds: 0,
    lastSeenAt: '2026-10-26T10:00:00Z',
    // the free re-run of a red CI is done unless a test says otherwise
    ciRerunSha: sha,
    ...prState,
  },
  checks: { state: 'green', failed: [] as string[] },
  mainGreen: true,
  mode: 'full',
  config: parseConfig(''),
  ownerApproved: false,
  trustedComments: [] as { id: number; author: string; body: string }[],
  paths: {
    denied: [] as string[],
    ownerOnly: [] as string[],
    ownerOnlyTests: [] as string[],
  },
  lines: 40,
  staleBase: false,
  ownerChangesRequested: false,
  now: new Date('2026-10-26T12:00:00Z'),
  ...over,
});
const labels = (...names: string[]) => names.map((name) => ({ name }));

describe('decidePr: waiting', () => {
  it('leaves a stopped PR alone', () => {
    expect(
      decidePr(input({}, { labels: labels('agent-pr', 'agent:stop') }) as never)
        .action,
    ).toBe('wait');
  });
  it('waits for CI, for GitHub to work out mergeability, and for the review of the head', () => {
    expect(
      decidePr(input({ checks: { state: 'pending', failed: [] } }) as never)
        .reason,
    ).toBe('ci-pending');
    expect(
      decidePr(input({}, { mergeable_state: 'unknown' }) as never).reason,
    ).toBe('mergeable-unknown');
    expect(decidePr(input({}, {}, { reviews: {} }) as never).reason).toBe(
      'review-pending',
    );
  });
});

describe('decidePr: fixing', () => {
  it('fixes red CI, review findings, trusted comments and conflicts, with the inputs', () => {
    const red = decidePr(
      input({
        checks: { state: 'red', failed: ['test (windows-latest)'] },
      }) as never,
    );
    expect(red).toMatchObject({
      action: 'fix',
      fixInput: { ciFailures: ['test (windows-latest)'], conflict: false },
    });
    const changes = decidePr(
      input(
        {},
        {},
        { reviews: { [sha]: { verdict: 'changes', items: [finding] } } },
      ) as never,
    );
    expect(changes).toMatchObject({
      action: 'fix',
      fixInput: { findings: [finding] },
    });
    const comment = decidePr(
      input({
        trustedComments: [
          {
            id: 11,
            at: '2026-10-26T11:00:00Z',
            author: 'UnreliableWitness',
            body: 'rename it',
          },
        ],
      }) as never,
    );
    expect(comment).toMatchObject({
      action: 'fix',
      fixInput: { comments: [{ id: 11 }] },
    });
    expect(
      decidePr(
        input({
          trustedComments: [
            {
              id: 99,
              at: '2026-10-26T09:00:00Z',
              author: 'UnreliableWitness',
              body: 'old',
            },
          ],
        }) as never,
      ).action,
    ).toBe('merge');
    const conflict = decidePr(
      input(
        { checks: { state: 'green', failed: [] } },
        { mergeable_state: 'dirty' },
      ) as never,
    );
    expect(conflict).toMatchObject({
      action: 'fix',
      fixInput: { conflict: true },
    });
  });
  it('fixes a conflict even when CI on the old head is not finished', () => {
    expect(
      decidePr(
        input(
          { checks: { state: 'pending', failed: [] } },
          { mergeable_state: 'dirty' },
        ) as never,
      ).action,
    ).toBe('fix');
  });
  it('gives up once after the last round', () => {
    const red = { checks: { state: 'red', failed: ['x'] } };
    expect(decidePr(input(red, {}, { fixRounds: 3 }) as never).action).toBe(
      'give-up',
    );
    expect(
      decidePr(input(red, {}, { fixRounds: 3, gaveUp: true }) as never).action,
    ).toBe('wait');
  });
});

describe('decidePr: merging', () => {
  it('updates a branch that is behind main first', () => {
    expect(
      decidePr(input({}, { mergeable_state: 'behind' }) as never).action,
    ).toBe('update-branch');
  });
  it('merges a green, approved, small low-risk bug fix in full mode only', () => {
    expect(decidePr(input() as never).action).toBe('merge');
    expect(decidePr(input({ mode: 'implement' }) as never)).toMatchObject({
      action: 'awaits-owner',
      reasons: ['implement mode: nothing merges by itself'],
    });
  });
  it('sends features, high risk, size, owner-only paths, a red main and hold-merge to the owner', () => {
    const reasons = (
      o: Record<string, unknown>,
      pr: Record<string, unknown> = {},
    ) => decidePr(input(o, pr) as never).reasons;
    // low-risk features merge like bugs since 2026-10-26 (the owner's call)
    expect(
      decidePr(
        input(
          {},
          { labels: labels('agent-pr', 'kind:feature', 'risk:low') },
        ) as never,
      ).action,
    ).toBe('merge');
    expect(
      reasons({}, { labels: labels('agent-pr', 'kind:bug', 'risk:high') }),
    ).toContain('high risk');
    expect(reasons({ lines: 401 })).toContain('401 changed lines');
    expect(
      reasons({ paths: { denied: [], ownerOnly: ['package.json'] } }),
    ).toContain('touches package.json');
    expect(
      reasons(
        {},
        {
          labels: labels(
            'agent-pr',
            'kind:bug',
            'risk:low',
            'agent:hold-merge',
          ),
        },
      ),
    ).toContain('agent:hold-merge');
  });
  it('merges a feature the owner approved, but never past a red main or hold-merge', () => {
    const feature = { labels: labels('agent-pr', 'kind:feature', 'risk:high') };
    expect(
      decidePr(input({ ownerApproved: true }, feature) as never).action,
    ).toBe('merge');
    expect(
      decidePr(
        input({ ownerApproved: true, mainGreen: false }, feature) as never,
      ).action,
    ).toBe('wait');
  });
  it('tells the owner only once per head commit', () => {
    expect(
      decidePr(
        input(
          { mode: 'implement' },
          {},
          {
            awaitsOwnerSha: sha,
            awaitsOwnerReasons: 'implement mode: nothing merges by itself',
          },
        ) as never,
      ).action,
    ).toBe('wait');
  });
  it('a review that failed goes to the owner', () => {
    expect(
      decidePr(
        input({}, {}, { reviews: { [sha]: { verdict: 'error' } } }) as never,
      ).reasons,
    ).toContain('the agent review failed');
  });
});

describe('prBookkeeping', () => {
  it('tells merged from closed', () => {
    expect(
      prBookkeeping({
        state: 'closed',
        merged_at: '2026-10-26T10:00:00Z',
        merge_commit_sha: 'm',
      }),
    ).toEqual({
      outcome: 'merged',
      mergeSha: 'm',
      mergedAt: '2026-10-26T10:00:00Z',
    });
    expect(prBookkeeping({ state: 'closed', merged_at: null })).toEqual({
      outcome: 'closed',
    });
    expect(prBookkeeping({ state: 'open', merged_at: null })).toBeNull();
  });
});

describe('baseIsStale', () => {
  const base = {
    behindBy: 2,
    mainFiles: ['src/b.ts'],
    mainFilesComplete: true,
    prFiles: ['src/a.ts'],
    maxBehind: 30,
  };
  it('is fresh when main is not ahead', () => {
    expect(baseIsStale({ ...base, behindBy: 0, mainFiles: ['src/a.ts'] })).toBe(
      false,
    );
  });
  it('is fresh when main changed only files the PR does not touch', () => {
    expect(baseIsStale(base)).toBe(false);
  });
  it('is stale when main changed a file the PR changes too', () => {
    expect(baseIsStale({ ...base, mainFiles: ['src/b.ts', 'src/a.ts'] })).toBe(
      true,
    );
  });
  it('is stale when main changed how everything builds', () => {
    for (const f of [
      'package.json',
      'package-lock.json',
      'tsconfig.json',
      'vitest.config.ts',
      'vite.main.config.mts',
      'forge.config.mts',
      '.github/workflows/ci.yml',
      '.oxlintrc.json',
      '.oxfmtrc.json',
      'tsconfig.node.json',
      '.nvmrc',
      'scripts/fix-node-pty-perms.mjs',
      'src/renderer/test-setup.ts',
      'src/main/ipc/handlersHarness.ts',
    ])
      expect(baseIsStale({ ...base, mainFiles: [f] }), f).toBe(true);
    expect(baseIsStale({ ...base, mainFiles: ['src/package.json'] })).toBe(
      false,
    );
  });
  it('is stale when main is too far ahead or GitHub cut the file list off', () => {
    expect(baseIsStale({ ...base, behindBy: 31 })).toBe(true);
    expect(baseIsStale({ ...base, behindBy: 30 })).toBe(false);
    expect(baseIsStale({ ...base, mainFilesComplete: false })).toBe(true);
  });
});

describe('taskRunState', () => {
  const now = new Date('2026-12-22T12:00:00Z');
  const mark = (minutes: number, from?: string) => ({
    sha: 'a',
    at: new Date(now.getTime() - minutes * 60000).toISOString(),
    ...(from && { from }),
  });
  const title = taskRunTitle('fix', 9, '5');
  it('finds the run by the title decide gave it', () => {
    expect(title).toBe('Agents · fix PR 9 from 5');
    expect(
      taskRunState(
        mark(30, '5'),
        'fix',
        9,
        [{ display_title: title, status: 'queued' }],
        now,
      ),
    ).toBe('running');
    expect(
      taskRunState(
        mark(30, '5'),
        'fix',
        9,
        [{ display_title: title, status: 'completed' }],
        now,
      ),
    ).toBe('ended');
  });
  it('says a run never started only after the grace time', () => {
    expect(taskRunState(mark(21, '5'), 'fix', 9, [], now)).toBe('not-started');
    expect(taskRunState(mark(19, '5'), 'fix', 9, [], now)).toBe('unknown');
    // another PR's or kind's run does not count
    expect(
      taskRunState(
        mark(21, '5'),
        'fix',
        9,
        [
          { display_title: taskRunTitle('verify', 9, '5'), status: 'queued' },
          { display_title: taskRunTitle('fix', 10, '5'), status: 'queued' },
        ],
        now,
      ),
    ).toBe('not-started');
  });
  it('knows nothing without a decide run id or the run list', () => {
    expect(taskRunState(mark(60), 'fix', 9, [], now)).toBe('unknown');
    expect(taskRunState(mark(60, '5'), 'fix', 9, null, now)).toBe('unknown');
  });
});

describe('runningTask', () => {
  const now = new Date('2026-12-22T12:00:00Z');
  const ago = (h: number) =>
    new Date(now.getTime() - h * 3600000).toISOString();
  it('names the run a PR waits for, until it is lost after three hours', () => {
    expect(runningTask({ fixRunning: { sha: 'a', at: ago(1) } }, now)).toBe(
      'fix',
    );
    expect(
      runningTask({ verifyRunning: { sha: 'a', at: ago(2.9) } }, now),
    ).toBe('verify');
    expect(
      runningTask({ fixRunning: { sha: 'a', at: ago(3) } }, now),
    ).toBeNull();
    expect(runningTask({ fixRunning: { sha: 'a', at: 'x' } }, now)).toBeNull();
    expect(runningTask({}, now)).toBeNull();
    expect(runningTask(null, now)).toBeNull();
  });
});

describe('decidePr: review fixes', () => {
  it('updates a branch that is behind main only when it could otherwise merge', () => {
    expect(decidePr(input({ staleBase: true }) as never).action).toBe(
      'update-branch',
    );
    const feature = { labels: labels('agent-pr', 'kind:feature', 'risk:high') };
    expect(decidePr(input({ staleBase: true }, feature) as never).action).toBe(
      'awaits-owner',
    );
  });
  it("never merges past the owner's Request changes", () => {
    expect(
      decidePr(input({ ownerChangesRequested: true }) as never).reasons,
    ).toContain('the owner requested changes');
    expect(
      decidePr(
        input({ ownerChangesRequested: true, ownerApproved: true }) as never,
      ).action,
    ).toBe('awaits-owner');
  });
  it('waits an hour before retrying a fix that changed nothing', () => {
    const red = { checks: { state: 'red', failed: ['x'] } };
    expect(
      decidePr(
        input(
          red,
          {},
          { fixRounds: 1, lastFixSha: sha, lastFixAt: '2026-10-26T11:30:00Z' },
        ) as never,
      ).reason,
    ).toBe('fix-retry-later');
    expect(
      decidePr(
        input(
          red,
          {},
          { fixRounds: 1, lastFixSha: sha, lastFixAt: '2026-10-26T10:30:00Z' },
        ) as never,
      ).action,
    ).toBe('fix');
    expect(
      decidePr(
        input(
          red,
          {},
          {
            fixRounds: 1,
            lastFixSha: 'old',
            lastFixAt: '2026-10-26T11:30:00Z',
          },
        ) as never,
      ).action,
    ).toBe('fix');
  });
  it('asks the owner when the review wants changes but gave no findings', () => {
    expect(
      decidePr(
        input({}, {}, { reviews: { [sha]: { verdict: 'changes' } } }) as never,
      ).reasons,
    ).toContain('the agent review wants changes but listed no findings to fix');
  });
});

describe('mainState', () => {
  const head = 'm1';
  const run = (o: Record<string, unknown>) => ({
    id: 1,
    head_sha: head,
    status: 'completed',
    conclusion: 'success',
    run_attempt: 1,
    ...o,
  });
  it('is green when any CI run on the current main commit passed, whatever started it', () => {
    expect(
      mainState(
        [
          run({ id: 3, conclusion: 'failure' }),
          run({ id: 2, event: 'schedule' }),
        ],
        head,
      ),
    ).toEqual({ green: true });
  });
  it('ignores runs on older commits', () => {
    expect(mainState([run({ head_sha: 'old' })], head)).toEqual({
      green: false,
    });
  });
  it('waits while a run on the commit is still going', () => {
    expect(
      mainState(
        [
          run({ status: 'in_progress', conclusion: null }),
          run({ conclusion: 'failure', id: 2 }),
        ],
        head,
      ),
    ).toEqual({ green: false });
  });
  it('re-runs a failed run once, then calls it stuck', () => {
    expect(mainState([run({ id: 7, conclusion: 'failure' })], head)).toEqual({
      green: false,
      rerun: 7,
    });
    expect(
      mainState([run({ id: 7, conclusion: 'failure', run_attempt: 2 })], head),
    ).toEqual({ green: false, stuck: true });
    expect(mainState([run({ id: 7, conclusion: 'cancelled' })], head)).toEqual({
      green: false,
      rerun: 7,
    });
  });
});

describe('decidePr: main not green and the owner-told mark', () => {
  it('waits while main is not green instead of asking the owner', () => {
    expect(decidePr(input({ mainGreen: false }) as never)).toMatchObject({
      action: 'wait',
      reason: 'main-not-green',
    });
    const feature = { labels: labels('agent-pr', 'kind:feature', 'risk:high') };
    expect(
      decidePr(input({ mainGreen: false }, feature) as never),
    ).toMatchObject({ action: 'awaits-owner', reasons: ['high risk'] });
  });
  it('merges once the reasons are gone, even after the owner was told about this commit', () => {
    expect(
      decidePr(
        input(
          {},
          {},
          { awaitsOwnerSha: sha, awaitsOwnerReasons: 'main is red' },
        ) as never,
      ).action,
    ).toBe('merge');
  });
  it('tells the owner again when the reasons change', () => {
    const feature = { labels: labels('agent-pr', 'kind:feature', 'risk:high') };
    expect(
      decidePr(
        input({}, feature, {
          awaitsOwnerSha: sha,
          awaitsOwnerReasons: 'high risk',
        }) as never,
      ).action,
    ).toBe('wait');
    expect(
      decidePr(
        input({ lines: 500 }, feature, {
          awaitsOwnerSha: sha,
          awaitsOwnerReasons: 'high risk',
        }) as never,
      ).action,
    ).toBe('awaits-owner');
  });
});

describe('decidePr: re-run a red CI once before a fix', () => {
  const red = { checks: { state: 'red', failed: ['test (windows-latest)'] } };
  it('re-runs the failed jobs once for a head commit, then fixes', () => {
    expect(
      decidePr(input(red, {}, { ciRerunSha: undefined }) as never),
    ).toMatchObject({
      action: 'rerun',
      reason: 'ci-red',
    });
    expect(decidePr(input(red, {}, { ciRerunSha: sha }) as never).action).toBe(
      'fix',
    );
  });
  it('does not re-run when the fix is needed anyway', () => {
    const changes = {
      reviews: { [sha]: { verdict: 'changes', items: [finding] } },
    };
    expect(
      decidePr(input(red, {}, { ...changes, ciRerunSha: undefined }) as never)
        .action,
    ).toBe('fix');
  });
});

const meta = (...types: string[]) =>
  [
    'Bump the npm-minor-patch group with 2 updates',
    '',
    '---',
    'updated-dependencies:',
    ...types.flatMap((t, i) => [
      `- dependency-name: dep${i}`,
      '  dependency-type: direct:development',
      `  update-type: version-update:semver-${t}`,
    ]),
    '...',
  ].join('\n');

describe('dependabotUpdateType', () => {
  it("takes the largest update from the commits' metadata", () => {
    expect(dependabotUpdateType([meta('patch')], '')).toBe('patch');
    expect(dependabotUpdateType([meta('patch', 'minor')], '')).toBe('minor');
    expect(dependabotUpdateType([meta('minor', 'major')], '')).toBe('major');
  });
  it('falls back to the versions in the title and body when the metadata has no update type', () => {
    const msg =
      'Bump vite from 6.1.0 to 6.1.2\n\n---\nupdated-dependencies:\n- dependency-name: vite\n  dependency-version: 6.1.2\n...';
    expect(
      dependabotUpdateType([msg], 'Bump vite from 6.1.0 to 6.1.2\n\nBumps ...'),
    ).toBe('patch');
    expect(
      dependabotUpdateType(
        [msg],
        'Bump the npm group\n\nUpdates `a` from 1.2.0 to 1.3.0\nUpdates `b` from 2.0.0 to 3.0.0',
      ),
    ).toBe('major');
    // a 0.x minor bump may break
    expect(dependabotUpdateType([], 'Bump x from 0.3.1 to 0.4.0')).toBe(
      'major',
    );
  });
  it('is unknown without anything to read', () => {
    expect(dependabotUpdateType(['Bump x'], 'Bump x')).toBe('unknown');
    expect(dependabotUpdateType([], 'Bump x from 1.0.0-rc.1 to 1.0.0')).toBe(
      'unknown',
    );
  });
});

describe('decideDependabot', () => {
  const dep = (
    over: Record<string, unknown> = {},
    pr: Record<string, unknown> = {},
    prState: Record<string, unknown> = {},
  ) => ({
    pr: {
      number: 30,
      user: { login: 'dependabot[bot]' },
      labels: labels('dependencies'),
      mergeable_state: 'clean',
      head: { sha },
      ...pr,
    },
    prState: { v: 1, kind: 'dependabot', ...prState },
    checks: { state: 'green', failed: [] as string[] },
    mainGreen: true,
    mode: 'full',
    ownerApproved: false,
    ownerChangesRequested: false,
    updateType: 'minor',
    paths: { denied: [] as string[] },
    staleBase: false,
    ...over,
  });

  it('merges a green patch or minor update with a green main, without a review', () => {
    expect(decideDependabot(dep() as never)).toMatchObject({
      action: 'merge',
      reason: 'minor update',
    });
    expect(decideDependabot(dep({ updateType: 'patch' }) as never).action).toBe(
      'merge',
    );
  });

  it("asks the owner for a major or unknown update, and merges it on the owner's Approve of the head", () => {
    expect(decideDependabot(dep({ updateType: 'major' }) as never)).toEqual({
      action: 'awaits-owner',
      reasons: ['a major update'],
    });
    expect(
      decideDependabot(dep({ updateType: 'unknown' }) as never).reasons,
    ).toEqual(['the update type is unknown']);
    expect(
      decideDependabot(
        dep({ updateType: 'major', ownerApproved: true }) as never,
      ),
    ).toMatchObject({ action: 'merge', reason: 'owner approved' });
    // told once per commit and set of reasons
    expect(
      decideDependabot(
        dep(
          { updateType: 'major' },
          {},
          { awaitsOwnerSha: sha, awaitsOwnerReasons: 'a major update' },
        ) as never,
      ).reason,
    ).toBe('owner-told');
  });

  it('never merges on red or running CI, a red main, a hold or a stop', () => {
    expect(
      decideDependabot(
        dep({ checks: { state: 'pending', failed: [] } }) as never,
      ).reason,
    ).toBe('ci-pending');
    expect(
      decideDependabot(
        dep({
          checks: { state: 'red', failed: ['windows-installer'] },
        }) as never,
      ).action,
    ).toBe('rerun');
    // red again after the re-run: no fixer, the owner decides, and an Approve does not override it
    expect(
      decideDependabot(
        dep(
          {
            checks: { state: 'red', failed: ['windows-installer'] },
            ownerApproved: true,
          },
          {},
          { ciRerunSha: sha },
        ) as never,
      ),
    ).toEqual({
      action: 'awaits-owner',
      reasons: ['CI is red after a re-run (windows-installer)'],
    });
    expect(decideDependabot(dep({ mainGreen: false }) as never).reason).toBe(
      'main-not-green',
    );
    expect(
      decideDependabot(dep({}, { labels: labels('agent:hold-merge') }) as never)
        .reasons,
    ).toEqual(['agent:hold-merge']);
    expect(
      decideDependabot(dep({}, { labels: labels('agent:stop') }) as never)
        .reason,
    ).toBe('stopped');
  });

  it('leaves a conflict to Dependabot and brings a branch that is behind up to date', () => {
    expect(
      decideDependabot(dep({}, { mergeable_state: 'dirty' }) as never).reason,
    ).toBe('dependabot-rebases');
    expect(decideDependabot(dep({ staleBase: true }) as never).action).toBe(
      'update-branch',
    );
  });

  it('asks the owner for a workflow change and in implement mode', () => {
    expect(
      decideDependabot(
        dep({ paths: { denied: ['.github/workflows/ci.yml'] } }) as never,
      ).reasons,
    ).toEqual(['touches .github/workflows/ci.yml']);
    expect(
      decideDependabot(dep({ mode: 'implement' }) as never).reasons,
    ).toEqual(['implement mode: nothing merges by itself']);
  });
});

describe('decidePr: dependency changes by agents', () => {
  it('still waits for the owner when an agent PR touches package-lock.json', () => {
    expect(
      decidePr(
        input({
          paths: { denied: [], ownerOnly: ['package-lock.json'] },
        }) as never,
      ),
    ).toEqual({
      action: 'awaits-owner',
      reasons: ['touches package-lock.json'],
    });
  });
});

describe('decidePr: the verifier and the silent-merge timer', () => {
  const highRisk = { labels: labels('agent-pr', 'kind:bug', 'risk:high') };
  const now = new Date('2026-10-26T12:00:00Z');
  const hoursAgo = (h: number) =>
    new Date(now.getTime() - h * 3600000).toISOString();
  const withVerifier = (
    verifier: string,
    prState: Record<string, unknown> = {},
    over: Record<string, unknown> = {},
    pr: Record<string, unknown> = highRisk,
  ) =>
    decidePr(
      input(
        { config: { ...parseConfig(''), verifier }, ...over },
        pr,
        prState,
      ) as never,
    );
  const result = (verdict: string, more: Record<string, unknown> = {}) => ({
    verify: {
      [sha]: { verdict, at: hoursAgo(50), summary: 's', items: [], ...more },
    },
  });
  const unsure = result('unsure', { question: 'Does the splash still close?' });
  const told = (reasons: string) => ({
    awaitsOwnerSha: sha,
    awaitsOwnerReasons: reasons,
  });
  const timer = (h: number, forSha = sha) => ({
    timer: { forSha, startedAt: hoursAgo(h) },
  });

  describe('sending a held PR to the verifier', () => {
    it('verifies a green, reviewed, high-risk PR without a result, in shadow and in live', () => {
      expect(withVerifier('shadow')).toEqual({
        action: 'verify',
        reasons: ['high risk'],
      });
      expect(withVerifier('live')).toEqual({
        action: 'verify',
        reasons: ['high risk'],
      });
      expect(withVerifier('live', {}, { lines: 401 })).toEqual({
        action: 'verify',
        reasons: ['high risk', '401 changed lines'],
      });
    });
    it('verifies a PR held only for an owner-only test file', () => {
      expect(
        withVerifier(
          'live',
          {},
          {
            paths: {
              denied: [],
              ownerOnly: ['tools/agents/pr.test.ts'],
              ownerOnlyTests: ['tools/agents/pr.test.ts'],
            },
          },
          {},
        ),
      ).toEqual({
        action: 'verify',
        reasons: ['touches tools/agents/pr.test.ts'],
      });
    });
    it('never verifies a PR that touches a non-test owner-only file', () => {
      expect(
        withVerifier(
          'live',
          {},
          {
            paths: {
              denied: [],
              ownerOnly: ['package.json', 'tools/agents/pr.test.ts'],
              ownerOnlyTests: ['tools/agents/pr.test.ts'],
            },
          },
        ),
      ).toEqual({
        action: 'awaits-owner',
        reasons: [
          'high risk',
          'touches tools/agents/pr.test.ts',
          'touches package.json',
        ],
      });
      // even with a pass on record: such a PR never merges without the owner
      expect(
        withVerifier('live', result('pass'), {
          paths: {
            denied: [],
            ownerOnly: ['package.json'],
            ownerOnlyTests: [],
          },
        }).action,
      ).toBe('awaits-owner');
    });
    it('never verifies when the verifier is off or unknown', () => {
      expect(withVerifier('off')).toEqual({
        action: 'awaits-owner',
        reasons: ['high risk'],
      });
      expect(withVerifier('yes').action).toBe('awaits-owner');
      expect(decidePr(input({}, highRisk) as never).action).toBe(
        'awaits-owner',
      );
    });
    it('never verifies while CI is pending or the review is missing', () => {
      expect(
        withVerifier('live', {}, { checks: { state: 'pending', failed: [] } }),
      ).toMatchObject({ action: 'wait', reason: 'ci-pending' });
      expect(withVerifier('live', { reviews: {} })).toMatchObject({
        action: 'wait',
        reason: 'review-pending',
      });
    });
    it('never verifies a PR on hold or with the owner’s Request changes; asks the owner instead', () => {
      expect(
        withVerifier(
          'live',
          {},
          {},
          {
            labels: labels(
              'agent-pr',
              'kind:bug',
              'risk:high',
              'agent:hold-merge',
            ),
          },
        ),
      ).toEqual({
        action: 'awaits-owner',
        reasons: ['agent:hold-merge', 'high risk'],
      });
      expect(withVerifier('live', {}, { ownerChangesRequested: true })).toEqual(
        {
          action: 'awaits-owner',
          reasons: ['the owner requested changes', 'high risk'],
        },
      );
    });
    it('waits while a verification of this commit runs, and verifies again after 3 hours', () => {
      expect(
        withVerifier('live', { verifyRunning: { sha, at: hoursAgo(1) } }),
      ).toEqual({ action: 'wait', reason: 'verify-running' });
      expect(
        withVerifier('live', { verifyRunning: { sha, at: hoursAgo(3.5) } })
          .action,
      ).toBe('verify');
      expect(
        withVerifier('live', {
          verifyRunning: { sha: 'old', at: hoursAgo(1) },
        }).action,
      ).toBe('verify');
    });
    it('verifies a PR the owner was already told about before the verifier existed (Review Focus 1)', () => {
      expect(withVerifier('shadow', told('high risk')).action).toBe('verify');
    });
    it('does not verify what the owner approved', () => {
      expect(withVerifier('live', {}, { ownerApproved: true })).toMatchObject({
        action: 'merge',
        reason: 'owner approved',
      });
    });
  });

  describe('a pass', () => {
    it('only tells the owner in shadow, without a timer', () => {
      const d = withVerifier('shadow', result('pass'));
      expect(d).toEqual({ action: 'awaits-owner', reasons: ['high risk'] });
      expect(d).not.toHaveProperty('timerHours');
    });
    it('merges in live as verified, once up to date and with a green main', () => {
      expect(withVerifier('live', result('pass'))).toEqual({
        action: 'merge',
        reason: 'verified',
      });
      expect(
        withVerifier('live', result('pass'), { staleBase: true }).action,
      ).toBe('update-branch');
      expect(
        withVerifier('live', result('pass'), { mainGreen: false }),
      ).toMatchObject({ action: 'wait', reason: 'main-not-green' });
    });
    it('never merges past hold-merge, a red main or implement mode', () => {
      expect(
        withVerifier(
          'live',
          result('pass'),
          {},
          {
            labels: labels(
              'agent-pr',
              'kind:bug',
              'risk:high',
              'agent:hold-merge',
            ),
          },
        ),
      ).toEqual({ action: 'awaits-owner', reasons: ['agent:hold-merge'] });
      expect(
        withVerifier('live', result('pass'), { mode: 'implement' }),
      ).toEqual({
        action: 'awaits-owner',
        reasons: ['implement mode: nothing merges by itself'],
      });
    });
  });

  describe('a fail', () => {
    const failing = result('fail', {
      items: [finding, { ...finding, severity: 'minor', problem: 'nit' }],
    });
    it('sends its blocking findings to the fixer in live', () => {
      const d = withVerifier('live', failing);
      expect(d).toMatchObject({ action: 'fix', reason: 'needs a fix' });
      expect(d.fixInput?.findings).toEqual([finding]);
    });
    it('adds the blocking findings to the review’s', () => {
      const other = { ...finding, file: 'src/b.ts' };
      const d = withVerifier('live', {
        ...failing,
        reviews: { [sha]: { verdict: 'changes', items: [other] } },
      });
      expect(d.fixInput?.findings).toEqual([other, finding]);
    });
    it('goes through the fix guards: retry after an hour, give up after the last round', () => {
      expect(withVerifier('live', { ...failing, fixRounds: 3 })).toEqual({
        action: 'give-up',
        reason: 'fix rounds used up',
      });
      expect(
        withVerifier('live', {
          ...failing,
          fixRounds: 1,
          lastFixSha: sha,
          lastFixAt: hoursAgo(0.5),
        }),
      ).toMatchObject({ action: 'wait', reason: 'fix-retry-later' });
    });
    it('asks the owner in live when it lists no blocking finding, without a timer', () => {
      const d = withVerifier(
        'live',
        result('fail', { items: [{ ...finding, severity: 'minor' }] }),
      );
      expect(d).toEqual({
        action: 'awaits-owner',
        reasons: [
          'high risk',
          'the verification failed without blocking findings',
        ],
      });
      expect(d).not.toHaveProperty('timerHours');
    });
    it("does not go to the fixer when the owner approved this commit: the owner's Approve is the final word", () => {
      expect(
        withVerifier('live', failing, { ownerApproved: true }),
      ).toMatchObject({ action: 'merge', reason: 'owner approved' });
    });
    it('never reaches the fixer or merges in shadow', () => {
      expect(withVerifier('shadow', failing)).toEqual({
        action: 'awaits-owner',
        reasons: ['high risk'],
      });
    });
  });

  describe('an unsure result and the silent-merge timer', () => {
    it('asks the owner with the timer and the question, again until the timer is on record', () => {
      const expected = {
        action: 'awaits-owner',
        reasons: ['high risk'],
        timerHours: 48,
        question: 'Does the splash still close?',
      };
      expect(withVerifier('live', unsure)).toEqual(expected);
      expect(withVerifier('live', { ...unsure, ...told('high risk') })).toEqual(
        expected,
      );
    });
    it('waits while the timer runs', () => {
      expect(
        withVerifier('live', { ...unsure, ...told('high risk'), ...timer(47) }),
      ).toEqual({ action: 'wait', reason: 'owner-told' });
    });
    it('merges after 48 silent hours, once up to date and with a green main (Review Focus 3)', () => {
      expect(withVerifier('live', { ...unsure, ...timer(49) })).toEqual({
        action: 'merge',
        reason: 'owner silent for 48 h',
      });
      expect(withVerifier('live', { ...unsure, ...timer(48) }).action).toBe(
        'merge',
      );
      expect(
        withVerifier('live', { ...unsure, ...timer(49) }, { staleBase: true })
          .action,
      ).toBe('update-branch');
      expect(
        withVerifier('live', { ...unsure, ...timer(49) }, { mainGreen: false }),
      ).toMatchObject({ action: 'wait', reason: 'main-not-green' });
    });
    it('uses the configured hours', () => {
      expect(
        withVerifier(
          'live',
          { ...unsure, ...timer(13) },
          {
            config: {
              ...parseConfig(''),
              verifier: 'live',
              silentMergeHours: 12,
            },
          },
        ),
      ).toEqual({ action: 'merge', reason: 'owner silent for 12 h' });
    });
    it('never merges on the timer when it was switched off, is set to 0, or ran for another commit', () => {
      const notMerged = (d: { action: string }) =>
        expect(['awaits-owner', 'wait']).toContain(d.action);
      const failedOff = withVerifier('live', {
        ...unsure,
        ...timer(49),
        timerOff: 'failed',
      });
      expect(failedOff).toEqual({
        action: 'awaits-owner',
        reasons: ['high risk'],
        question: 'Does the splash still close?',
      });
      notMerged(
        withVerifier('live', { ...unsure, ...timer(49), timerOff: 'owner' }),
      );
      notMerged(
        withVerifier('live', {
          ...unsure,
          ...timer(49),
          ...told('high risk'),
          timerOff: 'owner',
        }),
      );
      const zero = withVerifier(
        'live',
        { ...unsure, ...timer(49) },
        {
          config: { ...parseConfig(''), verifier: 'live', silentMergeHours: 0 },
        },
      );
      notMerged(zero);
      expect(zero).not.toHaveProperty('timerHours');
      const other = withVerifier('live', {
        ...unsure,
        ...timer(49, 'other'),
        ...told('high risk'),
      });
      expect(other).toMatchObject({ action: 'awaits-owner', timerHours: 48 });
    });
    it('never merges on the timer when an earlier commit failed verification', () => {
      const d = withVerifier('live', {
        ...unsure,
        verify: {
          old: { verdict: 'fail', at: hoursAgo(60), summary: 's', items: [] },
          ...unsure.verify,
        },
        ...timer(49),
      });
      expect(d.action).toBe('awaits-owner');
      expect(d).not.toHaveProperty('timerHours');
    });
    it('never merges on the timer once a trusted comment came after its start', () => {
      expect(
        withVerifier(
          'live',
          { ...unsure, ...timer(49), lastSeenAt: hoursAgo(10) },
          {
            trustedComments: [
              {
                id: 1,
                at: hoursAgo(20),
                author: 'UnreliableWitness',
                body: 'looking',
              },
            ],
          },
        ).action,
      ).toBe('awaits-owner');
    });
    it('promises no date and never merges on the timer while a person wrote the head commit', () => {
      const d = withVerifier('live', unsure, { headAuthorIsHuman: true });
      expect(d).toEqual({
        action: 'awaits-owner',
        reasons: ['high risk'],
        question: 'Does the splash still close?',
      });
      expect(d).not.toHaveProperty('timerHours');
      // a timer that already ran out, and timerOff not (yet) set: still no merge
      const ranOut = withVerifier(
        'live',
        { ...unsure, ...timer(49) },
        { headAuthorIsHuman: true },
      );
      expect(ranOut.action).not.toBe('merge');
      expect(ranOut).not.toHaveProperty('timerHours');
      // missing means false: the timer runs as before
      expect(withVerifier('live', { ...unsure, ...timer(49) }, {}).action).toBe(
        'merge',
      );
    });
    it('counts an unparsable start as not run out', () => {
      expect(
        withVerifier('live', {
          ...unsure,
          timer: { forSha: sha, startedAt: 'soon' },
        }).action,
      ).toBe('awaits-owner');
    });
    it('merges on the timer of the commit a carried result was verified on', () => {
      expect(
        withVerifier('live', {
          verify: { [sha]: { ...unsure.verify[sha], carriedFrom: 'abc' } },
          ...timer(49, 'abc'),
        }),
      ).toEqual({ action: 'merge', reason: 'owner silent for 48 h' });
    });
    it('runs no timer outside full mode, also when the verifier is live', () => {
      const d = withVerifier('live', unsure, { mode: 'implement' });
      expect(d).toEqual({
        action: 'awaits-owner',
        reasons: ['high risk'],
        question: 'Does the splash still close?',
      });
      expect(d).not.toHaveProperty('timerHours');
      // a timer that already ran out does not merge either
      expect(
        withVerifier('live', { ...unsure, ...timer(49) }, { mode: 'implement' })
          .action,
      ).toBe('awaits-owner');
      // the verifier itself still runs in implement mode
      expect(withVerifier('live', {}, { mode: 'implement' }).action).toBe(
        'verify',
      );
    });
    it('carries no timer in shadow', () => {
      const d = withVerifier('shadow', { ...unsure, ...timer(49) });
      expect(d).toEqual({ action: 'awaits-owner', reasons: ['high risk'] });
    });
    it('never merges on the timer past hold-merge or Request changes', () => {
      expect(
        withVerifier(
          'live',
          { ...unsure, ...timer(49) },
          { ownerChangesRequested: true },
        ).action,
      ).toBe('awaits-owner');
      expect(
        withVerifier(
          'live',
          { ...unsure, ...timer(49) },
          {},
          {
            labels: labels(
              'agent-pr',
              'kind:bug',
              'risk:high',
              'agent:hold-merge',
            ),
          },
        ).action,
      ).toBe('awaits-owner');
    });
  });
});

describe('ownerStepped', () => {
  const timer = { forSha: sha, startedAt: '2026-10-26T10:00:00Z' };
  const comment = (at: string) => ({
    id: 1,
    at,
    author: 'UnreliableWitness',
    body: 'hm',
  });
  it('is true for a trusted comment after the start or a human head commit', () => {
    expect(
      ownerStepped({
        timer,
        trustedComments: [comment('2026-10-26T09:00:00Z')],
        headAuthorIsHuman: false,
      }),
    ).toBe(false);
    expect(
      ownerStepped({
        timer,
        trustedComments: [comment('2026-10-26T11:00:00Z')],
        headAuthorIsHuman: false,
      }),
    ).toBe(true);
    expect(
      ownerStepped({
        timer: undefined,
        trustedComments: [comment('2026-10-26T11:00:00Z')],
        headAuthorIsHuman: false,
      }),
    ).toBe(false);
    expect(
      ownerStepped({ timer, trustedComments: [], headAuthorIsHuman: true }),
    ).toBe(true);
  });
  it('compares times, not text, and counts a date that does not parse as stepped in', () => {
    // our own start carries milliseconds, GitHub's comment times do not
    const ours = { forSha: sha, startedAt: '2026-10-26T10:00:00.500Z' };
    expect(
      ownerStepped({
        timer: ours,
        trustedComments: [comment('2026-10-26T10:00:00Z')],
        headAuthorIsHuman: false,
      }),
    ).toBe(false);
    expect(
      ownerStepped({
        timer,
        trustedComments: [comment('later')],
        headAuthorIsHuman: false,
      }),
    ).toBe(true);
    expect(
      ownerStepped({
        timer: { forSha: sha, startedAt: 'soon' },
        trustedComments: [comment('2026-10-26T09:00:00Z')],
        headAuthorIsHuman: false,
      }),
    ).toBe(true);
  });
});
