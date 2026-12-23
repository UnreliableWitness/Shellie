import { promises as fsp, type Dirent } from 'node:fs';
import path from 'node:path';
import {
  BUILD_LIMITS,
  type Build,
  type CheckOutcome,
  type TestOutcome,
} from '../../../shared/botBuild';
import { errorMessage } from '../../../shared/errors';
import type { Repo, Task } from '../../../shared/types';
import {
  activeWorkspaces,
  type WorkspaceView,
} from '../../../shared/workspaces';
import { isInside } from '../../paths';
import type { Platform } from '../../platform/Platform';
import { testCommandFor } from '../../secrets/inject';
import {
  agentRefusalOf,
  refusesAgents,
  type GatedConfig,
} from '../../services/commandsFor';
import type { GitClient } from '../../services/GitClient';
import {
  ExitError,
  timedOut,
  type runWithInput,
} from '../../services/prSummary';
import { plainLine, testReader } from './testOutput';

/**
 * What Shellie sees for itself after a round, whatever the builder says. It only looks: a person may be working in the
 * same worktree, so nothing is cleaned, put back or removed here. What git or the disk cannot answer throws: that is
 * this computer's trouble and says nothing of the round.
 */
export type CheckDeps = {
  git: Pick<GitClient, 'run' | 'resolveBase' | 'commitExists'>;
  platform: Pick<Platform, 'shellCommand'>;
  /** It MUST end the command and what it started when `signal` aborts (`runWithInput` does with `ownGroup`). */
  run: typeof runWithInput;
  task: (id: string) => Task | null | undefined;
  repo: (id: string) => Repo | null | undefined;
  /** `commandsFor`: what may run here, never the raw settings. */
  commands: (repo: Repo) => Promise<Pick<GatedConfig, 'config' | 'gate'>>;
  /** Takes secret values out of what a command printed. */
  mask: (text: string) => string;
  /** What the repository's tests get in their environment, as its Tests tab does. */
  env?: (repo: Repo) => Promise<Record<string, string>>;
  /** Tests only. */
  testTimeoutMs?: number;
};

/** How long the tests of one repository may take. */
export const TEST_TIMEOUT_MS = 30 * 60_000;
const GIT_TIMEOUT_MS = 120_000;
/** Kept of the output while it runs: well over what is shown, so a secret at the cut is whole when it is masked. */
const RAW_TAIL = 100_000;

const NESTED_GIT = 'nested-git';

/** Runs the repository's test command once in the worktree. It rejects only when `signal` aborts. */
export async function testOutcome(
  d: CheckDeps,
  o: { repo: Repo; worktree: string },
  signal: AbortSignal,
): Promise<TestOutcome> {
  const outcome = (
    result: TestOutcome['result'],
    over: Partial<TestOutcome> = {},
  ): TestOutcome => ({
    repo: o.repo.name,
    command: null,
    result,
    exitCode: null,
    passed: null,
    failed: null,
    failing: null,
    output: '',
    ...over,
  });
  signal.throwIfAborted();
  let command: string | null;
  let env: Record<string, string>;
  try {
    const { config, gate } = await d.commands(o.repo);
    if (refusesAgents(gate))
      return outcome('not-run', { output: agentRefusalOf(o.repo.name, gate) });
    // What stands in for settings that could not be read is not the repository's own.
    if (config.pageUnread || config.fileError)
      return outcome('not-run', {
        output: `The settings of ${o.repo.name} could not be read, so its test command is not known.`,
      });
    command = await testCommandFor(o.worktree, config);
    env = (await d.env?.(o.repo)) ?? {};
  } catch (e) {
    return outcome('not-run', { output: d.mask(errorMessage(e)) });
  }
  if (command === null) return outcome('no-command');

  const reader = testReader();
  const tail: string[] = [];
  let size = 0;
  const onLine = (raw: string) => {
    // A progress line that is written over again and again holds more than one.
    for (const line of plainLine(raw).split('\r')) {
      reader.line(line);
      tail.push(line);
      size += line.length + 1;
    }
    while (tail.length > 1 && size - tail[0].length > RAW_TAIL)
      size -= (tail.shift() as string).length + 1;
  };
  const shown = () => {
    const text = d.mask(tail.join('\n')).trim();
    return text.length > BUILD_LIMITS.output
      ? `…${text.slice(1 - BUILD_LIMITS.output)}`
      : text;
  };
  const ended = (result: 'passed' | 'failed', exitCode: number | null) => {
    const { passed, failed, failing } = reader.end();
    return outcome(result, {
      command,
      exitCode,
      passed,
      failed,
      failing:
        result === 'passed'
          ? []
          : (failing?.map((n) =>
              d.mask(n).slice(0, BUILD_LIMITS.failingName),
            ) ?? null),
      output: shown(),
    });
  };
  try {
    await d.run(d.platform.shellCommand(command), {
      cwd: o.worktree,
      input: '',
      timeoutMs: d.testTimeoutMs ?? TEST_TIMEOUT_MS,
      // Nobody is watching: tools that would wait for changes or write new snapshots do not when they see this.
      env: { CI: 'true', ...env },
      signal,
      onLine,
      bothOutputs: true,
      ownGroup: true,
    });
    return ended('passed', 0);
  } catch (e) {
    signal.throwIfAborted();
    if (e instanceof ExitError) return ended('failed', e.exitCode);
    // The counts of a run that was cut off are not its outcome.
    if (timedOut(e)) return outcome('timed-out', { command, output: shown() });
    return outcome('not-run', { command, output: d.mask(errorMessage(e)) });
  }
}

