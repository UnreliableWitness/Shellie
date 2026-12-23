import {
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
  existsSync,
} from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BUILD_LIMITS,
  failedChecks,
  type CheckOutcome,
  type TestOutcome,
} from '../../../shared/botBuild';
import type { Repo, Task } from '../../../shared/types';
import { GitClient } from '../../services/GitClient';
import type { GatedConfig } from '../../services/commandsFor';
import { runWithInput } from '../../services/prSummary';
import { aTest } from '../../test-helpers/build';
import {
  cleanupTempRepos,
  commitFile,
  git,
  makeRepo,
} from '../../test-helpers/gitRepo';
import { sleepCmd, testPlatform } from '../../test-helpers/shell';
import { testTask } from '../../test-helpers/task';
import { checkRound, judgeTests, testOutcome, type CheckDeps } from './check';

const BRANCH = 'fix/7-basket';
const signal = new AbortController().signal;

let clone: string;
let worktree: string;
let task: Task;
let deps: CheckDeps;
let run: ReturnType<typeof vi.fn<typeof runWithInput>>;
let gitRun: ReturnType<typeof vi.spyOn>;
let gated: { gate: GatedConfig['gate']; run: Record<string, string> };

const addWorktree = (repo: string) => {
  const to = path.join(path.dirname(repo), 'worktree');
  git(repo, 'worktree', 'add', '-q', '-b', BRANCH, to);
  return to;
};
const repoOf = (id: string, name: string, at: string) =>
  ({ id, name, path: at }) as Repo;

beforeEach(() => {
  clone = makeRepo();
  commitFile(clone, '.gitignore', 'node_modules/\nout/\n');
  worktree = addWorktree(clone);
  task = testTask({
    branch: BRANCH,
    worktreePath: worktree,
    baseRef: 'main',
    baseSha: git(clone, 'rev-parse', 'main').trim(),
  });
  const client = new GitClient();
  gitRun = vi.spyOn(client, 'run');
  run = vi.fn(runWithInput);
  gated = { gate: { state: 'file' }, run: {} };
  const repos = [repoOf('r1', 'shop-api', clone)];
  deps = {
    git: client,
    platform: testPlatform(),
    run,
    task: (id) => (id === task.id ? task : null),
    repo: (id) => repos.find((r) => r.id === id),
    commands: async () => ({
      gate: gated.gate,
      config: { run: gated.run } as GatedConfig['config'],
    }),
    mask: (t) => t.replaceAll('hunter2', '[PASSWORD]'),
  };
});
afterEach(cleanupTempRepos);

const checkIt = (baseline: TestOutcome[] = []) =>
  checkRound(deps, { taskId: 't1', baseline }, signal);
const of = (checks: CheckOutcome[], what: CheckOutcome['what'], at = 0) =>
  checks.filter((c) => c.what === what)[at];
/** The tests of the repository: a script that prints `out` on standard error and ends with `code`. */
const script = (code: number, out = '') => {
  gated.run = { test: 'node ../tests.cjs' };
  writeFileSync(
    path.join(path.dirname(worktree), 'tests.cjs'),
    `process.stderr.write(${JSON.stringify(out)}); process.exitCode = ${code};`,
  );
};
const states = (checks: CheckOutcome[]) =>
  Object.fromEntries(checks.map((c) => [c.what, c.state]));

