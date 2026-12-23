import { spawn, spawnSync } from 'node:child_process';
import {
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  existsSync,
} from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BUILD_LIMITS,
  failedChecks,
  type Build,
  type CheckOutcome,
  type TestOutcome,
} from '../../../shared/botBuild';
import type { Repo, Task } from '../../../shared/types';
import { GitClient } from '../../services/GitClient';
import type { GatedConfig } from '../../services/commandsFor';
import { runWithInput } from '../../services/prSummary';
import { aDone, aRound, aTest } from '../../test-helpers/build';
import {
  cleanupTempRepos,
  commitFile,
  git,
  makeRepo,
} from '../../test-helpers/gitRepo';
import { isWindows, sleepCmd, testPlatform } from '../../test-helpers/shell';
import { testTask } from '../../test-helpers/task';
import {
  baselineOf,
  CHECK_MARK,
  checkRound,
  isAsChecked,
  judgeTests,
  testOutcome,
  type CheckDeps,
} from './check';

const BRANCH = 'fix/7-basket';
const signal = new AbortController().signal;
const UNBUILT = { taskId: 't1', baseline: [], before: [], rounds: [] };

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

const checkIt = (
  baseline: TestOutcome[] = [],
  before: Build['before'] = [],
  rounds: Build['rounds'] = [],
) => checkRound(deps, { taskId: 't1', baseline, before, rounds }, signal);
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
  it('tells the mark of a test run before it starts, and gives it to the run', async () => {
    script(0);
    const order: string[] = [];
    let told = '';
    deps.mark = async (mark) => {
      order.push('told');
      told = mark;
    };
    run.mockImplementation((command, o) => {
      order.push('run');
      expect(o.env?.[CHECK_MARK]).toBe(told);
      return runWithInput(command, o);
    });
    await checkIt();
    expect(order).toEqual(['told', 'run']);
  });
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

  it.each<[string, () => void]>([
    [
      'an empty commit',
      () => {
        git(worktree, 'commit', '-q', '--allow-empty', '-m', 'done');
      },
    ],
    [
      'a merge of the base branch',
      () => {
        commitFile(clone, 'other.ts', 'x');
        git(worktree, 'merge', '-q', '--no-ff', '-m', 'merge', 'main');
      },
    ],
    [
      'a commit and its revert',
      () => {
        commitFile(worktree, 'basket.ts', 'x');
        git(worktree, 'revert', '--no-edit', 'HEAD');
      },
    ],
  ])('does not take %s for a change', async (_, act) => {
    act();
    expect(of(await checkIt(), 'committed').state).toBe('failed');
  });

  it('counts a change beside a merge of the base branch', async () => {
    commitFile(worktree, 'basket.ts', 'x');
    commitFile(clone, 'other.ts', 'x');
    git(worktree, 'merge', '-q', '--no-edit', 'main');
    expect(of(await checkIt(), 'committed').state).toBe('ok');
  });

  it('names a file that git was told to look past, unless it was so before', async () => {
    const settings = path.join(worktree, 'README.md');
    git(worktree, 'update-index', '--skip-worktree', 'README.md');
    writeFileSync(settings, 'by a person');
    const { baseline, before } = await baselineOf(deps, UNBUILT, signal);
    commitFile(worktree, 'basket.ts', 'x');
    commitFile(worktree, 'same.ts', 'x');
    git(worktree, 'update-index', '--assume-unchanged', 'same.ts');
    const known = of(await checkIt(baseline, before), 'clean');
    expect(known).toMatchObject({ state: 'ok', files: [] });
    expect(known.says).toContain('README.md');
    git(worktree, 'update-index', '--assume-unchanged', 'basket.ts');
    writeFileSync(path.join(worktree, 'basket.ts'), 'hidden');
    expect(of(await checkIt(baseline, before), 'clean')).toMatchObject({
      state: 'failed',
      files: ['basket.ts'],
    });
    rmSync(path.join(worktree, 'basket.ts'));
    expect(of(await checkIt(baseline, before), 'clean').files).toEqual([
      'basket.ts',
    ]);
  });

  it('does not let the settings of the worktree start a program', async () => {
    commitFile(worktree, 'basket.ts', 'x');
    const mark = path.join(path.dirname(worktree), 'ran');
    git(worktree, 'config', 'core.fsmonitor', `touch '${mark}'; false`);
    await checkIt();
    expect(existsSync(mark)).toBe(false);
  });

  it.each<[string, () => void]>([
    ['gone', () => undefined],
    ['a repository of its own', () => git(worktree, 'init', '-q')],
    [
      'that of another repository',
      () => {
        const other = makeRepo('other');
        const tree = addWorktree(other);
        writeFileSync(
          path.join(worktree, '.git'),
          readFileSync(path.join(tree, '.git')),
        );
      },
    ],
  ])('fails without asking git when the git folder is %s', async (_, act) => {
    rmSync(path.join(worktree, '.git'));
    act();
    const checks = await checkIt();
    expect(states(checks)).toEqual({
      'nested-git': 'failed',
      tests: 'skipped',
    });
    expect(gitRun).not.toHaveBeenCalled();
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
    expect(clean.says).toContain('a person');
    expect(clean.files.toSorted()).toEqual([
      'LEES MIJ.md',
      'basket.ts',
      'é.ts',
    ]);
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
    mkdirSync(path.join(worktree, 'new'));
    writeFileSync(path.join(worktree, 'new', 'x'), '');
    const { files } = of(await checkIt(), 'clean');
    expect(files).toHaveLength(n + 1);
    expect(files).toContain('new/x');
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
      checkRound(
        deps,
        { taskId: null, baseline: [], before: [], rounds: [] },
        signal,
      ),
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

  it('is no fault when it was there before the build', async () => {
    const old = path.join(worktree, 'vendor', 'old');
    mkdirSync(old, { recursive: true });
    git(old, 'init', '-q');
    const { baseline, before } = await baselineOf(deps, UNBUILT, signal);
    expect(before).toMatchObject([
      { repoId: 'r1', nested: ['vendor/old'], marked: [] },
    ]);
    let checks = await checkIt(baseline, before);
    expect(checks[0].state).toBe('ok');
    expect(of(checks, 'clean').files).toEqual([]);
    const made = path.join(worktree, 'vendor', 'new');
    mkdirSync(made);
    git(made, 'init', '-q');
    checks = await checkIt(baseline, before);
    const [nested] = checks;
    expect(nested.state).toBe('failed');
    expect(nested.says).toContain('vendor/new');
    expect(nested.says).not.toContain('vendor/old');
  });

  it.each(['node_modules/dep', 'dep'])(
    'fails when a link to it was committed in %s',
    async (at) => {
      const head = git(clone, 'rev-parse', 'HEAD').trim();
      git(
        worktree,
        'update-index',
        '--add',
        '--cacheinfo',
        `160000,${head},${at}`,
      );
      git(worktree, 'commit', '-q', '-m', 'dep');
      mkdirSync(path.join(worktree, at), { recursive: true });
      const bad = (await checkIt()).filter(
        (c) => c.what === 'nested-git' && c.state === 'failed',
      );
      expect(bad).toHaveLength(1);
      expect(bad[0].says).toContain(at);
    },
  );

  it('may be a real submodule, which is looked at too', async () => {
    const lib = makeRepo('lib');
    const add = ['-c', 'protocol.file.allow=always', 'submodule', 'add', '-q'];
    git(worktree, ...add, lib, 'libs/lib');
    git(worktree, 'commit', '-q', '-m', 'lib');
    let checks = await checkIt();
    expect(failedChecks({ checks })).toEqual([]);
    writeFileSync(path.join(worktree, 'libs', 'lib', 'README.md'), 'edited');
    checks = await checkIt();
    expect(of(checks, 'clean').files).toEqual(['libs/lib/README.md']);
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

  it('are followed while a progress bar draws over itself, and counted once', async () => {
    gated.run = { test: 'node ../tests.cjs' };
    writeFileSync(
      path.join(path.dirname(worktree), 'tests.cjs'),
      `let n = 0;
      const t = setInterval(() => {
        process.stdout.write('\\r' + ++n + ' of 5');
        if (n < 5) return;
        clearInterval(t);
        process.stdout.write('\\r\\nTests  5 passed (5)\\n');
      }, 60);`,
    );
    const printed: { at: number; text: string }[] = [];
    deps.watch = {
      looks: () => undefined,
      tests: () => undefined,
      tested: () => undefined,
      print: (text) => printed.push({ at: Date.now(), text }),
    };
    expect(await outcome()).toMatchObject({ result: 'passed', passed: 5 });
    const all = printed.map((p) => p.text).join('');
    expect(all.split(/[\r\n]+/).filter(Boolean)).toEqual([
      '1 of 5',
      '2 of 5',
      '3 of 5',
      '4 of 5',
      '5 of 5',
      'Tests  5 passed (5)',
    ]);
    // PowerShell, which runs the tests on Windows, makes a line of its own of each state.
    if (process.platform !== 'win32')
      expect(all.startsWith('\r1 of 5\r2 of 5')).toBe(true);
    expect(printed.at(-1)!.at - printed[1].at).toBeGreaterThan(120);
  });

  it('never ran when a program is missing', async () => {
    for (const code of [126, 127]) {
      script(code, 'sh: vitest: command not found');
      expect(await outcome()).toMatchObject({
        result: 'not-run',
        exitCode: code,
      });
    }
    script(1, "'vitest' is not recognized as an internal or external command,");
    expect((await outcome()).result).toBe('not-run');
    for (const said of [
      '/usr/bin/python: No module named pytest',
      'zsh: command not found: vitest',
      "The term 'dotnet' is not recognized as a name of a cmdlet",
    ]) {
      script(1, said);
      expect(await outcome()).toMatchObject({ result: 'not-run', exitCode: 1 });
    }
    const node = (module: string, more: string) =>
      `node:internal/modules/cjs/loader:1228\n  throw err;\n\nError: Cannot find module '${module}'${more}\n    at x\n`.concat(
        '    at y\n'.repeat(12),
        "  code: 'MODULE_NOT_FOUND'\n}\n\nNode.js v22\n",
        'npm error Lifecycle script failed\n'.repeat(8),
      );
    for (const said of [
      node('/w/node_modules/jest/bin/jest.js', ''),
      node('C:\\w\\node_modules\\jest\\bin\\jest.js', ''),
      node(
        '/w/node_modules/a/b.js',
        '\nRequire stack:\n- /w/node_modules/jest/x.js',
      ),
      'npm error could not determine executable to run',
      'npm error code E404\nnpm error 404 Not Found - GET https://registry.example.test/x',
      'npx: vitest: not found',
    ]) {
      script(1, said);
      expect((await outcome()).result, said).toBe('not-run');
    }
    for (const said of [
      node('./basket', '\nRequire stack:\n- /w/basket.test.js'),
      node('/w/src/basket.js', ''),
      node('/w/node_modules/a/b.js', '\nRequire stack:\n- /w/basket.test.js'),
      node('/w/node_modules/a/b.js', ' imported from /w/basket.test.mjs'),
      'Error: page not found',
    ]) {
      script(1, said);
      expect((await outcome()).result, said).toBe('failed');
    }
    script(1, 'a.cs(1,1): error CS0246: No module named x');
    expect((await outcome()).result).toBe('failed');
    // They ran: what is missing is something after them.
    script(127, 'Tests:       1 failed, 1 total\n');
    expect((await outcome()).result).toBe('failed');
  });

  it('fail when some did, whatever the exit code says', async () => {
    script(0, 'Tests:       1 failed, 2 passed, 3 total\n');
    expect(await outcome()).toMatchObject({ result: 'failed', exitCode: 0 });
  });

  it('keep long names apart', async () => {
    const long = 'x'.repeat(BUILD_LIMITS.failingName);
    script(1, ` FAIL  ${long}1\n FAIL  ${long}2\n`);
    const { failing } = await outcome();
    expect(new Set(failing).size).toBe(2);
    for (const n of failing ?? [])
      expect(n.length).toBeLessThanOrEqual(BUILD_LIMITS.failingName);
  });

  it('are run again once when something changed meanwhile', async () => {
    commitFile(worktree, 'basket.ts', 'x');
    script(0);
    run.mockImplementationOnce(async (...a) => {
      commitFile(worktree, 'person.ts', 'x');
      return runWithInput(...a);
    });
    const checks = await checkIt();
    expect(run).toHaveBeenCalledTimes(2);
    expect(of(checks, 'tests')).toMatchObject({
      state: 'ok',
      test: { commit: git(worktree, 'rev-parse', 'HEAD').trim() },
    });
    expect(of(checks, 'committed').says).toBe('2 commits.');
  });

  it('say nothing when it keeps changing', async () => {
    commitFile(worktree, 'basket.ts', 'x');
    script(0);
    let n = 0;
    run.mockImplementation(async (...a) => {
      commitFile(worktree, `run${++n}.ts`, 'x');
      return runWithInput(...a);
    });
    const checks = await checkIt();
    expect(run).toHaveBeenCalledTimes(2);
    expect(of(checks, 'tests').state).toBe('failed');
    expect(of(checks, 'tests').says).toContain('while the tests ran');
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
        test: { result: 'not-run', person: true },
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
      person: false,
    });
  });
});

