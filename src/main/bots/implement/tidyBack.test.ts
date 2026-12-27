import {
  existsSync,
  readFileSync,
  rmSync,
  writeFileSync,
  mkdirSync,
} from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Build, Tidy } from '../../../shared/botBuild';
import type { Repo, Task } from '../../../shared/types';
import type { GatedConfig } from '../../services/commandsFor';
import { GitClient, GitError } from '../../services/GitClient';
import { runWithInput } from '../../services/prSummary';
import { aBuild, aDone, aRound, aTidy } from '../../test-helpers/build';
import {
  cleanupTempRepos,
  commitFile,
  git,
  makeRepo,
} from '../../test-helpers/gitRepo';
import { testPlatform } from '../../test-helpers/shell';
import { testTask } from '../../test-helpers/task';
import { checkRound, isAsChecked, type CheckDeps } from './check';
import { advance, type PipelineSteps } from './pipeline';
import {
  putBack,
  setAside,
  sinceLeft,
  tidiedFiles,
  tidyLeft,
} from './tidyBack';

const BRANCH = 'fix/7-basket';
const signal = new AbortController().signal;

let clone: string;
let worktree: string;
let deps: CheckDeps;
let build: Build;
let kept: string;

const onWindows = process.platform === 'win32';
const at = (file: string) => path.join(worktree, file);
const write = (file: string, text: string) => writeFileSync(at(file), text);
const read = (file: string) => readFileSync(at(file), 'utf8');
const head = () => git(worktree, 'rev-parse', 'HEAD').trim();
const status = () => git(worktree, 'status', '--porcelain').trim();
/** The agent ended here. */
const ended = async () => {
  build.tidy = aTidy({
    at: 'back',
    came: 'time',
    left: await tidyLeft(deps, build, signal),
  });
};
const REF = 'refs/shellie/aside/b1/';
const inAside = (file: string, repo = worktree) =>
  git(repo, 'show', `${build.tidy?.aside[0].ref}:${file}`);
/** As the pipeline does it: what was set aside is kept in the build before anything goes back. */
const back = async (): Promise<boolean> => {
  if (build.tidy!.aside.length === 0) {
    const aside = await setAside(deps, build, signal);
    if ('why' in aside) return false;
    build.tidy = { ...build.tidy!, aside };
  }
  return putBack(deps, build, signal);
};
/** The git of the task, with something before or after each of its commands. */
const gitWith = (
  before: (args: string[]) => void,
  after: () => void = () => undefined,
) => {
  const real = deps.git as GitClient;
  deps.git = new Proxy(real, {
    get: (t, k: keyof GitClient) =>
      k === 'run'
        ? async (...a: Parameters<GitClient['run']>) => {
            before(a[1]);
            const out = await real.run(...a);
            after();
            return out;
          }
        : typeof t[k] === 'function'
          ? (t[k] as () => unknown).bind(t)
          : t[k],
  });
  return () => {
    deps.git = real;
  };
};
/** The rest of the build from here, with the real check and the real way back; it ends where the review begins. */
const goOn = async () => {
  let reviewed: { head: string; status: string } | null = null;
  const steps = {
    now: Date.now,
    kept: () => build,
    save: async (b: Build) => (build = b),
    check: (b: Build, s: AbortSignal) => checkRound(deps, b, s),
    unchanged: (b: Build, s: AbortSignal) => isAsChecked(deps, b, s),
    reviewWorld: async () => ({
      changedFiles: {},
      trackedFiles: {},
      worktrees: {},
    }),
    review: async () => {
      reviewed = { head: head(), status: status() };
      return { end: 'failed', reason: 'Far enough.' };
    },
    tidy: {
      wanted: async () => true,
      left: (b: Build, s: AbortSignal) => tidyLeft(deps, b, s),
      files: (b: Build, s: AbortSignal) => tidiedFiles(deps, b, s),
      aside: (b: Build, s: AbortSignal) => setAside(deps, b, s),
      back: (b: Build, s: AbortSignal) => putBack(deps, b, s),
    },
  } as unknown as PipelineSteps;
  build = await advance(
    { ...build, state: 'running', waitsFor: null, reason: null },
    steps,
    signal,
  );
  return reviewed as { head: string; status: string } | null;
};