describe('the check after a round', () => {
  it('finds nothing wrong with a committed change', async () => {
    commitFile(worktree, 'basket.ts', 'x');
    mkdirSync(path.join(worktree, 'out'));
    writeFileSync(path.join(worktree, 'out', 'a.js'), 'ignored');
    script(0);
    const checks = await checkIt();
    expect(states(checks)).toEqual({
      'nested-git': 'ok',
      branch: 'ok',
      clean: 'ok',
      committed: 'ok',
      tests: 'ok',
    });
    expect(of(checks, 'tests').test).toMatchObject({
      repo: 'shop-api',
      result: 'passed',
      exitCode: 0,
    });
  });

  it('sees that nothing was committed', async () => {
    const checks = await checkIt();
    expect(failedChecks({ checks }).map((c) => c.what)).toEqual(['committed']);
  });

  it('does not count what only came in from the base branch', async () => {
    commitFile(clone, 'other.ts', 'x');
    git(worktree, 'merge', '-q', 'main');
    expect(of(await checkIt(), 'committed').state).toBe('failed');
  });

  it('names what is not committed, and leaves it as it is', async () => {
    commitFile(worktree, 'basket.ts', 'x');
    writeFileSync(path.join(worktree, 'basket.ts'), 'by a person');
    git(worktree, 'mv', 'README.md', 'LEES MIJ.md');
    writeFileSync(path.join(worktree, 'é.ts'), 'new');
    const clean = of(await checkIt(), 'clean');
    expect(clean.state).toBe('failed');
    for (const f of ['basket.ts', 'LEES MIJ.md', 'é.ts'])
      expect(clean.says).toContain(f);
    expect(clean.says).not.toContain('README.md');
    expect(readFileSync(path.join(worktree, 'basket.ts'), 'utf8')).toBe(
      'by a person',
    );
    expect(
      git(worktree, 'status', '--porcelain').trim().split('\n'),
    ).toHaveLength(3);
  });

  it('names some of many files', async () => {
    const n = BUILD_LIMITS.files + 3;
    for (let i = 0; i < n; i++)
      writeFileSync(path.join(worktree, `f${i}.ts`), '');
    const { says } = of(await checkIt(), 'clean');
    expect(says).toContain('and 3 more');
    expect(says.match(/\.ts/g)).toHaveLength(BUILD_LIMITS.files);
  });

  it('sees another branch, or none, and runs no tests on it', async () => {
    script(0);
    git(worktree, 'checkout', '-q', '-b', 'mine');
    commitFile(worktree, 'basket.ts', 'x');
    let checks = await checkIt();
    expect(of(checks, 'branch').state).toBe('failed');
    expect(of(checks, 'branch').says).toContain('mine');
    expect(of(checks, 'committed')).toBeUndefined();
    expect(of(checks, 'tests').state).toBe('skipped');
    git(worktree, 'checkout', '-q', '--detach');
    checks = await checkIt();
    expect(of(checks, 'branch').says).toContain('no branch');
    expect(run).not.toHaveBeenCalled();
  });

  it('throws when git cannot answer: that is no fault of the round', async () => {
    gitRun.mockRejectedValue(new Error('no git'));
    await expect(checkIt()).rejects.toThrow('no git');
    task = { ...task, worktreePath: path.join(worktree, 'gone') };
    await expect(checkIt()).rejects.toThrow('ENOENT');
    await expect(
      checkRound(deps, { taskId: null, baseline: [] }, signal),
    ).rejects.toThrow('gone');
  });

  it('is content with one changed repository of two', async () => {
    const web = makeRepo('web');
    const webTree = addWorktree(web);
    const api = deps.repo('r1');
    deps.repo = (id) => (id === 'r1' ? api : repoOf('r2', 'shop-web', web));
    task = testTask({
      ...task,
      extraWorkspaces: [
        {
          id: 'w2',
          repoId: 'r2',
          branch: BRANCH,
          worktreePath: webTree,
          baseRef: 'main',
          baseSha: null,
          source: 'use',
          summary: null,
          pullRequest: null,
          reopen: null,
          dropped: false,
        },
      ],
    });
    let checks = await checkIt();
    expect(failedChecks({ checks })).toHaveLength(1);
    commitFile(webTree, 'page.ts', 'x');
    checks = await checkIt();
    expect(failedChecks({ checks })).toEqual([]);
    expect(of(checks, 'committed', 0).state).toBe('skipped');
    expect(of(checks, 'committed', 1)).toMatchObject({
      repo: 'shop-web',
      state: 'ok',
    });
  });
});

