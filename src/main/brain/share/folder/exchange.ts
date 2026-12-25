/**
 * The exchange (the Teams-folder spec, "Sending" to "Starting points"): the one sync a machine does with a brain's
 * shared folder, and starting a folder, joining from one and filling an emptied one again. In the shared folder only
 * files are added; the brain folder changes at most once per sync, and never over a person's uncommitted file.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathExists, removeTree } from '../../../fsRetry';
import { GitError } from '../../../services/GitClient';
import { withBrainGit } from '../../gitMutex';
import { isBrainFolder } from '../../scaffold';
import { headOf, lines, type GitRun } from '../gitUtil';
import {
  check,
  HEADS,
  headsOf,
  placeNew,
  readChangeFiles,
  unsentOf,
  writeChangeFile,
  type FolderBrain,
} from './changeFiles';
import {
  LINE_MERGER,
  listChangeFiles,
  markerThere,
  parseChangeFileName,
  readMarker,
  writeMarker,
  type ChangeFile,
  type SharedFolderInfo,
} from './layout';
import { computeLine } from './line';
import { dueLosses, openLosses, type Loss } from './losses';
import { emptyRecord, readRecord, removeRecord, writeRecord } from './record';

export type SyncResult = {
  /** dirty: an uncommitted file was in the way; the next sync tries again */
  outcome: 'ok' | 'held' | 'dirty';
  /** commits sent (as the git way counts them) */
  sent: number;
  /** change files read */
  read: number;
  /** whether HEAD changed */
  moved: boolean;
  line: string | null;
  waiting: { file: ChangeFile; since: string }[];
  /** files that ran past the reading time now */
  timedOut: ChangeFile[];
  /** files this machine read that are gone from the folder */
  missing: number;
  /** due on this machine now */
  losses: Loss[];
  /** The sync worked, but the keeper's starting point could not be written: it is tried again at the next sync. */
  wholeError?: string;
  /** With `dirty`: the first uncommitted file in the way. */
  dirtyFile?: string;
};

export type SyncOptions = {
  me: { installId: string; keeper: boolean };
  now: Date;
  /**
   * Asked before anything is sent, with a rev-list range in the form the secrets scan takes (`unsentSecretFile`):
   * `<tip>` before any head, `<head>..<tip>`, or with several heads `<fence>..<tip>`, the fence being an unreferenced
   * commit whose parents are the heads. It names every unsent commit (`unsentOf`) and, besides, only merges: the
   * line's own and those that add nothing, which travel underneath. A merge a person resolved by hand is unsent and in
   * the range, so the check must look at what each merge changed itself, not only at commits with one parent (today's
   * scan skips merges: step 2 supplies the check). False holds the brain.
   */
  mayStillSend: (range: string) => Promise<boolean>;
  /** A change file to leave waiting without opening it (one that keeps running out of time, or is too big). */
  skip?: (f: ChangeFile) => boolean | Promise<boolean>;
  /** When the keeper runs another machine's loss it first saw at `seen`; a working day later when left out. */
  keeperDue?: (seen: Date) => Date;
  /** The folder's marker, when the caller has read it. */
  marker?: SharedFolderInfo;
  /** Stops git while it reads a change file, and a sync that has not begun to send: the sync then rejects. */
  signal?: AbortSignal;
};

/** A keeper writes a starting point when the folder has more than this many files since the last. */
const WHOLE_EVERY = 200;
/** A sync whose HEAD keeps moving under it gives up after this many tries; the next sync goes on. */
const MAX_TRIES = 3;

const nulSplit = (text: string): string[] => text.split('\0').filter(Boolean);

/** A commit a move had to step over, kept by a ref until it is in a change file or HEAD is back on it. */
export const KEPT = 'refs/shellie/kept/';
/** A kept commit nobody else has, of a brain that left its folder. */
export const ASIDE = 'refs/shellie/aside/';
/** Characters of paths per `status` call: well under Windows' 32k command line. */
const STATUS_BATCH = 8000;

const errorText = (e: unknown): string =>
  e instanceof Error ? e.message : String(e);

/**
 * The folder's marker must be there and name this brain's root; else throws, before anything is done. One the caller
 * has read (`given`) is not opened again, only looked for by name: reading it here could wait for OneDrive while the
 * brain's git is held.
 */
