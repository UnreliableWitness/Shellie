/**
 * Writing and reading a brain's change files: git bundles in the shared folder. The heads are the independent newest
 * commits of everything read and sent; each is a ref, so git never prunes its objects.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathExists, renameWithRetry } from '../../../fsRetry';
import { isAncestor, succeeds, type GitRun } from '../gitUtil';
import {
  CHANGES_DIR,
  changeFileName,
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

const HEADS = 'refs/shellie/heads/';
const OUT = 'refs/shellie/out';
const IN = 'refs/shellie/in';
const COPY_LIMIT_MS = 60_000;

const lines = (text: string): string[] =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

export async function headsOf(b: FolderBrain): Promise<string[]> {
  const out = await b.git.run(b.dir, [
    'for-each-ref',
    '--format=%(objectname)',
    HEADS,
  ]);
  return [...new Set(lines(out))].sort();
}

/** The brain's own commits no head holds; merges are left out, as joining heads is not news. */
export async function unsentOf(b: FolderBrain): Promise<string[]> {
  const heads = await headsOf(b);
  return lines(
    await b.git.run(b.dir, [
      'rev-list',
      '--no-merges',
      'HEAD',
      ...(heads.length ? ['--not', ...heads] : []),
    ]),
  );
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

/** Whether a name's 12-hex tip is one commit we have inside a head: only a hint, so anything else says no. */
async function insideHead(
  b: FolderBrain,
  tip: string,
  heads: string[],
): Promise<boolean> {
  let commit: string;
  try {
    commit = (
      await b.git.run(b.dir, [
        'rev-parse',
        '--verify',
        '--quiet',
        `${tip}^{commit}`,
      ])
    ).trim();
  } catch {
    return false;
  }
  for (const h of heads)
    if (await isAncestor(b.git, b.dir, commit, h)) return true;
  return false;
}

/** The highest number in this install's own folder; 0 when it has none yet. */
async function highestInFolder(b: FolderBrain): Promise<number> {
  const own = path.join(b.folder, CHANGES_DIR, b.installDir);
  const names = await fs.readdir(own).catch(() => [] as string[]);
  return Math.max(0, ...names.map((n) => parseChangeFileName(n)?.seq ?? 0));
}

/**
 * Writes the commits up to `commit` that no head holds as one change file (all of them when `whole`), then makes
 * `commit` a head. The number is one above the highest in the folder and the record, and a name that is there is
 * never overwritten. Rejects when there is nothing to send: ask `unsentOf` first.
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

  await fs.mkdir(b.work, { recursive: true });
  const built = path.join(b.work, `out-${randomUUID()}.bundle`);
  const own = path.join(b.folder, CHANGES_DIR, b.installDir);
  try {
    await b.git.run(b.dir, ['update-ref', OUT, commit]);
    await b.git.run(b.dir, ['bundle', 'create', built, OUT, ...not]);
    await fs.mkdir(own, { recursive: true });
    // a name starting with '.' is ignored by readers until the rename
    const temp = path.join(own, `.${randomUUID()}.tmp`);
    await fs.copyFile(built, temp);
    const record = await readRecord(b.git, b.dir);
    let seq = Math.max(record.lastSeq, await highestInFolder(b)) + 1;
    while (await pathExists(path.join(own, changeFileName(seq, commit, whole))))
      seq++;
    const name = changeFileName(seq, commit, whole);
    await renameWithRetry(temp, path.join(own, name));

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
    await succeeds(b.git, b.dir, ['update-ref', '-d', OUT]);
  }
}

/**
 * Copies `from` to a fresh name in `work` within `ms`. A copy that hangs (a cloud-only file while offline) goes on
 * after the limit; its fresh name means no later call mistakes it for a finished one, and it is removed when it ends.
 */
async function copyWithin(
  from: string,
  work: string,
  ms: number,
): Promise<string | null> {
  const to = path.join(work, `in-${randomUUID()}.bundle`);
  const copy = fs.copyFile(from, to).then(
    () => true,
    () => false,
  );
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  const done = await Promise.race([copy, limit]);
  clearTimeout(timer);
  if (done) return to;
  void copy.finally(() => fs.rm(to, { force: true })).catch(() => undefined);
  return null;
}

type Outcome = 'read' | 'foreign' | 'waits' | 'stuck';

/** Fetches one file: 'waits' when it cannot be read yet, 'stuck' when it could not be copied in time (not tried again this call). */
async function readOne(
  b: FolderBrain,
  f: ChangeFile,
  ms: number,
): Promise<Outcome> {
  const copy = await copyWithin(
    path.join(b.folder, CHANGES_DIR, f.rel),
    b.work,
    ms,
  );
  if (!copy) return 'stuck';
  try {
    await succeeds(b.git, b.dir, ['update-ref', '-d', IN]);
    try {
      await b.git.run(
        b.dir,
        [
          '-c',
          'fetch.fsckObjects=true',
          'fetch',
          '--quiet',
          '--no-write-fetch-head',
          copy,
          `+${OUT}:${IN}`,
        ],
        { timeoutMs: ms },
      );
    } catch {
      return 'waits';
    }
    const tip = (
      await b.git.run(b.dir, ['rev-parse', `${IN}^{commit}`])
    ).trim();
    if (!(await isAncestor(b.git, b.dir, b.root, tip))) return 'foreign';
    await addHead(b, tip);
    return 'read';
  } finally {
    await succeeds(b.git, b.dir, ['update-ref', '-d', IN]);
    await fs.rm(copy, { force: true }).catch(() => undefined);
  }
}

/**
 * Reads every change file not read before. Whole files go first; a file whose tip is already inside a head counts
 * as read unopened. Passes repeat until one reads nothing new, so the order files arrive in does not matter. A file
 * that cannot be read yet waits (with when it first could not); a foreign one (not built on `root`) is never tried
 * again. One bad file never stops the others; a folder that cannot be listed rejects.
 */
export async function readChangeFiles(
  b: FolderBrain,
  o: { now: Date; timeoutMs?: number },
): Promise<{
  read: ChangeFile[];
  waiting: { file: ChangeFile; since: string }[];
  foreign: ChangeFile[];
}> {
  const ms = o.timeoutMs ?? COPY_LIMIT_MS;
  const record = await readRecord(b.git, b.dir);
  const done = new Set(record.read);
  const files = await listChangeFiles(b.folder);
  let open = [
    ...files.filter((f) => f.whole && !done.has(f.rel)),
    ...files.filter((f) => !f.whole && !done.has(f.rel)),
  ];
  await fs.mkdir(b.work, { recursive: true });

  const read: ChangeFile[] = [];
  const foreign: ChangeFile[] = [];
  const stuck = new Set<string>();
  for (let progress = true; progress;) {
    progress = false;
    const left: ChangeFile[] = [];
    for (const f of open) {
      if (stuck.has(f.rel)) {
        left.push(f);
        continue;
      }
      if (await insideHead(b, f.tip, await headsOf(b))) {
        read.push(f);
        continue;
      }
      let outcome: Outcome;
      try {
        outcome = await readOne(b, f, ms);
      } catch {
        outcome = 'waits';
      }
      if (outcome === 'read') {
        read.push(f);
        progress = true;
      } else if (outcome === 'foreign') foreign.push(f);
      else {
        if (outcome === 'stuck') stuck.add(f.rel);
        left.push(f);
      }
    }
    open = left;
  }

  const waiting = open.map((file) => ({
    file,
    since: record.waiting[file.rel] ?? o.now.toISOString(),
  }));
  await writeRecord(b.git, b.dir, {
    ...record,
    read: [
      ...record.read,
      ...read.map((f) => f.rel),
      ...foreign.map((f) => f.rel),
    ],
    waiting: Object.fromEntries(waiting.map((w) => [w.file.rel, w.since])),
  });
  return { read, waiting, foreign };
}