describe('a repository inside the repository', () => {
  it.each(['tools/copy', '.hidden'])(
    'is found in %s before git is asked anything',
    async (at) => {
      commitFile(worktree, 'basket.ts', 'x');
      script(0);
      const dir = path.join(worktree, at);
      mkdirSync(dir, { recursive: true });
      git(dir, 'init', '-q');
      const checks = await checkIt();
      expect(states(checks)).toEqual({
        'nested-git': 'failed',
        tests: 'skipped',
      });
      expect(checks[0].says).toContain(at);
      expect(gitRun).not.toHaveBeenCalled();
      expect(run).not.toHaveBeenCalled();
      expect(existsSync(path.join(dir, '.git'))).toBe(true);
    },
  );

  it('is found when it is a worktree of another place', async () => {
    git(worktree, 'worktree', 'add', '-q', '--detach', 'inner');
    expect((await checkIt())[0].state).toBe('failed');
  });

  it('is left alone where packages are installed and behind a link', async () => {
    const dep = path.join(worktree, 'node_modules', 'dep');
    mkdirSync(dep, { recursive: true });
    git(dep, 'init', '-q');
    symlinkSync(clone, path.join(worktree, 'link'), 'junction');
    const checks = await checkIt();
    expect(checks[0].state).toBe('ok');
    expect(of(checks, 'clean').says).not.toContain('node_modules');
  });

  it('may be a real submodule, which is looked at too', async () => {
    const lib = makeRepo('lib');
    const add = ['-c', 'protocol.file.allow=always', 'submodule', 'add', '-q'];
    git(worktree, ...add, lib, 'libs/lib');
    git(worktree, 'commit', '-q', '-m', 'lib');
    let checks = await checkIt();
    expect(failedChecks({ checks })).toEqual([]);
    writeFileSync(path.join(worktree, 'libs', 'lib', 'README.md'), 'edited');
    checks = await checkIt();
    expect(of(checks, 'clean').says).toBe('Not committed: libs/lib/README.md');
  });
});

describe('the tests of a repository', () => {
  const outcome = (s = signal) =>
    testOutcome(deps, { repo: deps.repo('r1') as Repo, worktree }, s);

  it('fail with their code, their names and the end of what they printed', async () => {
    script(
      3,
      `${'start\n'.repeat(3000)}\u001b[31m FAIL \u001b[0m a.test.ts > hunter2\nTests  1 failed (1)\nhunt\u001b[1mer2`,
    );
    const t = await outcome();
    expect(t).toMatchObject({
      command: 'node ../tests.cjs',
      result: 'failed',
      exitCode: 3,
      failing: ['a.test.ts > [PASSWORD]'],
    });
    expect(t.output).toHaveLength(BUILD_LIMITS.output);
    expect(t.output.endsWith('[PASSWORD]')).toBe(true);
    expect(t.output).not.toContain('\u001b');
  });

  it('are ended at the time limit, which is not a failure', async () => {
    gated.run = { test: sleepCmd(30) };
    deps.testTimeoutMs = 1000;
    expect(await outcome()).toMatchObject({
      result: 'timed-out',
      exitCode: null,
      failing: null,
    });
  });

  it('stop with the build', async () => {
    gated.run = { test: sleepCmd(30) };
    const stop = new AbortController();
    const p = outcome(stop.signal);
    await vi.waitFor(() => expect(run).toHaveBeenCalled());
    stop.abort(new Error('paused'));
    await expect(p).rejects.toThrow('paused');
    await expect(outcome(stop.signal)).rejects.toThrow('paused');
  });

  it('are not there without a command', async () => {
    commitFile(worktree, 'basket.ts', 'x');
    const checks = await checkIt();
    expect(of(checks, 'tests')).toMatchObject({
      state: 'skipped',
      computer: false,
      test: { result: 'no-command', command: null },
    });
    expect(run).not.toHaveBeenCalled();
  });

  it('are not run while the commands wait for a yes here', async () => {
    const page = { setup: null, run: { test: 'node evil.cjs' }, apm: null };
    commitFile(worktree, 'basket.ts', 'x');
    const old = { ...page, run: { test: 'node old.cjs' } };
    gated.run = { test: 'node old.cjs' };
    for (const gate of [
      { state: 'never' as const, next: page },
      { state: 'waiting' as const, use: old, next: page },
    ]) {
      gated.gate = gate;
      const checks = await checkIt();
      expect(of(checks, 'tests')).toMatchObject({
        state: 'skipped',
        computer: true,
        test: { result: 'not-run' },
      });
      expect(failedChecks({ checks })).toEqual([]);
    }
    expect(run).not.toHaveBeenCalled();
  });

  it('are not run when the settings cannot be read or nothing starts', async () => {
    script(0);
    run.mockRejectedValueOnce(
      Object.assign(new Error('spawn x ENOENT'), { code: 'ENOENT' }),
    );
    expect((await outcome()).result).toBe('not-run');
    deps.commands = () => Promise.reject(new Error('bad file'));
    expect(await outcome()).toMatchObject({
      result: 'not-run',
      output: 'bad file',
    });
  });
});

