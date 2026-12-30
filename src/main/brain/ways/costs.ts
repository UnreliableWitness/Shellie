/**
 * What ended work cost, kept beside the brain on this computer: a file in the brain's git folder, which no commit, push
 * or bundle takes along. The record of the work itself (`sources/way-uses/`) goes to everyone who can read the brain, a
 * customer too, so it does not say it. By that record's file, as a Shellie from before 2026-12-30 wrote it there and
 * what is taken out of a colleague's record is kept as well (`cleanCosts`).
 */
import path from 'node:path';
import { z } from 'zod';
import type { WayUse } from '../../../shared/ways';
import { readTextIfExists, writeJsonAtomic } from '../../fsRetry';
import { fileCache } from '../fileCache';
import { gitDirOnDisk } from '../share/onDisk';

export type WorkCost = NonNullable<WayUse['cost']>;
type Costs = ReadonlyMap<string, WorkCost>;

const FileSchema = z.object({
  format: z.literal(1),
  costs: z.record(
    z.string(),
    z.object({ tokens: z.number(), eur: z.number().nullable() }),
  ),
});

/** Null for a brain that has no git folder of its own: there is no place to keep it then. */
const costsFile = async (dir: string): Promise<string | null> => {
  const gitDir = await gitDirOnDisk(dir);
  return gitDir && path.join(gitDir, 'shellie-way-costs.json');
};

/** What a damaged file held is lost: figures only, so it starts again. */
const costsOf = (text: string): Costs => {
  try {
    return new Map(Object.entries(FileSchema.parse(JSON.parse(text)).costs));
  } catch {
    return new Map();
  }
};
const kept = fileCache<Costs>();

/** What work cost by the file of its record; none when that cannot be read now. */
export async function readCosts(dir: string): Promise<Costs> {
  try {
    const file = await costsFile(dir);
    return file === null ? new Map() : await kept.read(file, costsOf);
  } catch {
    return new Map();
  }
}

/**
 * Adds these to what is kept; throws when they cannot be. In a brain without a git folder of its own nothing is kept.
 * Run with the brain's git held.
 */
export async function keepCosts(dir: string, more: Costs): Promise<void> {
  if (!more.size) return;
  const file = await costsFile(dir);
  if (file === null) return;
  const text = await readTextIfExists(file);
  const costs = new Map([...(text === null ? [] : costsOf(text)), ...more]);
  await writeJsonAtomic(file, {
    format: 1,
    costs: Object.fromEntries(costs),
  });
}
