/**
 * The note of a scrub that has begun, in the brain's git dir (never in the Teams folder). While it is there nothing is
 * sent: a scrub that broke off, or a Shellie that died in one, leaves the value in commits that were not sent yet. It
 * names each value only by a salted hash, so doing the same scrub again is what ends it.
 */
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import type { Brain } from '../../../../shared/brain';
import { heldWords, SCRUB_AGAIN } from '../../../../shared/brainShare';
import { pathExists, writeJsonAtomic } from '../../../fsRetry';
import { scrubValues } from '../../scrub';
import type { GitRun } from '../gitUtil';
import { OWN_FOLDER, plainError } from './checks';

const NAME = 'shellie-scrub.json';
const HASH_BYTES = 32;

const shape = z.object({
  version: z.literal(1),
  values: z.array(z.object({ salt: z.string(), hash: z.string() })).min(1),
});
type Entry = z.infer<typeof shape>['values'][number];

const hashOf = promisify<string, Buffer, number, Buffer>(scrypt);
const isOf = async (e: Entry, value: string): Promise<boolean> => {
  const was = Buffer.from(e.hash, 'base64');
  const is = await hashOf(value, Buffer.from(e.salt, 'base64'), HASH_BYTES);
  return was.length === is.length && timingSafeEqual(was, is);
};

/** Whether a scrub of the brain with this git dir did not finish. No git and no lock; trouble reading counts as yes. */
export async function scrubUnfinished(gitDir: string): Promise<boolean> {
  try {
    await fs.stat(path.join(gitDir, NAME));
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== 'ENOENT';
  }
}

/** The brain's own git dir: asked from git, as a worktree's is not `.git`. */
export const gitDirOf = async (git: GitRun, dir: string): Promise<string> =>
  path.resolve(dir, (await git.run(dir, ['rev-parse', '--git-dir'])).trim());

/** Rejects with the hold's words when the brain is held, or a scrub of it did not finish, also before a sync saw that. */
export async function refuseHeld(
  git: GitRun,
  b: Pick<Brain, 'path' | 'sharing'>,
): Promise<void> {
  const gitDir = await gitDirOf(git, b.path).catch((e: unknown) => {
    throw plainError(e, OWN_FOLDER);
  });
  if (await scrubUnfinished(gitDir)) throw new Error(`${SCRUB_AGAIN}.`);
  if (b.sharing?.status === 'held') throw new Error(`${heldWords(b.sharing)}.`);
}

/**
 * Before a scrub changes anything: notes its values when `waiting` (something could be sent with them). The function
 * it gives ends the scrub: these values go from the note, also those an earlier try left, and with the last one the
 * note itself. One that cannot be understood is never changed: what it stood for is not known.
 */
export async function beginScrub(
  git: GitRun,
  dir: string,
  values: string[],
  waiting: boolean,
): Promise<() => Promise<void>> {
  const gitDir = await gitDirOf(git, dir);
  const file = path.join(gitDir, NAME);
  const there = await pathExists(file);
  if (!there && !waiting) return async () => undefined;
  const old = there ? await read(file) : [];
  if (!old) return async () => undefined;
  const mine = new Set<Entry>();
  const add: Entry[] = [];
  for (const v of scrubValues(values).names) {
    const same: Entry[] = [];
    for (const e of old) if (!mine.has(e) && (await isOf(e, v))) same.push(e);
    if (!same.length && waiting) {
      const salt = randomBytes(16);
      const hash = await hashOf(v, salt, HASH_BYTES);
      const e = {
        salt: salt.toString('base64'),
        hash: hash.toString('base64'),
      };
      same.push(e);
      add.push(e);
    }
    for (const e of same) mine.add(e);
  }
  const all = [...old, ...add];
  const write = (list: Entry[]) =>
    writeJsonAtomic(file, { version: 1, values: list });
  if (add.length) await write(all);
  return async () => {
    const left = all.filter((e) => !mine.has(e));
    if (!left.length) await fs.rm(file, { force: true });
    else if (mine.size) await write(left);
  };
}

/**
 * Removes the note though its scrub was not done again: only when the person says so, as its values can be in what is
 * sent next. False when there is none. The caller holds the brain's lock and git queue.
 */
export async function dropScrubNote(
  git: GitRun,
  dir: string,
): Promise<boolean> {
  const gitDir = await gitDirOf(git, dir);
  if (!(await scrubUnfinished(gitDir))) return false;
  await fs.rm(path.join(gitDir, NAME), { force: true });
  return true;
}

/** The note's entries; null when it is damaged. */
async function read(file: string): Promise<Entry[] | null> {
  const text = await fs.readFile(file, 'utf8');
  try {
    return shape.parse(JSON.parse(text)).values;
  } catch {
    return null;
  }
}
