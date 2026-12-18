/**
 * Running again the jobs whose output lost a clash in a Teams folder: which runner job makes up for which lost
 * commits, how often a job was run again, and the commit that closes a loss. Redone work costs money, so every run
 * counts, also one that failed, and after `MAX_REDO` a loss is closed as left. Every call runs in the brain's sync
 * queue (`FolderSync`), which keeps the changes to the record apart.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { BrainJob, BrainJobKind } from '../../../../shared/brain';
import { errorMessage } from '../../../../shared/errors';
import { PENDING } from '../../bookPass';
import type { JobRef } from '../../brainCommits';
import { withBrainGit } from '../../gitMutex';
import { enqueueAgain, sameJob } from '../afterSync';
import { RAN_AGAIN, type SyncRunner } from '../BrainSync';
import type { GitRun } from '../gitUtil';
import { commitRedone, jobKey, type Loss } from './losses';
import { readRecord, writeRecord, type FolderRecord } from './record';

/**
 * A job is run again at most this many times after it lost a clash. Each machine counts its own runs; the first that
 * gets there closes the loss for everyone, as left.
 */
export const MAX_REDO = 2;

/**
 * A runner job that makes up for lost commits. `counted` once its run is in the record (or it needs no counting);
 * `end` once it ended, for as long as what that asks for could not be written down.
 */
type Run = {
  id: string;
  key: string;
  commits: string[];
  counted: boolean;
  end?: 'done' | 'failed' | 'stopped';
};

/**
 * The jobs that read their source's file. Not a retract: it runs because its source was removed, and needs only the
 * path.
 */
const READS_SOURCE: ReadonlySet<BrainJobKind> = new Set<BrainJobKind>([
  'capture',
  'lessons',
  'pictures',
]);

/** Whether a lost job can do nothing any more, as the file it reads is gone. Any other trouble is no answer: false. */
async function sourceGone(dir: string, job: JobRef): Promise<boolean> {
  if (!job.source || !READS_SOURCE.has(job.kind)) return false;
  try {
    await fs.stat(path.join(dir, job.source));
    return false;
  } catch (e) {
    const { code } = e as NodeJS.ErrnoException;
    return code === 'ENOENT' || code === 'ENOTDIR';
  }
}

export class Redo {
  private readonly runs = new Map<string, Run>();

  constructor(
    private readonly git: GitRun,
    private readonly runner: () => SyncRunner,
  ) {}

  /**
   * Queues the jobs of the losses due here. Returns how many jobs were left instead and their losses closed: run again
   * often enough already (their last run then reads failed), or about a source that is gone from the brain.
   */
  async start(id: string, dir: string, losses: Loss[]): Promise<number> {
    const runner = this.runner();
    const { redone } = await readRecord(this.git, dir);
    const left = new Map<string, Loss[]>();
    const gone = new Set<string>();
    for (const l of losses) {
      const key = jobKey(l.job);
      const last = runner.jobs(id).find((j) => sameJob(j, l.job));
      // Queued already: it runs on the merged brain, and makes up for this loss too.
      if (last && PENDING.has(last.status)) {
        const run = this.runs.get(last.id);
        if (run) run.commits.push(l.commit);
        else
          this.runs.set(last.id, {
            id,
            key,
            commits: [l.commit],
            counted: true,
          });
        continue;
      }
      const times = redone[key] ?? 0;
      let job: BrainJob | null = null;
      if (await sourceGone(dir, l.job)) gone.add(key);
      else if (times < MAX_REDO)
        try {
          job = enqueueAgain(runner, id, l.job, last, times + 1);
        } catch (e) {
          // a commit that names a job the runner does not take: it can never run
          console.error('[brain] lost job not run again', errorMessage(e));
        }
      if (job)
        this.runs.set(job.id, {
          id,
          key,
          commits: [l.commit],
          counted: false,
        });
      else left.set(key, [...(left.get(key) ?? []), l]);
    }
    if (!left.size) return 0;
    const commits = [...left.values()].flat().map((l) => l.commit);
    try {
      await this.close(dir, commits);
    } catch (e) {
      await this.unstart(dir, commits);
      throw e;
    }
    for (const [key, [{ job }]] of left) {
      if (gone.has(key)) continue;
      const last = runner.jobs(id).find((j) => sameJob(j, job));
      if (last) runner.fail(id, last.id, RAN_AGAIN);
    }
    return left.size;
  }

