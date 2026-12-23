import { createHash, randomUUID } from 'node:crypto';
import { promises as fsp, type Dirent } from 'node:fs';
import path from 'node:path';
import {
  BUILD_LIMITS,
  failedChecks,
  type Build,
  type CheckOutcome,
  type OwnFile,
  type TestOutcome,
  uncommitted,
} from '../../../shared/botBuild';
import { errorMessage } from '../../../shared/errors';
import type { Repo, Task } from '../../../shared/types';
import {
  activeWorkspaces,
  type WorkspaceView,
} from '../../../shared/workspaces';
import { isInside, samePath } from '../../paths';
import { endMarked, namedCommand, watchGroups } from '../../platform/leftovers';
import type { Platform } from '../../platform/Platform';
import { testCommandFor } from '../../secrets/inject';
import {
  agentRefusalOf,
  refusesAgents,
  type GatedConfig,
} from '../../services/commandsFor';
import { GitError, type GitClient } from '../../services/GitClient';
import {
  ExitError,
  programMissing,
  timedOut,
  type runWithInput,
} from '../../services/prSummary';
import { PACKAGE_FOLDERS } from '../../tasks/ignoredWork';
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
  /** Told what the processes of a run of the tests have in their environment, before the first is there. */
  mark?: (mark: string) => Promise<void>;
  /** Who shows what goes on. None of it may throw. */
  watch?: {
    /** The worktrees are looked at. */
    looks: () => void;
    /** The tests of a repository begin. */
    tests: (repo: string, command: string, limitMs: number) => void;
    /** What they print, as it comes: with escape sequences, and with secrets. */
    print: (text: string) => void;
    /** They ended, or did not begin. */
    tested: (outcome: TestOutcome) => void;
  };
  /** Tests only. */
  testTimeoutMs?: number;
};

/** How long the tests of one repository may take. */
export const TEST_TIMEOUT_MS = 30 * 60_000;
const GIT_TIMEOUT_MS = 120_000;
/** Kept of the output while it runs: well over what is shown, so a secret at the cut is whole when it is masked. */
const RAW_TAIL = 100_000;

/** What the test command starts inherits it, so what is left of that can be found (`endMarked`). */
export const CHECK_MARK = 'SHELLIE_CHECK_RUN';
/** The last look at what runs is this long before the time limit. */
const LAST_LOOK_MS = 2_000;

const NESTED_GIT = 'nested-git';

/** Runs the repository's test command once in the worktree. It rejects only when `signal` aborts. */
export async function testOutcome(
  d: CheckDeps,
  o: { repo: Repo; worktree: string },
  signal: AbortSignal,
): Promise<TestOutcome> {
  const outcome = await runTests(d, o, signal);
  d.watch?.tested(outcome);
  return outcome;
}

