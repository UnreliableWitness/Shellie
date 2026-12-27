import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  BUILD_LIMITS,
  failedChecks,
  type Build,
  type Tidy,
  type TidyLeft,
} from '../../../shared/botBuild';
import { activeWorkspaces } from '../../../shared/workspaces';
import { pathExists } from '../../fsRetry';
import { GitError } from '../../services/GitClient';
import { checkedCommits, looksOf, type CheckDeps } from './check';

/**
 * Going back to what was checked before the agent tidied up. A person may be working in the same worktree, so:
 *
 * - `setAside` first makes a commit of all that would go, with an index of its own: the worktree, the index and the
 *   branch stay as they are. A ref that is never pushed and never removed keeps it.
 * - `putBack` then moves the worktree from that commit to the one that was checked. A file that is neither as in the
 *   one nor as in the other is somebody's, and stops it. So it can be done again after it was cut off anywhere.
 */

type Tidied = Pick<Build, 'id' | 'taskId' | 'before' | 'rounds' | 'tidy'>;
type Looked = Awaited<ReturnType<typeof looksOf>>[number];
type Aside = Tidy['aside'][number];

/** Why nothing can be put back. `whole`: only the tidying up came in between, as far as Shellie can tell. */
export type NotAside = { why: string; whole: boolean };

/** A larger file is told apart by its size and its time. */
const READ_AT_MOST = 20 * 1024 * 1024;

/** Exactly what is there, unlike what the check compares; null for what cannot be set aside as a file. */
async function exactly(at: string): Promise<string | null> {
  const stat = await fs.lstat(at).catch(() => null);
  if (!stat) return 'gone';
  if (stat.isSymbolicLink()) return `link ${await fs.readlink(at)}`;
  if (!stat.isFile()) return null;
  if (stat.size > READ_AT_MOST) return `large ${stat.size} ${stat.mtimeMs}`;
  return createHash('sha256')
    .update(await fs.readFile(at))
    .digest('hex');
}

/** What is in the task now, but for what is known to be somebody else's; null when that cannot be told. */
export async function tidyLeft(
  d: CheckDeps,
  build: Tidied,
  signal: AbortSignal,
): Promise<TidyLeft[] | null> {
  return leftIn(d, await looksOf(d, build, signal));
}

async function leftIn(
  d: CheckDeps,
  looks: Looked[],
): Promise<TidyLeft[] | null> {
  const left: TidyLeft[] = [];
  for (const { place, repo, now } of looks) {
    const { head, branch } = now;
    if (head === null || branch === null) return null;
    const root = place.worktreePath;
    const tip = await ownGit(
      d,
      root,
    )(['rev-parse', '--verify', `refs/heads/${place.branch}`]).catch(
      (e: unknown) => {
        // The branch has another name now: the check says so.
        if (e instanceof GitError) return null;
        throw e;
      },
    );
    if (tip === null) return null;
    left.push({
      repoId: repo.id,
      head,
      branch,
      tip: tip.trim(),
      files: await Promise.all(
        now.dirty
          .filter((f) => !f.own)
          .map(async ({ file }) => ({
            file,
            content: await exactly(path.join(root, file)),
          })),
      ),
    });
  }
  return left;
}

const isSame = (a: TidyLeft, b: TidyLeft): boolean =>
  a.head === b.head &&
  a.branch === b.branch &&
  a.tip === b.tip &&
  a.files.length === b.files.length &&
  a.files.every(
    (f, i) => f.file === b.files[i].file && f.content === b.files[i].content,
  );

/** What a person did in the task while they had the build. */
export type SinceLeft = {
  /** Why the bot cannot go on in the task as it is now, in words that say what to put right; null when it can. */
  problem: string | null;
  /** Nothing changed. False also when that cannot be told. */
  same: boolean;
  /** Their commits, the newest first, as "repo: subject". */
  commits: string[];
  /** The files that are not committed and are not as they were, as "repo/path". */
  files: string[];
};

