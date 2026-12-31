import { existsSync, promises as fs } from 'node:fs';
import path from 'node:path';
import type { GitSummary, TaskSummary } from '../../shared/types';
import { pathExists, realWait, removeTree, type Wait } from '../fsRetry';
import {
  isInside,
  nativePath,
  sameFolder,
  samePath,
  worktreeRoot,
} from '../paths';
import {
  isGitAuthFailure,
  remoteHost,
  type GitAuthHint,
} from '../../shared/gitAuth';
import { errorMessage } from '../../shared/errors';
import { GitAnswers, statusStamp } from './gitAnswers';
import type { GitAuth, GitAuthEnv } from './gitAuth';
import { GIT_MISSING, gitCommand } from './gitBinary';
import { GitAbortedError, GitTimeoutError, runGitJob } from './gitRun';
import { gitOperation, perf, type ErrorClass } from '../telemetry/perf';

/** Long enough for an interactive Git Credential Manager sign-in, short enough that Finish never hangs. */
const PUSH_TIMEOUT_MS = 120_000;

/** A fetch no one watches gives up after this long (a hung network or a sign-in prompt). */
const FETCH_TIMEOUT_MS = 120_000;

/** Generous for a large checkout and its hooks (git-lfs on a slow disk), but a hung `worktree add` still fails (#148). */
export const WORKTREE_TIMEOUT_MS = 300_000;

/** Fails ssh instead of waiting on a passphrase or host-key question no one can see. Agent keys still work. */
const BATCH_SSH = 'ssh -o BatchMode=yes';

export { GitAbortedError, GitTimeoutError };

class WorktreeStepTimeout extends Error {}

export class GitError extends Error {
  constructor(
    public readonly args: string[],
    public readonly stderr: string,
    public readonly code: number | null,
    cause?: unknown,
  ) {
    super(
      `git ${args.join(' ')} failed${code === null ? '' : ` (${code})`}: ${stderr.trim()}`,
      { cause },
    );
    this.name = 'GitError';
  }
}

const NO_AUTH: GitAuthEnv = { env: {}, connectionId: null };

/** A fetch or push that could not sign in to its remote. The message is git's own, without the token. */
export class GitAuthError extends Error {
  constructor(
    message: string,
    public readonly stderr: string,
    public readonly hint: GitAuthHint,
    cause?: unknown,
  ) {
    super(message, { cause });
    this.name = 'GitAuthError';
  }
}

/** How Windows reports a folder that a process (a shell, a dev server, an indexer) still holds open. */
export const FOLDER_IN_USE =
  /Permission denied|Directory not empty|being used by another process|EBUSY/i;

/**
 * What says git let go of folder `p`: null when it has surely no `.git` entry, else the git folder its `.git` file
 * names when that is surely gone. Undefined when neither: a checkout, a link, or something that cannot be looked at.
 */
export async function goneGitDir(
  p: string,
): Promise<string | null | undefined> {
  const gone = (e: unknown) => (e as NodeJS.ErrnoException).code === 'ENOENT';
  const dotGit = path.join(p, '.git');
  try {
    if (!(await fs.lstat(p)).isDirectory()) return undefined;
    const st = await fs.lstat(dotGit).catch((e: unknown) => {
      if (gone(e)) return null;
      throw e;
    });
    if (!st) return null;
    if (!st.isFile() || st.size > 4096) return undefined;
    const named = /^gitdir:\s*(.+)$/m.exec(await fs.readFile(dotGit, 'utf8'));
    if (!named) return undefined;
    const gitDir = path.resolve(p, named[1].trim());
    return await fs.lstat(gitDir).then(
      () => undefined,
      (e: unknown) => (gone(e) ? gitDir : undefined),
    );
  } catch {
    return undefined;
  }
}

/**
 * Whether folder `p` is what git left of a worktree it let go of, and so no checkout of anything: it has surely no
 * `.git` entry, or a `.git` file that names a worktree the repository with main checkout `main` surely no longer has
 * (`<main>/.git/worktrees/<name>`, gone while that `.git` folder is there to look in). Git stops deleting at the
 * first entry it cannot delete, which may come before the `.git` file, and drops the registration all the same.
 * A link, a `.git` folder, and anything that cannot be looked at are a no.
 */
export async function gitLetGoOf(p: string, main: string): Promise<boolean> {
  const named = await goneGitDir(p);
  if (named === undefined) return false;
  if (named === null) return true;
  const worktrees = path.dirname(named);
  const gitDir = path.join(main, '.git');
  return (
    path.basename(worktrees) === 'worktrees' &&
    (await fs.lstat(gitDir).then(
      (st) => st.isDirectory(),
      () => false,
    )) &&
    sameFolder(path.dirname(worktrees), gitDir)
  );
}

/**
 * Deletes by hand what is left of a worktree git no longer keeps. A failure keeps the fs code (EPERM, EBUSY): Finish
 * tells a held file from other failures by it. `cause`: git's own failure, when it was asked first.
 */
export async function deleteLeftover(
  worktreePath: string,
  remove: (dir: string) => Promise<void>,
  cause?: unknown,
): Promise<void> {
  try {
    await remove(worktreePath);
  } catch (rm) {
    throw Object.assign(
      new Error(
        `Could not delete ${worktreePath}: ${errorMessage(rm)}. Close what has files open there and try again.`,
        { cause: cause ?? rm },
      ),
      { code: (rm as NodeJS.ErrnoException).code },
    );
  }
}

/**
 * How long a kept `summary` answers at most: a watcher can miss changes (Windows drops them when too many come at once),
 * and a few files `git status` reads are not watched (a global ignore file, a submodule's own commits).
 */