async function checkMarker(
  b: FolderBrain,
  given?: SharedFolderInfo,
): Promise<void> {
  const marker = given ?? (await readMarker(b.folder));
  if (!marker || (given && !(await markerThere(b.folder))))
    throw new Error(
      "Can't find the brain's shared folder: it is gone, moved or not synced yet.",
    );
  if (marker.root !== b.root)
    throw new Error('The shared folder belongs to another brain.');
}

/**
 * The range `mayStillSend` is asked about: everything up to `tip` that no head holds. With several heads a fence
 * commit stands for them all, as a range has one start.
 */
async function rangeOf(b: FolderBrain, tip: string): Promise<string> {
  const heads = await headsOf(b);
  if (!heads.length) return tip;
  if (heads.length === 1) return `${heads[0]}..${tip}`;
  const fixed = '@0 +0000';
  const fence = (
    await b.git.run(
      b.dir,
      [
        'commit-tree',
        `${tip}^{tree}`,
        ...heads.flatMap((h) => ['-p', h]),
        '-m',
        'Shellie: the heads, for a range',
      ],
      {
        env: {
          GIT_AUTHOR_NAME: LINE_MERGER.name,
          GIT_AUTHOR_EMAIL: LINE_MERGER.email,
          GIT_COMMITTER_NAME: LINE_MERGER.name,
          GIT_COMMITTER_EMAIL: LINE_MERGER.email,
          GIT_AUTHOR_DATE: fixed,
          GIT_COMMITTER_DATE: fixed,
        },
      },
    )
  ).trim();
  return `${fence}..${tip}`;
}

/** `items` in groups whose lengths add up to at most `limit` each (one longer item has a group of its own). */
function batches(items: string[], limit: number): string[][] {
  const out: string[][] = [];
  let group: string[] = [];
  let size = 0;
  for (const item of items) {
    if (group.length && size + item.length > limit) {
      out.push(group);
      group = [];
      size = 0;
    }
    group.push(item);
    size += item.length + 1;
  }
  if (group.length) out.push(group);
  return out;
}

/**
 * What is on disk where the move writes: `dirty` the first person's file in the way (else null), `aside` the ignored
 * ones, `same` the ignored ones that already hold what the line brings and stay.
 */
type Look = { dirty: string | null; aside: string[]; same: string[] };

/** Whether git takes `A.md` and `a.md` as one file in this repo. */
async function ignoresCase(b: FolderBrain): Promise<boolean> {
  try {
    const v = await b.git.run(b.dir, [
      'config',
      '--bool',
      '--get',
      'core.ignorecase',
    ]);
    return v.trim() === 'true';
  } catch (e) {
    if (e instanceof GitError && e.code === 1) return false;
    throw e;
  }
}

/**
 * What stands where the move from `from` to `to` writes: a path that is modified, staged, deleted or untracked there,
 * or a file or folder in the way of it, makes it `dirty`. An ignored file there is no person's work in progress: it
 * goes aside, unless it already holds what the line brings. git's own words are never read (`status -z` is the same
 * in every language), and this is wider than what `reset --keep` refuses: that overwrites ignored files and brings
 * back deleted ones.
 */
async function look(b: FolderBrain, from: string, to: string): Promise<Look> {
  const changed = nulSplit(
    await b.git.run(b.dir, [
      'diff',
      '--name-only',
      '-z',
      '--no-renames',
      from,
      to,
      '--',
    ]),
  );
  if (!changed.length) return { dirty: null, aside: [], same: [] };
  const caseless = await ignoresCase(b);
  const fold = caseless ? (p: string) => p.toLowerCase() : (p: string) => p;
  const targets = changed.map(fold);
  // the changed paths, and any of their parent folders that is a file on disk (in the way of the folder)
  const specs = new Set(changed);
  for (const c of changed) {
    const parts = c.split('/');
    for (let i = 1; i < parts.length; i++) {
      const parent = parts.slice(0, i).join('/');
      const st = await fs.lstat(path.join(b.dir, parent)).catch(() => null);
      if (st && !st.isDirectory()) specs.add(parent);
    }
  }
  // literal: a name with * or ? is a name; icase as git compares names in this repo
  const magic = caseless ? ':(literal,icase)' : ':(literal)';
  const local: { ignored: boolean; path: string }[] = [];
  // the magic counts in a batch's length: it is on the command line too
  for (const batch of batches(
    [...specs].map((p) => `${magic}${p}`),
    STATUS_BATCH,
  )) {
    // with --untracked-files=all, each ignored file is listed on its own, never its folder
    const out = await b.git.run(b.dir, [
      '--no-optional-locks',
      'status',
      '--porcelain=v1',
      '-z',
      '--no-renames',
      '--untracked-files=all',
      '--ignored=traditional',
      '--',
      ...batch,
    ]);
    for (const e of nulSplit(out))
      local.push({
        ignored: e.startsWith('!!'),
        path: e.slice(3).replace(/\/$/, ''),
      });
  }
  const hits = local.filter((l) => {
    const p = fold(l.path);
    return targets.some(
      (c) => c === p || c.startsWith(`${p}/`) || p.startsWith(`${c}/`),
    );
  });
  const dirty = hits
    .filter((h) => !h.ignored)
    .map((h) => h.path)
    .sort()[0];
  if (dirty !== undefined) return { dirty, aside: [], same: [] };
  const aside: string[] = [];
  const same: string[] = [];
  for (const h of hits)
    ((await sameAsLine(b, h.path, to)) ? same : aside).push(h.path);
  return { dirty: null, aside, same };
}