describe.skipIf(isWindows)('what the tests leave running', () => {
  const SHELL = existsSync('/bin/zsh') ? '/bin/zsh' : '/bin/sh';
  const LOOP = 'while true; do echo x; sleep 1; done';
  const pidsIn = (name: string) => {
    const file = path.join(path.dirname(worktree), name);
    if (!existsSync(file)) return [];
    return readFileSync(file, 'utf8').trim().split('\n').map(Number);
  };
  const alive = (pid: number) =>
    spawnSync('kill', ['-0', String(pid)]).status === 0;
  const mine: number[] = [];
  /** Tests that start a server of node and a loop of a shell, each in a group of its own, and take `ms`. */
  const leaving = (ms: number) => {
    gated.run = { test: 'node ../tests.cjs' };
    writeFileSync(
      path.join(path.dirname(worktree), 'tests.cjs'),
      `const cp=require('node:child_process');const fs=require('node:fs');const path=require('node:path');
for(const [file,args] of [[process.execPath,['-e','setTimeout(()=>{},60000)']],[${JSON.stringify(SHELL)},['-c',${JSON.stringify(LOOP)}]]]){
const c=cp.spawn(file,args,{detached:true,stdio:'ignore'});c.unref();
fs.appendFileSync(path.join(__dirname,'left'),c.pid+'\\n');}
console.log('started');process.exitCode=3;setTimeout(()=>{},${ms});`,
    );
  };
  const ended = async () => {
    expect(pidsIn('left')).toHaveLength(2);
    await vi.waitFor(() => expect(pidsIn('left').filter(alive)).toEqual([]));
  };
  afterEach(() => {
    for (const pid of [...pidsIn('left'), ...mine.splice(0)])
      if (alive(pid)) spawnSync('kill', ['-9', '--', `-${pid}`]);
  });
  const testIt = (over: Partial<CheckDeps> = {}, s = signal) =>
    testOutcome({ ...deps, ...over }, { repo: deps.repo('r1')!, worktree }, s);

  it('ends with them, and nothing that ran before', async () => {
    // A server and a loop of a person, in the same worktree and the same words.
    for (const [file, args] of [
      [process.execPath, ['-e', 'setTimeout(()=>{},60000)']],
      [SHELL, ['-c', LOOP]],
    ] as const) {
      const c = spawn(file, args, {
        cwd: worktree,
        detached: true,
        stdio: 'ignore',
      });
      mine.push(c.pid!);
    }
    leaving(1500);
    expect(await testIt()).toMatchObject({ result: 'failed', exitCode: 3 });
    await ended();
    expect(mine.map(alive)).toEqual([true, true]);
  });

  it('ends when they are out of time', async () => {
    leaving(30_000);
    expect(await testIt({ testTimeoutMs: 2500 })).toMatchObject({
      result: 'timed-out',
    });
    await ended();
  });

  it('ends when they are stopped, before anything was looked at', async () => {
    leaving(30_000);
    const c = new AbortController();
    const testing = testIt(
      {
        run: (cmd, o) =>
          runWithInput(cmd, {
            ...o,
            onLine: (l) => {
              if (l.includes('started')) c.abort();
              o.onLine?.(l);
            },
          }),
      },
      c.signal,
    );
    await expect(testing).rejects.toThrow();
    await ended();
  });
});

