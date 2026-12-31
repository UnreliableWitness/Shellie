/**
 * The git steps of a dream (spec section 4): its id and branch, the paths its runs changed, and Shellie's own commits
 * on the dream branch. Git runs unattended here: no repo hook, no fsmonitor program and no signing prompt.
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathExists, removeTree } from '../fsRetry';
import { dayKey } from '../../shared/budget';
import {
  DreamRepoSchema,
  isAllowed,
  type DreamProposal,
  type DreamResult,
} from '../../shared/dreams';
import { oneLine } from '../../shared/text';
import { DREAM_PREFIX } from '../brain/brainCommits';
import { statusPaths } from '../brain/share/gitUtil';
import { configFlags, type GitClient } from '../services/GitClient';
import { isOwnWorktree } from '../services/gitFiles';
import { linkedTo, linksAt } from '../services/links';
import { PrivateMessageError } from '../telemetry/privateMessage';

/**
 * The setup test call's folders inside the dreams folder (`<dreamsDir>/.test-<random>/{wt,data}`): there the ledger
 * knows its usage as a dream's. Never a repo id; the startup sweep removes one a crash left.
 */
export const DREAM_TEST_PREFIX = '.test-';

/** The author of Shellie's dream commits when the repo has none configured. */
const FALLBACK_AUTHOR = {
  name: 'Shellie Dreams',
  email: 'dreams@shellie.invalid',
};

type Git = Pick<
  GitClient,
  'run' | 'branchExists' | 'worktreeRemove' | 'worktreePrune'
>;

/**
 * `-c` settings for every git call of a dream or a bot: hooks go to an empty folder, no signing, and a link the
 * repository holds is a small file with the place it leads to. It could lead anywhere on this disk, and an agent's own
 * rules judge a path by its name. Git keeps it a link in every commit.
 */
export const unattendedConfig = (emptyHooksDir: string): string[] => [
  `core.hooksPath=${emptyHooksDir}`,
  'core.fsmonitor=false',
  'commit.gpgsign=false',
  // The dream worktree sits about 100 characters deep: without this, Windows git reports long files as deleted.
  'core.longpaths=true',
  'core.symlinks=false',
];

/** Runs git in `dir` with these settings, for what only needs a runner (`services/links.ts`). */
export const runIn =
  (git: Pick<GitClient, 'run'>, dir: string, config: string[]) =>
  (args: string[]): Promise<string> =>
    git.run(dir, [...configFlags(config), ...args]);

/** The place an allowed folder is a link to in `rev`; null for one a dream may not change, undefined for no link. */
export async function folderLink(
  run: (args: string[]) => Promise<string>,
  rev: string,
  folder: string,
): Promise<string | null | undefined> {
  const to = await linkedTo(run, rev, folder);
  return typeof to === 'string' &&
    !DreamRepoSchema.shape.folders.element.safeParse(to).success
    ? null
    : to;
}

/** The allowed folders a dream can change, and those that are links: it never follows one unasked. */
export async function openFolders(
  run: (args: string[]) => Promise<string>,
  rev: string,
  folders: string[],
): Promise<{
  open: string[];
  linked: NonNullable<DreamResult['linkedFolders']>;
}> {
  const open: string[] = [];
  const linked: { folder: string; to: string | null }[] = [];
  for (const folder of folders) {
    const to = await folderLink(run, rev, folder);
    if (to === undefined) open.push(folder);
    else linked.push({ folder, to });
  }
  return {
    open,
    linked: linked.map((l) =>
      l.to !== null && isAllowed(open, l.to) ? { ...l, allowed: true } : l,
    ),
  };
}

/**
 * The first of `proposals` whose commit changes a link, or a path that is one in the commit `now`; null when none does.
 * A dream makes none since 2026-12-31, so it is one of an earlier version.
 */
export async function changesLink(
  run: (args: string[]) => Promise<string>,
  proposals: DreamProposal[],
  now: string[] = [],
): Promise<DreamProposal | null> {
  for (const p of proposals) {
    const from = `${p.commit}^`;
    const files = (
      await run(['diff', '--name-only', '--no-renames', '-z', from, p.commit])
    )
      .split('\0')
      .filter(Boolean);
    for (const rev of [...now, from, p.commit])
      if ((await linksAt(run, rev, files)).size > 0) return p;
  }
  return null;
}