/** Whether the file at `rel` holds exactly what `line` has at that path. */
async function sameAsLine(
  b: FolderBrain,
  rel: string,
  line: string,
): Promise<boolean> {
  // Both are waited for, also when one fails (a file that is not there): Promise.all answered at the first failure
  // and left the other git running in the brain's folder, which then could not be removed on Windows (EBUSY).
  const [onDisk, inLine] = await Promise.allSettled([
    b.git.run(b.dir, ['hash-object', '--', rel]),
    b.git.run(b.dir, ['rev-parse', '--verify', '--quiet', `${line}:${rel}`]),
  ]);
  return (
    onDisk.status === 'fulfilled' &&
    inLine.status === 'fulfilled' &&
    onDisk.value.trim() === inLine.value.trim()
  );
}

type Aside = { from: string; to: string }[];

/**
 * Moves ignored files out of the move's way into the brain's git dir, `shellie/aside/<date and time>/<path>`, where
 * they are kept, never deleted.
 */
async function putAside(
  b: FolderBrain,
  rels: string[],
  now: Date,
): Promise<Aside> {
  if (!rels.length) return [];
  const base = path.resolve(
    b.dir,
    (
      await b.git.run(b.dir, ['rev-parse', '--git-path', 'shellie/aside'])
    ).trim(),
  );
  await fs.mkdir(base, { recursive: true });
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  let dir = '';
  for (let i = 1; !dir; i++) {
    const d = path.join(base, i === 1 ? stamp : `${stamp}-${i}`);
    try {
      await fs.mkdir(d);
      dir = d;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
  }
  const moved: Aside = [];
  try {
    for (const rel of rels) {
      const to = path.join(dir, rel);
      await fs.mkdir(path.dirname(to), { recursive: true });
      const from = path.join(b.dir, rel);
      await fs.rename(from, to);
      moved.push({ from, to });
    }
  } catch (e) {
    await putBack(moved);
    throw e;
  }
  return moved;
}

/**
 * Puts files back where they were, never replacing what took a place (then the file stays aside, where it is kept).
 * Every file is tried; failures are logged and the first is thrown at the end.
 */
async function putBack(moved: Aside): Promise<void> {
  let first: unknown = null;
  for (const m of [...moved].reverse()) {
    try {
      await fs.mkdir(path.dirname(m.from), { recursive: true });
      // a link, so a place taken by anything, a link to nowhere too, is seen and left
      if (await placeNew(m.to, m.from)) await fs.unlink(m.to);
      else
        console.error('[brain] a file stays aside: its place is taken', m.to);
    } catch (e) {
      console.error('[brain] a file could not be put back', m.to, errorText(e));
      first ??= e;
    }
  }
  if (first) throw first;
}

/**
 * What HEAD was before the reset that made it `line`: the old id of HEAD's newest reflog entry, when that entry's
 * new id is `line`; else null. ORIG_HEAD is never read: a leftover lock keeps an old value there.
 */
async function headBefore(
  b: FolderBrain,
  line: string,
): Promise<string | null> {
  const log = path.resolve(
    b.dir,
    (await b.git.run(b.dir, ['rev-parse', '--git-path', 'logs/HEAD'])).trim(),
  );
  const text = await fs.readFile(log, 'utf8').catch(() => '');
  const last = text.split('\n').filter(Boolean).pop() ?? '';
  const [before, after] = last.split(' ');
  return after === line && /^[0-9a-f]{40,64}$/.test(before ?? '')
    ? before
    : null;
}

/**
 * After a reset to `line` that failed, HEAD is still `from`, but git may have written some of the line's files, and
 * when it failed only at moving the branch (a lock left over) the index too. The look found every path the line
 * changes clean (or `same`, an ignored file that stays), so a path that now holds exactly the line's text, or is gone
 * where the line deletes it, was written by git: it goes back to `from`. A path that holds anything else is the
 * person's and stays.
 */
async function undoHalfMove(
  b: FolderBrain,
  from: string,
  line: string,
  same: string[],
): Promise<void> {
  const fields = nulSplit(
    await b.git.run(b.dir, [
      'diff',
      '--name-status',
      '-z',
      '--no-renames',
      from,
      line,
      '--',
    ]),
  );
  const changed: string[] = [];
  const added: string[] = [];
  const deleted: string[] = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const [status, rel] = [fields[i], fields[i + 1]];
    if (same.includes(rel)) continue;
    if (status === 'D') deleted.push(rel);
    else if (await sameAsLine(b, rel, line))
      (status === 'A' ? added : changed).push(rel);
  }
  const literal = (rels: string[]) =>
    batches(
      rels.map((p) => `:(literal)${p}`),
      STATUS_BATCH,
    );
  // added files first: on a disk that ignores case one can be a deleted page under a new case, which comes back below
  for (const rel of added) {
    await fs.rm(path.join(b.dir, rel), { force: true });
    // the folders git made for it, while empty
    for (let d = path.dirname(rel); d !== '.'; d = path.dirname(d))
      if (
        !(await fs.rmdir(path.join(b.dir, d)).then(
          () => true,
          () => false,
        ))
      )
        break;
  }
  // out of the index too, where git wrote it
  for (const batch of literal(added))
    await b.git.run(b.dir, ['reset', '-q', from, '--', ...batch]);
  const gone: string[] = [];
  for (const rel of deleted)
    if (!(await fs.lstat(path.join(b.dir, rel)).catch(() => null)))
      gone.push(rel);
  for (const batch of literal([...changed, ...gone]))
    await b.git.run(b.dir, ['checkout', '-q', from, '--', ...batch]);
}