beforeEach(async () => {
  clone = makeRepo();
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
  build = aBuild({ id: 'b1', taskId: 't1', step: 'review', before: [] });
  const checks = await checkRound(deps, build, signal);
  build.rounds = [aRound({ report: aDone(), checks })];
});
afterEach(cleanupTempRepos);

it('goes back to exactly the commit that was checked, and says where the rest is', async () => {
  commitFile(worktree, 'basket.ts', 'two\n');
  commitFile(worktree, 'helper.ts', 'new\n');
  const tidied = head();
  await ended();
  expect(await tidiedFiles(deps, build, signal)).toBe(2);
  expect(await back()).toBe(true);
  const [aside] = build.tidy!.aside;
  expect(aside).toMatchObject({
    repo: 'shop-api',
    commit: tidied,
    files: ['basket.ts', 'helper.ts'],
    gone: [],
    more: 0,
    loose: 0,
  });
  expect(aside.ref.startsWith(REF)).toBe(true);
  expect(git(worktree, 'rev-parse', aside.ref).trim()).toBe(tidied);
  expect([head(), status()]).toEqual([kept, '']);
  expect(await isAsChecked(deps, build, signal)).toBe(true);
});

it('keeps in git what was not committed, also what was staged and changed since', async () => {
  // Windows has no double quotes in a name.
  const odd = onWindows ? `a b é ü 'c'.ts` : `a "b" é ü 'c'.ts`;
  write('basket.ts', 'staged\n');
  git(worktree, 'add', 'basket.ts');
  write('basket.ts', 'half\n');
  write(odd, 'half\n');
  git(worktree, 'rm', '-q', 'total.ts');
  await ended();
  expect(await back()).toBe(true);
  expect(build.tidy?.aside).toMatchObject([
    {
      files: expect.arrayContaining(['basket.ts']),
      gone: ['total.ts'],
      loose: 3,
    },
  ]);
  expect([head(), status()]).toEqual([kept, '']);
  expect(read('basket.ts')).toBe('one\n');
  expect(read('total.ts')).toBe('one\n');
  expect(existsSync(at(odd))).toBe(false);
  expect(inAside(odd)).toBe('half\n');
  expect(inAside('basket.ts')).toBe('half\n');
  const { ref } = build.tidy!.aside[0];
  expect(git(worktree, 'show', `${ref}^2:basket.ts`)).toBe('staged\n');
});

it('keeps a file that git ignores now, and what a person made again in its place', async () => {
  write('.gitignore', 'total.ts\nsecret.env\n');
  git(worktree, 'rm', '-q', '--cached', 'total.ts');
  git(worktree, 'add', '.gitignore');
  git(worktree, 'commit', '-qm', 'Out of git');
  write('total.ts', 'by a person\n');
  write('secret.env', 'x\n');
  await ended();
  expect(await back()).toBe(true);
  expect(read('total.ts')).toBe('one\n');
  expect(inAside('total.ts')).toBe('by a person\n');
  // Nothing takes this one away, so it is in no commit.
  expect(read('secret.env')).toBe('x\n');
  // Git ignored it only since the tidying up: the look before the review finds it.
  expect(await isAsChecked(deps, build, signal)).toBe(false);
  expect(() => inAside('secret.env')).toThrow();
});

it('does not take line ends of Windows for a change', async () => {
  git(worktree, 'config', 'core.autocrlf', 'true');
  write('basket.ts', 'two\r\n');
  git(worktree, 'commit', '-qam', 'Windows');
  write('total.ts', 'half\r\n');
  await ended();
  expect(await back()).toBe(true);
  expect([head(), status()]).toEqual([kept, '']);
  expect(read('basket.ts')).toBe('one\r\n');
  expect(await back()).toBe(true);
});

