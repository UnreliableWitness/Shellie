/**
 * The line: the brain as the change files make it. Every install merges the same heads into the same commit by
 * itself, so nothing here may follow the machine it runs on: not its clock, time zone, language, git settings, hooks
 * or the order it found the heads in. Two installs that made different commits would send merges at each other for
 * ever.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { removeTree } from '../../../fsRetry';
import { forgetPages } from '../../pages';
import { GitError } from '../../../services/GitClient';
import { headOf, type GitRun } from '../gitUtil';
import { mergeServer } from '../merge';
import { headsOf, type FolderBrain } from './changeFiles';

/** The folder under `b.work` with the merge worktrees and the empty files git is pointed at; cleared every time. */
const LINE_DIR = 'line';

/** Who makes every merge of the line: the same on every machine, and never a person. */
const MERGER = { name: 'Shellie', email: 'merge@install.shellie' };

/** For reading the history the same way everywhere: no signature lines in `log`, no replaced or grafted commits. */
const READ_FLAGS = [
  '--no-replace-objects',
  '-c',
  'log.showSignature=false',
  '-c',
  'i18n.logOutputEncoding=UTF-8',
];

const lines = (text: string): string[] =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

/** A head's weight in the fixed rule. */
type Weight = {
  head: string;
  installs: number;
  commits: number;
  /** Seconds since 1970 of its newest commit. */
  newest: number;
};

/** Committer time of `commit`, in seconds. */
async function committedAt(
  git: GitRun,
  dir: string,
  commit: string,
): Promise<number> {
  const out = await git.run(dir, [
    ...READ_FLAGS,
    'log',
    '-1',
    '--format=%ct',
    commit,
  ]);
  return Number(out.trim());
}

/**
 * The heads, strongest first. Counted for each head: the commits it holds that the commit all heads share (their
 * octopus merge base) does not, merges left out; what another head also holds still counts for both. Stronger is,
 * in turn: more installs (distinct author emails among those commits), more commits, the older newest commit (by
 * committer date), the lower id. Only the commits themselves count, so the order given never matters.
 */
export async function orderHeads(
  git: GitRun,
  dir: string,
  heads: string[],
): Promise<string[]> {
  const sorted = [...new Set(heads)].sort();
  if (sorted.length < 2) return sorted;
  // Sorted in, so git walks the same way everywhere; heads with nothing in common (never, all grow from the share
  // commit) are counted whole.
  const bases = lines(
    await git
      .run(dir, [...READ_FLAGS, 'merge-base', '--octopus', '--all', ...sorted])
      .catch((e: unknown) => {
        if (e instanceof GitError && e.code === 1) return '';
        throw e;
      }),
  );
  const weights: Weight[] = [];
  for (const head of sorted) {
    const rows = lines(
      await git.run(dir, [
        ...READ_FLAGS,
        'log',
        '--no-merges',
        '--format=%ct %ae',
        head,
        ...(bases.length ? ['--not', ...bases] : []),
      ]),
    );
    const emails = new Set<string>();
    let newest = 0;
    for (const r of rows) {
      const space = r.indexOf(' ');
      newest = Math.max(newest, Number(r.slice(0, space)));
      emails.add(r.slice(space + 1));
    }
    // a head that adds only merges: its own date
    if (!rows.length) newest = await committedAt(git, dir, head);
    weights.push({
      head,
      installs: emails.size,
      commits: rows.length,
      newest,
    });
  }
  weights.sort(
    (a, b) =>
      b.installs - a.installs ||
      b.commits - a.commits ||
      a.newest - b.newest ||
      (a.head < b.head ? -1 : a.head > b.head ? 1 : 0),
  );
  return weights.map((w) => w.head);
}

/** The scratch files of one computation: git's settings come from here, never from this machine. */
type Scratch = { root: string; emptyFile: string; hooks: string };