async function runTests(
  d: CheckDeps,
  o: { repo: Repo; worktree: string },
  signal: AbortSignal,
): Promise<TestOutcome> {
  const outcome = (
    result: TestOutcome['result'],
    over: Partial<TestOutcome> = {},
  ): TestOutcome => ({
    repo: o.repo.name,
    repoId: o.repo.id,
    commit: null,
    command: null,
    result,
    exitCode: null,
    passed: null,
    failed: null,
    failing: null,
    breaks: [],
    person: false,
    output: '',
    ...over,
  });
  signal.throwIfAborted();
  let command: string | null;
  let env: Record<string, string>;
  try {
    const { config, gate } = await d.commands(o.repo);
    if (refusesAgents(gate))
      return outcome('not-run', {
        person: true,
        output: agentRefusalOf(o.repo.name, gate),
      });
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
  const ended = (exitCode: number | null, e?: unknown) => {
    const { passed, failed, failing, breaks } = reader.end();
    // Without a count no test ran as far as anyone can tell; with one, what is missing came after the tests. Code that
    // broke may well speak of something that is not there too.
    if (
      e &&
      passed === null &&
      failed === null &&
      breaks.length === 0 &&
      missing(e, tail.join('\n'))
    )
      return outcome('not-run', {
        command,
        exitCode,
        person: true,
        output: shown(),
      });
    // Some wrappers end with 0 whatever the tests did.
    const result = exitCode === 0 && !failed ? 'passed' : 'failed';
    return outcome(result, {
      command,
      exitCode,
      passed,
      failed,
      failing:
        result === 'passed'
          ? []
          : (failing?.map((n) => shortName(d.mask(n))) ?? null),
      breaks: breaksOf(breaks.map((b) => shortName(d.mask(b)))),
      output: shown(),
    });
  };
  // Of this run alone: the person may run the same command in the same worktree.
  const mark = randomUUID();
  const started = watchGroups(mark);
  const ending = new AbortController();
  // While it is there: what it started is not known as its own afterwards.
  const stop = () => void started.look().then(() => ending.abort());
  signal.addEventListener('abort', stop, { once: true });
  if (signal.aborted) ending.abort();
  const timeoutMs = d.testTimeoutMs ?? TEST_TIMEOUT_MS;
  d.watch?.tests(o.repo.name, command, timeoutMs);
  const lastLook = setTimeout(
    () => void started.look(),
    timeoutMs - LAST_LOOK_MS,
  );
  try {
    // Kept before the first of its processes is there. A test that cannot be found after a crash is still a test.
    await d.mark?.(mark).catch(() => undefined);
    const running = d.run(
      namedCommand(d.platform.shellCommand(command), mark),
      {
        cwd: o.worktree,
        input: '',
        timeoutMs,
        // Nobody is watching: tools that would wait for changes or write new snapshots do not when they see this.
        env: { CI: 'true', ...env, [CHECK_MARK]: mark },
        signal: ending.signal,
        onLine: (line) => {
          started.soon();
          // Only a state of a line that is not whole yet: for who looks, not to be counted.
          if (line.endsWith('\r')) return d.watch?.print(line);
          onLine(line);
          d.watch?.print(`${line.slice(line.lastIndexOf('\r') + 1)}\n`);
        },
        bothOutputs: true,
        lineStates: true,
        ownGroup: true,
      },
    );
    started.soon();
    await running;
    signal.throwIfAborted();
    return ended(0);
  } catch (e) {
    signal.throwIfAborted();
    if (e instanceof ExitError) return ended(e.exitCode, e);
    // The counts of a run that was cut off are not its outcome.
    if (timedOut(e)) return outcome('timed-out', { command, output: shown() });
    return outcome('not-run', { command, output: d.mask(errorMessage(e)) });
  } finally {
    clearTimeout(lastLook);
    signal.removeEventListener('abort', stop);
    await started.end();
    await endMarked(CHECK_MARK, mark);
  }
}

/** Those that fit. What is left out is one entry that says how many, so that one more is still another list. */
const breaksOf = (all: string[]): string[] => {
  const more = all.length - BUILD_LIMITS.breaks;
  return more > 0
    ? [...all.slice(0, BUILD_LIMITS.breaks), `and ${more} more`]
    : all;
};

/** Where a shell says that something is missing: at the end, before a few words of npm. */
const LAST_LINES = 20;
/** Node says it above the lines of its stack. */
const NODE_LINES = 60;

/** Whether the command ended since a program is not there: the shell says so with its exit code, or in words. */
const missing = (e: unknown, output: string): boolean =>
  (e instanceof ExitError && [126, 127, 9009].includes(e.exitCode ?? 0)) ||
  programMissing(e) ||
  /command not found|is not recognized|No module named/.test(
    lastLines(output, LAST_LINES),
  ) ||
  // npx, or npm for it: the program is in no package here, and there is none to fetch.
  /could not determine executable to run|npx canceled due to missing packages|^npm (?:ERR!|error) code E404|^(?:npx|sh|bash|\/bin\/\w+): .*: not found$/m.test(
    lastLines(output, LAST_LINES),
  ) ||
  runnerGone(lastLines(output, NODE_LINES));

const lastLines = (text: string, n: number): string =>
  text.trimEnd().split('\n').slice(-n).join('\n');

const inPackages = (file: string): boolean =>
  /[\\/]node_modules[\\/]/.test(file);

/**
 * Whether node could not find a file of an installed package, and no file of the project asked for it: the test tool
 * itself is not (wholly) installed. A test that imports what is not there is the change's fault.
 */
function runnerGone(output: string): boolean {
  const m = /Cannot find module '([^'\n]*)'(?: imported from (.*))?/.exec(
    output,
  );
  if (!m || !inPackages(m[1]) || (m[2] && !inPackages(m[2]))) return false;
  const [, stack = ''] = output.slice(m.index).split('Require stack:\n');
  for (const line of stack.split('\n')) {
    if (!line.startsWith('- ')) break;
    if (!inPackages(line)) return false;
  }
  return true;
}

/** A name that fits. Two that are the same up to the cut stay two. */
const shortName = (name: string): string =>
  name.length <= BUILD_LIMITS.failingName
    ? name
    : `${name.slice(0, BUILD_LIMITS.failingName - 14)}… ${createHash('sha256').update(name).digest('hex').slice(0, 12)}`;

/** The task's repositories with their worktrees. It throws when one is gone. */
function placesOf(d: CheckDeps, taskId: string | null): Place[] {
  const task = taskId === null ? null : d.task(taskId);
  if (!task) throw new Error('The task of this build is gone.');
  const places = activeWorkspaces(task).map((place) => {
    const repo = d.repo(place.repoId);
    if (!repo)
      throw new Error('A repository of the task is gone from Shellie.');
    return { place, repo };
  });
  if (places.length === 0)
    throw new Error('The task of this build has no repository.');
  return places;
}