/** Compares the task with what was there at the take over; `left` is null when that is not known. It changes nothing. */
export async function sinceLeft(
  d: CheckDeps,
  build: Tidied,
  left: TidyLeft[] | null,
  signal: AbortSignal,
): Promise<SinceLeft> {
  const wrong = (problem: string): SinceLeft => ({
    problem,
    same: false,
    commits: [],
    files: [],
  });
  const task = build.taskId === null ? undefined : d.task(build.taskId);
  for (const { worktreePath } of task ? activeWorkspaces(task) : [])
    if (!(await pathExists(worktreePath)))
      return wrong(`The task’s folder is gone: ${worktreePath}`);
  const looks = await looksOf(d, build, signal);
  const bad = looks.flatMap((x) =>
    failedChecks(x.now).filter(
      (c) => c.what === 'branch' || c.what === 'nested-git',
    ),
  );
  if (bad.length > 0)
    return wrong(bad.map((c) => `${c.repo}: ${c.says}`).join(' '));
  const now = await leftIn(d, looks);
  const commits: string[] = [];
  const files: string[] = [];
  for (const { place, repo } of looks) {
    const was = left?.find((l) => l.repoId === repo.id);
    commits.push(
      ...(await commitsSince(d, place, was?.head ?? null)).map(
        (subject) => `${repo.name}: ${subject}`,
      ),
    );
    const isAsWas = (f: TidyLeft['files'][number]) =>
      f.content !== null &&
      was?.files.some((x) => x.file === f.file && x.content === f.content);
    files.push(
      ...(now?.find((l) => l.repoId === repo.id)?.files ?? [])
        .filter((f) => !isAsWas(f))
        .map((f) => `${repo.name}/${f.file}`),
    );
  }
  const same =
    left !== null &&
    now !== null &&
    left.length === now.length &&
    now.every((n) => {
      const was = left.find((l) => l.repoId === n.repoId);
      // What cannot be compared may have changed.
      return (
        was !== undefined &&
        isSame(was, n) &&
        n.files.every((f) => f.content !== null)
      );
    });
  return { problem: null, same, commits, files };
}

/**
 * The subjects of the commits that came after `head`, without what came in from the base branch. After a rebase, or
 * when `head` is not known or not there any more, that is every commit of the task that is new or was made again.
 */
async function commitsSince(
  d: CheckDeps,
  place: Looked['place'],
  head: string | null,
): Promise<string[]> {
  const root = place.worktreePath;
  const base = await d.git.resolveBase(root, place).catch(() => null);
  const before = [head, base, place.baseRef === 'HEAD' ? null : place.baseRef];
  const known: string[] = [];
  for (const ref of before)
    if (ref && (await d.git.commitExists(root, ref))) known.push(`^${ref}`);
  // Without any of them it would be the whole history.
  if (known.length === 0) return [];
  return zeros(
    await ownGit(d, root)(['log', '-z', '--format=%s', 'HEAD', ...known, '--']),
  );
}

const zeros = (text: string): string[] => text.split('\0').filter(Boolean);

type Change = { status: string; file: string; isLink: boolean };
/** `:<old mode> <new mode> <old> <new> <status>`, then the path. */
function changesIn(raw: string): Change[] {
  const parts = raw.split('\0');
  const all: Change[] = [];
  for (let i = 0; i + 1 < parts.length; i += 2)
    all.push({
      status: parts[i].at(-1) ?? '',
      file: parts[i + 1],
      isLink: / 160000 |:160000 /.test(parts[i]),
    });
  return all;
}

/** Git in one worktree, with an index beside its own for as long as `fn` runs. */
async function withIndex<T>(
  d: CheckDeps,
  root: string,
  fn: (g: ReturnType<typeof gitWith>) => Promise<T>,
): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-index-'));
  try {
    return await fn(gitWith(d, root, path.join(dir, 'index')));
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}

