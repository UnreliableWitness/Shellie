import fsp from 'node:fs/promises';
import path from 'node:path';
import { LIVE, type LiveBranch, type LivePage } from '../../shared/liveView';
import type { GitClient } from '../services/GitClient';
import { statusStamp } from '../services/gitAnswers';
import { mapLimit } from '../async';
import { lineMarks, linesOf } from './marks';

type Git = Pick<GitClient, 'run' | 'resolveBase'>;
type Changed = { path: string; ranges: [number, number][]; isNew: boolean };

/** Reading must not get in the way of an agent's own git. */
const NO_LOCKS = { env: { GIT_OPTIONAL_LOCKS: '0' } };
/** New files a task may bring before the rest is left out: a folder nobody told git to ignore. */
const NEW_FILES = 200;
const CONTEXT = 3;
/** Of a page that shows a part: the lines above the one that was written last. */
const ABOVE = 80;

/** Per file of a page: its lines when it was last read, and where they changed since the time before. */
export type Seen = Map<string, { lines: string[]; at: number | null }>;

/** The last line that is not as it was; null when all are. */
export function lastEdit(
  was: readonly string[],
  is: readonly string[],
): number | null {
  let end = 0;
  const short = Math.min(was.length, is.length);
  while (end < short && was.at(-1 - end) === is.at(-1 - end)) end++;
  if (end === short && was.length === is.length) return null;
  return Math.max(0, is.length - end - 1);
}

/** The lines a patch without context adds, per file and in its order. A place where lines only went is the line there. */
export function rangesOf(patch: string): [number, number][][] {
  const files: [number, number][][] = [];
  for (const line of patch.split('\n')) {
    if (line.startsWith('diff --git ')) files.push([]);
    const m = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!m) continue;
    const count = m[2] === undefined ? 1 : Number(m[2]);
    files
      .at(-1)
      ?.push(
        count === 0
          ? [Math.max(0, Number(m[1]) - 1), 1]
          : [Number(m[1]) - 1, count],
      );
  }
  return files;
}

/**
 * A file as a page: all of it when that fits, else the parts that changed with a few lines around them, near `at`, the
 * line that was written last.
 */
export function pageOf(
  file: string,
  isNew: boolean,
  text: readonly string[],
  ranges: readonly [number, number][],
  at: number | null = null,
): LivePage {
  const changed = new Set<number>();
  for (const [from, count] of ranges)
    for (let i = from; i < from + count; i++) changed.add(i);
  const near = (i: number) => {
    for (let k = i - CONTEXT; k <= i + CONTEXT; k++)
      if (changed.has(k)) return true;
    return false;
  };
  const isWhole = text.length <= LIVE.pageLines;
  const lines: LivePage['lines'] = [];
  let last = -1;
  for (let i = 0; i < text.length; i++) {
    if (!isWhole && !near(i)) continue;
    if (last >= 0 && i !== last + 1)
      lines.push({ n: 0, text: '…', changed: false });
    lines.push({ n: i + 1, text: text[i]!, changed: changed.has(i) });
    last = i;
  }
  // Not known yet: a new file is written at its end.
  const focus =
    at === null ? (isNew ? lines.length : 0) : lines.findIndex((l) => l.n > at);
  const from = Math.max(
    0,
    Math.min(
      (focus < 0 ? lines.length : focus) - ABOVE,
      lines.length - LIVE.pageLines,
    ),
  );
  return { path: file, isNew, lines: lines.slice(from, from + LIVE.pageLines) };
}

/** The lines of a text file in the worktree; null for a folder, a link, a large or a binary one, or one that is gone. */
export async function readLines(file: string): Promise<string[] | null> {
  try {
    const s = await fsp.lstat(file);
    if (!s.isFile() || s.size > LIVE.fileBytes) return null;
    const text = await fsp.readFile(file, 'utf8');
    return text.slice(0, 8000).includes('\0') ? null : linesOf(text);
  } catch {
    return null;
  }
}

/** With more changed files than this, whether one changed again is not looked up: all is read each time. */
const STAMPED = 2000;

/** What a look at a worktree found, and all it hangs on. */
export type Look = {
  own: Pick<LiveBranch, 'files' | 'pages'>;
  /** The refs and settings, and where the branch left its base; null when that cannot be told without git. */
  refs: string | null;
  base: string | null;
  /** The refs, the changed files and when each was written; null: it is read again whatever happens. */
  stamp: string | null;
};

/** The paths `git status --porcelain=v2 -z` names, without renames; null for what its words do not tell all of. */
export function changedIn(
  status: string,
): { path: string; isUntracked: boolean }[] | null {
  const out: { path: string; isUntracked: boolean }[] = [];
  for (const entry of status.split('\0')) {
    if (entry === '') continue;
    const m =
      /^(?:1 \S+ (\S+)(?: \S+){5}|u \S+ (\S+)(?: \S+){7}|\?) ([^]+)$/.exec(
        entry,
      );
    const sub = m?.[1] ?? m?.[2];
    // Of a repository inside this one it does not say which commit it is at.
    if (!m || sub?.startsWith('S')) return null;
    out.push({ path: m[3]!, isUntracked: entry.startsWith('?') });
  }
  return out;
}