/** The refusal of a proposal that changes a link: the person reads its title, telemetry does not get it. */
export const changesLinkRefusal = (p: Pick<DreamProposal, 'title'>): Error =>
  new PrivateMessageError(
    `“${oneLine(p.title)}” changes a link, and a dream may not change a link. Drop it, then try again.`,
    'A proposal changes a link; its title is not sent',
  );

/**
 * The same settings for a git call in the brain or its dream worktree. The brain's pages stay byte-identical (the diff
 * and `git apply --index` Add to the brain runs, the commits): on Windows, where git has core.autocrlf=true, a page
 * put back or checked out would come back with CRLF. Never for the repo's own worktree.
 */
export const brainGitConfig = (config: string[]): string[] => [
  ...config,
  'core.autocrlf=false',
];

/** The local calendar date of `ms`, `YYYY-MM-DD`. */
export const dreamDate = (ms: number): string => dayKey(new Date(ms));

/**
 * `<date>-<n>`, the first `n` not in `taken` (the ids the journal names) for which neither the branch `dream/<id>` nor
 * the folder `<repoDir>/<id>` exists, nor, with `brainDir`, the branch `dream/<id>` in the brain: the repos of one
 * project share their brain, and ids are only unique per repo.
 */
export async function nextDreamId(
  git: Git,
  repoPath: string,
  repoDir: string,
  ms: number,
  taken: ReadonlySet<string> = new Set(),
  brainDir: string | null = null,
): Promise<string> {
  const date = dreamDate(ms);
  for (let n = 1; ; n++) {
    const id = `${date}-${n}`;
    if (
      !taken.has(id) &&
      !(await git.branchExists(repoPath, `dream/${id}`)) &&
      !(await pathExists(path.join(repoDir, id))) &&
      !(brainDir !== null && (await git.branchExists(brainDir, `dream/${id}`)))
    )
      return id;
  }
}

/**
 * Every path that differs from HEAD in the worktree, untracked and ignored files included (an agent's write to an
 * ignored path is a change like any other): repo-relative, `/`, sorted.
 */
export async function changedPaths(
  git: Git,
  worktree: string,
  config: string[],
): Promise<string[]> {
  const out = await git.run(worktree, [
    ...configFlags(config),
    'status',
    '--porcelain=v1',
    '-z',
    '--untracked-files=all',
    '--ignored',
    '--no-renames',
  ]);
  return [...new Set(statusPaths(out))].sort();
}

/** `changes.diff` is cut to at most this many bytes. */
export const CHANGES_DIFF_MAX = 2 * 1024 * 1024;
/** The last line of a cut `changes.diff`. */
export const CHANGES_DIFF_CUT =
  '[Shellie: this diff was cut at 2 MB; the changes go on past this line.]';

/** Every git call of `writeChangesDiff` ends after this: hashing a large repo's changes takes longer than a read. */
const CHANGES_DIFF_TIMEOUT_MS = 120_000;

/**
 * Writes git's own diff of the worktree against `base` to `file` for `paths`, the changed paths as `changedPaths`
 * lists them (changed, added and deleted, untracked and ignored ones included: what the check run sees is all that
 * can be committed). Only those paths are added, literally and with `-f`, to a temporary index at `index` (removed
 * afterwards with its lock), so the worktree's own index stays as it was and no other file is rehashed; no external
 * diff, text conversion or colour. Each git call ends after `CHANGES_DIFF_TIMEOUT_MS`. Over `CHANGES_DIFF_MAX` bytes
 * the file is cut at a line end and ends with `CHANGES_DIFF_CUT`.
 */