/**
 * Every setting that changes what a merge writes or how its output reads, fixed over whatever the brain's own
 * `.git/config` says (the global and system files are not read at all). Settings that only change speed are left.
 */
const pinned = (s: Scratch): [string, string][] => [
  ['core.autocrlf', 'false'],
  ['core.longpaths', 'true'],
  ['commit.gpgsign', 'false'],
  // the files in the worktree as in git, so pages read and written there are the same bytes everywhere
  ['core.eol', 'lf'],
  ['core.safecrlf', 'false'],
  ['core.filemode', 'false'],
  ['core.symlinks', 'false'],
  ['core.quotepath', 'false'],
  // no program of this machine's runs: hooks (a prepare-commit-msg hook changes the message), an fsmonitor
  ['core.hooksPath', s.hooks],
  ['core.fsmonitor', 'false'],
  ['core.sparseCheckout', 'false'],
  // the attributes and ignore rules are the brain's own files only (git's default places are in the home folder)
  ['core.attributesFile', s.emptyFile],
  ['core.excludesFile', s.emptyFile],
  ['core.protectHFS', 'true'],
  ['core.protectNTFS', 'true'],
  ['core.bigFileThreshold', '512m'],
  ['i18n.commitEncoding', 'UTF-8'],
  ['i18n.logOutputEncoding', 'UTF-8'],
  // the message exactly as given: a path in a `Lost:` line may end in a space
  ['commit.cleanup', 'verbatim'],
  ['pull.twohead', 'ort'],
  ['merge.conflictStyle', 'merge'],
  ['merge.renormalize', 'false'],
  ['merge.renames', 'true'],
  ['merge.renameLimit', '7000'],
  ['merge.directoryRenames', 'conflict'],
  ['merge.verifySignatures', 'false'],
  ['merge.log', 'false'],
  ['merge.autoStash', 'false'],
  // a remembered resolution of this machine's would answer a clash before the rules do
  ['rerere.enabled', 'false'],
  ['rerere.autoUpdate', 'false'],
  // the diff a scrub's values are read from
  ['diff.algorithm', 'myers'],
  ['diff.indentHeuristic', 'true'],
  ['diff.interHunkContext', '0'],
  ['diff.suppressBlankEmpty', 'false'],
  ['diff.mnemonicPrefix', 'false'],
  ['diff.noprefix', 'false'],
  ['diff.relative', 'false'],
  ['diff.renames', 'true'],
  ['log.follow', 'false'],
  ['log.showSignature', 'false'],
  ['color.ui', 'false'],
  ['submodule.recurse', 'false'],
  ['gc.auto', '0'],
  ['maintenance.auto', 'false'],
];

/** `git`, with every call made as the line's merges must be: fixed settings, identity and dates, no locale. */
function lineGit(git: GitRun, s: Scratch, at: number): GitRun {
  const config = pinned(s);
  const date = `@${at} +0000`;
  const env: Record<string, string> = {
    // every path the merge names is a file's own name, never a pattern
    GIT_LITERAL_PATHSPECS: '1',
    GIT_CONFIG_GLOBAL: s.emptyFile,
    GIT_CONFIG_NOSYSTEM: '1',
    // `-c` settings a parent process handed down
    GIT_CONFIG_PARAMETERS: '',
    GIT_CONFIG_COUNT: String(config.length),
    ...Object.fromEntries(
      config.flatMap(([k, v], i) => [
        [`GIT_CONFIG_KEY_${i}`, k],
        [`GIT_CONFIG_VALUE_${i}`, v],
      ]),
    ),
    GIT_ATTR_NOSYSTEM: '1',
    GIT_NO_REPLACE_OBJECTS: '1',
    // a file that is never there: no grafts from the brain's .git/info
    GIT_GRAFT_FILE: path.join(s.root, 'no-grafts'),
    GIT_AUTHOR_NAME: MERGER.name,
    GIT_AUTHOR_EMAIL: MERGER.email,
    GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_NAME: MERGER.name,
    GIT_COMMITTER_EMAIL: MERGER.email,
    GIT_COMMITTER_DATE: date,
    GIT_MERGE_AUTOEDIT: 'no',
    LC_ALL: 'C',
    LANGUAGE: '',
    TZ: 'UTC',
  };
  return {
    run: (cwd, args, o = {}) =>
      // none of the app's own GIT_ variables (GIT_DIR, GIT_INDEX_FILE, GIT_GLOB_PATHSPECS…) reaches the line's git
      git.run(cwd, args, {
        ...o,
        env: { ...o.env, ...env },
        withoutGitEnv: true,
      }),
  };
}