/**
 * What there is before the builder begins: the tests on the untouched worktrees, and what must not be taken for the
 * builder's later. The folders are looked at after the tests, for tests can leave repositories behind.
 *
 * Asked again after a round, it adds what came into the task since (`shellie use`), while nothing changed there yet:
 * once something did, a red test can be the builder's. What was known stays.
 */
export async function baselineOf(
  d: CheckDeps,
  build: Pick<Build, 'taskId' | 'baseline' | 'before' | 'rounds'>,
  signal: AbortSignal,
): Promise<Pick<Build, 'baseline' | 'before'>> {
  const baseline = [...build.baseline];
  const before = [...build.before];
  for (const at of placesOf(d, build.taskId)) {
    const { place, repo } = at;
    if (baseline.some((t) => t.repoId === repo.id)) continue;
    if (build.rounds.length > 0) {
      const now = await look(d, at, NOTHING_KNOWN, signal);
      if (now.commits !== 0 || failedChecks(now).length > 0) continue;
    }
    const root = place.worktreePath;
    if (!(await ownGitDir(root, repo.path)))
      throw new Error(`${root} is not a worktree of ${repo.name}.`);
    const git = gitOf(d, signal);
    const commit = (await git(root, ['rev-parse', 'HEAD'])).trim();
    const test = await testOutcome(d, { repo, worktree: root }, signal);
    baseline.push({ ...test, commit });
    const { nested, submodules } = await repositoriesBelow(root, signal);
    const marked: string[] = [];
    const dirty: DirtyFile[] = [];
    for (const dir of ['', ...submodules]) {
      marked.push(...(await markedFiles(git, root, dir)));
      dirty.push(...(await dirtyFiles(git, root, dir, submodules)));
    }
    before.push({
      repoId: repo.id,
      nested,
      marked,
      wrote: ownFiles(dirty),
    });
  }
  return { baseline, before };
}

/** Looks at every repository of the build's task, and runs its tests. It never changes anything by itself. */
export async function checkRound(
  d: CheckDeps,
  build: Pick<Build, 'taskId' | 'baseline' | 'before' | 'rounds'>,
  signal: AbortSignal,
): Promise<CheckOutcome[]> {
  const places = placesOf(d, build.taskId);
  d.watch?.looks();
  // All looks first: what the tests of one repository take in time must not decide what is seen in the next.
  const looks: Look[] = [];
  for (const at of places)
    looks.push(await look(d, at, knownOf(build, at.repo), signal));
  // The build will wait for the person whose files these are, and check again: the tests are for then.
  const waits =
    uncommitted({
      checks: looks.flatMap((l) => l.checks),
      report: build.rounds.at(-1)?.report ?? null,
    }) === 'left-alone';
  const seen: { look: Look; tests: CheckOutcome }[] = [];
  for (const [i, at] of places.entries())
    seen.push(
      waits
        ? { look: looks[i], tests: notRunHere(at.repo) }
        : await checkPlace(d, at, build, looks[i], signal),
    );
  // One repository with a change is enough; one that nobody could count says nothing about the others.
  const nothing = seen.every((s) => s.look.commits === 0);
  return seen.flatMap(({ look, tests }, i) => [
    ...look.checks,
    ...(look.commits === null
      ? []
      : [committed(places[i].repo.name, look.commits, nothing && i === 0)]),
    tests,
  ]);
}

/**
 * Whether every repository of the task is still at the commit and as clean as the last check of the build found it, so
 * that what it said, and a review after it, hold for what is there now. It runs no tests.
 */
export async function isAsChecked(
  d: CheckDeps,
  build: Pick<Build, 'taskId' | 'before' | 'rounds'>,
  signal: AbortSignal,
): Promise<boolean> {
  const tested = checkedCommits(build);
  const places = placesOf(d, build.taskId);
  if (places.length !== tested.size) return false;
  for (const at of places) {
    const now = await look(d, at, knownOf(build, at.repo), signal);
    if (
      now.head === null ||
      now.head !== tested.get(at.repo.id) ||
      failedChecks(now).length > 0
    )
      return false;
  }
  return true;
}

/** What there is in every repository of the task, looked at as the check does. */
export async function looksOf(
  d: CheckDeps,
  build: Pick<Build, 'taskId' | 'before' | 'rounds'>,
  signal: AbortSignal,
): Promise<(Place & { now: Look })[]> {
  const all: (Place & { now: Look })[] = [];
  for (const at of placesOf(d, build.taskId))
    all.push({
      ...at,
      now: await look(d, at, knownOf(build, at.repo), signal),
    });
  return all;
}