/** Looks at every repository of the build's task, and runs its tests. It never changes anything by itself. */
export async function checkRound(
  d: CheckDeps,
  build: Pick<Build, 'taskId' | 'baseline'>,
  signal: AbortSignal,
): Promise<CheckOutcome[]> {
  const task = build.taskId === null ? null : d.task(build.taskId);
  if (!task) throw new Error('The task of this build is gone.');
  const places = activeWorkspaces(task).map((place) => {
    const repo = d.repo(place.repoId);
    if (!repo)
      throw new Error('A repository of the task is gone from Shellie.');
    return { place, repo };
  });
  if (places.length === 0)
    throw new Error('The task of this build has no repository.');

  const looks: Look[] = [];
  for (const { place, repo } of places)
    looks.push(await look(d, repo, place, signal));
  // One repository with commits is enough; a repository nobody could count says nothing about the others.
  const nothing = looks.every((l) => l.commits === 0);

  const out: CheckOutcome[] = [];
  for (const [i, { repo, place }] of places.entries()) {
    const { checks, commits } = looks[i];
    out.push(...checks);
    if (commits !== null)
      out.push(committed(repo.name, commits, nothing && i === 0));
    if (commits === null) {
      out.push(
        check(repo.name, 'tests', 'skipped', 'The tests were not run here.'),
      );
      continue;
    }
    const test = await testOutcome(
      d,
      { repo, worktree: place.worktreePath },
      signal,
    );
    out.push(
      judgeTests(
        test,
        build.baseline.find((t) => t.repo === repo.name) ?? null,
      ),
    );
  }
  return out;
}

const check = (
  repo: string,
  what: CheckOutcome['what'],
  state: CheckOutcome['state'],
  says: string,
  over: Partial<CheckOutcome> = {},
): CheckOutcome => ({
  repo,
  what,
  state,
  computer: false,
  redBefore: false,
  compared: false,
  says,
  test: null,
  ...over,
});

/** `commits`: the branch's own; null when they were not counted, as on another branch. */
type Look = { checks: CheckOutcome[]; commits: number | null };