/**
 * Removes every merge worktree under `root` (one a crash left included) and their entries in the brain's git dir.
 * `worktree prune` drops only entries whose folder is gone, so the brain's own worktrees stay.
 */
async function clearScratch(b: FolderBrain, root: string): Promise<void> {
  await removeTree(root);
  await b.git.run(b.dir, ['worktree', 'prune']);
}

/** Merges the heads, strongest first, each into the line so far; the line's commit. */
async function mergeAll(
  b: FolderBrain,
  s: Scratch,
  order: string[],
): Promise<string> {
  const read = lineGit(b.git, s, 0);
  let line = order[0];
  for (const head of order.slice(1)) {
    const [lineAt, headAt] = [
      await committedAt(read, b.dir, line),
      await committedAt(read, b.dir, head),
    ];
    const git = lineGit(b.git, s, Math.max(lineAt, headAt));
    // A new folder for every merge: pages read there are kept by path and time, and must never be an earlier one's.
    const wt = path.join(s.root, randomUUID());
    await git.run(b.dir, ['worktree', 'add', '-q', '--detach', wt, head]);
    try {
      // The head is "ours", the line so far "the server", which wins a clash; a kept note is dated by the head.
      await mergeServer(git, wt, line, new Date(headAt * 1000), {
        recordLosses: true,
      });
      line = await headOf(git, wt);
    } finally {
      forgetPages(wt);
      await git
        .run(b.dir, ['worktree', 'remove', '--force', '--force', wt])
        .catch(() => undefined);
    }
  }
  return line;
}

/** The last line per brain, with the heads it was made of. */
const last = new Map<string, { heads: string; line: string }>();

/**
 * The line of the brain's heads; null without heads. One head is the line. Several are merged in a scratch worktree
 * under `b.work`, so the brain folder, its index, HEAD and branches are never touched, and the worktree goes also
 * when a merge fails (which throws). The result is kept while the heads stay the same.
 */
export async function computeLine(b: FolderBrain): Promise<string | null> {
  const heads = await headsOf(b);
  if (!heads.length) return null;
  if (heads.length === 1) return heads[0];
  const repo = path.resolve(b.dir);
  const key = heads.join(' ');
  const kept = last.get(repo);
  // a merge no ref holds yet can be pruned by git after weeks: kept only while it is there
  if (
    kept?.heads === key &&
    (await b.git.run(b.dir, ['cat-file', '-e', `${kept.line}^{commit}`]).then(
      () => true,
      () => false,
    ))
  )
    return kept.line;

  const root = path.join(b.work, LINE_DIR);
  const s: Scratch = {
    root,
    emptyFile: path.join(root, 'empty'),
    hooks: path.join(root, 'no-hooks'),
  };
  await clearScratch(b, root);
  try {
    await fs.mkdir(s.hooks, { recursive: true });
    await fs.writeFile(s.emptyFile, '');
    const order = await orderHeads(lineGit(b.git, s, 0), b.dir, heads);
    const line = await mergeAll(b, s, order);
    last.set(repo, { heads: key, line });
    return line;
  } finally {
    // a folder still held (Windows) goes at the next computation, which clears first and throws if it cannot
    await clearScratch(b, root).catch(() => undefined);
  }
}