/** Each file as it is now; null when one cannot be told. */
async function writtenAt(
  worktree: string,
  paths: readonly string[],
): Promise<string | null> {
  const all = await mapLimit(paths, 16, (p) =>
    fsp.lstat(path.join(worktree, p), { bigint: true }).then(
      (s) => `${s.ino}:${s.mtimeNs}:${s.ctimeNs}:${s.size}`,
      (e: NodeJS.ErrnoException) => (e.code === 'ENOENT' ? '-' : null),
    ),
  );
  return all.includes(null) ? null : all.join('\n');
}

/** What the worktree changed since its base, committed or not; null when it cannot be read (it is being made or removed). */
export async function readBranch(
  git: Git,
  o: {
    worktree: string;
    baseRef: string;
    baseSha: string | null;
    /** What the pages showed before; null for a branch without pages. */
    pages: Seen | null;
    /** The last look at it: given again, after one git and not four, while nothing changed. */
    before?: Look | null;
  },
): Promise<Look | null> {
  try {
    const { before } = o;
    // All of this before git reads: a change meanwhile gives the next look another stamp.
    const refsNow = await statusStamp(o.worktree, {
      branch: '',
      baseRef: o.baseRef,
      upstream: null,
    });
    const refs = refsNow && JSON.stringify([o.worktree, o.baseRef, refsNow]);
    // Other refs are another stamp, so the base is asked for beside the status and does not wait for it.
    const known = refs && before?.refs === refs ? before.base : null;
    const [status, left] = await Promise.all([
      git.run(
        o.worktree,
        [
          'status',
          '--porcelain=v2',
          '-z',
          '--no-renames',
          '--untracked-files=all',
          '--ignore-submodules=none',
        ],
        NO_LOCKS,
      ),
      // Not where the task began: what came in from the default branch since is not its own.
      known ??
        git
          .run(o.worktree, ['merge-base', o.baseRef, 'HEAD'])
          .then((sha) => sha.trim())
          .catch(() => ''),
    ]);
    const changed = changedIn(status);
    const written =
      refs && changed && changed.length <= STAMPED
        ? await writtenAt(
            o.worktree,
            changed.map((c) => c.path),
          )
        : null;
    let stamp =
      written === null
        ? null
        : JSON.stringify([refs, o.baseSha, o.pages !== null, status, written]);
    if (before && stamp !== null && before.stamp === stamp) return before;

    const base = left || (await git.resolveBase(o.worktree, o));
    if (!base) return null;
    // Git gave no answer: that is not kept for one.
    if (!left) stamp = null;
    const diff = ['diff', '--no-ext-diff', '--no-renames', '--no-color'];
    const [names, patch, untracked] = await Promise.all([
      git.run(o.worktree, [...diff, '--name-status', '-z', base], NO_LOCKS),
      git.run(
        o.worktree,
        [...diff, '--no-textconv', '-U0', base, '--'],
        NO_LOCKS,
      ),
      changed
        ? changed.flatMap((c) => (c.isUntracked ? [c.path] : []))
        : git
            .run(
              o.worktree,
              ['ls-files', '--others', '--exclude-standard', '-z'],
              NO_LOCKS,
            )
            .then((all) => all.split('\0').filter(Boolean)),
    ]);
    // Each file once per look: a new one is read for its length, its marks and its page.
    const read = new Map<string, Promise<string[] | null>>();
    const linesAt = (p: string) => {
      let lines = read.get(p);
      if (!lines) read.set(p, (lines = readLines(path.join(o.worktree, p))));
      return lines;
    };
    const ranges = rangesOf(patch);
    const told = names.split('\0');
    const files: Changed[] = [];
    for (let i = 0; i + 1 < told.length; i += 2)
      files.push({
        path: told[i + 1]!,
        isNew: told[i] === 'A',
        ranges: told[i] === 'D' ? [] : (ranges[i / 2] ?? []),
      });
    for (const p of untracked.slice(0, NEW_FILES)) {
      const lines = await linesAt(p);
      if (lines)
        files.push({ path: p, isNew: true, ranges: [[0, lines.length]] });
    }
    const own = {
      files: await Promise.all(
        files.map(async (f, i) => {
          const lines =
            i < LIVE.lifted && f.ranges.length > 0
              ? await linesAt(f.path)
              : null;
          return {
            path: f.path,
            changed: f.ranges,
            marks: lines && lineMarks(lines),
          };
        }),
      ),
      pages: o.pages ? await newest(o.worktree, files, o.pages, linesAt) : [],
    };
    return { own, refs, base: left || null, stamp };
  } catch {
    return null;
  }
}

/** The files that were written last, as pages, in the order of their names so they keep their places. */
async function newest(
  worktree: string,
  files: Changed[],
  before: Seen,
  linesAt: (file: string) => Promise<string[] | null>,
): Promise<LivePage[]> {
  const seen = await Promise.all(
    files
      .filter((f) => f.ranges.length > 0)
      .map(async (f) => ({
        f,
        at: await fsp
          .lstat(path.join(worktree, f.path))
          .then((s) => s.mtimeMs)
          .catch(() => 0),
      })),
  );
  const pages: LivePage[] = [];
  for (const { f } of seen.toSorted((a, b) => b.at - a.at)) {
    if (pages.length === LIVE.pages) break;
    const lines = await linesAt(f.path);
    if (!lines?.length) continue;
    const was = before.get(f.path);
    const at = (was && lastEdit(was.lines, lines)) ?? was?.at ?? null;
    before.set(f.path, { lines, at });
    pages.push(pageOf(f.path, f.isNew, lines, f.ranges, at));
  }
  return pages.toSorted((a, b) => (a.path < b.path ? -1 : 1));
}