async function look(
  d: CheckDeps,
  repo: Repo,
  place: WorkspaceView,
  signal: AbortSignal,
): Promise<Look> {
  const root = place.worktreePath;
  // Before any git call here: git must never look into a repository of the agent's making, with settings of its own.
  const { nested, submodules } = await repositoriesBelow(root, signal);
  if (nested.length > 0)
    return {
      checks: [
        check(
          repo.name,
          NESTED_GIT,
          'failed',
          `There is another git repository inside this one, which does not belong here: ${listed(nested)}`,
        ),
      ],
      commits: null,
    };
  const checks = [
    check(repo.name, NESTED_GIT, 'ok', 'No repository inside the repository.'),
  ];
  const git = (cwd: string, args: string[]) =>
    // No optional locks: a look must not stand in the way of a person's own git.
    d.git.run(cwd, ['--no-optional-locks', ...args], {
      timeoutMs: GIT_TIMEOUT_MS,
      signal,
    });

  const branch = (await git(root, ['branch', '--show-current'])).trim();
  const onBranch = branch === place.branch;
  checks.push(
    onBranch
      ? check(repo.name, 'branch', 'ok', `On ${branch}.`)
      : check(
          repo.name,
          'branch',
          'failed',
          `The worktree is on ${branch ? `the branch ${branch}` : 'no branch'}, not on the task's branch ${place.branch}.`,
        ),
  );

  const files: string[] = [];
  for (const dir of ['', ...submodules]) {
    const status = await git(path.join(root, dir), [
      'status',
      '--porcelain=v1',
      '-z',
      // Said here, for a person's settings can hide them. What git ignores is never listed.
      '--untracked-files=normal',
      // Git does not go into submodules by itself: each real one has its own turn.
      '--ignore-submodules=dirty',
    ]);
    files.push(...statusPaths(status).map((f) => path.posix.join(dir, f)));
  }
  checks.push(
    files.length === 0
      ? check(repo.name, 'clean', 'ok', 'Nothing is uncommitted.')
      : check(repo.name, 'clean', 'failed', `Not committed: ${listed(files)}`),
  );
  if (!onBranch) return { checks, commits: null };

  const base = await d.git.resolveBase(root, place);
  signal.throwIfAborted();
  if (!base)
    throw new Error(`Where the branch of ${repo.name} began cannot be found.`);
  // What came in from the base branch is not the build's work, also when the branch was only moved up to it.
  const known =
    place.baseRef !== 'HEAD' && (await d.git.commitExists(root, place.baseRef));
  const count = await git(root, [
    'rev-list',
    '--count',
    'HEAD',
    `^${base}`,
    ...(known ? [`^${place.baseRef}`] : []),
  ]);
  return { checks, commits: Number(count.trim()) };
}

function committed(
  repo: string,
  commits: number,
  /** No repository of the task has a commit; said once, at its home. */
  nothing: boolean,
): CheckOutcome {
  if (commits > 0)
    return check(
      repo,
      'committed',
      'ok',
      commits === 1 ? '1 commit.' : `${commits} commits.`,
    );
  return nothing
    ? check(
        repo,
        'committed',
        'failed',
        'Nothing was committed: no branch of the task has a commit of its own.',
      )
    : check(repo, 'committed', 'skipped', 'Nothing was committed here.');
}

/** What the tests came to, held against the same run on the untouched worktree. */
export function judgeTests(
  now: TestOutcome,
  before: TestOutcome | null,
): CheckOutcome {
  const say = (
    state: CheckOutcome['state'],
    says: string,
    over: Partial<CheckOutcome> = {},
  ) => check(now.repo, 'tests', state, says, { test: now, ...over });

  if (now.result === 'not-run')
    return say('skipped', now.output, { computer: true });
  if (now.result === 'no-command')
    // A change that takes the test command away must not pass for a repository that never had one.
    return before?.command
      ? say(
          'failed',
          `Before the change the tests ran with \`${before.command}\`. Now no test command is found.`,
        )
      : say('skipped', 'No test command is known, so no tests were run.');
  if (now.result === 'passed') return say('ok', `\`${now.command}\` passes.`);

  const what =
    now.result === 'timed-out'
      ? `\`${now.command}\` was not done in time and was stopped.`
      : `\`${now.command}\` fails${now.exitCode === null ? '' : ` with exit code ${now.exitCode}`}.`;
  if (before?.result !== 'failed' && before?.result !== 'timed-out')
    return say('failed', what);

  if (now.failing && before.failing) {
    const old = new Set(before.failing);
    const more = now.failing.filter((n) => !old.has(n));
    return more.length === 0
      ? say('as-before', `${what} The same tests failed before the change.`, {
          redBefore: true,
          compared: true,
        })
      : say(
          'failed',
          `${what} Some tests failed before the change too, but these did not: ${listed(more)}`,
          { redBefore: true, compared: true },
        );
  }
  // Neither run says which tests failed. One that does and one that does not failed in different ways.
  if (!now.failing && !before.failing && now.result === before.result)
    return say(
      'as-before',
      `${what} So it did before the change; whether for the same reason cannot be told from the output.`,
      { redBefore: true },
    );
  return say(
    'failed',
    `${what} It was red before the change too, but in another way.`,
    { redBefore: true },
  );
}