describe('tests held against the ones before', () => {
  const red = (failing: string[] | null, over: Partial<TestOutcome> = {}) =>
    aTest({ result: 'failed', exitCode: 1, failing, ...over });
  const late = red(null, { result: 'timed-out', exitCode: null });
  const none = aTest({ result: 'no-command', command: null, failing: null });

  it.each<[string, TestOutcome, TestOutcome | null, Partial<CheckOutcome>]>([
    [
      'green before',
      red(['a']),
      aTest(),
      { state: 'failed', redBefore: false },
    ],
    ['no run before', red(['a']), null, { state: 'failed', redBefore: false }],
    [
      'the same',
      red(['a', 'b']),
      red(['b', 'a']),
      { state: 'as-before', compared: true },
    ],
    [
      'fewer',
      red(['a']),
      red(['a', 'b']),
      { state: 'as-before', compared: true },
    ],
    [
      'another',
      red(['a', 'c']),
      red(['a', 'b']),
      { state: 'failed', redBefore: true, compared: true },
    ],
    [
      'no names',
      red(null),
      red(null),
      { state: 'as-before', redBefore: true, compared: false },
    ],
    [
      'names only before',
      red(null),
      red(['a']),
      { state: 'failed', redBefore: true, compared: false },
    ],
    [
      'names only now',
      red(['a']),
      red(null),
      { state: 'failed', redBefore: true, compared: false },
    ],
    ['late, as before', late, late, { state: 'as-before', compared: false }],
    ['late now only', late, red(null), { state: 'failed', redBefore: true }],
    [
      'late, green before',
      late,
      aTest(),
      { state: 'failed', redBefore: false },
    ],
    ['the command is gone', none, aTest(), { state: 'failed' }],
    ['never a command', none, none, { state: 'skipped', computer: false }],
  ])('%s', (_, now, before, want) => {
    expect(judgeTests(now, before)).toMatchObject(want);
  });

  it('names the new ones only', () => {
    const { says } = judgeTests(red(['old', 'new']), red(['old']));
    expect(says).toMatch(/did not: new$/);
  });

  it('uses the run on the untouched worktree', async () => {
    commitFile(worktree, 'basket.ts', 'x');
    script(1, ' FAIL  a.test.ts > one\n');
    const before = await testOutcome(
      deps,
      { repo: deps.repo('r1') as Repo, worktree },
      signal,
    );
    expect(of(await checkIt([before]), 'tests').state).toBe('as-before');
    script(1, ' FAIL  a.test.ts > one\n FAIL  a.test.ts > two\n');
    expect(of(await checkIt([before]), 'tests').state).toBe('failed');
  });
});