/** The commit the last check of the build held for, per repository. */
export const checkedCommits = (
  build: Pick<Build, 'rounds'>,
): Map<string | null, string | null> =>
  new Map(
    (build.rounds.at(-1)?.checks ?? []).flatMap((c) =>
      c.test ? [[c.test.repoId, c.test.commit] as const] : [],
    ),
  );

/** What of a repository is not the builder's, as known so far. */
type Known = Omit<Build['before'][number], 'repoId'>;
const NOTHING_KNOWN: Known = { nested: [], marked: [], wrote: [] };

function knownOf(build: Pick<Build, 'before' | 'rounds'>, repo: Repo): Known {
  const before = build.before.find((b) => b.repoId === repo.id);
  return {
    nested: before?.nested ?? [],
    marked: before?.marked ?? [],
    wrote: [
      ...(before?.wrote ?? []),
      ...build.rounds.flatMap((r) =>
        r.checks.flatMap((c) => (c.test?.repoId === repo.id ? c.wrote : [])),
      ),
    ],
  };
}

const notRunHere = (repo: Repo): CheckOutcome =>
  check(repo.name, 'tests', 'skipped', 'The tests were not run here.');

/**
 * The tests of one repository, after `first` look. They hold for one commit, so it is looked at again after them; when
 * that moved, as by a person who works there, they are run once more. Files that differ then are no fault: tests write
 * files. So whether all is committed is said by the look before the run that counts.
 */
async function checkPlace(
  d: CheckDeps,
  at: Place,
  build: Pick<Build, 'baseline' | 'before' | 'rounds'>,
  first: Look,
  signal: AbortSignal,
): Promise<{ look: Look; tests: CheckOutcome }> {
  const { repo, place } = at;
  const root = place.worktreePath;
  const known = knownOf(build, repo);
  const baseline = build.baseline.find((t) => t.repoId === repo.id) ?? null;
  let now = first;
  for (let again = false; ; again = true) {
    if (now.commits === null) return { look: now, tests: notRunHere(repo) };
    const ran = await testOutcome(d, { repo, worktree: root }, signal);
    const test = { ...ran, commit: now.head };
    const after = await look(d, at, known, signal, now.nested);
    const moved = after.head !== now.head || after.branch !== now.branch;
    if (moved) {
      // Somebody worked here meanwhile, so what lies there now is not taken for the tests' own.
      now = await look(d, at, known, signal);
      if (!again) continue;
      return {
        look: now,
        tests: check(
          repo.name,
          'tests',
          'failed',
          'The commit changed while the tests ran, twice. So nobody can say what the tests hold for.',
          { test },
        ),
      };
    }
    const wrote = writtenSince(now, after);
    return { look: now, tests: { ...judgeTests(test, baseline), wrote } };
  }
}

/**
 * What appeared or changed between two looks while only the tests ran, as far as Shellie knows: a person who worked
 * there then is not told apart. A file that was uncommitted before and nobody's yet stays that way, also when the
 * tests wrote over it: it may be one the builder forgot.
 */
function writtenSince(before: Look, after: Look): OwnFile[] {
  const others = new Set(before.dirty.filter((f) => !f.own).map((f) => f.file));
  const files = after.dirty.filter((f) => !others.has(f.file));
  const nested = after.nested
    .filter((n) => !before.nested.includes(n))
    .map((n) => ({ file: `${n}/`, staged: false, content: null }));
  return ownFiles([...files, ...nested]);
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
  files: [],
  moreFiles: 0,
  moreFolders: [],
  wrote: [],
  says,
  test: null,
  ...over,
});

type Place = { place: WorkspaceView; repo: Repo };

type Look = {
  checks: CheckOutcome[];
  /**
   * The branch's own, 0 also when they change nothing; null when this is not the task's branch or the repository
   * cannot be trusted, and nothing more can be said of it.
   */
  commits: number | null;
  /** The commit the worktree is at; null when git was not asked. */
  head: string | null;
  branch: string | null;
  /** The repositories inside it that are no submodules. */
  nested: string[];
  /** Every file that is not committed; `own` when it is known not to be the builder's. */
  dirty: (DirtyFile & { own: boolean })[];
};

type Git = (cwd: string, args: string[]) => Promise<string>;

const gitOf =
  (d: CheckDeps, signal: AbortSignal): Git =>
  (cwd, args) =>
    d.git.run(
      cwd,
      [
        // A look must not stand in the way of a person's own git.
        '--no-optional-locks',
        // Nor start the program that a setting names to watch the files.
        '-c',
        'core.fsmonitor=false',
        ...args,
      ],
      { timeoutMs: GIT_TIMEOUT_MS, signal },
    );