/** The names, the first ones when there are many. */
const listed = (names: string[]): string => {
  const more = names.length - BUILD_LIMITS.files;
  return `${names.slice(0, BUILD_LIMITS.files).join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
};

/** The paths of `git status --porcelain -z`. A renamed file has its old path as an entry of its own. */
function statusPaths(out: string): string[] {
  const entries = out.split('\0');
  const paths: string[] = [];
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (e === '') continue;
    paths.push(e.slice(3));
    if (/[RC]/.test(e.slice(0, 2))) i += 1;
  }
  return paths;
}

/**
 * Folders that package tools fill, at times with whole clones of a dependency: a repository in there is not the
 * agent's. They are known by name, since asking git what it ignores would be a git call before the look. Passing them
 * over is safe: git is only ever run at the root and in the real submodules found here, and `look` keeps it from going
 * into any other folder that is recorded as a submodule. When such a folder is not ignored, it shows as uncommitted.
 */
const PACKAGE_FOLDERS = new Set([
  'node_modules',
  'bower_components',
  '.venv',
  'venv',
  '.build',
]);

/**
 * The repositories below the worktree's root, as paths with forward slashes: the real submodules, whose git folder is
 * kept in the repository's own, and the ones that do not belong. Links are not followed.
 */
async function repositoriesBelow(
  root: string,
  signal: AbortSignal,
): Promise<{ nested: string[]; submodules: string[] }> {
  const nested: string[] = [];
  const submodules: string[] = [];
  const modules = await modulesFolder(root);
  const todo = [''];
  while (todo.length > 0) {
    signal.throwIfAborted();
    const rel = todo.pop() as string;
    const dir = path.join(root, rel);
    let entries: Dirent[];
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch (e) {
      // Gone since, or closed to us and so to git. Without the root there is nothing to check.
      if (rel === '') throw e;
      continue;
    }
    // In any case: on Windows and macOS `.GIT` is the same folder.
    const dotGit = entries.find((e) => e.name.toLowerCase() === '.git');
    if (rel !== '' && dotGit) {
      const target = await gitFileTarget(path.join(dir, dotGit.name));
      if (!modules || !target || !isInside(modules, target)) {
        nested.push(rel);
        continue;
      }
      submodules.push(rel);
    }
    for (const e of entries)
      if (e.isDirectory() && e !== dotGit && !PACKAGE_FOLDERS.has(e.name))
        todo.push(path.posix.join(rel, e.name));
  }
  return { nested: nested.sort(), submodules: submodules.sort() };
}

/** Where git keeps the submodules of this worktree. */
async function modulesFolder(root: string): Promise<string | null> {
  const dotGit = path.join(root, '.git');
  const target = await gitFileTarget(dotGit);
  const gitDir = target ?? (await fsp.realpath(dotGit).catch(() => null));
  return gitDir && path.join(gitDir, 'modules');
}

/** The folder a `.git` file points at; null for a `.git` that is no such file, or points at nothing. */
async function gitFileTarget(file: string): Promise<string | null> {
  try {
    if (!(await fsp.lstat(file)).isFile()) return null;
    const to = /^gitdir: (.+?)\s*$/.exec(await fsp.readFile(file, 'utf8'))?.[1];
    if (!to) return null;
    // Both real: git writes the way from the real folder, and the worktree may be known by a link.
    const dir = await fsp.realpath(path.dirname(file));
    return await fsp.realpath(path.resolve(dir, to));
  } catch {
    return null;
  }
}
