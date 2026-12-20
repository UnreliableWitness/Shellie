/**
 * Writing and reading a brain's change files: git bundles in the shared folder. The heads are the independent newest
 * commits of everything read and sent; each is a ref named after its commit (`refs/shellie/heads/<commit>`), so git
 * never prunes its objects.
 */
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { GitError, GitTimeoutError } from '../../../services/GitClient';
import { lines, READ_FLAGS, type GitRun } from '../gitUtil';
import {
  CHANGES_DIR,
  changeFileName,
  LINE_MERGER,
  listChangeFiles,
  parseChangeFileName,
  type ChangeFile,
} from './layout';
import { readRecord, writeRecord } from './record';

export type FolderBrain = {
  git: GitRun;
  /** the brain */
  dir: string;
  /** 'Shellie brain - X' */
  folder: string;
  /** scratch folder of this brain, outside it and outside the shared folder */
  work: string;
  installDir: string;
  root: string;
};

export const HEADS = 'refs/shellie/heads/';
const OUT = 'refs/shellie/out';
const IN = 'refs/shellie/in';
const READ_LIMIT_MS = 60_000;
/** After this many files ran past the limit in one call, the rest wait for the next: each costs a whole limit. */
const MAX_TIMEOUTS = 2;
/** A killed fetch must never be in the middle of maintenance. */
const NO_UPKEEP = ['-c', 'gc.auto=0', '-c', 'maintenance.auto=false'];
/** What git says when this machine, not the file, is the trouble. */
const LOCAL_TROUBLE =
  /No space left|ENOSPC|Disk quota|Read-only file system|cannot lock ref|Unable to create '.*\.lock'|unable to write|insufficient permission/i;

const codeOf = (e: unknown): string | undefined =>
  (e as NodeJS.ErrnoException | null)?.code;

/**
 * Runs a git check whose exit code 1 means "no": true on 0, false on 1, and any other failure (a broken repo, git
 * missing) throws, so it is never taken for an answer.
 */
export async function check(b: FolderBrain, args: string[]): Promise<boolean> {
  try {
    await b.git.run(b.dir, args);
    return true;
  } catch (e) {
    if (e instanceof GitError && e.code === 1) return false;
    throw e;
  }
}

export async function headsOf(b: FolderBrain): Promise<string[]> {
  const out = await b.git.run(b.dir, [
    'for-each-ref',
    '--format=%(objectname)',
    HEADS,
  ]);
  return [...new Set(lines(out))].sort();
}

/**
 * Whether a merge adds nothing of its own: its tree is what git merges its two parents into. Anything else (a
 * clash resolved by hand, an octopus, a git without `merge-tree --write-tree`) says no.
 */
async function cleanMerge(
  b: FolderBrain,
  tree: string,
  parents: string[],
): Promise<boolean> {
  if (parents.length !== 2) return false;
  try {
    const out = await b.git.run(b.dir, [
      'merge-tree',
      '--write-tree',
      ...parents,
    ]);
    return out.split('\n')[0].trim() === tree;
  } catch {
    return false;
  }
}

/**
 * The brain's own commits up to `tip` no head holds. Merges the line made are left out, as joining heads is not
 * news, and so are merges that add nothing of their own; a merge a person resolved by hand counts, so that what they
 * chose is sent and never dropped by a move to the line.
 */
export async function unsentOf(
  b: FolderBrain,
  tip = 'HEAD',
): Promise<string[]> {
  const heads = await headsOf(b);
  const rows = lines(
    await b.git.run(b.dir, [
      ...READ_FLAGS,
      'log',
      '--format=%H%x09%T%x09%ae%x09%P',
      tip,
      ...(heads.length ? ['--not', ...heads] : []),
      '--',
    ]),
  );
  const out: string[] = [];
  for (const row of rows) {
    const [commit, tree, email, parentText] = row.split('\t');
    const parents = (parentText ?? '').split(' ').filter(Boolean);
    if (parents.length > 1) {
      if (email === LINE_MERGER.email) continue;
      if (await cleanMerge(b, tree, parents)) continue;
    }
    out.push(commit);
  }
  return out;
}

/**
 * Makes `added` part of the heads. The new ref goes in before any ref it contains comes out, so a crash half-way
 * loses nothing (a head too many is harmless).
 */