async function look(
  d: CheckDeps,
  { place, repo }: Place,
  known: Known,
  signal: AbortSignal,
  /** For a look after the tests: what was there before them. Repositories that came since are theirs. */
  nestedBefore?: string[],
): Promise<Look> {
  const root = place.worktreePath;
  // Both before any git call here, so that git answers for this repository and not for one the agent made by accident.
  // It is no wall against intent: a builder with a full terminal can also change this repository's own settings, and
  // git runs programs that those name, such as a filter when it compares a file.
  const { nested, submodules } = await repositoriesBelow(root, signal);
  const stop = (says: string): Look => ({
    checks: [check(repo.name, NESTED_GIT, 'failed', says)],
    commits: null,
    head: null,
    branch: null,
    nested,
    dirty: [],
  });
  if (!(await ownGitDir(root, repo.path)))
    return stop(
      `The .git file of the worktree is gone or changed: it no longer belongs to ${repo.name}.`,
    );
  const fresh = nestedBefore
    ? []
    : nested.filter((n) => !isKnownNested(known, n));
  if (fresh.length > 0)
    return stop(
      `There is another git repository inside this one, which does not belong here: ${listed(fresh)}`,
    );

  const git = gitOf(d, signal);
  // No commit at all on the branch it is on is an answer too, not trouble with git.
  const head =
    (
      await orNull(git(root, ['rev-parse', '--verify', '--quiet', 'HEAD']))
    )?.trim() ?? null;
  const branch = (await git(root, ['branch', '--show-current'])).trim();
  const onBranch = head !== null && branch === place.branch;
  const change = onBranch ? await changeOf(d, git, place, repo, signal) : null;
  const links = change ? await strayLinks(git, root, change.links) : [];
  const { clean, dirty } = await cleanCheck(git, repo, root, submodules, known);
  return {
    checks: [
      links.length > 0
        ? check(
            repo.name,
            NESTED_GIT,
            'failed',
            `A link to another repository was committed, which is not a submodule: ${listed(links)}`,
          )
        : check(
            repo.name,
            NESTED_GIT,
            'ok',
            'No repository inside the repository.',
          ),
      onBranch
        ? check(repo.name, 'branch', 'ok', `On ${branch}.`)
        : check(
            repo.name,
            'branch',
            'failed',
            `The worktree is on ${branch ? `the branch ${branch}` : 'no branch'}, not on the task's branch ${place.branch}.`,
          ),
      clean,
    ],
    commits: change && change.commits,
    head,
    branch,
    nested,
    dirty,
  };
}

/** Git's answer, or null when it ends with 1: its way to say no. */
const orNull = (answer: Promise<string>): Promise<string | null> =>
  answer.catch((e: unknown) => {
    if (e instanceof GitError && e.code === 1) return null;
    throw e;
  });

/** What the branch changed, without what came in from its base branch. */
async function changeOf(
  d: CheckDeps,
  git: Git,
  place: WorkspaceView,
  repo: Repo,
  signal: AbortSignal,
): Promise<{ commits: number; links: string[] }> {
  const root = place.worktreePath;
  const base = await d.git.resolveBase(root, place);
  signal.throwIfAborted();
  if (!base)
    throw new Error(`Where the branch of ${repo.name} began cannot be found.`);
  const known =
    place.baseRef !== 'HEAD' && (await d.git.commitExists(root, place.baseRef));
  const fork = known
    ? ((
        await orNull(git(root, ['merge-base', place.baseRef, 'HEAD']))
      )?.trim() ?? null)
    : null;
  // From where the base branch was last merged, unless the branch began later than that.
  const from =
    fork !== null &&
    (await orNull(git(root, ['merge-base', '--is-ancestor', base, fork]))) !==
      null
      ? fork
      : base;
  const diff = await git(root, [
    'diff-tree',
    '-r',
    '-z',
    '--no-renames',
    '--ignore-submodules=none',
    from,
    'HEAD',
  ]);
  // Commits that together change nothing are no work: an empty one, a merge, one with its revert.
  if (diff === '') return { commits: 0, links: [] };
  const count = await git(root, [
    'rev-list',
    '--count',
    'HEAD',
    `^${base}`,
    ...(known ? [`^${place.baseRef}`] : []),
  ]);
  // `:<old mode> <new mode> <old> <new> <status>`, then the path.
  const parts = diff.split('\0');
  const links: string[] = [];
  for (let i = 0; i + 1 < parts.length; i += 2)
    if (/^:(?!160000)\d+ 160000 /.test(parts[i])) links.push(parts[i + 1]);
  return { commits: Number(count.trim()), links };
}