describe('what the tests themselves write', () => {
  /** Tests that write `file` with `text`, both JavaScript; `n` counts the runs. */
  const writes = (file: string, text: string) => {
    gated.run = { test: 'node ../tests.cjs' };
    writeFileSync(
      path.join(path.dirname(worktree), 'tests.cjs'),
      `const fs = require('node:fs');
      let n = 1; try { n = Number(fs.readFileSync('../n', 'utf8')) + 1; } catch {}
      fs.writeFileSync('../n', String(n));
      fs.writeFileSync(${file}, ${text});`,
    );
  };
  const start = () => baselineOf(deps, UNBUILT, signal);
  const runTests = () =>
    testOutcome(deps, { repo: deps.repo('r1') as Repo, worktree }, signal);

  it.each([
    ['a report', "'report.xml'", "'<ok/>'"],
    ['a report with the time in its name', '`report-${n}.xml`', "'<ok/>'"],
    ['a tracked file, each time anew', "'README.md'", '`run ${n}`'],
  ])('is not held against a round: %s', async (_, file, text) => {
    writes(file, text);
    const { baseline, before } = await start();
    commitFile(worktree, 'basket.ts', 'x');
    // The builder runs them too.
    await runTests();
    const first = await checkIt(baseline, before);
    expect(failedChecks({ checks: first })).toEqual([]);
    expect(run).toHaveBeenCalledTimes(3);
    const again = await checkIt(baseline, before, [aRound({ checks: first })]);
    expect(failedChecks({ checks: again })).toEqual([]);
  });

  it('is known from an earlier round when the baseline did not write it', async () => {
    script(0);
    const { baseline, before } = await start();
    commitFile(worktree, 'basket.ts', 'x');
    writes("'report.xml'", "'<ok/>'");
    const checks = await checkIt(baseline, before);
    expect(failedChecks({ checks })).toEqual([]);
    expect(of(checks, 'tests').wrote).toMatchObject([{ file: 'report.xml' }]);
    const again = await checkIt(baseline, before, [aRound({ checks })]);
    expect(failedChecks({ checks: again })).toEqual([]);
    expect(of(again, 'clean').says).toContain('report.xml');
  });

  it('does not hide what the builder left or changed', async () => {
    writes("'README.md'", '`run ${n}`');
    const { baseline, before } = await start();
    commitFile(worktree, 'basket.ts', 'x');
    writeFileSync(path.join(worktree, 'README.md'), 'edited');
    writeFileSync(path.join(worktree, 'forgotten.ts'), 'x');
    const checks = await checkIt(baseline, before);
    expect(of(checks, 'clean').files.toSorted()).toEqual([
      'README.md',
      'forgotten.ts',
    ]);
    // The run wrote over the one and left the other: neither is its own now.
    expect(of(checks, 'tests').wrote).toEqual([]);
    const again = await checkIt(baseline, before, [aRound({ checks })]);
    expect(of(again, 'clean').files).toContain('forgotten.ts');
  });

  it('is not what came with a commit while they ran', async () => {
    script(0);
    commitFile(worktree, 'b.ts', 'x');
    const { baseline, before } = await start();
    commitFile(worktree, 'basket.ts', 'x');
    run.mockImplementationOnce(async (...a) => {
      commitFile(worktree, 'c.ts', 'x');
      writeFileSync(path.join(worktree, 'b.ts'), 'edited');
      writeFileSync(path.join(worktree, 'late.ts'), 'x');
      return runWithInput(...a);
    });
    const checks = await checkIt(baseline, before);
    expect(of(checks, 'clean').files.toSorted()).toEqual(['b.ts', 'late.ts']);
    expect(of(checks, 'tests').wrote).toEqual([]);
    const again = await checkIt(baseline, before, [aRound({ checks })]);
    expect(of(again, 'clean').files.toSorted()).toEqual(['b.ts', 'late.ts']);
  });

  it('is told from a later commit in a submodule', async () => {
    const lib = makeRepo('lib');
    const add = ['-c', 'protocol.file.allow=always', 'submodule', 'add', '-q'];
    git(worktree, ...add, lib, 'lib');
    git(worktree, 'commit', '-q', '-m', 'lib');
    const inner = path.join(worktree, 'lib');
    const commit = (m: string) =>
      git(
        inner,
        '-c',
        'user.name=t',
        '-c',
        'user.email=t@example.test',
        'commit',
        '-q',
        '--allow-empty',
        '-m',
        m,
      );
    commit('before');
    const { baseline, before } = await start();
    expect(of(await checkIt(baseline, before), 'clean').files).toEqual([]);
    commit('by the builder');
    expect(of(await checkIt(baseline, before), 'clean').files).toEqual(['lib']);
  });

  it('can be a repository', async () => {
    script(0);
    const { baseline, before } = await start();
    commitFile(worktree, 'basket.ts', 'x');
    run.mockImplementationOnce(async (...a) => {
      const made = path.join(worktree, 'tmp', 'repo-1');
      mkdirSync(made, { recursive: true });
      git(made, 'init', '-q');
      return runWithInput(...a);
    });
    const checks = await checkIt(baseline, before);
    expect(failedChecks({ checks })).toEqual([]);
    const again = await checkIt(baseline, before, [aRound({ checks })]);
    expect(failedChecks({ checks: again })).toEqual([]);
  });

  it('leaves what was uncommitted before the build to nobody', async () => {
    writeFileSync(path.join(worktree, 'setup.lock'), 'x');
    const { baseline, before } = await start();
    commitFile(worktree, 'basket.ts', 'x');
    expect(of(await checkIt(baseline, before), 'clean').state).toBe('ok');
  });
});

