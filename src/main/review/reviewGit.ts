import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  DELETED_HASH,
  type FileContent,
  type ReviewCommit,
  type ReviewFile,
  type ReviewFileStatus,
  type ReviewScope,
} from '../../shared/review';
import { resolveInWorktree } from '../docs/worktreeFiles';
import { isFile } from '../fsRetry';
import type { GitClient } from '../services/GitClient';

/** Git's empty tree (SHA-1 repos): the "before" of a root commit. */
export const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
export const MAX_CONTENT = 2 * 1024 * 1024;
const MAX_COMMITS = 200;
/** Paths per git call, so Windows' 32k command line is never reached. */
const CHUNK = 200;
const BINARY_SNIFF = 8000;

export class NoBaseError extends Error {
  constructor() {
    super('No base for this task: only uncommitted changes can be shown');
  }
}

/** `to: null` is the working tree (staged and unstaged together). */
type DiffRange = { from: string; to: string | null };

/** Root-relative, inside the worktree: no absolute paths, no `..`, no NUL. */
export function assertRelPath(p: string): void {
  if (
    !p ||
    p.includes('\0') ||
    path.isAbsolute(p) ||
    path.win32.isAbsolute(p) ||
    p.split(/[\\/]/).includes('..')
  )
    throw new Error('Outside the worktree');
}

/** `-c` goes before the subcommand; quotepath off keeps non-ASCII names raw whatever the user's config. */
const DIFF = [
  '--no-optional-locks',
  '-c',
  'core.quotepath=off',
  'diff',
  '--no-color',
  '--no-ext-diff',
  '-z',
  '-M',
];

export async function rangeFor(
  git: GitClient,
  worktree: string,
  scope: ReviewScope,
  base: string | null,
): Promise<DiffRange> {
  if (scope.kind === 'all') {
    if (!base) throw new NoBaseError();
    return { from: base, to: null };
  }
  if (scope.kind === 'uncommitted') return { from: 'HEAD', to: null };
  const parent = await git
    .run(worktree, ['rev-parse', '--verify', '--quiet', `${scope.from}^`])
    .then((s) => s.trim())
    .catch(() => '');
  return { from: parent || EMPTY_TREE, to: scope.to };
}

/** Paths `git status` lists (staged, unstaged, untracked), as Finish counts them. */
export async function countUncommitted(
  git: GitClient,
  worktree: string,
): Promise<number> {
  const out = await git.run(worktree, [
    '--no-optional-locks',
    'status',
    '--porcelain=v1',
    '-z',
  ]);
  // -z: one NUL-terminated entry per path; a rename adds its old path as an extra entry.
  let n = 0;
  const entries = out.split('\0');
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (e.length < 4) continue;
    n++;
    if (e[0] === 'R' || e[0] === 'C') i++;
  }
  return n;
}

const STATUS: Record<string, ReviewFileStatus> = {
  A: 'A',
  C: 'A',
  M: 'M',
  T: 'M',
  U: 'M',
  D: 'D',
  R: 'R',
};

type NameStatus = { status: ReviewFileStatus; path: string; oldPath?: string };

export function parseNameStatus(out: string): NameStatus[] {
  const t = out.split('\0');
  const rows: NameStatus[] = [];
  for (let i = 0; i < t.length;) {
    const code = t[i++];
    if (!code) continue;
    const { row, next } = nameStatusAt(code, t, i);
    rows.push(row);
    i = next;
  }
  return rows;
}

/** One entry of status `code`, whose one path (two for a rename or a copy) starts at `i`. */
function nameStatusAt(
  code: string,
  t: string[],
  i: number,
): { row: NameStatus; next: number } {
  const status = STATUS[code[0]] ?? 'M';
  if (code[0] !== 'R' && code[0] !== 'C')
    return { row: { status, path: t[i] }, next: i + 1 };
  const row = { status, path: t[i + 1] };
  return {
    row: code[0] === 'R' ? { ...row, oldPath: t[i] } : row,
    next: i + 2,
  };
}