async function addHead(b: FolderBrain, added: string): Promise<void> {
  const old = await headsOf(b);
  const next = lines(
    await b.git.run(b.dir, ['merge-base', '--independent', ...old, added]),
  );
  for (const h of next)
    if (!old.includes(h))
      await b.git.run(b.dir, ['update-ref', `${HEADS}${h}`, h]);
  for (const h of old)
    if (!next.includes(h))
      await b.git.run(b.dir, ['update-ref', '-d', `${HEADS}${h}`]);
}

/**
 * The first 12 characters of every commit inside a head: a name whose tip is here was read already (only a hint, as
 * names carry no more). One call, so a join past a starting point costs no git call per file in it.
 */
async function insideHeads(b: FolderBrain): Promise<Set<string>> {
  const heads = await headsOf(b);
  if (!heads.length) return new Set();
  const out = await b.git.run(b.dir, ['rev-list', ...heads, '--']);
  return new Set(lines(out).map((c) => c.slice(0, 12)));
}

/** The highest number in this install's own folder; 0 when it has none yet. Any other error rejects. */
async function highestInFolder(own: string): Promise<number> {
  let names: string[];
  try {
    names = await fs.readdir(own);
  } catch (e) {
    if (codeOf(e) === 'ENOENT') return 0;
    throw e;
  }
  return Math.max(0, ...names.map((n) => parseChangeFileName(n)?.seq ?? 0));
}

/**
 * Puts a copy of `from` at `to` unless something is there: a hard link, or where the volume has none an exclusive
 * copy, so nothing is ever replaced (a rename would). False when `to` is taken.
 */
export async function placeNew(from: string, to: string): Promise<boolean> {
  try {
    await fs.link(from, to);
  } catch (e) {
    if (codeOf(e) === 'EEXIST') return false;
    try {
      await fs.copyFile(from, to, constants.COPYFILE_EXCL);
    } catch (e2) {
      if (codeOf(e2) === 'EEXIST') return false;
      throw e2;
    }
  }
  return true;
}

/** Puts `temp` under the first free name from `seq` on, never replacing a file. */
async function placeAsNew(
  temp: string,
  nameFor: (seq: number) => string,
  seq: number,
): Promise<{ seq: number; name: string }> {
  for (; ; seq++) {
    const name = nameFor(seq);
    if (await placeNew(temp, path.join(path.dirname(temp), name)))
      return { seq, name };
  }
}

/** Removes bundles a cut-off write of this brain left in `work`. */
async function clearOwnLeftovers(work: string): Promise<void> {
  const names = await fs.readdir(work).catch((e: unknown) => {
    if (codeOf(e) === 'ENOENT') return [] as string[];
    throw e;
  });
  for (const n of names)
    if (/^out-.*\.bundle$/.test(n))
      await fs.rm(path.join(work, n), { force: true });
}

/**
 * Writes the commits up to `commit` that no head holds as one change file (all of them when `whole`), then makes
 * `commit` a head. The number is one above the highest in the folder and the record, and a name that is there is
 * never replaced. Rejects when there is nothing to send: ask `unsentOf` first.
 */
export async function writeChangeFile(
  b: FolderBrain,
  commit: string,
  o: { whole?: boolean } = {},
): Promise<ChangeFile> {
  const whole = o.whole ?? false;
  const heads = await headsOf(b);
  const not = whole || !heads.length ? [] : ['--not', ...heads];
  const count = Number(
    (await b.git.run(b.dir, ['rev-list', '--count', commit, ...not])).trim(),
  );
  if (count === 0)
    throw new Error(
      'Nothing to send: every commit is in a change file already.',
    );

  await clearOwnLeftovers(b.work);
  await fs.mkdir(b.work, { recursive: true });
  const built = path.join(b.work, `out-${randomUUID()}.bundle`);
  const own = path.join(b.folder, CHANGES_DIR, b.installDir);
  try {
    await b.git.run(b.dir, ['update-ref', OUT, commit]);
    await b.git.run(b.dir, ['bundle', 'create', built, OUT, ...not]);
    const record = await readRecord(b.git, b.dir);
    const first = Math.max(record.lastSeq, await highestInFolder(own)) + 1;
    await fs.mkdir(own, { recursive: true });
    // a name starting with '.' is ignored by readers
    const temp = path.join(own, `.${randomUUID()}.tmp`);
    let placed: { seq: number; name: string };
    try {
      await fs.copyFile(built, temp);
      placed = await placeAsNew(
        temp,
        (n) => changeFileName(n, commit, whole),
        first,
      );
    } finally {
      // also when placing failed, or OneDrive uploads it; one that stays (a lock) must not fail the write
      await fs.rm(temp, { force: true }).catch(() => undefined);
    }
    const { seq, name } = placed;

    await addHead(b, commit);
    const rel = `${b.installDir}/${name}`;
    await writeRecord(b.git, b.dir, {
      ...record,
      lastSeq: seq,
      read: [...record.read, rel],
    });
    return {
      rel,
      installDir: b.installDir,
      seq,
      tip: commit.slice(0, 12),
      whole,
    };
  } finally {
    await fs.rm(built, { force: true });
    await b.git.run(b.dir, ['update-ref', '-d', OUT]).catch(() => undefined);
  }
}