it('takes more files than fit on a command line', async () => {
  const names = Array.from(
    { length: 700 },
    (_, i) => `a-rather-long-name-of-a-file-${'x'.repeat(60)}-${i}.ts`,
  );
  for (const n of names) write(n, 'half\n');
  await ended();
  let longest = 0;
  const undo = gitWith((args) => {
    longest = Math.max(longest, args.join(' ').length);
  });
  expect(await back()).toBe(true);
  undo();
  expect(longest).toBeLessThan(4000);
  expect(build.tidy?.aside[0].more).toBeGreaterThan(600);
  expect(status()).toBe('');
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
  expect(await back()).toBe(false);
  expect([head(), status()]).toEqual([was, files]);
});

it('comes back to the branch of the task when the agent left it, and keeps both branches', async () => {
  commitFile(worktree, 'basket.ts', 'on the branch\n');
  const tip = head();
  git(worktree, 'switch', '-q', '-c', 'other', kept);
  commitFile(worktree, 'total.ts', 'two\n');
  const other = head();
  write('basket.ts', 'half\n');
  await ended();
  expect(await back()).toBe(true);
  expect(git(worktree, 'branch', '--show-current').trim()).toBe(BRANCH);
  expect(git(worktree, 'rev-parse', 'other').trim()).toBe(other);
  const { ref } = build.tidy!.aside[0];
  expect(git(worktree, 'log', '--format=%H', ref)).toContain(tip);
  expect([head(), status()]).toEqual([kept, '']);
});

it('says nothing of a branch with another name, and goes nowhere', async () => {
  git(worktree, 'branch', '-m', 'renamed');
  await ended();
  expect(build.tidy?.left).toBeNull();
  expect(await back()).toBe(false);
});

it('comes to the same when it was cut off before or after any of its commands', async () => {
  const start = async () => {
    git(worktree, 'switch', '-q', BRANCH);
    git(worktree, 'reset', '-q', '--hard', kept);
    git(worktree, 'clean', '-qfd');
    git(worktree, 'branch', '-qf', 'other', kept);
    git(worktree, 'switch', '-q', 'other');
    commitFile(worktree, 'total.ts', 'two\n');
    write('basket.ts', 'half\n');
    write('new.ts', 'half\n');
    await ended();
  };
  let commands = 0;
  /** The ones that change the folder, a branch or a ref. */
  const changing: number[] = [];
  await start();
  const undo = gitWith((args) => {
    commands += 1;
    if (
      ['update-ref', 'symbolic-ref', 'reset'].some((c) => args.includes(c)) ||
      (args.includes('read-tree') && args.includes('-u'))
    )
      changing.push(commands);
  });
  expect(await back()).toBe(true);
  undo();
  expect(commands).toBeGreaterThan(20);
  expect(changing.length).toBeGreaterThan(3);
  // After one is before the next, so only the last one has an after.
  const all = Array.from({ length: commands + 1 }, (_, i) => i + 1);
  // Git is slow to start on Windows: there only those that change something, before and after.
  const cuts = onWindows
    ? all.filter(
        (n) => changing.includes(n) || changing.includes(n - 1) || n > commands,
      )
    : all;
  for (const cut of cuts) {
    const name = `command ${cut}`;
    await start();
    let n = 0;
    const end = (is: boolean) => {
      if (is) throw new Error('Shellie ended.');
    };
    const again = gitWith(
      () => end(++n === cut),
      () => end(n === commands && cut > commands),
    );
    await expect(back(), name).rejects.toThrow('Shellie ended.');
    again();
    expect(await back(), name).toBe(true);
    expect([head(), status()], name).toEqual([kept, '']);
    expect(git(worktree, 'branch', '--show-current').trim(), name).toBe(BRANCH);
    expect(inAside('new.ts'), name).toBe('half\n');
  }
}, 300_000);

it('goes on from files that were only partly put back', async () => {
  commitFile(worktree, 'total.ts', 'two\n');
  write('basket.ts', 'half\n');
  await ended();
  const undo = gitWith((args) => {
    if (args.includes('-u') && !args.includes('-n')) {
      // As git leaves it when a program holds the second file open.
      write('basket.ts', 'one\n');
      throw new GitError(['stub'], 'unable to unlink', 128);
    }
  });
  await expect(back()).rejects.toThrow(/only partly back.*refs\/shellie/);
  undo();
  expect(await back()).toBe(true);
  expect([head(), status()]).toEqual([kept, '']);
});

