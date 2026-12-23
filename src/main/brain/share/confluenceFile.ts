/**
 * A shared brain's Confluence choice, in `brain/confluence.json`: a file of its own, as an older Shellie cannot read a
 * `shared.json` with a wiki of a kind it does not know. Which of the two files counts is told by when each was chosen.
 */
import { z } from 'zod';
import {
  ConfluenceWikiSchema,
  type BrainWiki,
  type ConfluenceWiki,
} from '../../../shared/brain';
import type { SharedFacts } from '../../../shared/brainShare';
import { pathExists, readTextIfExists, writeJsonAtomic } from '../../fsRetry';
import { absPath } from '../paths';
import { parseJsonOrNull } from './gitUtil';

export const CONFLUENCE_FILE = 'brain/confluence.json';

const ConfluenceFileSchema = z.object({
  format: z.literal(1),
  confluence: ConfluenceWikiSchema.nullable(),
  /** When it was chosen. */
  at: z.string(),
});
export type ConfluenceFile = z.infer<typeof ConfluenceFileSchema>;

const fileOf = (value: unknown): ConfluenceFile | null =>
  ConfluenceFileSchema.safeParse(value).data ?? null;

/** Null when there is none, or it is not one this Shellie understands; throws when it cannot be read now. */
export async function readConfluenceFile(
  dir: string,
): Promise<ConfluenceFile | null> {
  const text = await readTextIfExists(absPath(dir, CONFLUENCE_FILE));
  return text === null ? null : fileOf(parseJsonOrNull(text));
}

/**
 * Writes the choice; without one only over a file an earlier choice left, which would count again. Says whether it
 * wrote.
 */
export async function writeConfluenceFile(
  dir: string,
  confluence: ConfluenceWiki | null,
  now: Date,
): Promise<boolean> {
  const at = absPath(dir, CONFLUENCE_FILE);
  if (!confluence && !(await pathExists(at))) return false;
  const file: ConfluenceFile = {
    format: 1,
    confluence,
    at: now.toISOString(),
  };
  await writeJsonAtomic(at, file);
  return true;
}

/** Which wiki a shared brain follows: the later choice wins; an older Shellie only ever writes `shared.json`. */
export function sharedWiki(
  shared: SharedFacts | null,
  file: ConfluenceFile | null,
): { wiki: BrainWiki | null; confluence: ConfluenceWiki | null } {
  if (file?.confluence && (!shared || file.at >= shared.updatedAt.wiki))
    return { wiki: null, confluence: file.confluence };
  return { wiki: shared?.wiki ?? null, confluence: null };
}

/** Two computers chose at once: the later choice, theirs on a tie or when only theirs can be read. */
export function mergeConfluenceFile(ours: unknown, theirs: unknown): unknown {
  const o = fileOf(ours);
  const t = fileOf(theirs);
  return o && (!t || o.at > t.at) ? ours : theirs;
}