describe('files a person left', () => {
  it('make the tests wait: the build does too', async () => {
    commitFile(worktree, 'basket.ts', 'x');
    script(0);
    writeFileSync(path.join(worktree, 'mine.ts'), 'x');
    const report = aDone({
      leftAlone: [{ repo: 'shop-api', file: 'mine.ts' }],
    });
    const checks = await checkIt([], [], [aRound({ report })]);
    expect(of(checks, 'tests').state).toBe('skipped');
    expect(of(checks, 'clean').files).toEqual(['mine.ts']);
    expect(run).not.toHaveBeenCalled();
  });

  it('are told by their folder when they are too many to keep', async () => {
    const dir = path.join(worktree, 'pile', 'deep');
    mkdirSync(dir, { recursive: true });
    for (let i = 0; i < BUILD_LIMITS.uncommitted + 1; i++)
      writeFileSync(path.join(dir, `f${i}`), '');
    const clean = of(await checkIt(), 'clean');
    expect(clean).toMatchObject({ moreFiles: 1, moreFolders: ['pile/deep'] });
  });
});

describe('tests held against the ones before', () => {
  const red = (failing: string[] | null, over: Partial<TestOutcome> = {}) =>
    aTest({
      result: 'failed',
      exitCode: 1,
      passed: 9,
      failed: failing?.length ?? 1,
      failing,
      ...over,
    });
  const uncounted = { passed: null, failed: null };
  const missing = red(null, {
    result: 'not-run',
    exitCode: 127,
    passed: null,
    failed: null,
  });
  const late = red(null, {
    result: 'timed-out',
    exitCode: null,
    passed: null,
    failed: null,
  });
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
    [
      'more red without names',
      red(null, { failed: 9, passed: 1 }),
      red(null),
      { state: 'failed', redBefore: true },
    ],
    [
      'less green',
      red(['a'], { passed: 5 }),
      red(['a'], { passed: 55 }),
      { state: 'failed' },
    ],
    [
      'more green',
      red(['a'], { passed: 56 }),
      red(['a'], { passed: 55 }),
      { state: 'as-before' },
    ],
    [
      'another exit code',
      red(['a'], { exitCode: 134 }),
      red(['a']),
      { state: 'failed' },
    ],
    [
      'no counts any more',
      red(['a'], { passed: null, failed: null }),
      red(['a']),
      { state: 'failed' },
    ],
    [
      'twice now',
      red(['a', 'a'], { failed: 2 }),
      red(['a', 'b']),
      { state: 'failed', compared: true },
    ],
    [
      'broken since',
      red(null, { ...uncounted, breaks: ['A.cs: CS1002: ; expected'] }),
      red(null, uncounted),
      { state: 'failed', redBefore: true },
    ],
    [
      'broken in one more place',
      red(null, { ...uncounted, breaks: ['A.cs: x', 'B.cs: x'] }),
      red(null, { ...uncounted, breaks: ['B.cs: x'] }),
      { state: 'failed' },
    ],
    [
      'broken since, with the same counts',
      red(null, { breaks: ['A.cs: x'] }),
      red(null),
      { state: 'failed' },
    ],
    [
      'broken as before',
      red(null, { ...uncounted, breaks: ['B.cs: x'] }),
      red(null, { ...uncounted, breaks: ['A.cs: x', 'B.cs: x'] }),
      { state: 'as-before', compared: false },
    ],
    ['never started', missing, missing, { state: 'skipped', computer: true }],
    ['starts no more', missing, aTest(), { state: 'failed', computer: false }],
    [
      'started no more, red before',
      missing,
      red(['a']),
      { state: 'failed', computer: false },
    ],
    ['a new command that does not start', missing, none, { state: 'failed' }],
    ['the command is gone', none, aTest(), { state: 'failed' }],
    ['never a command', none, none, { state: 'skipped', computer: false }],
  ])('%s', (_, now, before, want) => {
    expect(judgeTests(now, before)).toMatchObject(want);
  });

  it('says it when the tests were never run before the change', () => {
    const r = judgeTests(red(['a']), null);
    expect(r).toMatchObject({ state: 'failed', compared: false });
    expect(r.says).toContain('were not run before the change');
    expect(judgeTests(red(['a']), aTest()).says).not.toContain('were not run');
  });

  it('says it when nobody can tell whether any test ran', () => {
    const none = red(null, uncounted);
    expect(judgeTests(none, none).says).toContain(
      'nobody can tell whether any test ran',
    );
    expect(judgeTests(red(null), red(null)).says).not.toContain('any test ran');
  });

  it('names the new ones only', () => {
    const { says } = judgeTests(red(['old', 'new']), red(['old']));
    expect(says).toMatch(/not as often: new$/);
  });

  it.each<[string, string, number, string, number]>([
    [
      'a compile error',
      '  Failed Shop.A [1 ms]\nFailed!  - Failed:     1, Passed:    55, Skipped: 0\n',
      1,
      '  Failed Shop.A [1 ms]\nFailed!  - Failed:     1, Passed:     5, Skipped: 0\n/A.cs(1,1): error CS1002: ; expected\n',
      1,
    ],
    [
      'a run out of memory',
      ' FAIL  a.test.ts > one\n      Tests  1 failed | 9 passed (10)\n',
      1,
      ' FAIL  a.test.ts > one\nFATAL ERROR: JavaScript heap out of memory\n',
      134,
    ],
    [
      'an error outside the tests',
      ' FAIL  a.test.ts > one\n      Tests  1 failed | 9 passed (10)\n',
      1,
      ' FAIL  a.test.ts > one\n      Tests  1 failed | 9 passed (10)\n     Errors  1 error\n',
      1,
    ],
    [
      'the same name in a second package',
      'FAIL a.test.js\n  ● b › adds\nTests:       1 failed, 1 passed, 2 total\n',
      1,
      'FAIL a.test.js\n  ● b › adds\nTests:       1 failed, 1 passed, 2 total\n'.repeat(
        2,
      ),
      1,
    ],
  ])(
    'does not take %s for the failure before',
    async (_, was, wasCode, is, isCode) => {
      commitFile(worktree, 'basket.ts', 'x');
      script(wasCode, was);
      const { baseline } = await baselineOf(deps, UNBUILT, signal);
      expect(of(await checkIt(baseline), 'tests').state).toBe('as-before');
      script(isCode, is);
      expect(of(await checkIt(baseline), 'tests').state).toBe('failed');
    },
  );

  it('uses the run on the untouched worktree', async () => {
    commitFile(worktree, 'basket.ts', 'x');
    script(1, ' FAIL  a.test.ts > one\n');
    const { baseline } = await baselineOf(deps, UNBUILT, signal);
    const [before] = baseline;
    expect(before).toMatchObject({
      repoId: 'r1',
      commit: git(worktree, 'rev-parse', 'HEAD').trim(),
    });
    expect(of(await checkIt([before]), 'tests').state).toBe('as-before');
    // By its id: a repository can be renamed, and two can have one name.
    const renamed = { ...before, repo: 'old-name' };
    expect(of(await checkIt([renamed]), 'tests').state).toBe('as-before');
    const other = { ...before, repoId: 'r9' };
    expect(of(await checkIt([other]), 'tests').state).toBe('failed');
    script(1, ' FAIL  a.test.ts > one\n FAIL  a.test.ts > two\n');
    expect(of(await checkIt([before]), 'tests').state).toBe('failed');
  });
});