  /** Counts the runs that began since the last call: a job asks for a sync right before its agent starts. */
  async begun(id: string, dir: string): Promise<void> {
    for (const j of this.runner().jobs(id)) {
      const run = j.status === 'running' ? this.runs.get(j.id) : undefined;
      if (run) await this.count(dir, run);
    }
  }

  /**
   * Notes how a job ended, at once and from the job itself: a sync already waiting its turn then knows, also when the
   * runner lists the job no longer (it keeps a limited number). False when it made up for nothing.
   */
  note(job: Pick<BrainJob, 'id' | 'status' | 'startedAt'>): boolean {
    const run = this.runs.get(job.id);
    const { status } = job;
    if (
      !run ||
      (status !== 'done' && status !== 'failed' && status !== 'stopped')
    )
      return false;
    run.end = status;
    // Stopped while it still waited: nothing ran, nothing was paid.
    if (status === 'stopped' && !job.startedAt) run.counted = true;
    return true;
  }

  /**
   * Does what the noted end of a job asks for. Done: the losses it made up for are closed. Failed: they are no longer
   * started, so a later sync starts them again. Stopped by a person: they are closed as left, as nothing may start it
   * again by itself. 'later' when that could not be written down, which the next sync does (`tidy`), never by running
   * the job again; 'none' when a sync did it already.
   */
  async ended(
    dir: string,
    jobId: string,
  ): Promise<'closed' | 'left' | 'again' | 'later' | 'none'> {
    const run = this.runs.get(jobId);
    if (!run?.end) return 'none';
    const { end } = run;
    try {
      await this.settle(dir, jobId, run);
    } catch (e) {
      console.error('[brain] end of a lost job', errorMessage(e));
      return 'later';
    }
    return end === 'done' ? 'closed' : end === 'stopped' ? 'left' : 'again';
  }

  /**
   * Before each sync: ends that could not be written down are, and a loss noted as started that no job here makes up
   * for (the app was closed, the job was dropped while it waited, a sync broke off) starts again. Returns how many jobs
   * were left.
   */
  async tidy(id: string, dir: string): Promise<number> {
    let left = 0;
    const listed = new Set(
      this.runner()
        .jobs(id)
        .map((j) => j.id),
    );
    const covered = new Set<string>();
    for (const [jobId, run] of this.runs) {
      if (run.id !== id) continue;
      if (run.end)
        try {
          await this.settle(dir, jobId, run);
          if (run.end === 'stopped') left++;
          continue;
        } catch (e) {
          console.error('[brain] end of a lost job', errorMessage(e));
        }
      else if (!listed.has(jobId)) {
        this.runs.delete(jobId);
        continue;
      }
      for (const c of run.commits) covered.add(c);
    }
    const { started } = await readRecord(this.git, dir);
    const loose = started.filter((c) => !covered.has(c));
    if (loose.length) await this.unstart(dir, loose);
    return left;
  }

  /** Whether an end of this brain still has to be written down. */
  owes(id: string): boolean {
    return [...this.runs.values()].some((r) => r.id === id && r.end);
  }

  /** Writes down what a run's end asks for, then forgets the run; one that fails is kept for `tidy`. */
  private async settle(dir: string, jobId: string, run: Run): Promise<void> {
    await this.count(dir, run);
    if (run.end === 'failed') await this.unstart(dir, run.commits);
    else await this.close(dir, run.commits);
    this.runs.delete(jobId);
  }

  private close(dir: string, commits: string[]): Promise<void> {
    return withBrainGit(dir, () => commitRedone(this.git, dir, commits));
  }

  private async count(dir: string, run: Run): Promise<void> {
    if (run.counted) return;
    await this.edit(dir, (r) => ({
      redone: { ...r.redone, [run.key]: (r.redone[run.key] ?? 0) + 1 },
    }));
    run.counted = true;
  }

  private unstart(dir: string, commits: string[]): Promise<void> {
    return this.edit(dir, (r) => ({
      started: r.started.filter((c) => !commits.includes(c)),
    }));
  }

  private async edit(
    dir: string,
    change: (r: FolderRecord) => Partial<FolderRecord>,
  ): Promise<void> {
    const r = await readRecord(this.git, dir);
    await writeRecord(this.git, dir, { ...r, ...change(r) });
  }
}