type Stat = { added: number; removed: number; binary: boolean };

/**
 * `diff -z --raw --no-abbrev --numstat`: every raw entry (`:<mode> <mode> <sha> <sha> <status>`, then its paths), and
 * after them the numbers. `sha`: the blob on the new side, all zeros for the working tree.
 */
export function parseRawNumstat(
  out: string,
): { sha: string; file: NameStatus & Stat }[] {
  const t = out.split('\0');
  const rows: { sha: string; row: NameStatus }[] = [];
  let i = 0;
  while (t[i]?.startsWith(':')) {
    const [, , , sha, code] = t[i].split(' ');
    const { row, next } = nameStatusAt(code, t, i + 1);
    rows.push({ sha, row });
    i = next;
  }
  const stats = parseNumstat(t.slice(i).join('\0'));
  return rows.map(({ sha, row }) => ({
    sha,
    file: {
      ...row,
      ...(stats.get(row.path) ?? { added: 0, removed: 0, binary: false }),
    },
  }));
}

/** The range's changed files with their lines, from one diff. */
const diffFiles = async (
  git: GitClient,
  worktree: string,
  range: DiffRange,
) => {
  const refs = range.to === null ? [range.from] : [range.from, range.to];
  return parseRawNumstat(
    await git.run(worktree, [
      ...DIFF,
      '--raw',
      '--no-abbrev',
      '--numstat',
      ...refs,
      '--',
    ]),
  );
};

export function parseNumstat(out: string): Map<string, Stat> {
  const t = out.split('\0');
  const m = new Map<string, Stat>();
  for (let i = 0; i < t.length; i++) {
    const r = /^(\d+|-)\t(\d+|-)\t(.*)$/s.exec(t[i]);
    if (!r) continue;
    let p = r[3];
    // A rename leaves the path empty and puts old and new in the next two fields.
    if (p === '') {
      i += 2;
      p = t[i];
    }
    const binary = r[1] === '-';
    m.set(p, {
      added: binary ? 0 : Number(r[1]),
      removed: binary ? 0 : Number(r[2]),
      binary,
    });
  }
  return m;
}

const chunks = <T>(xs: T[]): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += CHUNK) out.push(xs.slice(i, i + CHUNK));
  return out;
};

/** Line count and binary sniff of a new file that git does not track yet. */
async function untrackedStats(
  worktree: string,
  rel: string,
): Promise<{ added: number; binary: boolean }> {
  const abs = path.join(worktree, rel);
  const st = await fs.stat(abs);
  if (st.size > MAX_CONTENT) return { added: 0, binary: false };
  const buf = await fs.readFile(abs);
  if (buf.subarray(0, BINARY_SNIFF).includes(0))
    return { added: 0, binary: true };
  const text = buf.toString('utf8');
  if (text === '') return { added: 0, binary: false };
  return {
    added: text.split('\n').length - (text.endsWith('\n') ? 1 : 0),
    binary: false,
  };
}

/** The blob ids of files as they are in the working tree; '' for one that cannot be hashed. */
async function hashes(
  git: GitClient,
  worktree: string,
  paths: string[],
): Promise<Map<string, string>> {
  const m = new Map<string, string>();
  for (const part of chunks(paths)) {
    // Git hashes files only (through a link too): one that is gone or a folder now would fail the whole batch,
    // and then again alone.
    const isOne = await Promise.all(
      part.map((p) => isFile(path.join(worktree, p))),
    );
    const files = part.filter((_, i) => isOne[i]);
    if (files.length === 0) continue;
    try {
      const out = await git.run(worktree, ['hash-object', '--', ...files]);
      out
        .trim()
        .split('\n')
        .forEach((h, i) => m.set(files[i], h.trim()));
    } catch {
      // A file vanished or cannot be hashed: hash one by one, '' for the ones that fail.
      for (const p of files) {
        const h = await git
          .run(worktree, ['hash-object', '--', p])
          .then((o) => o.trim())
          .catch(() => '');
        m.set(p, h);
      }
    }
  }
  return m;
}

