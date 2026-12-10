import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  MAP_ATTEMPT_FILE,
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

/** How often the pass looks where the repositories are (a fetch each) once a pass could be due. */
const LOOK_EVERY_MS = 60 * 60 * 1000;
const NOTHING = 'Nothing in the repositories describes how the system is built';

type Attempt = { at: number; repos: Record<string, string>; found: boolean };
async function readAttempt(brainDir: string): Promise<Attempt | null> {
  try {
    const a = JSON.parse(
      await fsp.readFile(path.join(brainDir, MAP_ATTEMPT_FILE), 'utf8'),
    ) as Partial<Attempt>;
    return typeof a.at === 'number' && a.repos && typeof a.repos === 'object'
      ? { at: a.at, repos: a.repos, found: a.found !== false }
      : null;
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
  // brain id -> when the pass last looked where the repositories are.
  const lookedAt = new Map<string, number>();
  const checking = new Set<string>();

  const clear = (brain: Brain) =>
    fsp.rm(path.join(brain.path, MAP_DIR), { recursive: true, force: true });
  /** Remembered on this computer only, across restarts: a try, however it ended, is not repeated within a day. */
  const tried = async (
    brain: Brain,
    got: Gathered | undefined,
    found: boolean,
  ) => {
    const attempt: Attempt = {
      at: now(),
      repos: Object.fromEntries(
        (got?.repos ?? []).map((r) => [r.name, r.commit]),
      ),
      found,
    };
    await fsp.mkdir(path.join(brain.path, 'brain'), { recursive: true });
    await fsp
      .writeFile(
        path.join(brain.path, MAP_ATTEMPT_FILE),
        JSON.stringify(attempt),
      )
      .catch(() => undefined);
  };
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
        // A person asked: the map is then drawn from what the brain itself says.
        if (!job.background) return '/map []';
        // Read, and nothing in them for the map: said, and not tried again until one of them moves.
        if (got.repos.length) {
          got.notes.push(NOTHING);
          await tried(b, got, false);
        }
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
      const got = given.get(job.id);
      given.delete(job.id);
      const b = d.brains.get(job.brainId);
      if (!b) return;
      await clear(b);
      // The try that found nothing wrote its own note in promptFor.
      if (!got?.notes.includes(NOTHING)) await tried(b, got, true);
    },

    /** Queues the brain's map job when one is due; settles once queued or skipped. */
    mapPass: async (id: string): Promise<void> => {
      if (checking.has(id)) return;
      checking.add(id);
      try {
        const b = d.brains.get(id);
        if (!b || b.archived || !b.options.mapByItself || !mapReady(b)) return;
        if (!d.automatic(id)) return;
        if (anyPending(id)) return;
        const repos = d.repos(b);
        if (!repos.length) return;
        // A time in the future (another computer's clock) counts as long ago.
        const recent = (at: number) => at <= now() && now() - at < MAP_EVERY_MS;
        const attempt = await readAttempt(b.path);
        if (attempt && recent(attempt.at)) return;
        const record = await readMapFile(b.path);
        if (record && recent(Date.parse(record.at))) return;
        const looked = lookedAt.get(id);
        if (looked !== undefined && now() - looked < LOOK_EVERY_MS) return;
        lookedAt.set(id, now());
        const at = await d.commits(repos);
        const differs = (from: Record<string, string> | undefined) =>
          Object.entries(at).some(([name, commit]) => from?.[name] !== commit);
        // Moved since the record, and, when the last try found nothing to read, since that try too.
        const moved =
          differs(record?.repos) &&
          (!attempt || attempt.found || differs(attempt.repos));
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