/**
 * Moves HEAD from `from` to `line`: `{ dirty }` when that person's file is in the way, 'again' when HEAD is no longer
 * `from` (a commit made meanwhile, which is never dropped). Any other failure throws, with the files put back.
 */
async function move(
  b: FolderBrain,
  from: string,
  line: string,
  now: Date,
): Promise<'moved' | { dirty: string } | 'again'> {
  const seen = await look(b, from, line);
  if (seen.dirty !== null) return { dirty: seen.dirty };
  if ((await headOf(b.git, b.dir)) !== from) return 'again';
  // last, right before the reset, so a move that does not happen has taken nothing away
  const aside = await putAside(b, seen.aside, now);
  try {
    // a reflog entry for this very update, which says what HEAD was
    await b.git.run(b.dir, ['reset', '-q', '--keep', line], {
      env: {
        GIT_CONFIG_COUNT: '1',
        GIT_CONFIG_KEY_0: 'core.logAllRefUpdates',
        GIT_CONFIG_VALUE_0: 'true',
      },
    });
  } catch (e) {
    // git may have written part of the line before it failed: that goes, or the brain looks dirty for ever
    await undoHalfMove(b, from, line, seen.same).catch((r: unknown) =>
      console.error('[brain] a half move could not be undone', errorText(r)),
    );
    await putBack(aside).catch(() => undefined);
    // a file saved since the look above: refused for it, so it is the person's
    if (e instanceof GitError) {
      const { dirty } = await look(b, from, line);
      if (dirty !== null) return { dirty };
    }
    throw e;
  }
  const was = await headBefore(b, line);
  if (was === from) return 'moved';
  // a commit made between the look at HEAD and the reset: kept by a ref, back to it, and start over
  if (was && (await check(b, ['merge-base', '--is-ancestor', from, was]))) {
    await b.git.run(b.dir, ['update-ref', `${KEPT}${was}`, was]);
    try {
      await b.git.run(b.dir, ['reset', '-q', '--keep', was]);
    } catch (e) {
      await putBack(aside).catch(() => undefined);
      throw e;
    }
    await b.git.run(b.dir, ['update-ref', '-d', `${KEPT}${was}`]);
    await putBack(aside);
    return 'again';
  }
  // what does not add up is never reset: HEAD on the line is a move, anything else an error
  if ((await headOf(b.git, b.dir)) === line) return 'moved';
  // a commit made right after the reset is a person's: kept as it is, and sent by the next sync
  throw new Error(
    'The brain changed while the sync moved it. Nothing was undone: the next sync goes on from there.',
  );
}