/** Of the links to a commit elsewhere, the ones the repository does not name as its submodules. */
async function strayLinks(
  git: Git,
  root: string,
  links: string[],
): Promise<string[]> {
  if (links.length === 0) return [];
  const file = await git(root, [
    'ls-tree',
    '--name-only',
    'HEAD',
    '.gitmodules',
  ]);
  const names = file.trim()
    ? await orNull(
        git(root, [
          'config',
          '--blob',
          'HEAD:.gitmodules',
          '-z',
          '--get-regexp',
          String.raw`^submodule\..*\.path$`,
        ]),
      )
    : null;
  // `<key>\n<path>` each.
  const real = new Set(
    (names ?? '').split('\0').map((n) => n.slice(n.indexOf('\n') + 1)),
  );
  return links.filter((l) => !real.has(l));
}

async function cleanCheck(
  git: Git,
  repo: Repo,
  root: string,
  submodules: string[],
  known: Known,
): Promise<{ clean: CheckOutcome; dirty: Look['dirty'] }> {
  const dirty: Look['dirty'] = [];
  const files = new Set<string>();
  /** Changed, and hidden from git since before the build: not the builder's doing. */
  const hidden: string[] = [];
  for (const dir of ['', ...submodules]) {
    for (const f of await dirtyFiles(git, root, dir, submodules)) {
      const own = isOwn(known, f);
      dirty.push({ ...f, own });
      if (!own) files.add(f.file);
    }
    const marked = await markedFiles(git, root, dir);
    for (const f of await changedOf(git, root, dir, marked))
      if (known.marked.includes(f)) hidden.push(f);
      else files.add(f);
  }
  const own = dirty.filter((f) => f.own).map((f) => f.file);
  const also = [
    ...(own.length > 0
      ? [
          ` Written by the tests, or there before the build, and left out: ${listed(own)}.`,
        ]
      : []),
    ...(hidden.length > 0
      ? [
          ` Git was told before the build to look past these, and they differ: ${listed(hidden)}.`,
        ]
      : []),
  ].join('');
  const all = [...files];
  const more = all.slice(BUILD_LIMITS.uncommitted);
  const clean =
    all.length === 0
      ? check(repo.name, 'clean', 'ok', `Nothing is uncommitted.${also}`)
      : check(
          repo.name,
          'clean',
          'failed',
          `Not committed: ${listed(all)}. What the builder changed must be committed; what a person changed stays as it is.${also}`,
          {
            files: all.slice(0, BUILD_LIMITS.uncommitted),
            moreFiles: more.length,
            moreFolders: foldersOf(more),
          },
        );
  return { clean, dirty };
}

/** The folders these files are in: as deep as they are, or less deep when that makes too many. */
function foldersOf(files: string[]): string[] {
  const folders = files.map((f) => f.split('/').slice(0, -1));
  for (let depth = Math.max(0, ...folders.map((f) => f.length)); ; depth--) {
    const some = new Set(folders.map((f) => f.slice(0, depth).join('/')));
    if (some.size <= BUILD_LIMITS.uncommitted || depth === 0) return [...some];
  }
}

/**
 * `staged`: tests do not stage, so such a file is never theirs. `content` is null for a file git does not track, else
 * `contentOf` it.
 */
type DirtyFile = { file: string; staged: boolean; content: string | null };

async function dirtyFiles(
  git: Git,
  root: string,
  dir: string,
  submodules: string[],
): Promise<DirtyFile[]> {
  const status = await git(path.join(root, dir), [
    'status',
    '--porcelain=v1',
    '-z',
    // Said here, for a person's settings can hide them. What git ignores is never listed. Every file by itself: a
    // new folder can hold a person's and the builder's.
    '--untracked-files=all',
    // Git does not go into submodules by itself: each real one has its own turn.
    '--ignore-submodules=dirty',
  ]);
  const entries = status.split('\0');
  const files: DirtyFile[] = [];
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (e === '') continue;
    const file = path.posix.join(dir, e.slice(3));
    const tracked = !e.startsWith('??');
    files.push({
      file,
      staged: tracked && !e.startsWith(' '),
      content: tracked ? await contentOf(git, root, file, submodules) : null,
    });
    // A renamed file has its old path as an entry of its own.
    if (/[RC]/.test(e.slice(0, 2))) i += 1;
  }
  return files;
}

/** Numbers and long hexadecimal codes, which a time, a duration or an id makes different on every run. */
const withoutNumbers = (text: string): string =>
  text
    .replace(/\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi, '#')
    .replace(/\b(?=[a-f]*\d)[0-9a-f]{8,}\b/gi, '#')
    .replace(/\d+/g, '#');

/** A larger file is not read: that it changed is all that is known of it. */
const READ_AT_MOST = 20 * 1024 * 1024;

