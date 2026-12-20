/** What this machine has read from a brain's shared folder, kept in the brain's git dir (never in the folder). */
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { readTextIfExists, writeJsonAtomic } from '../../../fsRetry';
import type { GitRun } from '../gitUtil';

export type FolderRecord = {
  version: 1;
  /** Change files already taken in, as '<install dir>/<name>'. */
  read: string[];
  lastSeq: number;
  filesAtLastWhole: number;
  /** A file to when it first could not be read. */
  waiting: Record<string, string>;
  started: string[];
  seenLosses: Record<string, string>;
  /** How often this machine started each job again after a loss, by `jobKey`. */
  redone: Record<string, number>;
  /** When a loss of each job in `redone` was last open; a job without one for a week is forgotten. */
  redoneAt: Record<string, string>;
  /** Files that ran past the reading time: how often, and when last. */
  timedOut: Record<string, { tries: number; at: string }>;
};

const shape = z.object({
  version: z.literal(1),
  read: z.array(z.string()),
  lastSeq: z.number(),
  filesAtLastWhole: z.number(),
  waiting: z.record(z.string(), z.string()),
  started: z.array(z.string()),
  seenLosses: z.record(z.string(), z.string()),
  redone: z.record(z.string(), z.number()).default({}),
  redoneAt: z.record(z.string(), z.string()).default({}),
  timedOut: z
    .record(z.string(), z.object({ tries: z.number(), at: z.string() }))
    .default({}),
});

/** A record of nothing read or sent: a machine new to a folder. */
export const emptyRecord = (): FolderRecord => ({
  version: 1,
  read: [],
  lastSeq: 0,
  filesAtLastWhole: 0,
  waiting: {},
  started: [],
  seenLosses: {},
  redone: {},
  redoneAt: {},
  timedOut: {},
});

/** Where the record lives: the git dir is asked from git, as a worktree's is not `.git`. */
async function recordPath(git: GitRun, dir: string): Promise<string> {
  const rel = (
    await git.run(dir, ['rev-parse', '--git-path', 'shellie-folder.json'])
  ).trim();
  return path.resolve(dir, rel);
}

/**
 * The record; an empty one when missing or not a record (the files are then read again, which is safe). One that is
 * there but cannot be read now rejects: whoever changes the record writes it back whole, and an empty one would
 * forget how often lost work was paid for.
 */
export async function readRecord(
  git: GitRun,
  dir: string,
): Promise<FolderRecord> {
  const text = await readTextIfExists(await recordPath(git, dir));
  if (text === null) return emptyRecord();
  try {
    const parsed = shape.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : emptyRecord();
  } catch {
    return emptyRecord();
  }
}

/** Forgets the record: the brain is no longer in a folder. */
export async function removeRecord(git: GitRun, dir: string): Promise<void> {
  await fs.rm(await recordPath(git, dir), { force: true });
}

export async function writeRecord(
  git: GitRun,
  dir: string,
  r: FolderRecord,
): Promise<void> {
  await writeJsonAtomic(await recordPath(git, dir), r);
}