/** Commits kept by a move that could not step back to them. */
async function keptOf(b: FolderBrain): Promise<string[]> {
  const out = await b.git.run(b.dir, [
    'for-each-ref',
    '--format=%(objectname)',
    KEPT,
  ]);
  return [
    ...new Set(
      out
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean),
    ),
  ];
}

/** Change files this machine read that the folder no longer lists. */
async function missingOf(b: FolderBrain): Promise<number> {
  const listed = new Set((await listChangeFiles(b.folder)).map((f) => f.rel));
  const record = await readRecord(b.git, b.dir);
  return record.read.filter((r) => !listed.has(r)).length;
}

/**
 * Forgets the files this machine read that are gone from the folder and whose commits `whole` holds: whoever joins
 * finds them in it, so nothing is missing any more.
 */
async function forgetHeld(b: FolderBrain, whole: ChangeFile): Promise<void> {
  const listed = new Set((await listChangeFiles(b.folder)).map((f) => f.rel));
  const record = await readRecord(b.git, b.dir);
  const gone = record.read.filter((rel) => !listed.has(rel));
  if (!gone.length) return;
  const held = new Set(
    (await b.git.run(b.dir, ['rev-list', whole.tip, '--']))
      .split('\n')
      .map((c) => c.slice(0, 12)),
  );
  const forget = new Set(
    gone.filter((rel) =>
      held.has(parseChangeFileName(rel.split('/').pop() ?? '')?.tip ?? ''),
    ),
  );
  await writeRecord(b.git, b.dir, {
    ...record,
    read: record.read.filter((rel) => !forget.has(rel)),
  });
}

/** Writes a whole file of `commit` and notes the folder's count of files, so the next starting point counts from it. */
async function writeWhole(b: FolderBrain, commit: string): Promise<ChangeFile> {
  const file = await writeChangeFile(b, commit, { whole: true });
  const count = (await listChangeFiles(b.folder)).length;
  await writeRecord(b.git, b.dir, {
    ...(await readRecord(b.git, b.dir)),
    filesAtLastWhole: count,
  });
  await forgetHeld(b, file);
  return file;
}

/** A pass ends in a result, or in starting over with what it sent and read so far. */
type Try =
  | SyncResult
  | { again: true; sent: number; read: number; timedOut: ChangeFile[] };

/** One pass: send, read, compute the line, move. Starts over when HEAD changed after it was taken. */
async function syncOnce(b: FolderBrain, o: SyncOptions): Promise<Try> {
  o.signal?.throwIfAborted();
  // one id for the question, the file and the move
  const sha = await headOf(b.git, b.dir);
  try {
    await b.git.run(b.dir, ['merge-base', '--is-ancestor', b.root, sha]);
  } catch (e) {
    if (e instanceof GitError && e.code === 1)
      throw new Error(
        "This brain is not built on the shared folder's first commit, so it cannot sync with that folder.",
      );
    throw e;
  }
  let sent = 0;
  let held = false;
  // a commit a move had to step over: sent like HEAD's own work, then let go
  for (const kept of await keptOf(b)) {
    const work = await unsentOf(b, kept);
    const inHead = await check(b, ['merge-base', '--is-ancestor', kept, sha]);
    if (work.length && !inHead) {
      if (!(await o.mayStillSend(await rangeOf(b, kept)))) {
        held = true;
        continue;
      }
      await writeChangeFile(b, kept);
      sent += work.length;
    }
    await b.git.run(b.dir, ['update-ref', '-d', `${KEPT}${kept}`]);
  }
  const unsent = await unsentOf(b, sha);
  if (unsent.length) {
    if (await o.mayStillSend(await rangeOf(b, sha))) {
      await writeChangeFile(b, sha);
      sent += unsent.length;
    } else held = true;
  }

  const got = await readChangeFiles(b, {
    now: o.now,
    skip: o.skip,
    signal: o.signal,
  });
  for (const f of got.read) if (f.whole) await forgetHeld(b, f);
  const base = {
    sent,
    read: got.read.length,
    waiting: got.waiting,
    timedOut: got.timedOut,
    missing: await missingOf(b),
    losses: [] as Loss[],
  };
  if (held) return { ...base, outcome: 'held', moved: false, line: null };

  const line = await computeLine(b);
  if (!line) return { ...base, outcome: 'ok', moved: false, line };
  const again = {
    again: true as const,
    sent: base.sent,
    read: base.read,
    timedOut: base.timedOut,
  };
  if ((await headOf(b.git, b.dir)) !== sha) return again;
  let moved = false;
  if (line !== sha) {
    const how = await move(b, sha, line, o.now);
    if (how === 'again') return again;
    if (how !== 'moved')
      return {
        ...base,
        outcome: 'dirty',
        moved: false,
        line,
        dirtyFile: how.dirty,
      };
    moved = true;
  }

  // only now, on the line: a job runs again where its loss is
  const due = dueLosses(
    await openLosses(b.git, b.dir, line),
    o.me,
    await readRecord(b.git, b.dir),
    o.now,
    o.keeperDue,
  );
  await writeRecord(b.git, b.dir, due.record);
  const done: SyncResult = {
    ...base,
    outcome: 'ok',
    moved,
    line,
    losses: due.due,
  };

  // last, and never undoing what worked: a failure is reported and tried again next time
  if (o.me.keeper) {
    try {
      const count = (await listChangeFiles(b.folder)).length;
      const record = await readRecord(b.git, b.dir);
      if (count - record.filesAtLastWhole > WHOLE_EVERY)
        await writeWhole(b, line);
    } catch (e) {
      console.error('[brain] folder starting point failed', errorText(e));
      return { ...done, wholeError: errorText(e) };
    }
  }
  return done;
}

