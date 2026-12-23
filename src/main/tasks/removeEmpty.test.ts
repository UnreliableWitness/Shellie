import fs from 'node:fs';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { harness, realGit } from '../ipc/handlersHarness';
import { GitClient } from '../services/GitClient';
import { commitFile, git, makeRepo } from '../test-helpers/gitRepo';
import { sleepCmd } from '../test-helpers/shell';
import type { TaskServices } from './taskServices';

/** A task the app removes by itself (`TaskServices.removeEmpty`), through the app's own handlers and git. */

const IGNORED = '.env\nlogs/\nnode_modules/\ndist/\n';

const put = (r: { wt: string }, file: string, text = 'x') => {
  const at = path.join(r.wt, file);
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.writeFileSync(at, text);
};

/** The clock of a disk can be some milliseconds behind. */
const later = () => new Promise((r) => setTimeout(r, 30));

const ready = async (commands: string[] = []) => {
  realGit();
  const box: { services?: TaskServices } = {};
  const hx = await harness(undefined, {
    onTaskServices: (x) => (box.services = x),
  });
  // As in a real repository: what the setup copies is ignored.
  commitFile(hx.repo, '.gitignore', IGNORED);
  const done = hx.setupDone();
  const t = await hx.h['tasks:create'](
    hx.input({ name: 'try', commands, openShell: false }),
  );
  await done;
  const services = box.services!;
  const isThere = () =>
    hx.store.state.tasks.some((x) => x.id === t.id) &&
    fs.existsSync(t.worktreePath);
  return { hx, t, wt: t.worktreePath, isThere, services };
};
type Ready = Awaited<ReturnType<typeof ready>>;

it('takes an empty task away, its folder and its branch', async () => {
  const r = await ready();
  expect(await r.services.removeEmpty(r.t.id)).toBe('removed');
  expect(r.isThere()).toBe(false);
  expect(fs.existsSync(r.wt)).toBe(false);
  expect(git(r.hx.repo, 'branch', '--list', r.t.branch)).toBe('');
  expect(await r.services.removeEmpty(r.t.id)).toBe('removed');
});

it.each<[string, (r: Ready) => unknown]>([
  ['a commit', (r) => commitFile(r.wt, 'a.txt', 'a')],
  ['a new file', (r) => fs.writeFileSync(path.join(r.wt, 'mine.txt'), 'x')],
  [
    'a new file that git was told not to show',
    (r) => {
      git(r.hx.repo, 'config', 'status.showUntrackedFiles', 'no');
      fs.writeFileSync(path.join(r.wt, 'mine.txt'), 'x');
    },
  ],
  [
    'a changed file git was told to look past',
    (r) => {
      const [file] = git(r.wt, 'ls-files').split('\n');
      git(r.wt, 'update-index', '--skip-worktree', file);
      fs.writeFileSync(path.join(r.wt, file), 'mine');
    },
  ],
  [
    'a stash made on the branch',
    (r) => {
      fs.writeFileSync(path.join(r.wt, 'mine.txt'), 'x');
      git(r.wt, 'stash', 'push', '-u', '-q', '-m', 'later');
    },
  ],
  [
    'another branch in the folder',
    (r) => git(r.wt, 'switch', '-q', '-c', 'mine'),
  ],
  ['a detached head', (r) => git(r.wt, 'switch', '-q', '--detach')],
  [
    'a folder git cannot read',
    (r) => fs.rmSync(path.join(r.wt, '.git'), { recursive: true }),
  ],
  [
    'a base that is gone',
    (r) =>
      r.hx.store.update((st) => {
        st.tasks[0].baseSha = 'f'.repeat(40);
      }),
  ],
  [
    'a commit that was reset away',
    (r) => {
      commitFile(r.wt, 'a.txt', 'a');
      git(r.wt, 'reset', '-q', '--hard', 'HEAD~1');
    },
  ],
  [
    'a commit made on no branch',
    (r) => {
      git(r.wt, 'switch', '-q', '--detach');
      commitFile(r.wt, 'a.txt', 'a');
      git(r.wt, 'switch', '-q', r.t.branch);
    },
  ],
  [
    'no reflog to tell by',
    (r) =>
      fs.rmSync(
        path.resolve(
          r.wt,
          git(r.wt, 'rev-parse', '--git-path', 'logs/HEAD').trim(),
        ),
      ),
  ],
  [
    'a new ignored file',
    async (r) => {
      await later();
      put(r, 'logs/mine.txt');
    },
  ],
  [
    'a changed ignored file',
    async (r) => {
      await later();
      put(r, '.env', 'MINE=1');
    },
  ],
  [
    'a repository in an ignored folder, however old',
    (r) => {
      fs.mkdirSync(path.join(r.wt, 'logs', 'other'), { recursive: true });
      git(path.join(r.wt, 'logs', 'other'), 'init', '-q');
    },
  ],
  [
    'a repository in a folder for what is built',
    (r) => {
      fs.mkdirSync(path.join(r.wt, 'dist', 'other'), { recursive: true });
      git(path.join(r.wt, 'dist', 'other'), 'init', '-q');
    },
  ],
  [
    'more ignored files than are looked at',
    (r) => {
      for (let n = 0; n < 2100; n += 1) put(r, `dist/${n}.js`);
    },
  ],
  [
    'a terminal of which nothing is known',
    (r) =>
      r.hx.store.update((st) => {
        st.tasks[0].terminals.push({ id: 'gone', kind: 'shell', label: 'sh' });
      }),
  ],
  [
    'a terminal a person opened',
    async (r) => {
      const tab = await r.hx.h['terminals:open'](r.t.id, {
        kind: 'run',
        label: 'Mine',
        command: sleepCmd(30),
      });
      await vi.waitFor(() =>
        expect(r.hx.terminals.isRunning(tab.id)).toBe(true),
      );
    },
  ],
])('leaves a task with %s', async (_what, change) => {
  const r = await ready();
  await change(r);
  expect(await r.services.removeEmpty(r.t.id)).toBe('stays');
  expect(r.isThere()).toBe(true);
  await r.hx.terminals.killAllForTask(r.t.id);
});