type Outcome = 'read' | 'foreign' | 'waits' | 'timeout';

/** Throws when the brain repo cannot be read or git cannot run: then a failure was this machine's, not the file's. */
async function repoWorks(b: FolderBrain): Promise<void> {
  await b.git.run(b.dir, ['rev-parse', '--git-dir']);
  await b.git.run(b.dir, ['for-each-ref', '--count=1']);
}

/**
 * Runs git on the change file by the file's deadline; a time-out is the file's trouble (a cloud-only file offline),
 * not an error. git gets a process group of its own, so the time limit also stops the helpers it started.
 */
async function onFile(
  b: FolderBrain,
  args: string[],
  deadline: number,
  signal?: AbortSignal,
): Promise<'ok' | 'timeout' | GitError> {
  const left = deadline - Date.now();
  if (left <= 0) return 'timeout';
  try {
    // git's own words in English, the ones LOCAL_TROUBLE knows, whatever this machine's language
    await b.git.run(b.dir, args, {
      timeoutMs: left,
      ownGroup: true,
      signal,
      env: { LC_ALL: 'C' },
    });
    return 'ok';
  } catch (e) {
    if (e instanceof GitTimeoutError) return 'timeout';
    if (e instanceof GitError && e.code !== null) return e;
    throw e;
  }
}

/**
 * Reads one file where it is: git is a process of its own that the time limit can kill. `bundle verify` tells a file
 * that cannot be read yet (prerequisites missing, cut short, locked) from a broken repo; a fetch failure after a good
 * verify is the file's unless git said this machine is the trouble or the repo no longer works. Trouble on this
 * machine throws.
 */
async function readOne(
  b: FolderBrain,
  file: string,
  ms: number,
  signal?: AbortSignal,
): Promise<Outcome> {
  // one deadline for the verify and the fetch, so a file costs at most one limit
  const deadline = Date.now() + ms;
  const verify = ['bundle', 'verify', '--quiet', file];
  const verified = await onFile(b, verify, deadline, signal);
  if (verified === 'timeout') return 'timeout';
  if (verified !== 'ok') {
    await repoWorks(b);
    return 'waits';
  }
  // calls on one brain never overlap, so a lock here is ours, left by a killed fetch
  await fs.rm(
    path.resolve(
      b.dir,
      (
        await b.git.run(b.dir, ['rev-parse', '--git-path', `${IN}.lock`])
      ).trim(),
    ),
    { force: true },
  );
  await b.git.run(b.dir, ['update-ref', '-d', IN]);
  try {
    const fetched = await onFile(
      b,
      [
        ...NO_UPKEEP,
        '-c',
        'fetch.fsckObjects=true',
        'fetch',
        '--quiet',
        '--no-write-fetch-head',
        file,
        `+${OUT}:${IN}`,
      ],
      deadline,
      signal,
    );
    if (fetched === 'timeout') return 'timeout';
    if (fetched !== 'ok') {
      if (LOCAL_TROUBLE.test(fetched.stderr)) throw fetched;
      await repoWorks(b);
      // git named no trouble here: the file changed since the verify, or its pack is damaged where verify does not read
      return 'waits';
    }
    const tip = (
      await b.git.run(b.dir, ['rev-parse', `${IN}^{commit}`])
    ).trim();
    // without root in the repo after a good fetch, the file cannot be built on it
    const hasRoot = await check(b, [
      'rev-parse',
      '--verify',
      '--quiet',
      `${b.root}^{commit}`,
    ]);
    if (!hasRoot) return 'foreign';
    if (!(await check(b, ['merge-base', '--is-ancestor', b.root, tip])))
      return 'foreign';
    await addHead(b, tip);
    return 'read';
  } finally {
    await b.git.run(b.dir, ['update-ref', '-d', IN]).catch(() => undefined);
  }
}

