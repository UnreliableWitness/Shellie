import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  MAP_DIR,
  MAP_FILE,
  MapFileSchema,
  mapReady,
  type Brain,
  type BrainJob,
  type MapFile,
} from '../../shared/brain';
import { PENDING } from './bookPass';
import type { BrainJobRunner } from './jobs';
import type { Gathered, MapRepo } from './mapFiles';

/** A map pass by itself at most this often, and this long after one that failed. */
export const MAP_EVERY_MS = 24 * 60 * 60 * 1000;
const ENDED: ReadonlySet<BrainJob['status']> = new Set([
  'done',
  'failed',
  'stopped',
]);

/** What the last map pass read; null when none has, or the file is not one of ours. */
export async function readMapFile(brainDir: string): Promise<MapFile | null> {
  try {
    const parsed = MapFileSchema.safeParse(
      JSON.parse(await fsp.readFile(path.join(brainDir, MAP_FILE), 'utf8')),
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * The map job's hooks. `promptFor` lays the repositories' files out in the brain's folder (`.map/`, never
 * committed) and hands `/map` the list; `stamp` runs before the job's commit: the files go, and what was read is
 * recorded in `brain/map.json`, so the record is part of the same commit; `afterJob` clears up after a job that
 * did not get that far. `mapPass` is the scheduler's: one background map job when a repository moved since the
 * record, at most once a day. `runner` is read late: the runner is built with these hooks.
 */
export function createMapHooks(d: {
  brains: { get: (id: string) => Brain | undefined };
  runner: () => Pick<BrainJobRunner, 'enqueue' | 'jobs'>;
  /** The repositories of the brain's project that are Shellie's to read. */
  repos: (brain: Brain) => MapRepo[];
  /** Where each repository's base branch is now; one that cannot be read is not in it. */
  commits: (repos: MapRepo[]) => Promise<Record<string, string>>;
  gather: (repos: MapRepo[], dest: string) => Promise<Gathered>;
  /** Whether this computer runs the brain's automatic work: a local brain, or a shared one it keeps. */
  automatic: (brainId: string) => boolean;
  now?: () => number;
}) {
  const now = d.now ?? (() => Date.now());
  // job id -> what was laid out for it.
  const given = new Map<string, Gathered>();
  // brain id -> when its last map job failed.
  const failedAt = new Map<string, number>();
  const checking = new Set<string>();

  const clear = (brain: Brain) =>
    fsp.rm(path.join(brain.path, MAP_DIR), { recursive: true, force: true });
  const anyPending = (id: string) =>
    d
      .runner()
      .jobs(id)
      .some((j) => PENDING.has(j.status));

  return {
    promptFor: async (job: BrainJob): Promise<string | null | undefined> => {
      if (job.kind !== 'map') return undefined;
      const b = d.brains.get(job.brainId);
      if (!b) return null;
      await clear(b);
      const got = await d.gather(d.repos(b), path.join(b.path, MAP_DIR));
      given.set(job.id, got);
      const read = got.repos.filter((r) => r.files > 0);
      if (!read.length) {
        await clear(b);
        return null;
      }
      return `/map ${JSON.stringify(
        read.map((r) => ({ repo: r.name, commit: r.commit, files: r.files })),
      )}`;
    },

    /** What the person should know about the job's reading: repositories left out or read stale. */
    notesFor: (jobId: string): string[] => given.get(jobId)?.notes ?? [],

    /** Before the job's commit: the laid-out files go, and what was read is recorded. */
    stamp: async (job: BrainJob): Promise<void> => {
      if (job.kind !== 'map') return;
      const b = d.brains.get(job.brainId);
      const got = given.get(job.id);
      if (!b) return;
      await clear(b);
      if (!got) return;
      const before = await readMapFile(b.path);
      const file: MapFile = {
        format: 1,
        at: new Date(now()).toISOString(),
        // A repository this computer could not read keeps what an earlier pass recorded.
        repos: {
          ...before?.repos,
          ...Object.fromEntries(got.repos.map((r) => [r.name, r.commit])),
        },
      };
      await fsp.mkdir(path.join(b.path, 'brain'), { recursive: true });
      await fsp.writeFile(
        path.join(b.path, MAP_FILE),
        `${JSON.stringify(file, null, 2)}\n`,
      );
    },

    afterJob: async (job: BrainJob): Promise<void> => {
      if (job.kind !== 'map' || !ENDED.has(job.status)) return;
      given.delete(job.id);
      if (job.status === 'failed') failedAt.set(job.brainId, now());
      else failedAt.delete(job.brainId);
      const b = d.brains.get(job.brainId);
      if (b) await clear(b);
    },

    /** Queues the brain's map job when one is due; settles once queued or skipped. */
    mapPass: async (id: string): Promise<void> => {
      if (checking.has(id)) return;
      checking.add(id);
      try {
        const b = d.brains.get(id);
        if (!b || b.archived || !b.options.mapByItself || !mapReady(b)) return;
        if (!d.automatic(id)) return;
        const failed = failedAt.get(id);
        if (failed !== undefined && now() - failed < MAP_EVERY_MS) return;
        if (anyPending(id)) return;
        const repos = d.repos(b);
        if (!repos.length) return;
        const record = await readMapFile(b.path);
        if (record && now() - Date.parse(record.at) < MAP_EVERY_MS) return;
        const at = await d.commits(repos);
        const moved = Object.entries(at).some(
          ([name, commit]) => record?.repos[name] !== commit,
        );
        // Judged after the reads and queued in the same turn, so nothing queues in between.
        if (!moved || anyPending(id)) return;
        d.runner().enqueue(id, 'map', null, { background: true });
      } finally {
        checking.delete(id);
      }
    },

    /** Whether a map job of the brain is queued, running or paused. */
    passRunning: (id: string) =>
      d
        .runner()
        .jobs(id)
        .some((j) => j.kind === 'map' && PENDING.has(j.status)),
  };
}
