/**
 * Running again the jobs whose output lost a clash in a Teams folder: which runner job makes up for which lost
 * commits, how often a job was run again, and the commit that closes a loss. Redone work costs money, so every run
 * counts, also one that failed, and after `MAX_REDO` a loss is closed as left. Every call runs in the brain's sync
 * queue (`FolderSync`), which keeps the changes to the record apart.
 */
import type { BrainJob } from '../../../../shared/brain';
import { errorMessage } from '../../../../shared/errors';
import { PENDING } from '../../bookPass';
import { withBrainGit } from '../../gitMutex';
import { enqueueAgain, sameJob } from '../afterSync';
import { RAN_AGAIN, type SyncRunner } from '../BrainSync';
import type { GitRun } from '../gitUtil';
import { commitRedone, jobKey, type Loss } from './losses';
import { readRecord, writeRecord, type FolderRecord } from './record';

/** A job is run again at most this many times after it lost a clash. */
export const MAX_REDO = 2;

/** A runner job that makes up for lost commits; `counted` once its run is in the record (or it needs no counting). */
type Run = { key: string; commits: string[]; counted: boolean };

export class Redo {
  private readonly runs = new Map<string, Run>();

  constructor(
    private readonly git: GitRun,
    private readonly runner: () => SyncRunner,
  ) {}

  /**
   * Queues the jobs of the losses due here. Returns how many jobs were left instead, run again often enough already:
   * their losses are closed and their last run reads failed.
   */
  async start(id: string, dir: string, losses: Loss[]): Promise<number> {
    const runner = this.runner();
    const { redone } = await readRecord(this.git, dir);
    const left = new Map<string, Loss[]>();
    for (const l of losses) {
      const key = jobKey(l.job);
      const last = runner.jobs(id).find((j) => sameJob(j, l.job));
      // Queued already: it runs on the merged brain, and makes up for this loss too.
      if (last && PENDING.has(last.status)) {
        const run = this.runs.get(last.id);
        if (run) run.commits.push(l.commit);
        else
          this.runs.set(last.id, { key, commits: [l.commit], counted: true });
        continue;
      }
      const times = redone[key] ?? 0;
      let job: BrainJob | null = null;
      if (times < MAX_REDO)
        try {
          job = enqueueAgain(runner, id, l.job, last, times + 1);
        } catch (e) {
          // a commit that names a job the runner does not take: it can never run
          console.error('[brain] lost job not run again', errorMessage(e));
        }
      if (job)
        this.runs.set(job.id, { key, commits: [l.commit], counted: false });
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
    for (const [{ job }] of left.values()) {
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
   * A job ended. Well: the losses it made up for are closed. Not well: they are no longer started, so the next sync
   * starts them again. 'none' when it made up for nothing.
   */
  async ended(
    dir: string,
    job: { id: string; replayOf?: string[] },
    ok: boolean,
  ): Promise<'closed' | 'again' | 'none'> {
    const run = this.runs.get(job.id);
    const commits = run?.commits ?? job.replayOf ?? [];
    if (!commits.length) return 'none';
    this.runs.delete(job.id);
    if (run) await this.count(dir, run);
    if (ok)
      try {
        await this.close(dir, commits);
        return 'closed';
      } catch (e) {
        console.error('[brain] loss not closed', errorMessage(e));
      }
    await this.unstart(dir, commits);
    return 'again';
  }

  /** At the app's start no job is queued: what the last run of the app started and did not close starts again. */
  async reset(dir: string): Promise<void> {
    const { started } = await readRecord(this.git, dir);
    if (started.length) await this.unstart(dir, started);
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