/** The working tree's untracked files (none for a committed range); a nested repo shows as a folder with a trailing slash and has no diff. */
export async function untrackedPaths(
  git: GitClient,
  worktree: string,
  range: DiffRange = { from: 'HEAD', to: null },
): Promise<string[]> {
  if (range.to !== null) return [];
  const out = await git.run(worktree, [
    '--no-optional-locks',
    '-c',
    'core.quotepath=off',
    'ls-files',
    '-z',
    '--others',
    '--exclude-standard',
  ]);
  return out.split('\0').filter((p) => p && !p.endsWith('/'));
}

/**
 * What git ignores: files, and with a trailing slash the folders a rule names, when nothing in them is tracked.
 * (`ls-files --ignored --directory` also gives a folder that only happens to hold ignored files.)
 */
export const ignoredPaths = async (
  git: GitClient,
  worktree: string,
): Promise<string[]> =>
  (
    await git.run(worktree, [
      '--no-optional-locks',
      'status',
      '--porcelain=v1',
      '-z',
      '--no-renames',
      '--untracked-files=all',
      '--ignored=matching',
    ])
  )
    .split('\0')
    .filter((e) => e.startsWith('!! '))
    .map((e) => e.slice(3));

export async function listFiles(
  git: GitClient,
  worktree: string,
  range: DiffRange,
): Promise<ReviewFile[]> {
  const [diff, untracked] = await Promise.all([
    diffFiles(git, worktree, range),
    untrackedPaths(git, worktree, range),
  ]);
  const committed = new Map(diff.map((d) => [d.file.path, d.sha]));
  const files: Omit<ReviewFile, 'hash'>[] = diff.map((d) => d.file);
  const untrackedStatsList = await Promise.all(
    untracked.map((p) => untrackedStats(worktree, p).catch(() => null)),
  );
  untracked.forEach((p, i) => {
    const s = untrackedStatsList[i];
    if (s) files.push({ status: 'A', path: p, removed: 0, ...s });
  });
  // In the working tree a moved submodule is a folder: no blob to hash and no text to show.
  const gitlinks = new Map<string, string>();
  if (range.to === null) {
    const shas = await Promise.all(
      files.map(async (f) => {
        if (f.status === 'D') return null;
        const dir = path.join(worktree, f.path);
        const st = await fs.lstat(dir).catch(() => null);
        if (!st?.isDirectory()) return null;
        return git
          .run(dir, ['rev-parse', 'HEAD'])
          .then((o) => o.trim())
          .catch(() => '');
      }),
    );
    files.forEach((f, i) => {
      const sha = shas[i];
      if (sha !== null) gitlinks.set(f.path, sha);
    });
  }
  const live = files
    .filter((f) => f.status !== 'D' && !gitlinks.has(f.path))
    .map((f) => f.path);
  // A committed range names its blobs itself.
  const h = range.to === null ? await hashes(git, worktree, live) : committed;
  return files
    .map((f) => ({
      ...f,
      binary: f.binary || gitlinks.has(f.path),
      hash:
        f.status === 'D'
          ? DELETED_HASH
          : (gitlinks.get(f.path) ?? h.get(f.path) ?? ''),
    }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** The files that differ between `from` and the working tree, untracked ones not among them. */
export const changedPaths = async (
  git: GitClient,
  worktree: string,
  from: string,
): Promise<string[]> =>
  parseNameStatus(
    await git.run(worktree, [...DIFF, '--name-status', from, '--']),
  ).map((f) => f.path);

export type ChangeCount = { files: number; added: number; removed: number };

/**
 * The files `listFiles` lists for the range and their added and removed lines, summed, without its hashes
 * or submodule looks: the Build page only shows the three numbers, and counts them while the bot works.
 */
export async function countChanges(
  git: GitClient,
  worktree: string,
  range: DiffRange,
): Promise<ChangeCount> {
  const [diff, untracked] = await Promise.all([
    diffFiles(git, worktree, range),
    untrackedPaths(git, worktree, range),
  ]);
  const c: ChangeCount = { files: 0, added: 0, removed: 0 };
  for (const { file: f } of diff) {
    c.files++;
    c.added += f.added;
    c.removed += f.removed;
  }
  const untrackedStatsList = await Promise.all(
    untracked.map((p) => untrackedStats(worktree, p).catch(() => null)),
  );
  for (const s of untrackedStatsList) {
    if (!s) continue;
    c.files++;
    c.added += s.added;
  }
  return c;
}

export async function listCommits(
  git: GitClient,
  worktree: string,
  base: string | null,
): Promise<ReviewCommit[]> {
  if (!base) return [];
  const out = await git.run(worktree, [
    'log',
    '--no-color',
    '-z',
    `--max-count=${MAX_COMMITS}`,
    '--format=%H%x1f%s%x1f%an%x1f%aI',
    `${base}..HEAD`,
  ]);
  return out
    .split('\0')
    .filter((l) => l.trim())
    .map((l) => {
      const [sha, subject, author, date] = l.replace(/^\n/, '').split('\x1f');
      return {
        sha,
        subject: subject ?? '',
        author: author ?? '',
        date: date ?? '',
      };
    });
}

async function sizeAt(
  git: GitClient,
  worktree: string,
  ref: string | null,
  p: string,
): Promise<number | null> {
  if (ref === null) {
    try {
      return (await fs.stat(await resolveInWorktree(worktree, p))).size;
    } catch {
      return null;
    }
  }
  try {
    return Number(
      (await git.run(worktree, ['cat-file', '-s', `${ref}:${p}`])).trim(),
    );
  } catch {
    return null;
  }
}

/** One side of a file: a ref's blob, or the working tree when `ref` is null. Null when it does not exist there. */
export async function readSide(
  git: GitClient,
  worktree: string,
  ref: string | null,
  p: string,
): Promise<string | null> {
  assertRelPath(p);
  if (ref === null) {
    try {
      return await fs.readFile(await resolveInWorktree(worktree, p), 'utf8');
    } catch {
      return null;
    }
  }
  try {
    return await git.run(worktree, ['cat-file', 'blob', `${ref}:${p}`]);
  } catch {
    return null;
  }
}

export async function readContent(
  git: GitClient,
  worktree: string,
  range: DiffRange,
  file: Pick<ReviewFile, 'path' | 'oldPath' | 'status' | 'binary'>,
): Promise<FileContent> {
  assertRelPath(file.path);
  if (file.oldPath) assertRelPath(file.oldPath);
  const beforePath = file.oldPath ?? file.path;
  const [beforeSize, afterSize] = await Promise.all([
    file.status === 'A'
      ? 0
      : sizeAt(git, worktree, range.from, beforePath).then((n) => n ?? 0),
    file.status === 'D'
      ? 0
      : sizeAt(git, worktree, range.to, file.path).then((n) => n ?? 0),
  ]);
  const tooLarge =
    !file.binary && Math.max(beforeSize, afterSize) > MAX_CONTENT;
  if (file.binary || tooLarge)
    return {
      before: null,
      after: null,
      binary: file.binary,
      tooLarge,
      beforeSize,
      afterSize,
    };
  const [before, after] = await Promise.all([
    file.status === 'A'
      ? ''
      : readSide(git, worktree, range.from, beforePath).then((t) => t ?? ''),
    file.status === 'D'
      ? ''
      : readSide(git, worktree, range.to, file.path).then((t) => t ?? ''),
  ]);
  return {
    before,
    after,
    binary: false,
    tooLarge: false,
    beforeSize,
    afterSize,
  };
}