/**
 * Reads every change file not read before. Whole files go first, and files that already waited go after new ones,
 * so stuck files never keep new ones out; after two time-outs the files not tried yet wait for the next call. A file
 * whose tip is already inside a head counts as read unopened. Passes repeat until one reads nothing new, so the
 * order files arrive in does not matter. A file that cannot be read yet waits (with when it first could not); a
 * foreign one (not built on `root`) is never tried again. One bad file never stops the others; trouble on this
 * machine rejects, after keeping what was read; so does a folder that cannot be listed. A file `skip` says yes to
 * is not opened and waits; `timedOut` names those that ran past the limit. `signal` stops git while it reads a file,
 * and rejects. `onRead` hears how many of the files are done, first with none.
 */
export async function readChangeFiles(
  b: FolderBrain,
  o: {
    now: Date;
    timeoutMs?: number;
    skip?: (f: ChangeFile) => boolean | Promise<boolean>;
    signal?: AbortSignal;
    onRead?: (read: number, of: number) => void;
  },
): Promise<{
  read: ChangeFile[];
  waiting: { file: ChangeFile; since: string }[];
  foreign: ChangeFile[];
  timedOut: ChangeFile[];
}> {
  const ms = o.timeoutMs ?? READ_LIMIT_MS;
  const record = await readRecord(b.git, b.dir);
  const done = new Set(record.read);
  const files = (await listChangeFiles(b.folder)).filter(
    (f) => !done.has(f.rel),
  );
  const rank = (f: ChangeFile) =>
    (f.rel in record.waiting ? 2 : 0) + (f.whole ? 0 : 1);
  // Whole files newest first (by the date in the listing, then the number), so a join opens one starting point and
  // finds the older ones inside it.
  const dated = new Map<string, number>();
  for (const f of files)
    if (f.whole)
      dated.set(
        f.rel,
        await fs
          .stat(path.join(b.folder, CHANGES_DIR, f.rel))
          .then((s) => s.mtimeMs)
          .catch(() => 0),
      );
  const newer = (x: ChangeFile, y: ChangeFile) =>
    x.whole && y.whole
      ? (dated.get(y.rel) ?? 0) - (dated.get(x.rel) ?? 0) || y.seq - x.seq
      : 0;
  let open = [...files].sort((x, y) => rank(x) - rank(y) || newer(x, y));

  const read: ChangeFile[] = [];
  const foreign: ChangeFile[] = [];
  const timedOut = new Set<ChangeFile>();
  const skipped = new Set<ChangeFile>();
  const tell = () => o.onRead?.(read.length + foreign.length, files.length);
  /** After trouble on this machine, files keep the waiting they had: their own trouble was not seen. */
  const save = (failed: boolean) =>
    writeRecord(b.git, b.dir, {
      ...record,
      read: [
        ...record.read,
        ...read.map((f) => f.rel),
        ...foreign.map((f) => f.rel),
      ],
      waiting: Object.fromEntries(
        open
          .filter((f) => !read.includes(f) && !foreign.includes(f))
          .filter((f) => !failed || f.rel in record.waiting)
          .map((f) => [f.rel, record.waiting[f.rel] ?? o.now.toISOString()]),
      ),
    });

  try {
    tell();
    let known = await insideHeads(b);
    for (let progress = true; progress;) {
      progress = false;
      const left: ChangeFile[] = [];
      for (const f of open) {
        if (known.has(f.tip)) {
          read.push(f);
          tell();
          continue;
        }
        if (
          skipped.has(f) ||
          timedOut.has(f) ||
          timedOut.size >= MAX_TIMEOUTS
        ) {
          left.push(f);
          continue;
        }
        if (await o.skip?.(f)) {
          skipped.add(f);
          left.push(f);
          continue;
        }
        // an absolute path: git takes it as a local file, never as a remote or an option
        const outcome = await readOne(
          b,
          path.resolve(b.folder, CHANGES_DIR, f.rel),
          ms,
          o.signal,
        );
        if (outcome === 'read') {
          read.push(f);
          progress = true;
          known = await insideHeads(b);
          tell();
        } else if (outcome === 'foreign') {
          foreign.push(f);
          tell();
        } else {
          if (outcome === 'timeout') timedOut.add(f);
          left.push(f);
        }
      }
      open = left;
    }
  } catch (e) {
    // the first error is the one that says what went wrong
    await save(true).catch(() => undefined);
    throw e;
  }
  await save(false);
  return {
    read,
    waiting: open.map((file) => ({
      file,
      since: record.waiting[file.rel] ?? o.now.toISOString(),
    })),
    foreign,
    timedOut: [...timedOut],
  };
}