const SUMMARY_KEPT_MS = 30_000;
/** Worktrees a summary is kept for at most. */
const MAX_SUMMARIES = 200;

/** A Done page lists at most this many commits; `commitCount` has the full number. */
const MAX_SUMMARY_COMMITS = 50;
/** The most commits of a reflog that `untouched` looks at: they go on one command line. */
const REFLOG_MAX = 500;
/** Generated files a PR description gains nothing from. */
const LOCK_FILES = [
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'packages.lock.json',
  'Cargo.lock',
  'poetry.lock',
];

/** `name=value` git settings as the `-c` flags that go before the command. */
export const configFlags = (config: string[]): string[] =>
  config.flatMap((c) => ['-c', c]);

/** `origin/main` -> origin and main when `origin` is one of `remotes`; null for anything else. */
export function splitRemoteRef(
  ref: string,
  remotes: string[],
): { remote: string; branch: string } | null {
  const slash = ref.indexOf('/');
  if (slash <= 0 || !remotes.includes(ref.slice(0, slash))) return null;
  return { remote: ref.slice(0, slash), branch: ref.slice(slash + 1) };
}

/** `env` without its `GIT_` variables (any case: Windows names are not case-sensitive). */
const withoutGit = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(env).filter(([k]) => !/^GIT_/i.test(k)));

/** Thin wrapper over the git CLI. Every method takes the directory to run in. */
export class GitClient {
  readonly pushTimeoutMs: number;
  readonly fetchTimeoutMs: number;
  readonly worktreeTimeoutMs: number;
  private readonly auth: GitAuth | undefined;
  /** Answers to questions that rarely change, given again while the files they come from are unchanged. */
  private readonly answers = new GitAnswers();
  /** The last `summary` per worktree and base; `stamp` null: only its names are of use, for the next one's stamp. */
  private readonly summaries = new Map<
    string,
    {
      summary: GitSummary;
      upstream: string | null;
      seen: string | null;
      stamp: string | null;
      at: number;
    }
  >();

  constructor(
    private readonly wait: Wait = realWait,
    opts: {
      pushTimeoutMs?: number;
      /** How long an unattended fetch may take. */
      fetchTimeoutMs?: number;
      worktreeTimeoutMs?: number;
      auth?: GitAuth;
    } = {},
  ) {
    this.pushTimeoutMs = opts.pushTimeoutMs ?? PUSH_TIMEOUT_MS;
    this.fetchTimeoutMs = opts.fetchTimeoutMs ?? FETCH_TIMEOUT_MS;
    this.worktreeTimeoutMs = opts.worktreeTimeoutMs ?? WORKTREE_TIMEOUT_MS;
    this.auth = opts.auth;
  }

  /** The environment a network command against `remote` runs with (an Azure Repos token), and where it goes. */
  private async remoteAuth(
    cwd: string,
    remote: string,
  ): Promise<{ auth: GitAuthEnv; host: string | null }> {
    const url = await this.remoteUrl(cwd, remote);
    if (!url) return { auth: NO_AUTH, host: null };
    const host = remoteHost(url);
    if (!this.auth) return { auth: NO_AUTH, host };
    try {
      return { auth: await this.auth({ cwd, remote, url }), host };
    } catch {
      return { auth: NO_AUTH, host };
    }
  }

  /** A GitError that says git could not sign in becomes a GitAuthError with the same message; others pass. */
  private signInError(
    e: unknown,
    cwd: string,
    remote: string,
    ctx: { auth: GitAuthEnv; host: string | null },
    message: (e: GitError) => string,
  ): unknown {
    if (!(e instanceof GitError) || !isGitAuthFailure(e.stderr)) return e;
    return new GitAuthError(
      message(e),
      e.stderr,
      {
        host: ctx.host ?? remote,
        connectionId: ctx.auth.connectionId,
        path: cwd,
      },
      e,
    );
  }

  async run(
    cwd: string,
    args: string[],
    opts: {
      timeoutMs?: number;
      env?: Record<string, string>;
      /** false: the caller records `git.ms` itself, once for all its attempts. */
      timed?: boolean;
      /** Failures that are an answer for this call (`git.ms` counts them as `expected`, not `failed`); it still throws. */
      expected?: readonly ErrorClass[];
      /** What git writes to stderr while it runs (its progress lines); only with `timeoutMs`. */
      onStderr?: (text: string) => void;
      /**
       * Only with `timeoutMs`: git runs in a process group of its own, and the time limit kills the group, so the
       * helpers it started (index-pack reading a file) go too. Windows kills the whole tree anyway. Its output has no
       * size limit, unlike other calls: use it for commands that say little.
       */
      ownGroup?: boolean;
      /** The app's own `GIT_` variables (GIT_DIR, GIT_INDEX_FILE…) are not passed on; `env` still is. */
      withoutGitEnv?: boolean;
      /** Only with `timeoutMs`: an abort kills git as the time limit does, and the call rejects (`GitAbortedError`). */
      signal?: AbortSignal;
      /** Only without `timeoutMs`: what git reads on stdin. */
      input?: string;
      /** Only without `timeoutMs`: `latin1` gives the output and takes `input` byte for byte, up to 32 MB. */
      encoding?: 'latin1';
      /** Only with `timeoutMs` and without `ownGroup`: cuts the output at this many bytes and ends git there. */
      outputMax?: number;
    } = {},
  ): Promise<string> {
    const ask = () =>
      opts.timed === false
        ? this.runGit(cwd, args, opts)
        : perf.time(
            'git.ms',
            gitOperation(args),
            () => this.runGit(cwd, args, opts),
            opts.expected,
          );
    // A call with its own environment, input or output form is its own question.
    if (
      opts.env ||
      opts.input !== undefined ||
      opts.encoding ||
      opts.onStderr ||
      opts.outputMax !== undefined
    )
      return ask();
    const alone = opts.timeoutMs !== undefined || opts.signal !== undefined;
    return this.answers.get(cwd, args, ask, alone);
  }