export async function writeChangesDiff(
  git: Git,
  worktree: string,
  o: {
    base: string;
    file: string;
    index: string;
    config: string[];
    paths: string[];
  },
): Promise<void> {
  const c = configFlags(o.config);
  const opts = {
    env: { GIT_INDEX_FILE: o.index },
    timeoutMs: CHANGES_DIFF_TIMEOUT_MS,
  };
  const list = `${o.index}.paths`;
  try {
    await git.run(worktree, [...c, 'read-tree', o.base], opts);
    if (o.paths.length > 0) {
      // From a file, NUL-separated: no command line grows with the number of paths.
      await fs.writeFile(list, o.paths.map((p) => `${p}\0`).join(''));
      await git.run(
        worktree,
        [
          ...c,
          '--literal-pathspecs',
          'add',
          '-f',
          `--pathspec-from-file=${list}`,
          '--pathspec-file-nul',
        ],
        opts,
      );
    }
    await git.run(
      worktree,
      [
        ...c,
        'diff',
        '--cached',
        '--no-ext-diff',
        '--no-textconv',
        '--no-color',
        '--no-renames',
        `--output=${o.file}`,
        o.base,
      ],
      opts,
    );
  } finally {
    await fs.rm(o.index, { force: true });
    await fs.rm(`${o.index}.lock`, { force: true });
    await fs.rm(list, { force: true });
  }
  const { size } = await fs.stat(o.file);
  if (size <= CHANGES_DIFF_MAX) return;
  const note = Buffer.from(`\n${CHANGES_DIFF_CUT}\n`);
  const keep = CHANGES_DIFF_MAX - note.length;
  const handle = await fs.open(o.file, 'r+');
  try {
    const head = Buffer.alloc(keep);
    await handle.read(head, 0, keep, 0);
    const lastLine = head.lastIndexOf(0x0a);
    const end = lastLine < 0 ? 0 : lastLine;
    await handle.truncate(end);
    await handle.write(note, 0, note.length, end);
  } finally {
    await handle.close();
  }
}

/** What each changed path holds now: a hash of its content (a symlink's target), `-` when it is gone. */
export async function snapshot(
  worktree: string,
  paths: string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const p of paths) {
    const abs = path.join(worktree, p);
    const st = await fs.lstat(abs).catch(() => null);
    const content = !st
      ? null
      : st.isSymbolicLink()
        ? Buffer.from(`link:${await fs.readlink(abs)}`)
        : st.isFile()
          ? await fs.readFile(abs)
          : Buffer.from('other');
    out.set(
      p,
      content === null
        ? '-'
        : createHash('sha256').update(content).digest('hex'),
    );
  }
  return out;
}

export const sameSnapshot = (
  a: Map<string, string>,
  b: Map<string, string>,
): boolean => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);

/** The author settings for a commit: none when the repo has an author, else Shellie's own. */
export async function authorConfig(
  git: Pick<GitClient, 'run'>,
  worktree: string,
  config: string[],
): Promise<string[]> {
  const get = (key: string) =>
    git.run(worktree, [...configFlags(config), 'config', '--get', key]).then(
      (s) => s.trim(),
      () => '',
    );
  const [name, email] = await Promise.all([
    get('user.name'),
    get('user.email'),
  ]);
  return name && email
    ? []
    : [
        `user.name=${FALLBACK_AUTHOR.name}`,
        `user.email=${FALLBACK_AUTHOR.email}`,
      ];
}

/**
 * Commits exactly `files` (changed, added, deleted, or ignored and named on purpose) with `subject` and `body`;
 * returns the new commit's sha. Nothing else is staged: the caller has reverted every other change.
 */
export async function commitFiles(
  git: Git,
  worktree: string,
  o: { files: string[]; subject: string; body: string; config: string[] },
): Promise<string> {
  const c = configFlags([
    ...o.config,
    ...(await authorConfig(git, worktree, o.config)),
  ]);
  await git.run(worktree, [
    ...c,
    '--literal-pathspecs',
    'add',
    '-f',
    '--',
    ...o.files,
  ]);
  await git.run(worktree, [
    ...c,
    'commit',
    '-q',
    '--no-verify',
    '-m',
    o.subject,
    ...(o.body.trim() ? ['-m', o.body] : []),
  ]);
  return (await git.run(worktree, [...c, 'rev-parse', 'HEAD'])).trim();
}

/** The body of every dream commit. */
export const COMMIT_BODY =
  'Proposed by a Shellie dream. Review before merging.';

/**
 * A proposal's commit made again with what the worktree now holds at `paths` (a path that is gone is removed): the
 * new commit's parent is `commit`'s parent and its tree is `commit`'s tree with those paths as they now are, so
 * nothing else of the worktree goes in. Built in a temporary index at `index` (removed afterwards) with
 * `commit-tree`: the worktree, its index and its branch stay as they were, and the new commit is on no branch (the
 * caller keeps it reachable). `same` when the paths hold what the commit already has, `empty` when the new commit
 * would change nothing against its parent.
 */