it('goes back over a file where a folder was, and not over a folder where a file was', async () => {
  mkdirSync(at('lib'));
  commitFile(worktree, 'lib/a.ts', 'one\n');
  kept = head();
  build.rounds = [
    aRound({
      report: aDone(),
      checks: await checkRound(deps, { ...build, rounds: [] }, signal),
    }),
  ];
  rmSync(at('lib'), { recursive: true });
  write('lib', 'a file\n');
  await ended();
  expect(await back()).toBe(true);
  expect([head(), status(), read('lib/a.ts')]).toEqual([kept, '', 'one\n']);
  expect(inAside('lib')).toBe('a file\n');

  rmSync(at('total.ts'));
  mkdirSync(at('total.ts'));
  write('total.ts/x.ts', 'half\n');
  await ended();
  expect(await setAside(deps, build, signal)).toMatchObject({
    why: expect.stringContaining('folder'),
    whole: true,
  });
  expect(read('total.ts/x.ts')).toBe('half\n');
});

it('does not write over an ignored file that came at the last moment', async () => {
  write('.gitignore', 'total.ts\n');
  git(worktree, 'rm', '-q', 'total.ts');
  git(worktree, 'add', '.gitignore');
  git(worktree, 'commit', '-qm', 'Out of git');
  await ended();
  build.tidy!.aside = (await setAside(deps, build, signal)) as Tidy['aside'];
  let trees = 0;
  const undo = gitWith((args) => {
    // The second is right before the write; what comes after it is only reading.
    if (args.includes('write-tree')) trees += 1;
    else if (trees === 2 && !existsSync(at('total.ts')))
      write('total.ts', 'mine\n');
  });
  expect(await back()).toBe(false);
  undo();
  expect(read('total.ts')).toBe('mine\n');
});

it('runs no hook of the project', async () => {
  const hooks = path.join(clone, '.git', 'hooks');
  mkdirSync(hooks, { recursive: true });
  commitFile(worktree, 'total.ts', 'two\n');
  write('basket.ts', 'half\n');
  await ended();
  for (const h of ['reference-transaction', 'post-index-change'])
    writeFileSync(
      path.join(hooks, h),
      '#!/bin/sh\necho "$0" >> "$(git rev-parse --git-common-dir)/ran"\n',
      { mode: 0o755 },
    );
  const aside = await setAside(deps, build, signal);
  build.tidy!.aside = aside as Tidy['aside'];
  expect(await back()).toBe(true);
  expect(existsSync(path.join(clone, '.git', 'ran'))).toBe(false);
});

it('leaves what a person did after that alone', async () => {
  commitFile(worktree, 'total.ts', 'two\n');
  await ended();
  const undo = gitWith((args) => {
    if (args.includes('-u') && !args.includes('-n'))
      throw new GitError(['stub'], 'unable to unlink', 128);
  });
  await expect(back()).rejects.toThrow();
  undo();
  write('total.ts', 'mine\n');
  expect(await back()).toBe(false);
  expect(read('total.ts')).toBe('mine\n');
});

it('refuses a submodule with a commit or changes of its own, before anything is touched', async () => {
  const lib = makeRepo('lib');
  git(
    worktree,
    '-c',
    'protocol.file.allow=always',
    'submodule',
    'add',
    '-q',
    lib,
    'lib',
  );
  git(worktree, 'commit', '-qm', 'With a library');
  build.rounds = [
    aRound({
      checks: await checkRound(deps, { ...build, rounds: [] }, signal),
    }),
  ];
  commitFile(worktree, 'total.ts', 'two\n');
  write('lib/README.md', 'half\n');
  await ended();
  const was = [head(), status()];
  const why = { why: expect.stringContaining('submodule'), whole: true };
  expect(await setAside(deps, build, signal)).toEqual(why);
  git(at('lib'), 'config', 'user.email', 'tests@shellie.local');
  git(at('lib'), 'config', 'user.name', 'Shellie tests');
  git(at('lib'), 'commit', '-qam', 'In the library');
  await ended();
  expect(await setAside(deps, build, signal)).toEqual(why);
  git(worktree, 'commit', '-qam', 'Newer library');
  await ended();
  expect(await setAside(deps, build, signal)).toEqual(why);
  expect(git(worktree, 'for-each-ref', 'refs/shellie')).toBe('');
  expect(was[1]).toContain('lib');
});

