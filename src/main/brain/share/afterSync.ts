/**
 * What follows from a sync that brought a colleague's changes in, whichever way the brain is shared: the facts every
 * machine shares go into the record, a job that lost a clash is queued again, and notes and sources left uncaptured
 * are captured.
 */
import type { BrainJob } from '../../../shared/brain';
import { isAzureFile } from '../../../shared/brainAzure';
import { isWaysRecord } from '../../../shared/ways';
import { errorMessage } from '../../../shared/errors';
import type { GitClient } from '../../services/GitClient';
import { PENDING } from '../bookPass';
import { jobTarget, jobTargetOpts, type JobRef } from '../brainCommits';
import type { BrainStore } from '../BrainStore';
import { keptAtHead } from '../atHead';
import { readState } from '../state';
import type { SyncRunner } from './BrainSync';
import { readConfluenceFile } from './confluenceFile';
import { readShared } from './files';
import { factsFromShared, isAutomatic } from './keeper';
import { trackedStamp } from './onDisk';

type AfterSyncDeps = {
  brains: BrainStore;
  git: GitClient;
  runner: () => SyncRunner;
  changed: (brainId: string) => void;
  installId?: string;
};

/** A colleague's source still uncaptured this long after it arrived is captured by the keeper. */
const UNCAPTURED_MS = 3600_000;

export const sameJob = (j: BrainJob, r: JobRef) =>
  j.kind === r.kind && j.source === r.source && jobTarget(j) === r.target;

/** Queues a job that lost a clash at the front; `last` is its earlier run, when the runner still lists it. */
export const enqueueAgain = (
  runner: SyncRunner,
  id: string,
  ref: JobRef,
  last: BrainJob | undefined,
  replays: number,
): BrainJob =>
  runner.enqueue(id, ref.kind, ref.source, {
    front: true,
    replays,
    ...jobTargetOpts(ref.kind, ref.target),
    // The run log keeps who queued it first and why (a sync of a refresh stays on the wiki).
    ...(last?.byHand && { byHand: true }),
    ...(last?.cause && { cause: last.cause }),
  });

/**
 * The brain facts every machine shares (wiki link, last refresh and digest, skills version) as the server has them
 * now go into the record. A skills version newer than this Shellie knows stops the brain's jobs (`shellieOutdated`),
 * not its pulls.
 */
export async function copySharedFacts(
  d: AfterSyncDeps,
  id: string,
  dir: string,
): Promise<void> {
  const read = await Promise.all([
    readShared(dir),
    readConfluenceFile(dir),
  ]).catch((e: unknown) => {
    console.error('[brain] shared facts unreadable', errorMessage(e));
    return null;
  });
  const b = d.brains.get(id);
  if (!read?.[0] || !b) return;
  const change = factsFromShared(b, read[0], read[1]);
  if (!change) return;
  await d.brains.patch(id, change);
  // Jobs held for skills this Shellie did not know, or for OpenCode's, start once the brain is ready again.
  if (change.templatesVersion !== undefined) d.runner().release(id);
  d.changed(id);
}

/**
 * The source notes a merge kept for this machine's outside edits that lost a clash: captured here, where the edit
 * was made (the keeper's hour-later pick-up is for a colleague's source).
 */
export function captureNotes(
  runner: SyncRunner,
  id: string,
  notes: string[],
): void {
  for (const note of notes) {
    const pending = runner
      .jobs(id)
      .some(
        (j) =>
          j.kind === 'capture' && j.source === note && PENDING.has(j.status),
      );
    if (!pending) runner.enqueue(id, 'capture', note);
  }
}

/**
 * On the keeper's machine: sources (not the wiki mirror, not the Azure files) still uncaptured an hour after they
 * arrived, with no job of this runner on them (queued, running, or one that failed: a person retries that), are
 * captured in the background. `arrivedAt` gives when each did, in milliseconds; the time of its last commit when left
 * out.
 */
export async function pickUpUncaptured(
  d: AfterSyncDeps,
  id: string,
  dir: string,
  now: Date,
  arrivedAt: (
    waiting: string[],
  ) => Map<string, number> | Promise<Map<string, number>> = () =>
    lastCommitTimes(d.git, dir),
): Promise<void> {
  const b = d.brains.get(id);
  if (!b || !d.installId || !isAutomatic(b, d.installId)) return;
  const { state } = await readState(dir);
  if (!state) return;
  const files = await sourcesOf(d.git, dir);
  const runner = d.runner();
  const jobs = runner.jobs(id);
  const waiting = files.filter(
    (p) =>
      !state.captured[p] &&
      !jobs.some(
        (j) =>
          j.source === p && (PENDING.has(j.status) || j.status === 'failed'),
      ),
  );
  if (!waiting.length) return;
  const arrived = await arrivedAt(waiting);
  for (const p of waiting) {
    const at = arrived.get(p) ?? 0;
    if (!at || now.getTime() - at <= UNCAPTURED_MS) continue;
    runner.enqueue(id, 'capture', p, { background: true });
  }
}

/** Per brain folder, the sources git tracked, with the HEAD and index they were read at. */
const known = new Map<string, { at: string; files: string[] }>();
/** Per brain folder, when each source was last committed. */
const keptTimes = keptAtHead<Map<string, number>>();

/** The tracked sources a capture can be for; git is asked again only when HEAD or the index changed. */
async function sourcesOf(git: GitClient, dir: string): Promise<string[]> {
  const kept = known.get(dir);
  // before git: a change meanwhile makes the next look ask again
  const stamp = await trackedStamp(dir);
  const at = stamp && `${stamp.head} ${stamp.index}`;
  if (at && kept?.at === at) return kept.files;
  const raw = ['-c', 'core.quotepath=off'];
  const files = (
    await git.run(dir, [...raw, 'ls-files', '-z', '--', 'sources'])
  )
    .split('\0')
    .filter(
      (p) =>
        p.endsWith('.md') &&
        !p.startsWith('sources/wiki/') &&
        !isAzureFile(p) &&
        !isWaysRecord(p),
    );
  if (at) known.set(dir, { at, files });
  else known.delete(dir);
  return files;
}

/** `readCommitTimes`, once: after that only the new commits are read, as the log goes through the whole history. */
const lastCommitTimes = (
  git: GitClient,
  dir: string,
): Promise<Map<string, number>> =>
  keptTimes.get(
    git,
    dir,
    '',
    (rev) => readCommitTimes(git, dir, rev),
    (had, commits) => {
      const times = new Map(had);
      for (const c of commits.toReversed())
        for (const f of c.files)
          if (f.path.startsWith('sources/'))
            times.set(f.path, c.committedSecs * 1000);
      return times;
    },
  );

/** The time (milliseconds) of the newest commit that touched each path under sources/, from one `git log`. */
async function readCommitTimes(
  git: GitClient,
  dir: string,
  rev: string,
): Promise<Map<string, number>> {
  const log = await git.run(dir, [
    '-c',
    'core.quotepath=off',
    'log',
    '--format=%x01%ct',
    // A merge names the paths it made itself (a clash's `-local` source), as `git log -- <path>` shows it.
    '--cc',
    '--name-only',
    rev,
    '--',
    'sources',
  ]);
  const out = new Map<string, number>();
  // Newest first: a path's first commit is its newest.
  for (const block of log.split('\x01').slice(1)) {
    const [time, ...paths] = block.split('\n');
    for (const p of paths)
      if (p && !out.has(p)) out.set(p, Number(time.trim()) * 1000);
  }
  return out;
}
