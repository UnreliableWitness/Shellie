import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { Build, Tidy } from '../../../shared/botBuild';
import type { Repo, Task } from '../../../shared/types';
import type { GatedConfig } from '../../services/commandsFor';
import { GitClient } from '../../services/GitClient';
import { runWithInput } from '../../services/prSummary';
import { aRound } from '../../test-helpers/build';
import {
  cleanupTempRepos,
  commitFile,
  git,
  makeRepo,
} from '../../test-helpers/gitRepo';
import { testPlatform } from '../../test-helpers/shell';
import { testTask } from '../../test-helpers/task';
import { checkRound, isAsChecked, type CheckDeps } from './check';
import { putBack, tidiedFiles, tidyLeft } from './tidyBack';

const BRANCH = 'fix/7-basket';
const signal = new AbortController().signal;

let worktree: string;
let deps: CheckDeps;
let build: Pick<Build, 'taskId' | 'baseline' | 'before' | 'rounds' | 'tidy'>;
let kept: string;

const at = (file: string) => path.join(worktree, file);
const write = (file: string, text: string) => writeFileSync(at(file), text);
const read = (file: string) => readFileSync(at(file), 'utf8');
const head = () => git(worktree, 'rev-parse', 'HEAD').trim();
const status = () => git(worktree, 'status', '--porcelain').trim();
/** The agent ended here. */
const ended = async () => {
  build.tidy = {
    left: await tidyLeft(deps, build, signal),
  } as Tidy;
};
const back = () => putBack(deps, build, signal);

beforeEach(async () => {
  const clone = makeRepo();
  worktree = path.join(path.dirname(clone), 'worktree');
  git(clone, 'worktree', 'add', '-q', '-b', BRANCH, worktree);
  const task: Task = testTask({
    branch: BRANCH,
    worktreePath: worktree,
    baseRef: 'main',
    baseSha: git(clone, 'rev-parse', 'main').trim(),
  });
  deps = {
    git: new GitClient(),
    platform: testPlatform(),
    run: runWithInput,
    task: () => task,
    repo: () => ({ id: task.repoId, name: 'shop-api', path: clone }) as Repo,
    commands: async () => ({
      gate: { state: 'file' },
      config: { run: {} } as GatedConfig['config'],
    }),
    mask: (t) => t,
  };
  commitFile(worktree, 'basket.ts', 'one\n');
  commitFile(worktree, 'total.ts', 'one\n');
  kept = head();
  build = { taskId: 't1', baseline: [], before: [], rounds: [] };
  const checks = await checkRound(deps, build, signal);
  build.rounds = [aRound({ checks })];
});
afterEach(cleanupTempRepos);

it('goes back to exactly the commit that was checked, and says where the rest is', async () => {
  commitFile(worktree, 'basket.ts', 'two\n');
  commitFile(worktree, 'helper.ts', 'new\n');
  const tidied = head();
  await ended();
  expect(await tidiedFiles(deps, build, signal)).toBe(2);
  expect(await back()).toEqual([
    { repo: 'shop-api', commit: tidied, files: 0 },
  ]);
  expect(head()).toBe(kept);
  expect(status()).toBe('');
  expect(await isAsChecked(deps, build, signal)).toBe(true);
});

it('keeps in git what was not committed', async () => {
  write('basket.ts', 'half\n');
  write('new file.ts', 'half\n');
  rmSync(at('total.ts'));
  await ended();
  const aside = await back();
  expect(aside).toMatchObject([{ files: 3 }]);
  expect([head(), status()]).toEqual([kept, '']);
  expect(read('basket.ts')).toBe('one\n');
  expect(existsSync(at('new file.ts'))).toBe(false);
  expect(git(worktree, 'show', `${aside?.[0].commit}:new file.ts`)).toBe(
    'half\n',
  );
});

it.each<[string, () => void]>([
  ['commits', () => commitFile(worktree, 'mine.ts', 'mine\n')],
  ['makes a file', () => write('mine.ts', 'mine\n')],
  ['changes a number in a file the agent left', () => write('basket.ts', '2')],
])('touches nothing after a person %s', async (_, person) => {
  commitFile(worktree, 'total.ts', 'two\n');
  write('basket.ts', '1');
  await ended();
  person();
  const [was, files] = [head(), status()];
  expect(await back()).toBeNull();
  expect([head(), status()]).toEqual([was, files]);
});

it('comes back to the branch of the task when the agent left it, and leaves the other branch', async () => {
  git(worktree, 'switch', '-q', '-c', 'other');
  commitFile(worktree, 'total.ts', 'two\n');
  const other = head();
  write('basket.ts', 'half\n');
  await ended();
  expect(await back()).toMatchObject([{ files: 1 }]);
  expect(git(worktree, 'branch', '--show-current').trim()).toBe(BRANCH);
  expect(git(worktree, 'rev-parse', 'other').trim()).toBe(other);
  expect([head(), status()]).toEqual([kept, '']);
});

it('comes to the same when it was cut off, before or after its last step', async () => {
  commitFile(worktree, 'total.ts', 'two\n');
  write('basket.ts', 'half\n');
  await ended();
  const real = deps.git;
  deps.git = {
    ...real,
    resolveBase: real.resolveBase.bind(real),
    commitExists: real.commitExists.bind(real),
    run: (cwd, args, o) => {
      if (args.includes('reset')) throw new Error('Shellie ended.');
      return real.run(cwd, args, o);
    },
  };
  await expect(back()).rejects.toThrow('Shellie ended.');
  expect(head()).not.toBe(kept);
  deps.git = real;
  expect(await back()).toMatchObject([{ files: 1 }]);
  expect([head(), status()]).toEqual([kept, '']);
  expect(await back()).not.toBeNull();
  expect(head()).toBe(kept);
});

it('does not write over what the tests of the project left', async () => {
  write('basket.ts', 'by the tests\n');
  const [round] = build.rounds;
  const wrote = (await tidyLeft(deps, build, signal))?.[0].files;
  expect(wrote).toHaveLength(1);
  rmSync(at('basket.ts'));
  commitFile(worktree, 'basket.ts', 'two\n');
  write('log.txt', 'by the tests\n');
  build.rounds = [
    {
      ...round,
      checks: round.checks.map((c) =>
        c.test
          ? { ...c, wrote: [{ file: 'log.txt', staged: false, content: null }] }
          : c,
      ),
    },
  ];
  await ended();
  expect(await back()).toHaveLength(1);
  expect(read('log.txt')).toBe('by the tests\n');
  expect(head()).toBe(kept);
});

it('leaves a repository that the agent made inside this one', async () => {
  commitFile(worktree, 'total.ts', 'two\n');
  git(worktree, 'init', '-q', 'inside');
  await ended();
  expect(build.tidy?.left).toBeNull();
  expect(await back()).toBeNull();
});