  private async runGit(
    cwd: string,
    args: string[],
    opts: {
      timeoutMs?: number;
      env?: Record<string, string>;
      onStderr?: (text: string) => void;
      ownGroup?: boolean;
      withoutGitEnv?: boolean;
      signal?: AbortSignal;
      input?: string;
      encoding?: 'latin1';
      outputMax?: number;
    },
  ): Promise<string> {
    try {
      return await runGitJob(
        {
          command: gitCommand(),
          args,
          cwd,
          env: {
            ...(opts.withoutGitEnv ? withoutGit(process.env) : process.env),
            ...opts.env,
            GIT_TERMINAL_PROMPT: '0',
          },
          timeoutMs: opts.timeoutMs,
          ownGroup: opts.ownGroup,
          input: opts.input,
          encoding: opts.encoding,
          outputMax: opts.outputMax,
        },
        { onStderr: opts.onStderr, signal: opts.signal },
      );
    } catch (e) {
      if (e instanceof GitTimeoutError || e instanceof GitAbortedError) throw e;
      const err = e as {
        stderr?: string;
        code?: number | string;
        message: string;
      };
      // Node says ENOENT both when git is missing and when the folder it runs in is.
      if (err.code === 'ENOENT')
        throw new GitError(
          args,
          existsSync(cwd) ? GIT_MISSING : `The folder ${cwd} does not exist.`,
          null,
          e,
        );
      const code = typeof err.code === 'number' ? err.code : null;
      const stderr = (err.stderr ?? '').trim() || err.message;
      throw new GitError(args, stderr, code, e);
    }
  }

  async toplevel(dir: string): Promise<string | null> {
    try {
      // Asked of any folder a session log or a person names: "in no repository" is an answer.
      const out = (
        await this.run(dir, ['rev-parse', '--show-toplevel'], {
          expected: ['not-a-repo'],
        })
      ).trim();
      return out ? nativePath(out) : null;
    } catch {
      return null;
    }
  }

  /** The shared .git directory, also from inside a linked worktree. */
  async commonDir(
    cwd: string,
    opts: { timeoutMs?: number } = {},
  ): Promise<string> {
    const out = (
      await this.run(cwd, ['rev-parse', '--git-common-dir'], opts)
    ).trim();
    return nativePath(path.resolve(cwd, out));
  }

  async branchExists(cwd: string, branch: string): Promise<boolean> {
    try {
      await this.run(cwd, [
        'rev-parse',
        '--verify',
        '--quiet',
        `refs/heads/${branch}`,
      ]);
      return true;
    } catch {
      return false;
    }
  }