it('takes a task away with only what its setup and the tests left, or commits that another branch has', async () => {
  const r = await ready([
    process.platform === 'win32'
      ? 'mkdir logs'
      : 'mkdir logs && touch logs/setup.log && sleep 0.1',
  ]);
  await vi.waitFor(
    async () =>
      expect(
        r.hx.store.state.tasks[0].terminals.some((d) =>
          r.hx.terminals.isRunning(d.id),
        ),
      ).toBe(false),
    { timeout: 10_000 },
  );
  put(r, 'node_modules/a/index.js');
  put(r, 'dist/a.js');
  git(r.wt, 'switch', '-q', '-c', 'kept');
  commitFile(r.wt, 'a.txt', 'a');
  git(r.wt, 'switch', '-q', r.t.branch);
  expect(await r.services.removeEmpty(r.t.id)).toBe('removed');
  expect(git(r.hx.repo, 'log', '--format=%H', '-1', 'kept')).toBeTruthy();
});

it('leaves an ignored file that was there before its setup commands ran once more', async () => {
  const r = await ready(['exit 0']);
  const [tab] = r.hx.store.state.tasks[0].terminals;
  const ended = () =>
    vi.waitFor(() => expect(r.hx.terminals.exitCode(tab.id)).toBe(0), {
      timeout: 10_000,
    });
  await ended();
  await later();
  put(r, 'logs/mine.txt');
  await later();
  await r.hx.terminals.restart(tab.id);
  await ended();
  expect(await r.services.removeEmpty(r.t.id)).toBe('stays');
  expect(r.isThere()).toBe(true);
});

it('leaves a task with work in it when git fails, whichever question fails', async () => {
  const r = await ready();
  commitFile(r.wt, 'a.txt', 'a');
  fs.writeFileSync(path.join(r.wt, 'mine.txt'), 'x');
  const real = (
    GitClient.prototype as unknown as {
      run: (cwd: string, args: string[], o?: object) => Promise<string>;
    }
  ).run;
  for (const word of [
    'rev-parse',
    'branch',
    'rev-list',
    'status',
    'ls-files',
    'stash',
    'for-each-ref',
    '-g',
    '--ignored=matching',
  ]) {
    const spy = vi
      .spyOn(GitClient.prototype as unknown as { run: typeof real }, 'run')
      .mockImplementation(function (this: GitClient, cwd, args, o) {
        return args.includes(word)
          ? Promise.reject(new Error('git failed'))
          : real.call(this, cwd, args, o);
      });
    expect(await r.services.removeEmpty(r.t.id)).toBe('stays');
    expect(r.isThere()).toBe(true);
    spy.mockRestore();
  }
});

it('looks again right before the folder goes', async () => {
  const r = await ready();
  const kill = r.hx.terminals.killAllForTask.bind(r.hx.terminals);
  vi.spyOn(r.hx.terminals, 'killAllForTask').mockImplementationOnce(
    async (id) => {
      fs.writeFileSync(path.join(r.wt, 'mine.txt'), 'x');
      return kill(id);
    },
  );
  expect(await r.services.removeEmpty(r.t.id)).toBe('stays');
  expect(r.isThere()).toBe(true);
});

it('looks in every repository of the task', async () => {
  const r = await ready();
  const other = makeRepo('api');
  const wt = path.join(path.dirname(other), 'api-wt');
  git(other, 'worktree', 'add', '-q', '-b', r.t.branch, wt);
  await r.hx.h['tasks:addWorkspace'](r.t.id, wt);
  commitFile(wt, 'a.txt', 'a');
  expect(await r.services.removeEmpty(r.t.id)).toBe('stays');
  expect(fs.existsSync(wt)).toBe(true);
  expect(r.isThere()).toBe(true);
});

it('waits for the setup to end', async () => {
  realGit();
  const box: { services?: TaskServices } = {};
  const hx = await harness(undefined, {
    onTaskServices: (x) => (box.services = x),
  });
  commitFile(hx.repo, '.gitignore', '.env\n');
  const done = hx.setupDone();
  const t = await hx.h['tasks:create'](
    hx.input({ name: 'try', commands: [sleepCmd(2)], openShell: false }),
  );
  expect(await box.services!.removeEmpty(t.id)).toBe('later');
  await done;
  await vi.waitFor(
    async () => expect(await box.services!.removeEmpty(t.id)).toBe('removed'),
    { timeout: 20_000, interval: 200 },
  );
  expect(fs.existsSync(t.worktreePath)).toBe(false);
}, 30_000);