export async function remadeCommit(
  git: Git,
  worktree: string,
  o: {
    commit: string;
    paths: string[];
    index: string;
    subject: string;
    body: string;
    config: string[];
  },
): Promise<{ commit: string; files: string[] } | 'same' | 'empty'> {
  const c = configFlags([
    ...o.config,
    ...(await authorConfig(git, worktree, o.config)),
  ]);
  const opts = {
    env: { GIT_INDEX_FILE: o.index },
    timeoutMs: CHANGES_DIFF_TIMEOUT_MS,
  };
  const sha = async (rev: string) =>
    (await git.run(worktree, [...c, 'rev-parse', '--verify', rev])).trim();
  const list = `${o.index}.paths`;
  try {
    const parent = await sha(`${o.commit}^`);
    await git.run(worktree, [...c, 'read-tree', o.commit], opts);
    const present: string[] = [];
    const gone: string[] = [];
    for (const p of o.paths)
      ((await fs.lstat(path.join(worktree, p)).catch(() => null))
        ? present
        : gone
      ).push(p);
    for (const [paths, args] of [
      [present, ['add', '-f']],
      [gone, ['rm', '-q', '-r', '--cached', '--ignore-unmatch']],
    ] as const) {
      if (paths.length === 0) continue;
      // From a file, NUL-separated: no command line grows with the number of paths.
      await fs.writeFile(list, paths.map((p) => `${p}\0`).join(''));
      await git.run(
        worktree,
        [
          ...c,
          '--literal-pathspecs',
          ...args,
          `--pathspec-from-file=${list}`,
          '--pathspec-file-nul',
        ],
        opts,
      );
    }
    const tree = (await git.run(worktree, [...c, 'write-tree'], opts)).trim();
    if (tree === (await sha(`${o.commit}^{tree}`))) return 'same';
    if (tree === (await sha(`${parent}^{tree}`))) return 'empty';
    const commit = (
      await git.run(worktree, [
        ...c,
        'commit-tree',
        tree,
        '-p',
        parent,
        '-m',
        o.subject,
        ...(o.body.trim() ? ['-m', o.body] : []),
      ])
    ).trim();
    const files = (
      await git.run(worktree, [
        ...c,
        'diff-tree',
        '-r',
        '-z',
        '--no-renames',
        '--no-commit-id',
        '--name-only',
        commit,
      ])
    )
      .split('\0')
      .filter((f) => f !== '');
    return { commit, files };
  } finally {
    await fs.rm(o.index, { force: true });
    await fs.rm(`${o.index}.lock`, { force: true });
    await fs.rm(list, { force: true });
  }
}

/** Where the commits a dream's proposals had are kept reachable while the dream is open: one ref per commit. */
const keptRefs = (dreamId: string): string => `refs/shellie/dreams/${dreamId}/`;

/**
 * Keeps `commits` of the dream reachable (no gc removes them, no branch shows them): a ref each, in the repo. An
 * asked-for change replaces a proposal's commit, and Undo and the diff still read the ones of before.
 */
export async function keepCommits(
  git: Git,
  repoPath: string,
  dreamId: string,
  commits: string[],
  config: string[],
): Promise<void> {
  for (const sha of commits)
    await git.run(repoPath, [
      ...configFlags(config),
      'update-ref',
      `${keptRefs(dreamId)}${sha}`,
      sha,
    ]);
}

/** Removes the refs of `keepCommits`: the dream closed. Throws when git fails. */
export async function forgetCommits(
  git: Git,
  repoPath: string,
  dreamId: string,
  config: string[],
): Promise<void> {
  const c = configFlags(config);
  const refs = (
    await git.run(repoPath, [
      ...c,
      'for-each-ref',
      '--format=%(refname)',
      keptRefs(dreamId),
    ])
  )
    .split('\n')
    .filter((r) => r.startsWith(keptRefs(dreamId)));
  for (const ref of refs)
    await git.run(repoPath, [...c, 'update-ref', '-d', ref]);
}

const SUBJECT_MAX = 72;
const PREFIX = 'dream: ';

/**
 * `dream: <title>`, at most 72 characters in all: line breaks and control characters become single spaces, a longer
 * title is cut with an ellipsis, never inside a surrogate pair.
 */
