/**
 * The exchange (the Teams-folder spec, "Sending" to "Starting points"): the one sync a machine does with a brain's
 * shared folder, and starting a folder, joining from one and filling an emptied one again. In the shared folder only
 * files are added; the brain folder changes at most once per sync, and never over a person's uncommitted file.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { removeTree } from '../../../fsRetry';
import { GitError } from '../../../services/GitClient';
import { withBrainGit } from '../../gitMutex';
import { headOf, type GitRun } from '../gitUtil';
import {
  headsOf,
  readChangeFiles,
  unsentOf,
  writeChangeFile,
  type FolderBrain,
} from './changeFiles';
import {
  listChangeFiles,
  readMarker,
  writeMarker,
  type ChangeFile,
  type SharedFolderInfo,
} from './layout';
import { computeLine } from './line';
import { dueLosses, openLosses, type Loss } from './losses';
import { readRecord, writeRecord } from './record';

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
  /** files this machine read that are gone from the folder */
  missing: number;
  /** due on this machine now */
  losses: Loss[];
  /** The sync worked, but the keeper's starting point could not be written: it is tried again at the next sync. */
  wholeError?: string;
};

export type SyncOptions = {
  me: { installId: string; keeper: boolean };
  now: Date;
  /**
   * Asked before anything is sent, with a rev-list range in the form the secrets scan takes (`unsentSecretFile`):
   * `<tip>` before any head, `<head>..<tip>`, or with several heads `<fence>..<tip>`, the fence being an unreferenced
   * commit whose parents are the heads. Read with `--no-merges`, as the scan does, it names exactly the unsent
   * commits (`unsentOf`); its merges are Shellie's own, travelling underneath. False holds the brain.
   */
  mayStillSend: (range: string) => Promise<boolean>;
};

/** A keeper writes a starting point when the folder has more than this many files since the last. */
const WHOLE_EVERY = 200;
/** A sync whose HEAD keeps moving under it gives up after this many tries; the next sync goes on. */
const MAX_TRIES = 3;

const nulSplit = (text: string): string[] => text.split('\0').filter(Boolean);

const errorText = (e: unknown): string =>
  e instanceof Error ? e.message : String(e);

/** The folder's marker, which must be there and name this brain's root; else throws, before anything is done. */
async function checkMarker(b: FolderBrain): Promise<SharedFolderInfo> {
  const marker = await readMarker(b.folder);
  if (!marker)
    throw new Error(
      "Can't find the brain's shared folder: it is gone, moved or not synced yet.",
    );
  if (marker.root !== b.root)
    throw new Error('The shared folder belongs to another brain.');
  return marker;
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
          GIT_AUTHOR_NAME: 'Shellie',
          GIT_AUTHOR_EMAIL: 'merge@install.shellie',
          GIT_COMMITTER_NAME: 'Shellie',
          GIT_COMMITTER_EMAIL: 'merge@install.shellie',
          GIT_AUTHOR_DATE: fixed,
          GIT_COMMITTER_DATE: fixed,
        },
      },
    )
  ).trim();
  return `${fence}..${tip}`;
}

/**
 * Whether a file the move from `from` to `to` would write is changed on disk: modified, staged, deleted, untracked or
 * ignored at that path, or a file or folder in the way of it. git's own words are never read: `status -z` is the same
 * in every language. This is wider than what `reset --keep` refuses: it also overwrites ignored files and brings back
 * deleted ones.
 */
async function inTheWay(
  b: FolderBrain,
  from: string,
  to: string,
): Promise<boolean> {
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
  if (!changed.length) return false;
  const local = nulSplit(
    await b.git.run(b.dir, [
      '--no-optional-locks',
      'status',
      '--porcelain=v1',
      '-z',
      '--no-renames',
      '--untracked-files=all',
      '--ignored=matching',
    ]),
  ).map((e) => e.slice(3).replace(/\/$/, ''));
  return local.some((p) =>
    changed.some(
      (c) => c === p || c.startsWith(`${p}/`) || p.startsWith(`${c}/`),
    ),
  );
}

/** Moves HEAD from `from` to `line`; 'dirty' when a person's file is in the way, any other failure throws. */
async function move(
  b: FolderBrain,
  from: string,
  line: string,
): Promise<'moved' | 'dirty'> {
  if (await inTheWay(b, from, line)) return 'dirty';
  try {
    await b.git.run(b.dir, ['reset', '-q', '--keep', line]);
  } catch (e) {
    // a file saved since the look above: refused for it, so it is the person's
    if (e instanceof GitError && (await inTheWay(b, from, line)))
      return 'dirty';
    throw e;
  }
  return 'moved';
}

/** Change files this machine read that the folder no longer lists. */
async function missingOf(b: FolderBrain): Promise<number> {
  const listed = new Set((await listChangeFiles(b.folder)).map((f) => f.rel));
  const record = await readRecord(b.git, b.dir);
  return record.read.filter((r) => !listed.has(r)).length;
}

/** Writes a whole file of `commit` and notes the folder's count of files, so the next starting point counts from it. */
async function writeWhole(b: FolderBrain, commit: string): Promise<ChangeFile> {
  const file = await writeChangeFile(b, commit, { whole: true });
  const count = (await listChangeFiles(b.folder)).length;
  await writeRecord(b.git, b.dir, {
    ...(await readRecord(b.git, b.dir)),
    filesAtLastWhole: count,
  });
  return file;
}