/** Shellie's own housekeeping: no hook of the project runs for it. */
const ownGit =
  (d: CheckDeps, root: string) =>
  (args: string[], opts?: Parameters<CheckDeps['git']['run']>[2]) =>
    d.git.run(
      root,
      [
        '-c',
        'core.hooksPath=/dev/null',
        '-c',
        'core.fsmonitor=false',
        '-c',
        'core.splitIndex=false',
        ...args,
      ],
      opts,
    );
const lines = (files: string[]) => files.map((f) => `${f}\0`).join('');

function gitWith(d: CheckDeps, root: string, index: string) {
  const git = ownGit(d, root);
  const beside = (args: string[], input?: string) =>
    git(args, {
      env: { GIT_INDEX_FILE: index },
      ...(input === undefined ? {} : { input }),
    });
  const between = async (from: string, to: string) =>
    changesIn(
      await git(['diff-tree', '-r', '-z', '--raw', '--no-renames', from, to]),
    );
  /** The index beside becomes `from`, with these files as they are on disk now, also when git ignores them. */
  const fromDisk = async (from: string, files: string[]): Promise<string> => {
    await beside(['read-tree', from]);
    if (files.length > 0)
      await beside(
        ['update-index', '--add', '--remove', '--replace', '-z', '--stdin'],
        lines(files),
      );
    return (await beside(['write-tree'])).trim();
  };
  return { git, beside, between, fromDisk };
}

/** Whether two of these are one path on a disk that does not tell capitals apart, the folders they are in too. */
function differInCapitals(files: string[]): boolean {
  const seen = new Map<string, string>();
  for (const file of files)
    for (let at = file; at !== '.'; at = path.posix.dirname(at)) {
      const key = at.normalize('NFC').toLowerCase();
      if ((seen.get(key) ?? at) !== at) return true;
      seen.set(key, at);
    }
  return false;
}

/** What is there under this name, a link itself and not what it leads to; null when nothing is. */
const thereAt = (root: string, file: string) =>
  fs.lstat(path.join(root, file)).catch(() => null);

const refOf = (build: Tidied, repoId: string): string =>
  `refs/shellie/aside/${[build.id, repoId].map((x) => x.replace(/[^\w-]/g, '_')).join('/')}`;

const PERSON: NotAside = {
  why: 'somebody may have worked here meanwhile',
  whole: false,
};
const cannot = (why: string): NotAside => ({ why, whole: true });