/**
 * The one sync with the shared folder, in the order send, read, compute the line, move. The caller has committed
 * outside edits. A held brain reads but neither sends nor moves; one with a person's file in the way of the move
 * stays where it is. A folder or marker that is missing, or names another brain, throws before anything is done:
 * an emptied folder is never filled again by itself, as a OneDrive just signed out looks the same.
 */
export function syncFolder(
  b: FolderBrain,
  o: SyncOptions,
): Promise<SyncResult> {
  return withBrainGit(b.dir, async () => {
    await checkMarker(b, o.marker);
    const before = { sent: 0, read: 0, timedOut: [] as ChangeFile[] };
    for (let i = 0; i < MAX_TRIES; i++) {
      const r = await syncOnce(b, o);
      if (!('again' in r))
        return {
          ...r,
          sent: r.sent + before.sent,
          read: r.read + before.read,
          timedOut: [...before.timedOut, ...r.timedOut],
        };
      before.sent += r.sent;
      before.read += r.read;
      before.timedOut.push(...r.timedOut);
    }
    throw new Error(
      'The brain kept changing during the sync: it is tried again at the next sync.',
    );
  });
}

/**
 * Makes `b.folder` the brain's shared folder: the first change file, whole, then the marker naming HEAD (a root
 * commit) as the root. A folder without a marker is no brain folder, so one cut off half-way can be started again.
 * Refuses a folder that has a marker, even an unreadable one, before writing anything.
 */
export function startFolder(
  b: Omit<FolderBrain, 'root'>,
  info: Omit<SharedFolderInfo, 'format' | 'root'>,
): Promise<SharedFolderInfo> {
  return withBrainGit(b.dir, () => startFolderHeld(b, info));
}