describe('with two repositories', () => {
  let web: string;
  beforeEach(async () => {
    const other = makeRepo('web');
    web = path.join(path.dirname(other), 'web-worktree');
    git(other, 'worktree', 'add', '-q', '-b', BRANCH, web);
    commitFile(web, 'page.ts', 'one\n');
    const [task, repo] = [deps.task('t1')!, deps.repo];
    const two: Task = {
      ...task,
      extraWorkspaces: [
        {
          id: 'w2',
          repoId: 'r-web',
          branch: BRANCH,
          worktreePath: web,
          baseRef: 'main',
          baseSha: git(other, 'rev-parse', 'main').trim(),
        } as Task['extraWorkspaces'][number],
      ],
    };
    deps.task = () => two;
    deps.repo = (id) =>
      id === 'r-web'
        ? ({ id: 'r-web', name: 'shop-web', path: other } as Repo)
        : repo(id);
    build.rounds = [
      aRound({
        checks: await checkRound(deps, { ...build, rounds: [] }, signal),
      }),
    ];
  });

  it('puts both back, each with a ref of its own', async () => {
    commitFile(worktree, 'total.ts', 'two\n');
    commitFile(web, 'page.ts', 'two\n');
    await ended();
    expect(await back()).toBe(true);
    expect(build.tidy?.aside.map((a) => a.repo)).toEqual([
      'shop-api',
      'shop-web',
    ]);
    expect(new Set(build.tidy?.aside.map((a) => a.ref)).size).toBe(2);
  });

  it('touches neither when the second cannot go back', async () => {
    commitFile(worktree, 'total.ts', 'two\n');
    commitFile(web, 'page.ts', 'two\n');
    await ended();
    build.tidy!.aside = (await setAside(deps, build, signal)) as Tidy['aside'];
    const was = head();
    writeFileSync(path.join(web, 'page.ts'), 'mine\n');
    expect(await back()).toBe(false);
    expect(head()).toBe(was);
    expect(readFileSync(path.join(web, 'page.ts'), 'utf8')).toBe('mine\n');
  });
});