/** Makes the commit for one repository; null when it is as it was checked. It touches no file and no branch. */
async function asideOf(
  d: CheckDeps,
  build: Tidied,
  { place, repo, now }: Looked,
  was: TidyLeft,
  to: string,
): Promise<Aside | NotAside | null> {
  const root = place.worktreePath;
  const { head: from, branch } = was;
  if (from === to && branch === place.branch && was.files.length === 0)
    return null;
  if (was.files.some((f) => f.content === null))
    return cannot(
      `${repo.name} has a folder or a submodule with changes, which Shellie does not put back`,
    );
  return withIndex(d, root, async ({ git, beside, between, fromDisk }) => {
    const moved = await between(from, to);
    const links = zeros(await git(['ls-files', '-s', '-z']))
      .filter((l) => l.startsWith('160000 '))
      .map((l) => l.slice(l.indexOf('\t') + 1));
    if (
      moved.some((c) => c.isLink) ||
      was.files.some((f) =>
        links.some((l) => f.file === l || f.file.startsWith(`${l}/`)),
      )
    )
      return cannot(
        `a submodule of ${repo.name} changed too, which Shellie does not put back`,
      );
    const sparse = await git([
      'config',
      '--type=bool',
      '--default=false',
      '--get',
      'core.sparseCheckout',
    ]);
    if (sparse.trim() === 'true')
      return cannot(
        `${repo.name} is a sparse checkout, which Shellie does not put back`,
      );
    for (const name of ['rebase-merge', 'rebase-apply']) {
      const at = (await git(['rev-parse', '--git-path', name])).trim();
      if (await pathExists(path.resolve(root, at)))
        return cannot(`a rebase in ${repo.name} is not finished`);
    }
    // Every file that goes, whoever's it is: also what git ignores, and what the tests wrote over.
    const own = new Set(now.dirty.filter((f) => f.own).map((f) => f.file));
    const changed = zeros(
      await git(['diff', '--name-only', '--no-renames', '-z', from]),
    ).filter((f) => !own.has(f));
    const names = [
      ...new Set([
        ...was.files.map((f) => f.file),
        ...changed,
        ...moved.map((c) => c.file),
      ]),
    ];
    if (differInCapitals(names))
      return cannot(
        `${repo.name} has names that differ only in their capitals, which Shellie does not put back`,
      );
    for (const f of names)
      if ((await thereAt(root, f))?.isDirectory())
        return cannot(
          `a file of ${repo.name} became a folder, which Shellie does not put back`,
        );
    const tree = await fromDisk(from, names);
    const treeOf = async (c: string) =>
      (await git(['rev-parse', `${c}^{tree}`])).trim();
    const commitOf = async (t: string, parents: string[], says: string) =>
      (
        await git(
          [
            'commit-tree',
            t,
            ...parents.flatMap((p) => ['-p', p]),
            '-m',
            `Shellie: ${says}`,
          ],
          {
            env: {
              GIT_AUTHOR_NAME: 'Shellie',
              GIT_AUTHOR_EMAIL: 'shellie@localhost',
              GIT_COMMITTER_NAME: 'Shellie',
              GIT_COMMITTER_EMAIL: 'shellie@localhost',
            },
          },
        )
      ).trim();
    const headTree = await treeOf(from);
    const parents = [from];
    // Staged, and changed again since: that is in no file.
    const staged = (await git(['write-tree'])).trim();
    if (staged !== headTree && staged !== tree)
      parents.push(await commitOf(staged, [from], 'what was staged'));
    // The task's branch goes back too, so what it has is kept as well.
    if (was.tip !== from && was.tip !== to) parents.push(was.tip);
    const commit =
      tree === headTree && parents.length === 1
        ? from
        : await commitOf(tree, parents, 'what was there when tidying up ended');
    // Whether git can do it, before anything is touched.
    await beside(['read-tree', '-n', '-m', '-u', commit, to]);
    const all = await between(to, commit);
    const files = all.filter((c) => c.status !== 'D').map((c) => c.file);
    const gone = all.filter((c) => c.status === 'D').map((c) => c.file);
    const loose = await between(from, commit);
    return {
      repo: repo.name,
      repoId: repo.id,
      ref: refOf(build, repo.id),
      commit,
      files: files.slice(0, BUILD_LIMITS.files),
      gone: gone.slice(0, BUILD_LIMITS.files),
      more:
        Math.max(0, files.length - BUILD_LIMITS.files) +
        Math.max(0, gone.length - BUILD_LIMITS.files),
      loose: loose.filter((c) => all.some((x) => x.file === c.file)).length,
    };
  });
}

/** Keeps all that going back takes away, in every repository, or says why not. No file, index or branch changes. */
export async function setAside(
  d: CheckDeps,
  build: Tidied,
  signal: AbortSignal,
): Promise<Aside[] | NotAside> {
  const left = build.tidy?.left;
  const now = await tidyLeft(d, build, signal);
  if (!left || !now || left.length !== now.length) return PERSON;
  const checked = checkedCommits(build);
  const all: { aside: Aside; root: string }[] = [];
  for (const [i, x] of (await looksOf(d, build, signal)).entries()) {
    signal.throwIfAborted();
    const was = left.find((l) => l.repoId === x.repo.id);
    const to = checked.get(x.repo.id);
    if (!was || !to || !isSame(was, now[i])) return PERSON;
    try {
      const aside = await asideOf(d, build, x, was, to);
      if (aside && 'why' in aside) return aside;
      if (aside) all.push({ aside, root: x.place.worktreePath });
    } catch (e) {
      if (!(e instanceof GitError)) throw e;
      return cannot(`git cannot put ${x.repo.name} back`);
    }
  }
  for (const { aside, root } of all)
    await ownGit(d, root)(['update-ref', aside.ref, aside.commit]);
  return all.map((x) => x.aside);
}

