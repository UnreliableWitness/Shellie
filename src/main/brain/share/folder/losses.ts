/**
 * Losses: job commits whose page lost a clash, found again from the history alone so that any machine can act on them.
 * A merge names each (`Lost: <commit> <path>`) and the commit that makes up for it names it redone (`Redone: <commit>`).
 */
import {
  MERGE_MESSAGE,
  parseJobSubject,
  REDONE_MESSAGE,
  type JobRef,
} from '../../brainCommits';
import { READ_FLAGS, type GitRun } from '../gitUtil';
import type { FolderRecord } from './record';
import { afterWorkingDay } from './workingDay';

export type Loss = {
  commit: string;
  paths: string[];
  installId: string;
  job: JobRef;
};

/** A job's count of redos is forgotten once no loss of it was open for this long. */
const KEEP_REDONE_MS = 7 * 24 * 60 * 60 * 1000;

/** A job as one text, the same for the jobs `sameJob` takes as one: at most one of source and target is set. */
export const jobKey = (j: JobRef): string =>
  `${j.kind}:${j.source ?? j.target ?? ''}`;

const INSTALL_EMAIL = /^(.+)@install\.shellie$/;
const LOST = /^Lost: ([0-9a-f]{40}) (.+)$/;
const REDONE = /^Redone: ([0-9a-f]{40})$/;
/** Merge and redone commits read in one call: bounds the output to this many bodies, far below git's 16 MB. */
const PAGE = 2000;
/** Ids named in one call: bounds the command line (Windows allows 32k characters; 100 ids are about 4k). */
const BATCH = 100;

/**
 * The losses in the history of `line` nobody has redone, oldest first (by the lost commit's date, then its id, so
 * every machine gives one order). Nothing read grows with the whole history: git picks the merge and redone commits
 * (bodies read `pageSize` at a time), then the named commits that are still open are read in batches of ids, with
 * no bodies. A named commit that is missing, outside the line's history, no job's or no install's is skipped.
 */
export async function openLosses(
  git: GitRun,
  dir: string,
  line: string,
  pageSize = PAGE,
): Promise<Loss[]> {
  // one id for every call, so the pages and the batches read the same history while a ref moves
  const tip = (
    await git.run(dir, ['rev-parse', '--verify', `${line}^{commit}`])
  ).trim();
  const paths = new Map<string, Set<string>>();
  const redone = new Set<string>();
  for (let skip = 0; ; skip += pageSize) {
    // at most `pageSize` records, each one message of a merge or redone commit
    const out = await git.run(dir, [
      ...READ_FLAGS,
      'log',
      '-z',
      '--format=%H%x00%s%x00%b',
      '--fixed-strings',
      `--grep=${MERGE_MESSAGE}`,
      `--grep=${REDONE_MESSAGE}`,
      `--max-count=${pageSize}`,
      `--skip=${skip}`,
      tip,
      '--',
    ]);
    const fields = out.split('\0');
    let records = 0;
    for (let i = 0; i + 2 < fields.length; i += 3) {
      records++;
      const subject = fields[i + 1].trim();
      for (const l of fields[i + 2].split('\n')) {
        const text = l.replace(/\r$/, '');
        if (subject === MERGE_MESSAGE) {
          const m = LOST.exec(text);
          if (m) paths.set(m[1], (paths.get(m[1]) ?? new Set()).add(m[2]));
        } else if (subject === REDONE_MESSAGE) {
          const m = REDONE.exec(text.trim());
          if (m) redone.add(m[1]);
        }
      }
    }
    if (records < pageSize) break;
  }
  const open = [...paths.keys()].filter((c) => !redone.has(c));
  const found: (Loss & { at: number })[] = [];
  for (let i = 0; i < open.length; i += BATCH) {
    const ids = open.slice(i, i + BATCH);
    const missing = ['--ignore-missing', '--no-walk=unsorted'];
    // those named that git has and the line's history lacks: not ours to redo
    const outside = new Set(
      (
        await git.run(dir, [
          ...READ_FLAGS,
          'rev-list',
          ...missing,
          ...ids,
          '--not',
          tip,
          '--',
        ])
      )
        .split('\n')
        .map((x) => x.trim()),
    );
    // at most BATCH records, with no body
    const out = await git.run(dir, [
      ...READ_FLAGS,
      'log',
      '-z',
      ...missing,
      '--format=%H%x00%ae%x00%ct%x00%s',
      ...ids,
      '--',
    ]);
    const fields = out.split('\0');
    for (let j = 0; j + 3 < fields.length; j += 4) {
      const [commit, email, at, subject] = fields.slice(j, j + 4);
      const job = parseJobSubject(subject);
      const install = INSTALL_EMAIL.exec(email)?.[1];
      if (outside.has(commit) || !job || !install) continue;
      found.push({
        commit,
        paths: [...(paths.get(commit) ?? [])].sort(),
        installId: install,
        job,
        at: Number(at),
      });
    }
  }
  found.sort((a, b) => a.at - b.at || (a.commit < b.commit ? -1 : 1));
  return found.map(({ at: _at, ...l }) => l);
}

