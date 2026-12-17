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
import type { GitRun } from '../gitUtil';
import type { FolderRecord } from './record';

export type Loss = {
  commit: string;
  paths: string[];
  installId: string;
  job: JobRef;
};

/** How long the keeper waits, from first seeing a loss, before running another machine's job. */
const KEEPER_WAIT_MS = 60 * 60 * 1000;

const INSTALL_EMAIL = /^(.+)@install\.shellie$/;
const LOST = /^Lost: ([0-9a-f]{40}) (.+)$/;
const REDONE = /^Redone: ([0-9a-f]{40})$/;
const START = '\x01';
const FIELD = '\x1f';

/**
 * The losses in the history of `line` nobody has redone, oldest first (by the lost commit's date, then its id, so
 * every machine gives one order). One git call reads the whole history. A line that names a commit that is missing,
 * is no job's or is no install's is skipped.
 */
export async function openLosses(
  git: GitRun,
  dir: string,
  line: string,
): Promise<Loss[]> {
  const out = await git.run(dir, [
    '--no-replace-objects',
    '-c',
    'log.showSignature=false',
    '-c',
    'i18n.logOutputEncoding=UTF-8',
    'log',
    `--format=${START}%H${FIELD}%ae${FIELD}%ct${FIELD}%s${FIELD}%b`,
    line,
  ]);
  type Info = { email: string; at: number; subject: string };
  const info = new Map<string, Info>();
  const paths = new Map<string, Set<string>>();
  const redone = new Set<string>();
  for (const chunk of out.split(START)) {
    if (!chunk) continue;
    const [id, email, at, subject, ...rest] = chunk.split(FIELD);
    info.set(id, { email, at: Number(at), subject: subject.trim() });
    const kind = subject.trim();
    if (kind !== MERGE_MESSAGE && kind !== REDONE_MESSAGE) continue;
    for (const l of rest.join(FIELD).split('\n')) {
      const text = l.replace(/\r$/, '');
      if (kind === MERGE_MESSAGE) {
        const m = LOST.exec(text);
        if (m) paths.set(m[1], (paths.get(m[1]) ?? new Set()).add(m[2]));
      } else {
        const m = REDONE.exec(text.trim());
        if (m) redone.add(m[1]);
      }
    }
  }
  const found: (Loss & { at: number })[] = [];
  for (const [commit, set] of paths) {
    if (redone.has(commit)) continue;
    const c = info.get(commit);
    const job = c ? parseJobSubject(c.subject) : null;
    const install = c ? INSTALL_EMAIL.exec(c.email)?.[1] : undefined;
    if (!c || !job || !install) continue;
    found.push({
      commit,
      paths: [...set].sort(),
      installId: install,
      job,
      at: c.at,
    });
  }
  found.sort((a, b) => a.at - b.at || (a.commit < b.commit ? -1 : 1));
  return found.map(({ at: _at, ...l }) => l);
}

/**
 * Which of the open losses this machine runs now: its own at once, and for the keeper any other's once an hour has
 * passed since the keeper first saw it (not since its commit, which can be days old). Each is started once: what is
 * started and first seen is kept only while the loss is open.
 */
export function dueLosses(
  open: Loss[],
  me: { installId: string; keeper: boolean },
  record: FolderRecord,
  now: Date,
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
    const mine = l.installId === me.installId;
    if (
      mine ||
      (me.keeper && now.getTime() - Date.parse(seen) >= KEEPER_WAIT_MS)
    ) {
      due.push(l);
      started.add(l.commit);
    }
  }
  return { due, record: { ...record, seenLosses, started: [...started] } };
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