/** A pass ends in a result, or in starting over with what it sent and read so far. */
type Try = SyncResult | { again: true; sent: number; read: number };

/** One pass: send, read, compute the line, move. Starts over when HEAD changed after it was taken. */
async function syncOnce(b: FolderBrain, o: SyncOptions): Promise<Try> {
  // one id for the question, the file and the move
  const sha = await headOf(b.git, b.dir);
  const unsent = await unsentOf(b, sha);
  let sent = 0;
  let held = false;
  if (unsent.length) {
    if (await o.mayStillSend(await rangeOf(b, sha))) {
      await writeChangeFile(b, sha);
      sent = unsent.length;
    } else held = true;
  }

  const got = await readChangeFiles(b, { now: o.now });
  const base = {
    sent,
    read: got.read.length,
    waiting: got.waiting,
    missing: await missingOf(b),
    losses: [] as Loss[],
  };
  if (held) return { ...base, outcome: 'held', moved: false, line: null };

  const line = await computeLine(b);
  if (!line) return { ...base, outcome: 'ok', moved: false, line };
  if ((await headOf(b.git, b.dir)) !== sha)
    return { again: true, sent: base.sent, read: base.read };
  let moved = false;
  if (line !== sha) {
    if ((await move(b, sha, line)) === 'dirty')
      return { ...base, outcome: 'dirty', moved: false, line };
    moved = true;
  }

  // only now, on the line: a job runs again where its loss is
  const due = dueLosses(
    await openLosses(b.git, b.dir, line),
    o.me,
    await readRecord(b.git, b.dir),
    o.now,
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
    await checkMarker(b);
    const before = { sent: 0, read: 0 };
    for (let i = 0; i < MAX_TRIES; i++) {
      const r = await syncOnce(b, o);
      if (!('again' in r))
        return { ...r, sent: r.sent + before.sent, read: r.read + before.read };
      before.sent += r.sent;
      before.read += r.read;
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
export async function startFolder(
  b: Omit<FolderBrain, 'root'>,
  info: Omit<SharedFolderInfo, 'format' | 'root'>,
): Promise<SharedFolderInfo> {
  return withBrainGit(b.dir, async () => {
    const there = await readMarker(b.folder).catch(() => 'unreadable');
    if (there !== null)
      throw new Error('This folder already has a shared brain.');
    const root = await headOf(b.git, b.dir);
    const parents = (
      await b.git.run(b.dir, ['rev-list', '--parents', '-n1', root])
    )
      .trim()
      .split(' ');
    if (parents.length !== 1)
      throw new Error('A shared folder starts from a brain with one commit.');
    await writeWhole({ ...b, root }, root);
    const marker: SharedFolderInfo = { format: 1, ...info, root };
    await writeMarker(b.folder, marker);
    return marker;
  });
}

/**
 * The settings of a joined repo, as the git way's join gives a clone (`core.autocrlf=false`) and more: the same
 * bytes on every machine, long paths on Windows, a symlink checked out as a plain file, no path git or a file system
 * would take as special, and git's object checks on every fetch.
 */
const JOIN_CONFIG: [string, string][] = [
  ['core.autocrlf', 'false'],
  ['core.longpaths', 'true'],
  ['core.symlinks', 'false'],
  ['core.protectNTFS', 'true'],
  ['core.protectHFS', 'true'],
  ['fetch.fsckObjects', 'true'],
  ['transfer.fsckObjects', 'true'],
];

/**
 * Makes the brain at `dir` from the shared folder: a new repo on branch `main` at the line of what can be read now
 * (files that wait come in at later syncs). `dir` must hold nothing; on failure nothing is left there that was not
 * there before. Rejects when no line can be made yet, as the files have not arrived.
 */
export async function joinFolder(
  git: GitRun,
  o: { folder: string; dir: string; work: string; now: Date },
): Promise<SharedFolderInfo> {
  const marker = await readMarker(o.folder);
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
      await readChangeFiles(b, { now: o.now });
      const line = await computeLine(b);
      if (!line)
        throw new Error(
          "The brain's files have not arrived in this folder yet: wait for OneDrive to finish, then join again.",
        );
      await git.run(o.dir, ['reset', '-q', '--hard', line]);
    });
    return marker;
  } catch (e) {
    // the first error says what went wrong; a cleanup that fails is only logged
    const cleanupFailed = (r: unknown) =>
      console.error('[brain] folder join cleanup failed', errorText(r));
    if (existed)
      for (const n of await fs.readdir(o.dir).catch(() => []))
        await removeTree(path.join(o.dir, n)).catch(cleanupFailed);
    else await removeTree(o.dir).catch(cleanupFailed);
    throw e;
  }
}

/**
 * Fills an emptied folder again: a whole file of the line, so a machine can join from it alone. Only when the
 * person asks, under the same lock as a sync.
 */
export function fillAgain(b: FolderBrain): Promise<ChangeFile> {
  return withBrainGit(b.dir, async () => {
    await checkMarker(b);
    const line = await computeLine(b);
    if (!line)
      throw new Error('This brain has nothing to fill the folder with.');
    return writeWhole(b, line);
  });
}