describe('through the pipeline', () => {
  it('goes back over a file that the tests write too, and reviews what was checked', async () => {
    write('basket.ts', 'by the tests\n');
    const [round] = build.rounds;
    const own = (await checkRound(deps, build, signal)).length;
    expect(own).toBeGreaterThan(0);
    build.rounds = [
      {
        ...round,
        checks: round.checks.map((c) =>
          c.test
            ? {
                ...c,
                wrote: [{ file: 'basket.ts', staged: false, content: null }],
              }
            : c,
        ),
      },
    ];
    git(worktree, 'commit', '-qam', 'With what the tests wrote');
    write('basket.ts', 'by the tests again\n');
    write('notes.txt', 'of a person\n');
    await ended();
    expect((await goOn())?.head).toBe(kept);
    expect(build.tidy).toMatchObject({ at: 'over', stayed: null });
    expect(inAside('notes.txt')).toBe('of a person\n');
    expect(git(worktree, 'log', '--format=%s', '-1')).not.toContain('Shellie');
  });

  const renamed = async (from: string, to: string) => {
    // Through another name: a disk that does not tell capitals apart has one file for both.
    git(worktree, 'mv', from, 'between');
    git(worktree, 'mv', 'between', to);
    git(worktree, 'commit', '-qm', 'Capitals');
    await ended();
    return { head: head(), status: '' };
  };
  it('does not go back over a file that got other capitals', async () => {
    const was = await renamed('total.ts', 'Total.ts');
    expect(await goOn()).toEqual(was);
    expect(build.tidy).toMatchObject({
      stayed: expect.stringContaining('capitals'),
      free: true,
      aside: [],
    });
    expect(read('Total.ts')).toBe('one\n');
  });

  it('nor over a folder that did', async () => {
    mkdirSync(at('lib'));
    commitFile(worktree, 'lib/a.ts', 'one\n');
    build.rounds = [
      aRound({
        report: aDone(),
        checks: await checkRound(deps, { ...build, rounds: [] }, signal),
      }),
    ];
    const was = await renamed('lib', 'Lib');
    expect(await goOn()).toEqual(was);
    expect(build.tidy?.stayed).toContain('capitals');
    expect(read('Lib/a.ts')).toBe('one\n');
  });

  it('does not go back in a sparse checkout', async () => {
    commitFile(worktree, 'total.ts', 'two\n');
    git(worktree, 'sparse-checkout', 'set', '--no-cone', '/*', '!README.md');
    await ended();
    const was = { head: head(), status: '' };
    expect(await goOn()).toEqual(was);
    expect(build.tidy?.stayed).toContain('sparse');
  });

  it('does not call a file the person’s that git ignored since the tidying up', async () => {
    write('.gitignore', 'half.log\n');
    git(worktree, 'add', '.gitignore');
    git(worktree, 'commit', '-qm', 'Ignore');
    write('half.log', 'x\n');
    await ended();
    expect(await goOn()).toBeNull();
    expect(build).toMatchObject({ waitsFor: 'person', tidy: { stayed: null } });
    expect(build.reason).toContain('half.log');
    expect(build.reason).not.toContain('did not make them');
  });

  it('goes back over a file taken out of git and staged', async () => {
    git(worktree, 'rm', '-q', 'total.ts');
    await ended();
    expect(await goOn()).toEqual({ head: kept, status: '' });
  });

  it('waits in words, and not for the person’s files, when it could not go back', async () => {
    write('basket.ts', 'half\n');
    await ended();
    const undo = gitWith((args) => {
      if (args.includes('commit-tree'))
        throw new GitError(['stub'], 'no room', 128);
    });
    expect(await goOn()).toBeNull();
    undo();
    expect(build).toMatchObject({
      state: 'waiting',
      waitsFor: 'person',
      reason: expect.stringContaining('The bot tidied up here'),
      tidy: { stayed: expect.stringContaining('cannot'), free: true },
    });
    expect(build.reason).not.toContain('did not make them');
    expect(read('basket.ts')).toBe('half\n');
  });

  it('waits and tries again while a program holds a file open', async () => {
    commitFile(worktree, 'total.ts', 'two\n');
    await ended();
    const undo = gitWith((args) => {
      if (args.includes('-u') && !args.includes('-n'))
        throw new GitError(['stub'], 'unable to unlink', 128);
    });
    expect(await goOn()).toBeNull();
    undo();
    expect(build).toMatchObject({
      state: 'waiting',
      waitsFor: 'computer',
      reason: expect.stringContaining('only partly back'),
      tidy: { at: 'back' },
    });
    expect(await goOn()).toEqual({ head: kept, status: '' });
  });
});

it('is never pushed with the branch, and outlives the worktree', async () => {
  const origin = path.join(path.dirname(clone), 'origin.git');
  git(clone, 'init', '-q', '--bare', origin);
  git(clone, 'remote', 'add', 'origin', origin);
  commitFile(worktree, 'total.ts', 'two\n');
  await ended();
  expect(await back()).toBe(true);
  await new GitClient().push(worktree, 'origin', BRANCH);
  expect(git(origin, 'for-each-ref', '--format=%(refname)').trim()).toBe(
    `refs/heads/${BRANCH}`,
  );
  git(clone, 'worktree', 'remove', '--force', worktree);
  git(clone, 'branch', '-qD', BRANCH);
  expect(inAside('total.ts', clone)).toBe('two\n');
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
  expect(await back()).toBe(true);
  expect(read('log.txt')).toBe('by the tests\n');
  expect(head()).toBe(kept);
});