/** `startFolder` for a caller that is in the brain's git queue already (a share, whose commit and start are one). */
export async function startFolderHeld(
  b: Omit<FolderBrain, 'root'>,
  info: Omit<SharedFolderInfo, 'format' | 'root'>,
): Promise<SharedFolderInfo> {
  // by name: reading it could wait for OneDrive while the brain is held
  if (await markerThere(b.folder).catch(() => true))
    throw new Error('This folder already has a shared brain.');
  const root = await headOf(b.git, b.dir);
  const parents = (
    await b.git.run(b.dir, ['rev-list', '--parents', '-n1', root])
  )
    .trim()
    .split(' ');
  if (parents.length !== 1)
    throw new Error('A shared folder starts from a brain with one commit.');
  // clean: nothing read from or sent to an earlier folder counts here, unless the start fails
  const fb: FolderBrain = { ...b, root };
  const old = {
    heads: await headsOf(fb),
    record: await readRecord(b.git, b.dir),
  };
  const setHeads = async (heads: string[]) => {
    for (const h of await headsOf(fb))
      await b.git.run(b.dir, ['update-ref', '-d', `${HEADS}${h}`]);
    for (const h of heads)
      await b.git.run(b.dir, ['update-ref', `${HEADS}${h}`, h]);
  };
  const had = await localConfig(b.git, b.dir);
  const configBack = keepStartConfigOf(b.git, b.dir, had);
  await setHeads([]);
  await writeRecord(b.git, b.dir, emptyRecord());
  const marker: SharedFolderInfo = { format: 1, ...info, root };
  try {
    // only what differs: a value the brain has once already is as git would write it
    for (const [k, v] of START_CONFIG) {
      const values = had.get(k.toLowerCase());
      if (values?.length !== 1 || values[0] !== v)
        await b.git.run(b.dir, ['config', '--local', k, v]);
    }
    await writeWhole(fb, root);
    await writeMarker(b.folder, marker);
  } catch (e) {
    await configBack().catch((r: unknown) =>
      console.error('[brain] git settings not put back', errorText(r)),
    );
    await setHeads(old.heads);
    await writeRecord(b.git, b.dir, old.record);
    throw e;
  }
  return marker;
}

/**
 * Forgets on this machine what ties a brain to its shared folder: the heads, the commits a move kept, and the record.
 * Nothing in the folder is touched. A kept commit that was never sent and is not in HEAD is a person's work: it stays
 * in the brain, as `refs/shellie/aside/<commit>`. The caller is in the brain's git queue.
 */
export async function forgetFolder(git: GitRun, dir: string): Promise<void> {
  const refsOf = async (...under: string[]) =>
    lines(
      await git.run(dir, ['for-each-ref', '--format=%(refname)', ...under]),
    );
  const heads = await refsOf(HEADS);
  for (const kept of await refsOf(KEPT)) {
    const commit = kept.slice(KEPT.length);
    const only = await git.run(dir, [
      'rev-list',
      '-n1',
      commit,
      '--not',
      'HEAD',
      ...heads,
      '--',
    ]);
    if (only.trim())
      await git.run(dir, ['update-ref', `${ASIDE}${commit}`, commit]);
  }
  for (const ref of await refsOf(HEADS, KEPT))
    await git.run(dir, ['update-ref', '-d', ref]);
  await removeRecord(git, dir);
}

/**
 * What starting a folder sets in the brain's repo: the protections of a joined one, except line endings. The git way's
 * share leaves `core.autocrlf` as it is, and so does this: changing it under a checked-out brain on Windows would
 * make every page look changed. (The share's commit identity is the caller's, which knows the install.)
 */
const START_CONFIG: [string, string][] = [
  ['core.longpaths', 'true'],
  ['core.symlinks', 'false'],
  ['core.protectNTFS', 'true'],
  ['core.protectHFS', 'true'],
  ['fetch.fsckObjects', 'true'],
  ['transfer.fsckObjects', 'true'],
];

/**
 * The brain's own settings (not the person's or the computer's), by name in lower case, each with its values in
 * order: one git for all of them.
 */
async function localConfig(
  git: GitRun,
  dir: string,
): Promise<Map<string, string[]>> {
  const out = await git.run(dir, ['config', '--local', '--null', '--list']);
  const all = new Map<string, string[]>();
  for (const entry of out.split('\0')) {
    if (!entry) continue;
    const nl = entry.indexOf('\n');
    // a name without `=` is true to git, and `--get` gives it as an empty line
    const [k, v] =
      nl < 0 ? [entry, ''] : [entry.slice(0, nl), entry.slice(nl + 1)];
    const key = k.toLowerCase();
    all.set(key, [...(all.get(key) ?? []), v]);
  }
  return all;
}

/** Puts back the brain's own values of `START_CONFIG` as `had` holds them (what `config --get` gives: the last). */
function keepStartConfigOf(
  git: GitRun,
  dir: string,
  had: Map<string, string[]>,
): () => Promise<void> {
  const old = START_CONFIG.map(
    ([k]) => [k, had.get(k.toLowerCase())?.at(-1) ?? null] as const,
  );
  return async () => {
    for (const [k, v] of old)
      if (v !== null) await git.run(dir, ['config', '--local', k, v]);
      else
        await git
          .run(dir, ['config', '--local', '--unset', k])
          .catch((e: unknown) => {
            // git says "not there" with a code of its own: anything else is trouble
            if (e instanceof GitError && e.code === 5) return null;
            throw e;
          });
  };
}