/**
 * Puts every repository back at the commit that was checked, once `setAside` kept what is there. False when something
 * else is there now: that is left alone. It throws when git could not finish, as with a file that a program holds
 * open; called again it goes on from there.
 */
export async function putBack(
  d: CheckDeps,
  build: Tidied,
  signal: AbortSignal,
): Promise<boolean> {
  const checked = checkedCommits(build);
  const looks = await looksOf(d, build, signal);
  const todo = (build.tidy?.aside ?? []).map((aside) => ({
    aside,
    x: looks.find((l) => l.repo.id === aside.repoId),
    was: build.tidy?.left?.find((l) => l.repoId === aside.repoId),
    to: checked.get(aside.repoId),
  }));
  // All of them are looked at before the first is touched.
  for (const isLook of [true, false])
    for (const { aside, x, was, to } of todo) {
      signal.throwIfAborted();
      if (!x || !was || !to) return false;
      const { branch } = x.place;
      const { now } = x;
      const isKnown =
        (now.head === was.head && now.branch === was.branch) ||
        (now.branch === branch && (now.head === was.tip || now.head === to));
      if (isLook && !isKnown) return false;
      const isDone = await withIndex(
        d,
        x.place.worktreePath,
        async ({ git, beside, between, fromDisk }) => {
          const { commit } = aside;
          const changes = await between(commit, to);
          const files = changes.map((c) => c.file);
          const disk = await fromDisk(commit, files);
          const other = new Set((await between(to, disk)).map((c) => c.file));
          // A file that is gone is in the commit.
          if (
            (await between(commit, disk)).some(
              (c) => c.status !== 'D' && other.has(c.file),
            )
          )
            return false;
          const move = ['read-tree', '-m', '-u', disk, to];
          if (isLook) {
            const can = beside([...move.slice(0, 1), '-n', ...move.slice(1)]);
            return can.then(
              () => true,
              (e: unknown) => {
                if (e instanceof GitError) return false;
                throw e;
              },
            );
          }
          // Git writes over a file that it does not know and that is ignored, so once more, right before it does.
          for (const c of await between(disk, to))
            if (
              c.status === 'A' &&
              (await thereAt(x.place.worktreePath, c.file))
            )
              return false;
          try {
            await beside(move);
            await git(['symbolic-ref', 'HEAD', `refs/heads/${branch}`]);
            // The files are there already: only the branch and the index follow.
            await git(['reset', '--quiet', '--mixed', to]);
            // With other line ends on disk than before, git takes a file for changed by its size alone.
            const kept = changes.filter((c) => c.status !== 'D');
            if (kept.length > 0)
              await git(['update-index', '-z', '--stdin'], {
                input: lines(kept.map((c) => c.file)),
              });
          } catch (e) {
            if (!(e instanceof GitError)) throw e;
            throw new Error(
              `${x.repo.name} is only partly back at the version before the tidying up: git could not finish, as when a program holds a file open. All that was there is kept in git, as ${aside.ref}.`,
              { cause: e },
            );
          }
          return true;
        },
      );
      if (!isDone) return false;
    }
  return true;
}

/** How many files differ between what the last check held for and now. */
export async function tidiedFiles(
  d: CheckDeps,
  build: Tidied,
  signal: AbortSignal,
): Promise<number> {
  const checked = checkedCommits(build);
  let files = 0;
  for (const { place, repo } of await looksOf(d, build, signal)) {
    const from = checked.get(repo.id);
    if (!from) continue;
    const diff = await ownGit(
      d,
      place.worktreePath,
    )(['diff', '--name-only', '--no-renames', '-z', from, 'HEAD']);
    files += zeros(diff).length;
  }
  return files;
}