/**
 * Which of the open losses this machine runs now: its own at once, and for the keeper any other's once the wait of
 * `keeperDue` is over, from when the keeper first saw it (not from its commit, which can be days old). Each is started
 * once: what is started and first seen is kept only while the loss is open. A job's count of redos goes once no loss
 * of it was open for a week, so an old clash does not stop a new one for ever.
 */
export function dueLosses(
  open: Loss[],
  me: { installId: string; keeper: boolean },
  record: FolderRecord,
  now: Date,
  keeperDue: (seen: Date) => Date = afterWorkingDay,
): { due: Loss[]; record: FolderRecord } {
  const seenLosses: Record<string, string> = {};
  const started = new Set<string>();
  const due: Loss[] = [];
  for (const l of open) {
    const first = record.seenLosses[l.commit];
    const seen =
      first && !Number.isNaN(Date.parse(first)) ? first : now.toISOString();
    seenLosses[l.commit] = seen;
    if (record.started.includes(l.commit)) {
      started.add(l.commit);
      continue;
    }
    if (
      l.installId === me.installId ||
      (me.keeper && now >= keeperDue(new Date(seen)))
    ) {
      due.push(l);
      started.add(l.commit);
    }
  }
  const openKeys = new Set(open.map((l) => jobKey(l.job)));
  const redone: Record<string, number> = {};
  const redoneAt: Record<string, string> = {};
  for (const [key, times] of Object.entries(record.redone)) {
    const last = record.redoneAt[key];
    const at = !last || openKeys.has(key) ? now.toISOString() : last;
    if (now.getTime() - Date.parse(at) > KEEP_REDONE_MS) continue;
    redone[key] = times;
    redoneAt[key] = at;
  }
  return {
    due,
    record: { ...record, seenLosses, started: [...started], redone, redoneAt },
  };
}

/**
 * Closes losses with one empty commit on the current branch, under the brain's own identity. It is made from HEAD's
 * tree and the branch moved to it, so a person's staged or changed files are left where they are.
 */
export async function commitRedone(
  git: GitRun,
  dir: string,
  commits: string[],
): Promise<void> {
  if (!commits.length) return;
  for (const c of commits)
    if (!/^[0-9a-f]{40}$/.test(c))
      throw new Error(`Redone: not a commit id: ${c}`);
  const head = (await git.run(dir, ['rev-parse', 'HEAD'])).trim();
  const message = `${REDONE_MESSAGE}\n\n${commits.map((c) => `Redone: ${c}`).join('\n')}\n`;
  const made = (
    await git.run(dir, [
      'commit-tree',
      `${head}^{tree}`,
      '-p',
      head,
      '-m',
      message,
    ])
  ).trim();
  await git.run(dir, ['update-ref', '-m', REDONE_MESSAGE, 'HEAD', made, head]);
}