export function commitSubject(title: string, prefix = PREFIX): string {
  const clean = title.replace(
    // eslint-disable-next-line no-control-regex -- control characters are what is replaced
    /[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g,
    ' ',
  );
  const full = prefix + clean;
  if (full.length <= SUBJECT_MAX) return full;
  let cut = full.slice(0, SUBJECT_MAX - 1);
  if (/[\ud800-\udbff]$/.test(cut)) cut = cut.slice(0, -1);
  return `${cut}…`;
}

/** `Brain: dream: <title>` for a brain proposal's commit, cut as `commitSubject` cuts: Health counts it as the brain's. */
export const brainCommitSubject = (title: string): string =>
  commitSubject(title, DREAM_PREFIX);

/**
 * The lines of `file` in the worktree that `base` does not have (a file new since `base` is all added), for the
 * secret scan of what a dream wrote. Customer text: returned, never logged.
 */
export async function addedLines(
  git: Git,
  worktree: string,
  o: { base: string; file: string; config: string[] },
): Promise<string> {
  const now = await fs
    .readFile(path.join(worktree, o.file), 'utf8')
    .catch(() => '');
  const was = await git
    .run(worktree, [...configFlags(o.config), 'show', `${o.base}:${o.file}`])
    .catch(() => '');
  const old = new Set(was.split(/\r?\n/));
  return now
    .split(/\r?\n/)
    .filter((l) => !old.has(l))
    .join('\n');
}

/**
 * A worktree of the brain (`dir`, its own folder) at `o.path` on a new local branch `o.branch` from the brain's HEAD;
 * returns that commit. Nothing is fetched, the brain's own checkout, index and remote settings stay as they are, and
 * the branch tracks nothing: a shared brain pushes `main` by name only, so the branch never leaves the machine.
 */
export async function addBrainWorktree(
  git: Pick<GitClient, 'worktreeAdd'>,
  brainDir: string,
  o: { branch: string; path: string; config: string[] },
): Promise<string> {
  return git.worktreeAdd(brainDir, {
    branch: o.branch,
    path: o.path,
    baseRef: 'HEAD',
    config: o.config,
  });
}

/** What a dream made itself, and so may remove; null for what it did not make (or found already there). */
export type DreamMade = {
  dir: string | null;
  worktree: string | null;
  branch: string | null;
  /** In the brain (`dir`, the brain's own folder); null when the dream made nothing there. */
  brain: {
    dir: string;
    worktree: string | null;
    branch: string | null;
  } | null;
};

/**
 * Removes a worktree of a dream: by git when it is one as git made it, else only as a folder, since git then may not run
 * in it. The caller lets `home` forget it (`worktreePrune`). Best effort.
 */
export async function dropWorktree(
  git: Pick<GitClient, 'worktreeRemove'>,
  home: string,
  worktree: string,
): Promise<void> {
  const there = await pathExists(worktree);
  await (
    there && !(await isOwnWorktree(home, worktree))
      ? removeTree(worktree)
      : git.worktreeRemove(home, worktree, true)
  ).catch(() => undefined);
}

/**
 * Removes what the dream made: its worktree (git's own removal first), its folder (worktree, data, hooks, the brain
 * worktree) and its branch, then the brain worktree's registration and the brain branch in the brain (all with
 * `config`, `unattendedConfig`); also after a half-made worktree. Never anything it did not make. Best effort; the
 * first failure is returned. When the repo's folder is gone from disk, git has nothing to prune or delete there; when
 * the brain's folder is gone, nothing in the brain either.
 */
export async function removeDream(
  git: Git,
  repoPath: string,
  made: DreamMade,
  config: string[],
): Promise<unknown> {
  let failure: unknown = null;
  const step = (p: Promise<unknown>) =>
    p.catch((e: unknown) => {
      failure ??= e;
    });
  const repoThere = await pathExists(repoPath);
  const brain =
    made.brain && (await pathExists(made.brain.dir)) ? made.brain : null;
  if (repoThere && made.worktree)
    await dropWorktree(git, repoPath, made.worktree);
  if (brain?.worktree) await dropWorktree(git, brain.dir, brain.worktree);
  if (made.dir) await step(removeTree(made.dir));
  if (repoThere) {
    if (made.worktree) await step(git.worktreePrune(repoPath));
    if (made.branch && (await git.branchExists(repoPath, made.branch)))
      await step(
        git.run(repoPath, [
          ...configFlags(config),
          'branch',
          '-D',
          made.branch,
        ]),
      );
  }
  if (brain) {
    if (brain.worktree) await step(git.worktreePrune(brain.dir));
    if (brain.branch && (await git.branchExists(brain.dir, brain.branch)))
      await step(
        git.run(brain.dir, [
          ...configFlags(config),
          'branch',
          '-D',
          brain.branch,
        ]),
      );
  }
  return failure;
}