it('leaves a repository that the agent made inside this one', async () => {
  commitFile(worktree, 'total.ts', 'two\n');
  git(worktree, 'init', '-q', 'inside');
  await ended();
  expect(build.tidy?.left).toBeNull();
  expect(await back()).toBe(false);
});

describe('what a person did since the take over', () => {
  const NOTHING = { problem: null, same: true, commits: [], files: [] };
  const since = (left: Awaited<ReturnType<typeof tidyLeft>>) =>
    sinceLeft(deps, build, left, signal);
  const now = () => tidyLeft(deps, build, signal);

  it('is nothing when the task is as it was, also with half-done work of the bot in it', async () => {
    write('basket.ts', 'half\n');
    const left = await now();
    expect(await since(left)).toEqual(NOTHING);
  });

  it('is their commits, and the files that are not committed and not as they were', async () => {
    write('basket.ts', 'half\n');
    write('half.ts', 'half\n');
    const left = await now();
    commitFile(worktree, 'mine.ts', 'mine\n', 'Mine');
    write('half.ts', 'by a person\n');
    write('new.ts', 'by a person\n');
    expect(await since(left)).toEqual({
      problem: null,
      same: false,
      commits: ['shop-api: Mine'],
      files: ['shop-api/half.ts', 'shop-api/new.ts'],
    });
  });

  it('is an amended commit of the bot too', async () => {
    const left = await now();
    git(worktree, 'commit', '-q', '--amend', '-m', 'Better');
    expect(await since(left)).toMatchObject({
      same: false,
      commits: ['shop-api: Better'],
    });
  });

  it('leaves out what came in from the base branch, by a merge and by a rebase', async () => {
    const left = await now();
    commitFile(clone, 'other.ts', 'x\n', 'Of a colleague');
    git(worktree, 'merge', '-q', '-m', 'Merge main', 'main');
    expect((await since(left)).commits).toEqual(['shop-api: Merge main']);
    git(worktree, 'reset', '-q', '--hard', kept);
    git(worktree, 'rebase', '-q', 'main');
    commitFile(worktree, 'mine.ts', 'mine\n', 'Mine');
    const { commits, same } = await since(left);
    expect(same).toBe(false);
    expect(commits).toHaveLength(3);
    expect(commits[0]).toBe('shop-api: Mine');
    expect(commits).not.toContain('shop-api: Of a colleague');
  });

  it('is not known without what was there, or when that commit is gone: then all of the task counts', async () => {
    expect(await since(null)).toMatchObject({ problem: null, same: false });
    expect((await since(null)).commits).toHaveLength(2);
    const [left] = (await now())!;
    const { commits, same } = await since([{ ...left, head: 'f'.repeat(40) }]);
    expect(same).toBe(false);
    expect(commits).toHaveLength(2);
  });

  it('is not known for what cannot be compared', async () => {
    const [left] = (await now())!;
    write('basket.ts', 'half\n');
    const [dirty] = (await now())!;
    const files = dirty.files.map((f) => ({ ...f, content: null }));
    expect(await since([{ ...left, files }])).toMatchObject({
      same: false,
      files: ['shop-api/basket.ts'],
    });
  });

  it.each<[string, () => void, string]>([
    [
      'another branch',
      () => git(worktree, 'switch', '-q', '-c', 'mine'),
      'shop-api: The worktree is on the branch mine, not on the task',
    ],
    [
      'a repository inside',
      () => git(worktree, 'init', '-q', 'inner'),
      'shop-api: There is another git repository inside this one',
    ],
    [
      'no folder',
      () => rmSync(worktree, { recursive: true, force: true }),
      'The task’s folder is gone',
    ],
  ])('says what is wrong with %s', async (_, does, says) => {
    const left = await now();
    does();
    expect(await since(left)).toEqual({
      problem: expect.stringContaining(says),
      same: false,
      commits: [],
      files: [],
    });
  });
});