/** Notes the brain's own values of `START_CONFIG`; the function it gives puts them back. */
export async function keepStartConfig(
  git: GitRun,
  dir: string,
): Promise<() => Promise<void>> {
  return keepStartConfigOf(git, dir, await localConfig(git, dir));
}

/**
 * The settings of a joined repo, as the git way's join gives a clone (`core.autocrlf=false`) and more: the same
 * bytes on every machine, long paths on Windows, a symlink checked out as a plain file, no path git or a file system
 * would take as special, and git's object checks on every fetch.
 */
const JOIN_CONFIG: [string, string][] = [
  ['core.autocrlf', 'false'],
  ...START_CONFIG,
];

/**
 * Makes the brain at `dir` from the shared folder: a new repo on branch `main` at the line of what can be read now
 * (files that wait come in at later syncs). `dir` must hold nothing; on failure nothing is left there that was not
 * there before. Rejects when no line can be made yet, as the files have not arrived. `marker`: the folder's, when the
 * caller has read it; `onRead` hears how many of the files are in.
 */
export async function joinFolder(
  git: GitRun,
  o: {
    folder: string;
    dir: string;
    work: string;
    now: Date;
    marker?: SharedFolderInfo;
    onRead?: (read: number, of: number) => void;
  },
): Promise<SharedFolderInfo> {
  const marker = o.marker ?? (await readMarker(o.folder));
  if (!marker) throw new Error('This folder holds no shared brain.');
  const existed = await fs.readdir(o.dir).then(
    (names) => {
      if (names.length)
        throw new Error('The folder for the brain is not empty.');
      return true;
    },
    (e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return false;
      throw e;
    },
  );
  const workExisted = await pathExists(o.work);
  try {
    await fs.mkdir(o.dir, { recursive: true });
    // no template: no hooks or other files from this machine's git setup
    await git.run(o.dir, ['init', '-q', '--template=', '-b', 'main']);
    for (const [k, v] of JOIN_CONFIG)
      await git.run(o.dir, ['config', '--local', k, v]);
    const b: FolderBrain = {
      git,
      dir: o.dir,
      folder: o.folder,
      work: o.work,
      // reads only: it writes nothing in the folder
      installDir: '',
      root: marker.root,
    };
    await withBrainGit(o.dir, async () => {
      await readChangeFiles(b, { now: o.now, onRead: o.onRead });
      const line = await computeLine(b);
      if (!line)
        throw new Error(
          "The brain's files have not arrived in this folder yet: wait for OneDrive to finish, then join again.",
        );
      await git.run(o.dir, ['reset', '-q', '--hard', line]);
    });
    // the git way's join check: what the folder holds must be a brain
    if (!(await isBrainFolder(o.dir)))
      throw new Error('What this folder holds is not a brain.');
    return marker;
  } catch (e) {
    // the first error says what went wrong; a cleanup that fails is only logged
    const cleanupFailed = (r: unknown) =>
      console.error('[brain] folder join cleanup failed', errorText(r));
    if (existed)
      for (const n of await fs.readdir(o.dir).catch(() => []))
        await removeTree(path.join(o.dir, n)).catch(cleanupFailed);
    else await removeTree(o.dir).catch(cleanupFailed);
    if (!workExisted) await removeTree(o.work).catch(cleanupFailed);
    throw e;
  }
}

/** Whether all that was not sent may be, asked as a sync asks it; nothing is written to the folder. */
export function mayBeSent(
  b: FolderBrain,
  mayStillSend: SyncOptions['mayStillSend'],
): Promise<boolean> {
  return withBrainGit(b.dir, async () => {
    for (const tip of [...(await keptOf(b)), await headOf(b.git, b.dir)])
      if (
        (await unsentOf(b, tip)).length &&
        !(await mayStillSend(await rangeOf(b, tip)))
      )
        return false;
    return true;
  });
}

/**
 * Fills an emptied folder again: a whole file of the line, so a machine can join from it alone. Only when the
 * person asks, under the same lock as a sync. `marker`: the folder's, when the caller has read it.
 */
export function fillAgain(
  b: FolderBrain,
  marker?: SharedFolderInfo,
): Promise<ChangeFile> {
  return withBrainGit(b.dir, async () => {
    await checkMarker(b, marker);
    const line = await computeLine(b);
    if (!line)
      throw new Error('This brain has nothing to fill the folder with.');
    return writeWhole(b, line);
  });
}