async function contentOf(
  git: Git,
  root: string,
  file: string,
  submodules: string[],
): Promise<string> {
  const at = path.join(root, file);
  // Of a submodule: the commit it is at. What is not committed in it is listed by itself.
  if (submodules.includes(file))
    return `commit ${(await orNull(git(at, ['rev-parse', '--verify', '--quiet', 'HEAD'])))?.trim() ?? 'none'}`;
  const stat = await fsp.lstat(at).catch(() => null);
  if (!stat) return 'gone';
  if (!stat.isFile()) return 'no file';
  if (stat.size > READ_AT_MOST) return 'large';
  const text = withoutNumbers(await fsp.readFile(at, 'latin1'));
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

function ownFiles(files: DirtyFile[]): OwnFile[] {
  const own = new Map<string, OwnFile>();
  for (const { file, staged, content } of files) {
    if (staged) continue;
    const name = content === null ? withoutNumbers(file) : file;
    own.set(name, { file: name, content });
  }
  return [...own.values()].slice(0, BUILD_LIMITS.uncommitted);
}

/**
 * Whether a file that is not committed is known not to be the builder's. One that git does not track is known by its
 * name without numbers, for the builder runs the tests too and they write it again. One that git tracks must also have
 * the same content, without numbers. So an edit of the builder to such a file is seen, but not one that changes only
 * numbers in it, nor any to a file git does not track or one too large to read. And when the tests write other words
 * into a tracked file, as the names of new tests, it counts as the builder's to commit or put back.
 */
function isOwn(known: Known, { file, staged, content }: DirtyFile): boolean {
  if (staged) return false;
  if (content === null && isKnownNested(known, file.replace(/\/$/, '')))
    return true;
  const name = content === null ? withoutNumbers(file) : file;
  return known.wrote.some((w) => w.file === name && w.content === content);
}

const isKnownNested = (known: Known, folder: string): boolean =>
  known.nested.includes(folder) ||
  known.wrote.some((w) => w.file === `${withoutNumbers(folder)}/`);

/** The files git was told to look past, so that `status` does not name them when they change. */
async function markedFiles(
  git: Git,
  root: string,
  dir: string,
): Promise<string[]> {
  const cwd = path.join(root, dir);
  const out = await git(cwd, ['ls-files', '-v', '-z']);
  // `H` is a plain file; `S` is skip-worktree, a small letter assume-unchanged.
  const marked = out
    .split('\0')
    .filter((e) => /^[a-zS] /.test(e))
    .map((e) => e.slice(2));
  if (marked.length === 0) return [];
  // A sparse checkout marks every file it leaves out: those are not there on purpose.
  const sparse =
    (
      await orNull(git(cwd, ['config', '--bool', 'core.sparseCheckout']))
    )?.trim() === 'true';
  const there: string[] = [];
  for (const f of marked)
    if (!sparse || (await fsp.lstat(path.join(cwd, f)).catch(() => null)))
      there.push(path.posix.join(dir, f));
  return there;
}

/** Few enough for a command line on Windows. */
const FILES_AT_ONCE = 50;

/** Of the marked files, the ones that are not as git has them. */
async function changedOf(
  git: Git,
  root: string,
  dir: string,
  marked: string[],
): Promise<string[]> {
  const cwd = path.join(root, dir);
  const changed: string[] = [];
  const same = marked.map((f) => (dir === '' ? f : f.slice(dir.length + 1)));
  for (let i = 0; i < same.length; i += FILES_AT_ONCE) {
    const some: string[] = [];
    for (const f of same.slice(i, i + FILES_AT_ONCE)) {
      const stat = await fsp.lstat(path.join(cwd, f)).catch(() => null);
      if (stat?.isFile()) some.push(f);
      // Gone, or a link or folder in its place. A link that was always one is named too: better once too often.
      else changed.push(path.posix.join(dir, f));
    }
    if (some.length === 0) continue;
    const index = await git(cwd, [
      '--literal-pathspecs',
      'ls-files',
      '-s',
      '-z',
      '--',
      ...some,
    ]);
    // `<mode> <blob> <stage>\t<path>`
    const blobs = new Map(
      index
        .split('\0')
        .filter(Boolean)
        .map((e) => [e.slice(e.indexOf('\t') + 1), e.split(' ')[1]]),
    );
    const now = (await git(cwd, ['hash-object', '--', ...some]))
      .trim()
      .split(/\r?\n/);
    some.forEach((f, n) => {
      if (blobs.get(f) !== now[n]) changed.push(path.posix.join(dir, f));
    });
  }
  return changed;
}

function committed(
  repo: string,
  commits: number,
  /** No repository of the task has a change; said once, at its home. */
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
        'Nothing was committed: no branch of the task has a change of its own.',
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

  if (now.result === 'not-run') {
    // A program that is missing is this computer's trouble, unless the tests got further before the change.
    const ranBefore = before !== null && before.result !== 'not-run';
    return now.exitCode !== null && ranBefore
      ? say(
          'failed',
          `\`${now.command}\` cannot run: a program it needs is not there. Before the change that was not so.`,
        )
      : say(
          'skipped',
          now.exitCode === null
            ? now.output
            : `\`${now.command}\` cannot run on this computer: a program it needs is not there.`,
          { computer: true },
        );
  }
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
  // A repository that came in while the builder worked, and that it changed at once.
  if (!before)
    return say(
      'failed',
      `${what} The tests were not run before the change here, so it cannot be told whether the change did it.`,
    );
  if (before.result !== 'failed' && before.result !== 'timed-out')
    return say('failed', what);

  const broke = moreThan(now.breaks, before.breaks);
  if (broke.length > 0)
    return say(
      'failed',
      `${what} It was red before the change too, but this broke since: ${listed(broke)}`,
      { redBefore: true },
    );
  if (now.failing && before.failing) {
    const more = moreThan(now.failing, before.failing);
    if (more.length > 0)
      return say(
        'failed',
        `${what} Some tests failed before the change too, but these did not, or not as often: ${listed(more)}`,
        { redBefore: true, compared: true },
      );
    if (noWorse(now, before))
      return say(
        'as-before',
        `${what} The same tests failed before the change.`,
        { redBefore: true, compared: true },
      );
  }
  if (!now.failing && !before.failing && noWorse(now, before))
    return say(
      'as-before',
      now.passed === null && now.failed === null
        ? `${what} So it did before the change. Neither run says how many tests there were, so nobody can tell whether any test ran.`
        : `${what} So it did before the change; whether for the same reason cannot be told from the output.`,
      { redBefore: true },
    );
  return say(
    'failed',
    `${what} It was red before the change too, but in another way: ${ending(before)} before, ${ending(now)} now.`,
    {
      redBefore: true,
      compared: now.failing !== null && before.failing !== null,
    },
  );
}

/** Ended the same way, with no more tests red and no fewer green. Counts that only one of the two has do not compare. */
function noWorse(now: TestOutcome, before: TestOutcome): boolean {
  if (now.result !== before.result || now.exitCode !== before.exitCode)
    return false;
  if (now.passed === null || now.failed === null)
    return before.passed === null && before.failed === null;
  return (
    before.passed !== null &&
    before.failed !== null &&
    now.failed <= before.failed &&
    now.passed >= before.passed
  );
}

const ending = (t: TestOutcome): string =>
  [
    ...(t.result === 'timed-out' ? ['stopped at the time limit'] : []),
    ...(t.exitCode === null ? [] : [`exit code ${t.exitCode}`]),
    t.passed === null || t.failed === null
      ? 'without a count'
      : `${t.failed} failed and ${t.passed} passed`,
    ...(t.failing === null ? ['not all failures named'] : []),
  ].join(', ');

/** The names that are in `now` more often than in `before`. */
function moreThan(now: string[], before: string[]): string[] {
  const left = new Map<string, number>();
  for (const n of before) left.set(n, (left.get(n) ?? 0) + 1);
  const more = new Set<string>();
  for (const n of now) {
    const times = left.get(n) ?? 0;
    if (times === 0) more.add(n);
    else left.set(n, times - 1);
  }
  return [...more];
}

/** The names, the first ones when there are many. */
const listed = (names: string[]): string => {
  const more = names.length - BUILD_LIMITS.files;
  return `${names.slice(0, BUILD_LIMITS.files).join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
};

/**
 * The repositories below the worktree's root, as paths with forward slashes: the real submodules, whose git folder is
 * kept in the repository's own, and the ones that do not belong. Links are not followed.
 *
 * `PACKAGE_FOLDERS` are passed over: a repository in there is not the agent's. They are known by name, since asking git
 * what it ignores would be a git call before the look. Passing them over is safe: git is only ever run at the root and
 * in the real submodules found here, and it is told not to go into any other folder that is recorded as a submodule.
 * When such a folder is not ignored, it shows as uncommitted; when a repository in it was committed as a link,
 * `strayLinks` finds it.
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

/**
 * Whether the worktree's `.git` is still the file git made for a worktree of the repository at `repoPath`. Read from the
 * disk. It throws when the repository itself is not there.
 */
async function ownGitDir(root: string, repoPath: string): Promise<boolean> {
  const main = path.join(repoPath, '.git');
  const gitDir = (await gitFileTarget(main)) ?? (await fsp.realpath(main));
  // The clone can be a worktree itself: this file then says where the repository is.
  const shared = await fsp
    .readFile(path.join(gitDir, 'commondir'), 'utf8')
    .catch(() => null);
  const common = shared
    ? await fsp.realpath(path.resolve(gitDir, shared.trim()))
    : gitDir;
  const own = await gitFileTarget(path.join(root, '.git'));
  return (
    own !== null && samePath(path.dirname(own), path.join(common, 'worktrees'))
  );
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