  /** Whether a ref (e.g. refs/remotes/origin/x) or commit sha resolves to a commit. */
  async commitExists(cwd: string, ref: string): Promise<boolean> {
    try {
      await this.run(cwd, [
        'rev-parse',
        '--verify',
        '--quiet',
        `${ref}^{commit}`,
      ]);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Commits on `branch` since `base`, and the ones of those no remote has, which deleting the branch loses
   * (#124). A missing branch has none; with no base every commit no remote has counts for both.
   */
  async branchCommits(
    cwd: string,
    branch: string,
    base: string | null,
  ): Promise<{ commits: number; unpushed: number }> {
    if (!(await this.branchExists(cwd, branch)))
      return { commits: 0, unpushed: 0 };
    const ref = `refs/heads/${branch}`;
    const count = async (args: string[]) =>
      Number((await this.run(cwd, ['rev-list', '--count', ...args])).trim()) ||
      0;
    const unpushed = await count([
      ref,
      '--not',
      '--remotes',
      ...(base ? [base] : []),
    ]);
    const commits = base ? await count([`${base}..${ref}`]) : unpushed;
    return { commits, unpushed };
  }

  /**
   * Whether nothing at all was made in the worktree since the task's branch left `baseSha`: no commit, no changed or new
   * file, also none git was told to look past, no stash, and it is still on that branch. What git ignores does not
   * count, as every setup leaves such files. It throws whenever git cannot say: that is never a yes.
   */
  async untouched(
    worktree: string,
    o: { branch: string; baseSha: string },
  ): Promise<boolean> {
    const ref = `refs/heads/${o.branch}`;
    const zero = async (args: string[]) => {
      const said = (await this.run(worktree, args)).trim();
      if (!/^\d+$/.test(said)) throw new Error('git did not count the commits');
      return Number(said) === 0;
    };
    const base = `${o.baseSha}^{commit}`;
    await this.run(worktree, ['rev-parse', '--verify', '--quiet', base]);
    const on = await this.run(worktree, ['branch', '--show-current']);
    if (on.trim() !== o.branch) return false;
    if (!(await zero(['rev-list', '--count', ref, '--not', o.baseSha])))
      return false;
    const stashes = await this.run(worktree, ['stash', 'list', '--format=%gs']);
    const isOfBranch = (line: string) =>
      ['WIP on', 'On'].some((w) => line.startsWith(`${w} ${o.branch}:`));
    if (stashes.split('\n').some(isOfBranch)) return false;
    // Commits that were reset away or made on no branch: only this folder's reflog still leads to them. Without one it
    // is not known.
    await this.run(worktree, ['reflog', 'exists', 'HEAD']);
    const been = await this.run(worktree, ['rev-list', '-g', 'HEAD']);
    const heads = [...new Set(been.split('\n').filter(Boolean))];
    if (heads.length === 0 || heads.length > REFLOG_MAX) return false;
    const elsewhere = ['--not', o.baseSha, '--branches', '--remotes'];
    if (!(await zero(['rev-list', '--count', ...heads, ...elsewhere])))
      return false;
    // Sparse checkouts have such files too, and then the task stays.
    const marked = await this.run(worktree, ['ls-files', '-v']);
    if (marked.split('\n').some((l) => l !== '' && !l.startsWith('H ')))
      return false;
    // Last, so that it is the latest word. The person's settings must not hide a new file.
    const files = await this.run(worktree, [
      '--no-optional-locks',
      'status',
      '--porcelain=v1',
      '--untracked-files=all',
      '--ignore-submodules=none',
    ]);
    return files.trim() === '';
  }

  /** Whether there is a branch of that name. It throws when git cannot say (`branchExists` says no then). */
  async hasBranch(cwd: string, branch: string): Promise<boolean> {
    const ref = `refs/heads/${branch}`;
    const refs = await this.run(cwd, [
      'for-each-ref',
      '--format=%(refname)',
      ref,
    ]);
    return refs.split('\n').includes(ref);
  }

  async validBranchName(cwd: string, branch: string): Promise<boolean> {
    if (branch.length === 0 || branch.startsWith('-')) return false;
    try {
      await this.run(cwd, ['check-ref-format', `refs/heads/${branch}`]);
      return true;
    } catch {
      return false;
    }
  }

  async remotes(cwd: string): Promise<string[]> {
    return (await this.run(cwd, ['remote']))
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
  }

  /**
   * `origin/main` fetches `main` from `origin`. A ref without a known remote prefix is left alone. Returns whether it
   * fetched. `unattended` (a fetch no one watches): ssh runs in batch mode, as for a push, and a fetch that hangs
   * gives up after `fetchTimeoutMs`.
   */
  async fetch(
    cwd: string,
    baseRef: string,
    opts: { unattended?: boolean } = {},
  ): Promise<boolean> {
    if (baseRef.indexOf('/') <= 0) return false;
    const split = splitRemoteRef(baseRef, await this.remotes(cwd));
    if (!split) return false;
    const ctx = await this.remoteAuth(cwd, split.remote);
    const unattended = opts.unattended === true;
    const timeoutMs = unattended ? this.fetchTimeoutMs : undefined;
    const env: Record<string, string> = {
      ...(unattended && !(await this.hasOwnSshCommand(cwd))
        ? { GIT_SSH_COMMAND: BATCH_SSH }
        : {}),
      ...ctx.auth.env,
    };
    try {
      await this.run(cwd, ['fetch', '--quiet', split.remote, split.branch], {
        env,
        timeoutMs,
      });
    } catch (e) {
      if (e instanceof GitTimeoutError)
        throw new Error(
          `git fetch timed out after ${(timeoutMs ?? 0) / 1000} s (a credential prompt may be waiting)`,
        );
      if (e instanceof GitError && /couldn't find remote ref/i.test(e.stderr)) {
        const fallback = await this.defaultBaseRef(cwd);
        const real = fallback.startsWith(`${split.remote}/`)
          ? fallback.slice(split.remote.length + 1)
          : null;
        const friendly = new GitError(e.args, e.stderr, e.code, e);
        friendly.message =
          `${split.remote} has no branch '${split.branch}'.` +
          (real && real !== split.branch
            ? ` This repo's default branch is '${real}'; set \`base: ${real}\` in .shellie.yml.`
            : ' Set `base:` in .shellie.yml to a branch that exists there.');
        throw friendly;
      }
      throw this.signInError(e, cwd, split.remote, ctx, (g) => g.message);
    }
    return true;
  }

  /** `git worktree list --porcelain`: every worktree (the main checkout first) with its branch, null when detached. */
  async worktreeList(
    cwd: string,
  ): Promise<{ path: string; branch: string | null }[]> {
    const out = await this.run(cwd, ['worktree', 'list', '--porcelain']);
    const list: { path: string; branch: string | null }[] = [];
    for (const block of out.split(/\r?\n\r?\n/)) {
      let wt: string | null = null;
      let branch: string | null = null;
      for (const line of block.split(/\r?\n/)) {
        if (line.startsWith('worktree ')) wt = line.slice('worktree '.length);
        else if (line.startsWith('branch '))
          branch = line.slice('branch '.length).replace(/^refs\/heads\//, '');
      }
      if (wt) list.push({ path: nativePath(wt), branch });
    }
    return list;
  }

  async mergeBase(cwd: string, a: string, b: string): Promise<string | null> {
    try {
      return (await this.run(cwd, ['merge-base', a, b])).trim() || null;
    } catch {
      return null;
    }
  }

  /** The ref a task branches from: origin's HEAD branch, else origin/main or origin/master, else local main or master, else HEAD. */
  async defaultBaseRef(cwd: string): Promise<string> {
    try {
      const head = (
        await this.run(cwd, [
          'symbolic-ref',
          '--short',
          'refs/remotes/origin/HEAD',
        ])
      ).trim();
      if (head && (await this.commitExists(cwd, `refs/remotes/${head}`)))
        return head;
    } catch {
      // no origin/HEAD
    }
    for (const ref of ['origin/main', 'origin/master'])
      if (await this.commitExists(cwd, `refs/remotes/${ref}`)) return ref;
    for (const b of ['main', 'master'])
      if (await this.branchExists(cwd, b)) return b;
    return 'HEAD';
  }

  /** The checked-out branch, or null when detached. */
  async currentBranch(cwd: string): Promise<string | null> {
    try {
      return await this.showCurrent(cwd);
    } catch {
      return null;
    }
  }

  /** `branch --show-current`: null when detached or when the folder is gone; other failures throw. */
  private async showCurrent(cwd: string): Promise<string | null> {
    const args = ['branch', '--show-current'];
    return perf.time('git.ms', gitOperation(args), async () => {
      try {
        return (await this.run(cwd, args, { timed: false })).trim() || null;
      } catch (e) {
        // A worktree that is gone has no branch; that answer is not a failure of git.
        if (!(await pathExists(cwd))) return null;
        throw e;
      }
    });
  }

  /** Runs a worktree step with `worktreeTimeoutMs`; a hang fails with `<step> timed out after <s> s`. */
  private async runWorktreeStep(
    cwd: string,
    args: string[],
    step: string,
  ): Promise<string> {
    try {
      return await this.run(cwd, args, { timeoutMs: this.worktreeTimeoutMs });
    } catch (e) {
      if (e instanceof GitTimeoutError)
        throw new WorktreeStepTimeout(
          `${step} timed out after ${this.worktreeTimeoutMs / 1000} s`,
        );
      throw e;
    }
  }

  async worktreeAdd(
    cwd: string,
    o: {
      branch: string;
      path: string;
      baseRef: string;
      /** Extra `name=value` settings for this call only (a dream turns the repo's hooks off). */
      config?: string[];
    },
  ): Promise<string> {
    try {
      await this.runWorktreeStep(
        cwd,
        [
          ...configFlags(o.config ?? []),
          '-c',
          'core.longpaths=true',
          'worktree',
          'add',
          // Without this, a branch made from origin/main tracks origin/main and looks "not pushed" forever.
          '--no-track',
          '-b',
          o.branch,
          o.path,
          o.baseRef,
        ],
        'git worktree add',
      );
    } catch (e) {
      if (e instanceof WorktreeStepTimeout)
        await this.discardPartial(cwd, o, true);
      throw e;
    }
    return (
      await this.runWorktreeStep(
        o.path,
        [...configFlags(o.config ?? []), 'rev-parse', 'HEAD'],
        'git rev-parse',
      )
    ).trim();
  }

  /** A worktree for a branch that already exists (reopening a finished task). */
  async worktreeAddExisting(
    cwd: string,
    o: { branch: string; path: string },
  ): Promise<void> {
    try {
      await this.runWorktreeStep(
        cwd,
        ['-c', 'core.longpaths=true', 'worktree', 'add', o.path, o.branch],
        'git worktree add',
      );
    } catch (e) {
      if (e instanceof WorktreeStepTimeout)
        await this.discardPartial(cwd, o, false);
      throw e;
    }
  }

  /**
   * A killed `git worktree add` leaves its folder and (for `-b`) its new branch behind, and a retry would
   * reuse that half-made checkout. Best effort: the timeout error is what the caller needs to see.
   */
  private async discardPartial(
    cwd: string,
    o: { branch: string; path: string },
    createdBranch: boolean,
  ): Promise<void> {
    await this.worktreeRemove(cwd, o.path, true).catch(() => undefined);
    await removeTree(o.path, this.wait).catch(() => undefined);
    await this.worktreePrune(cwd).catch(() => undefined);
    if (createdBranch)
      await this.deleteBranch(cwd, o.branch).catch(() => undefined);
  }

  async worktreeRemove(
    cwd: string,
    worktreePath: string,
    force: boolean,
  ): Promise<void> {
    const args = [
      '-c',
      'core.longpaths=true',
      'worktree',
      'remove',
      ...(force ? ['--force'] : []),
      worktreePath,
    ];
    // Git is asked once, and not at all about a folder it already let go of. When it cannot delete a folder (on
    // Windows a process holds a file there; a name Windows will not delete, #87) it has dropped the worktree's
    // registration all the same, so another try could only say "is not a working tree" (#498). What is left is
    // deleting the folder, and removeTree waits for short locks itself.
    let failed: unknown;
    if (
      !force ||
      (await goneGitDir(worktreePath)) === undefined ||
      (await this.ownLeftover(cwd, worktreePath)) !== 'let-go'
    ) {
      try {
        await perf.time('git.ms', gitOperation(args), () =>
          this.run(cwd, args, { timed: false }),
        );
        return;
      } catch (e) {
        if (!force || !(await this.ownLeftover(cwd, worktreePath))) throw e;
        failed = e;
      }
    }
    await deleteLeftover(
      worktreePath,
      (dir) => removeTree(dir, this.wait),
      failed,
    );
    await this.worktreePrune(cwd);
  }

  /**
   * Whether `p` may be deleted by hand, null when not. `listed`: one of the repo's linked worktrees (never its main
   * checkout). `let-go`: git let go of it and can only fail at removing it: a listed one that lost its `.git` file,
   * or what a failed removal left in the repo's `<repo>.worktrees` folder, no longer a working tree of anything.
   */
  private async ownLeftover(
    cwd: string,
    p: string,
  ): Promise<'listed' | 'let-go' | null> {
    const list = await this.worktreeList(cwd).catch(() => null);
    if (!list?.length) return null;
    // Never one that holds another checkout of the repo (the first entry is the main checkout).
    if (list.some((w) => !samePath(w.path, p) && isInside(p, w.path)))
      return null;
    const letGo = () => gitLetGoOf(p, list[0].path);
    if (list.slice(1).some((w) => samePath(w.path, p)))
      return (await letGo()) ? 'let-go' : 'listed';
    const root = worktreeRoot(list[0].path);
    return isInside(root, p) && !samePath(root, p) && (await letGo())
      ? 'let-go'
      : null;
  }

  async worktreePrune(cwd: string): Promise<void> {
    await this.run(cwd, ['-c', 'core.longpaths=true', 'worktree', 'prune']);
  }

  /** Deletes a local branch; one that is already gone is done, without asking git to fail at it. */
  async deleteBranch(cwd: string, branch: string): Promise<void> {
    if (!(await this.branchExists(cwd, branch))) return;
    await this.run(cwd, ['branch', '-D', branch]);
  }

  /** The URL of a remote, or null when there is no such remote. A git past `timeoutMs` throws (`GitTimeoutError`). */
  async remoteUrl(
    cwd: string,
    remote: string,
    opts: { timeoutMs?: number } = {},
  ): Promise<string | null> {
    try {
      return (
        (await this.run(cwd, ['remote', 'get-url', remote], opts)).trim() ||
        null
      );
    } catch (e) {
      if (e instanceof GitTimeoutError) throw e;
      return null;
    }
  }

  /**
   * Pushes a branch and sets its upstream. Never forces; a failure throws git's own stderr. Runs without a
   * console, so ssh runs in batch mode (unless the user set their own ssh command) and the push gives up
   * after `pushTimeoutMs`. Git Credential Manager stays on: users sign in through it.
   *
   * `forceWithLease` replaces the remote branch when it is still where this clone last saw it: only for a branch
   * Shellie made and owns (a dream's), rebuilt after an earlier push.
   */
  async push(
    cwd: string,
    remote: string,
    branch: string,
    opts: {
      forceWithLease?: boolean;
      /** A push someone watches (a brain's first upload) may take longer than `pushTimeoutMs`. */
      timeoutMs?: number;
      /** Git's progress lines (`Writing objects:  42% …`) as they come. */
      onProgress?: (text: string) => void;
    } = {},
  ): Promise<void> {
    const timeoutMs = opts.timeoutMs ?? this.pushTimeoutMs;
    const ctx = await this.remoteAuth(cwd, remote);
    const env: Record<string, string> = {
      ...((await this.hasOwnSshCommand(cwd))
        ? {}
        : { GIT_SSH_COMMAND: BATCH_SSH }),
      ...ctx.auth.env,
    };
    try {
      const force = opts.forceWithLease ? ['--force-with-lease'] : [];
      const progress = opts.onProgress ? ['--progress'] : [];
      await this.run(
        cwd,
        ['push', '-u', ...progress, ...force, remote, branch],
        {
          timeoutMs,
          env,
          onStderr: opts.onProgress,
        },
      );
    } catch (e) {
      if (e instanceof GitTimeoutError)
        throw new Error(
          `git push timed out after ${timeoutMs / 1000} s (a credential prompt may be waiting)`,
        );
      const signIn = this.signInError(e, cwd, remote, ctx, (g) =>
        g.stderr.trim(),
      );
      if (signIn instanceof GitAuthError) throw signIn;
      throw e instanceof GitError ? new Error(e.stderr.trim()) : e;
    }
  }

  /**
   * Whether `remote` has the branch now (`git ls-remote`), or null when git could not ask (offline, no
   * sign-in, timeout). Runs without a console like `push`, and gives up after `fetchTimeoutMs`.
   */
  async remoteBranchExists(
    cwd: string,
    remote: string,
    branch: string,
  ): Promise<boolean | null> {
    try {
      const ctx = await this.remoteAuth(cwd, remote);
      const env: Record<string, string> = {
        ...((await this.hasOwnSshCommand(cwd))
          ? {}
          : { GIT_SSH_COMMAND: BATCH_SSH }),
        ...ctx.auth.env,
      };
      const out = await this.run(
        cwd,
        ['ls-remote', '--heads', remote, `refs/heads/${branch}`],
        { timeoutMs: this.fetchTimeoutMs, env },
      );
      return out.trim() !== '';
    } catch {
      return null;
    }
  }

  private async hasOwnSshCommand(cwd: string): Promise<boolean> {
    if (process.env.GIT_SSH_COMMAND || process.env.GIT_SSH) return true;
    const configured = await this.run(cwd, [
      'config',
      '--get',
      'core.sshCommand',
    ]).catch(() => '');
    return configured.trim() !== '';
  }

  /**
   * The worktree's branch, how far it is ahead and behind, and its changed files. `seen`: where the watchers of its
   * files and its git folder stand (null: not watched). While that and the refs are as they were for the last summary,
   * that one is given again, without git.
   */
  async summary(
    worktree: string,
    baseRef: string,
    seen: string | null = null,
  ): Promise<GitSummary> {
    const key = `${worktree}\0${baseRef}`;
    const last = this.summaries.get(key);
    const stamp =
      seen !== null && last
        ? await statusStamp(worktree, {
            branch: last.summary.branch,
            baseRef,
            upstream: last.upstream,
          })
        : null;
    if (
      last &&
      stamp !== null &&
      last.stamp === stamp &&
      last.seen === seen &&
      Date.now() - last.at < SUMMARY_KEPT_MS
    )
      return last.summary;
    const at = Date.now();
    const { upstream, ...summary } = await this.readSummary(worktree, baseRef);
    if (seen === null) return summary;
    // The stamp was taken before git ran, for the names of the last summary: it says nothing about other names.
    const same =
      last?.summary.branch === summary.branch && last.upstream === upstream;
    if (!last && this.summaries.size >= MAX_SUMMARIES) this.summaries.clear();
    this.summaries.set(key, {
      summary,
      upstream,
      seen,
      stamp: same ? stamp : null,
      at,
    });
    return summary;
  }

  private async readSummary(
    worktree: string,
    baseRef: string,
  ): Promise<GitSummary & { upstream: string | null }> {
    const out = await this.run(worktree, [
      '--no-optional-locks',
      'status',
      '--porcelain=v1',
      '--branch',
    ]);
    const lines = out.split('\n');
    const head = lines.shift() ?? '';
    const m = /^## (\S+?)(?:\.\.\.(\S+))?(?: \[([^\]]+)\])?$/.exec(head);
    let branch = m?.[1] ?? '';
    if (!m || branch === 'HEAD')
      branch = (await this.showCurrent(worktree)) ?? 'HEAD';
    const upstream = m?.[2];
    const track = m?.[3] ?? '';
    const num = (re: RegExp) => Number(re.exec(track)?.[1] ?? 0);
    let ahead = 0;
    let behind = 0;
    if (upstream) {
      ahead = num(/ahead (\d+)/);
      behind = num(/behind (\d+)/);
    } else {
      try {
        ahead =
          Number(
            (
              await this.run(worktree, [
                'rev-list',
                '--count',
                `${baseRef}..HEAD`,
              ])
            ).trim(),
          ) || 0;
      } catch {
        ahead = 0;
      }
    }
    const files = lines
      .filter((l) => l.length > 3)
      .map((l) => ({
        status: (l.slice(0, 2).trim()[0] ?? '?') as string,
        path: l.slice(3),
      }));
    return {
      branch,
      ahead,
      behind,
      files,
      upstream: upstream ?? null,
    };
  }

  /**
   * Where the task's branch left its base: the recorded `baseSha` when it is still a commit, else the merge
   * base with `baseRef` (tasks from before Shellie recorded it), else null.
   */
  async resolveBase(
    worktree: string,
    o: { baseRef: string; baseSha: string | null },
  ): Promise<string | null> {
    if (o.baseSha) {
      try {
        const sha = (
          await this.run(worktree, [
            'rev-parse',
            '--verify',
            '--quiet',
            `${o.baseSha}^{commit}`,
          ])
        ).trim();
        if (sha) return sha;
      } catch {
        /* fall through to the merge base */
      }
    }
    return this.mergeBase(worktree, o.baseRef, 'HEAD');
  }

  /**
   * The branch's own work since `base`: `revs` for log and rev-list, `diff` for a diff. Commits that came in by
   * merging `baseRef` into the branch are left out (#338), unless the branch is already merged into `baseRef`,
   * where that would leave nothing.
   */
  private async ownRange(
    worktree: string,
    base: string,
    baseRef: string,
  ): Promise<{ revs: string[]; diff: string }> {
    const own = { revs: [`${base}..HEAD`], diff: `${base}..HEAD` };
    const isAncestor = (a: string, b: string) =>
      this.run(worktree, ['merge-base', '--is-ancestor', a, b]).then(
        () => true,
        () => false,
      );
    if (await isAncestor('HEAD', baseRef)) return own;
    const fork = await this.mergeBase(worktree, baseRef, 'HEAD');
    if (!fork) return own;
    return {
      revs: [`${base}..HEAD`, `^${fork}`],
      diff: (await isAncestor(base, fork)) ? `${fork}..HEAD` : own.diff,
    };
  }

  /**
   * What the branch did since its base, as text for a PR description (#111): its log with commit bodies (the newest
   * 50), the diff stat and the diff, without lock files. Null when the base cannot be found.
   */
  async branchChanges(
    worktree: string,
    o: { baseRef: string; baseSha: string | null },
  ): Promise<{ log: string; stat: string; diff: string } | null> {
    const base = await this.resolveBase(worktree, o).catch(() => null);
    if (!base) return null;
    const range = await this.ownRange(worktree, base, o.baseRef);
    const [log, stat, diff] = await Promise.all([
      this.run(worktree, [
        'log',
        `--max-count=${MAX_SUMMARY_COMMITS}`,
        '--format=- %h %s%n%w(0,2,2)%b',
        ...range.revs,
      ]),
      this.run(worktree, ['diff', '--no-color', '--stat=120', range.diff]),
      this.run(worktree, [
        'diff',
        '--no-color',
        '--no-ext-diff',
        '-U2',
        range.diff,
        '--',
        '.',
        ...LOCK_FILES.map((f) => `:(exclude,glob)**/${f}`),
      ]),
    ]);
    return { log: log.replace(/\n{2,}/g, '\n').trim(), stat, diff };
  }

  /**
   * Puts each worktree-relative path back as it is at `ref`, in the index and the working tree; a path
   * `ref` does not have is removed from both (an untracked file is just deleted). Paths are taken
   * literally and must stay inside the worktree, also after following symlinked folders; a symlink
   * itself is removed, never what it points to.
   */
  async discardPaths(
    worktree: string,
    ref: string,
    paths: string[],
    /** Extra `name=value` settings for every git call (a dream turns the repo's hooks off). */
    config: string[] = [],
  ): Promise<void> {
    const c = configFlags(config);
    const root = await fs.realpath(worktree);
    const targets = await Promise.all(
      paths.map(async (rel) => ({ rel, abs: await containedPath(root, rel) })),
    );
    for (const { rel, abs } of targets) {
      const inRef = await this.run(worktree, [
        ...c,
        'cat-file',
        '-e',
        `${ref}:${rel}`,
      ])
        .then(() => true)
        .catch(() => false);
      if (inRef) {
        await this.run(worktree, [
          ...c,
          '--literal-pathspecs',
          'restore',
          `--source=${ref}`,
          '--staged',
          '--worktree',
          '--',
          rel,
        ]);
        continue;
      }
      const st = await fs.lstat(abs).catch(() => null);
      if (st?.isDirectory()) throw new Error(`${rel} is a folder`);
      await this.run(worktree, [
        ...c,
        '--literal-pathspecs',
        'rm',
        '-f',
        '-q',
        '--ignore-unmatch',
        '--',
        rel,
      ]);
      await fs.rm(abs, { force: true });
    }
  }

  /** The worktree's own git dir (`.git/worktrees/<name>` for a linked worktree), absolute. */
  async gitDir(worktree: string): Promise<string> {
    // A worktree folder that is gone or no longer a worktree is an answer (issue #712); it still throws.
    const out = await this.run(worktree, ['rev-parse', '--absolute-git-dir'], {
      expected: ['not-a-repo', 'no-folder'],
    });
    return nativePath(out.trim());
  }

  /**
   * What the task's branch did since it left its base: its commits (the newest 50, oldest first), the diff
   * stat, and whether it is pushed. The range starts at the recorded `baseSha`, else at the merge base with
   * `baseRef` (tasks from before Shellie recorded it). Commits that came in by merging `baseRef` into the branch
   * are left out. With neither, commits and changes are left unknown.
   */
  async finishSummary(
    worktree: string,
    o: { baseRef: string; baseSha: string | null; branch: string },
  ): Promise<TaskSummary> {
    const { baseRef, branch } = o;
    const [range, { upstream, pushed }] = await Promise.all([
      this.resolveBase(worktree, o).then((base) =>
        base ? this.ownRange(worktree, base, baseRef) : null,
      ),
      this.pushState(worktree, baseRef, branch),
    ]);
    let commits: TaskSummary['commits'] = [];
    let commitCount = 0;
    let filesChanged = 0;
    let insertions = 0;
    let deletions = 0;
    if (range) {
      const [count, log, stat] = await Promise.all([
        this.run(worktree, ['rev-list', '--count', ...range.revs]),
        this.run(worktree, [
          'log',
          `--max-count=${MAX_SUMMARY_COMMITS}`,
          '--format=%h%x09%s',
          ...range.revs,
        ]),
        this.run(worktree, ['diff', '--shortstat', range.diff]),
      ]);
      commitCount = Number(count.trim()) || 0;
      commits = log
        .split('\n')
        .filter(Boolean)
        .reverse()
        .map((l) => {
          const tab = l.indexOf('\t');
          return tab < 0
            ? { sha: l, subject: '' }
            : { sha: l.slice(0, tab), subject: l.slice(tab + 1) };
        });
      const num = (re: RegExp) => Number(re.exec(stat)?.[1] ?? 0);
      filesChanged = num(/(\d+) files? changed/);
      insertions = num(/(\d+) insertions?\(\+\)/);
      deletions = num(/(\d+) deletions?\(-\)/);
    }
    return {
      commits,
      commitCount,
      filesChanged,
      insertions,
      deletions,
      pushed,
      upstream,
      baseKnown: range !== null,
    };
  }

  /**
   * Whether `branch` is on its remote: `<remote>/<branch>` exists and contains HEAD. The remote is the base's
   * remote, else `origin`. The configured upstream is ignored, since `git push origin <branch>` does not set it.
   */
  private async pushState(
    worktree: string,
    baseRef: string,
    branch: string,
  ): Promise<{ upstream: string | null; pushed: boolean }> {
    let remotes: string[];
    try {
      remotes = await this.remotes(worktree);
    } catch {
      return { upstream: null, pushed: false };
    }
    const remote =
      splitRemoteRef(baseRef, remotes)?.remote ??
      (remotes.includes('origin') ? 'origin' : null);
    if (
      !remote ||
      !(await this.commitExists(worktree, `refs/remotes/${remote}/${branch}`))
    )
      return { upstream: null, pushed: false };
    const upstream = `${remote}/${branch}`;
    try {
      await this.run(worktree, [
        'merge-base',
        '--is-ancestor',
        'HEAD',
        `refs/remotes/${upstream}`,
      ]);
      return { upstream, pushed: true };
    } catch {
      return { upstream, pushed: false };
    }
  }
}

/**
 * `rel` joined to the worktree's real path, refused when it leaves the worktree: absolute, `..`, the
 * `.git` folder, or a parent folder that is a symlink to somewhere outside.
 */
async function containedPath(root: string, rel: string): Promise<string> {
  const parts = rel.split(/[\\/]/);
  if (
    !rel ||
    rel.includes('\0') ||
    path.isAbsolute(rel) ||
    path.win32.isAbsolute(rel) ||
    parts.includes('..') ||
    parts[0] === '.git'
  )
    throw new Error('Outside the worktree');
  const abs = path.join(root, rel);
  // The nearest folder that exists decides: a deleted file's folder may be gone too.
  for (let dir = path.dirname(abs); ; dir = path.dirname(dir)) {
    let real: string;
    try {
      real = await fs.realpath(dir);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT' && dir !== root)
        continue;
      throw e;
    }
    if (!isInside(root, real)) throw new Error('Outside the worktree');
    return abs;
  }
}