describe('a repository that came in later', () => {
  let web: string;
  let there: string;
  beforeEach(() => {
    web = makeRepo();
    there = addWorktree(web);
    const home = deps.repo;
    deps.repo = (id) =>
      id === 'r2' ? repoOf('r2', 'shop-web', web) : home(id);
    task.extraWorkspaces = [
      {
        id: 'w2',
        repoId: 'r2',
        branch: BRANCH,
        worktreePath: there,
        baseRef: 'main',
        baseSha: git(web, 'rev-parse', 'main').trim(),
      } as Task['extraWorkspaces'][number],
    ];
  });
  const later = (over: Partial<Build> = {}) => ({
    ...UNBUILT,
    baseline: [aTest({ repoId: 'r1', output: 'the first' })],
    before: [{ repoId: 'r1', nested: [], marked: [], wrote: [] }],
    rounds: [aRound()],
    ...over,
  });

  it('gets its own run while nothing changed there, and the others keep theirs', async () => {
    script(1, ' FAIL  a.test.ts > one\n');
    commitFile(worktree, 'basket.ts', 'x');
    const { baseline, before } = await baselineOf(deps, later(), signal);
    expect(baseline).toMatchObject([
      { repoId: 'r1', output: 'the first' },
      { repoId: 'r2', result: 'failed' },
    ]);
    expect(before.map((b) => b.repoId)).toEqual(['r1', 'r2']);
    expect(run).toHaveBeenCalledTimes(1);
    // Asked again, there is nothing more to run.
    await baselineOf(deps, later({ baseline, before }), signal);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it.each<[string, () => void]>([
    ['a commit', () => void commitFile(there, 'a.ts', 'x')],
    ['a file', () => writeFileSync(path.join(there, 'a.ts'), 'x')],
  ])('gets none after %s of the builder', async (_, act) => {
    script(1);
    act();
    const { baseline } = await baselineOf(deps, later(), signal);
    expect(baseline.map((t) => t.repoId)).toEqual(['r1']);
    expect(run).not.toHaveBeenCalled();
  });
});

describe('whether all is as it was checked', () => {
  const checked = async () => {
    commitFile(worktree, 'basket.ts', 'x');
    writeFileSync(
      path.join(path.dirname(worktree), 'tests.cjs'),
      `require('fs').writeFileSync('report.xml', 'x');`,
    );
    gated.run = { test: 'node ../tests.cjs' };
    const checks = await checkIt();
    expect(failedChecks({ checks })).toEqual([]);
    return { ...UNBUILT, rounds: [aRound({ checks })] };
  };

  it('is so after the tests wrote their files, and runs nothing', async () => {
    const build = await checked();
    const runs = run.mock.calls.length;
    expect(await isAsChecked(deps, build, signal)).toBe(true);
    expect(run).toHaveBeenCalledTimes(runs);
  });

  it.each<[string, () => void]>([
    ['a commit', () => void commitFile(worktree, 'more.ts', 'x')],
    ['a new file', () => writeFileSync(path.join(worktree, 'n.txt'), 'x')],
    ['a change', () => writeFileSync(path.join(worktree, 'basket.ts'), 'y')],
    ['another branch', () => void git(worktree, 'checkout', '-qb', 'mine')],
    [
      'a repository more',
      () => {
        const web = makeRepo();
        const home = deps.repo;
        deps.repo = (id) =>
          id === 'r2' ? repoOf('r2', 'shop-web', web) : home(id);
        task.extraWorkspaces = [
          {
            id: 'w2',
            repoId: 'r2',
            branch: BRANCH,
            worktreePath: addWorktree(web),
            baseRef: 'main',
            baseSha: git(web, 'rev-parse', 'main').trim(),
          } as Task['extraWorkspaces'][number],
        ];
      },
    ],
  ])('is not so after %s', async (_, act) => {
    const build = await checked();
    act();
    expect(await isAsChecked(deps, build, signal)).toBe(false);
  });

  it('is not so without a check, and throws when git cannot answer', async () => {
    const build = await checked();
    expect(
      await isAsChecked(deps, { ...build, rounds: [aRound()] }, signal),
    ).toBe(false);
    gitRun.mockRejectedValue(new Error('No git.'));
    await expect(isAsChecked(deps, build, signal)).rejects.toThrow('No git.');
  });
});
