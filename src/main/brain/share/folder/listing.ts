/** What tells, without git, whether a folder brain has anything to sync: the shared folder's files and HEAD. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { readTextIfExists } from '../../../fsRetry';
import { CHANGES_DIR, listChangeFiles, MARKER } from './layout';

/** Every change file with its size, and the marker; null when the folder cannot be listed (gone, no access). */
export type Listing = Map<string, string>;

/** `stat` calls at once: a brain of years has thousands of files. */
const STATS = 32;

export async function listingOf(folder: string): Promise<Listing | null> {
  const root = path.join(folder, CHANGES_DIR);
  try {
    const rels = (await listChangeFiles(folder)).map((f) => f.rel);
    const out: Listing = new Map();
    for (let i = 0; i < rels.length; i += STATS)
      await Promise.all(
        rels.slice(i, i + STATS).map(async (rel) => {
          const st = await fs.stat(path.join(root, rel)).catch(() => null);
          out.set(rel, String(st?.size ?? ''));
        }),
      );
    const marker = await fs.stat(path.join(root, MARKER)).catch(() => null);
    if (marker) out.set(MARKER, `${marker.size} ${marker.mtimeMs}`);
    return out;
  } catch {
    return null;
  }
}

/** Whether a listing holds a change file at all: one with only the marker was emptied. */
export const hasFiles = (l: Listing | null): boolean =>
  !!l && [...l.keys()].some((k) => k !== MARKER);

export const sameListing = (a: Listing | null, b: Listing | null): boolean =>
  a === null || b === null
    ? a === b
    : a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);

/**
 * The listing a sync leaves behind, from the one before and the one after it: the one after when only this install's
 * own new files are in between, else the one before, so a file that arrived meanwhile starts the next sync.
 */
export const settled = (
  before: Listing | null,
  after: Listing | null,
  installDir: string,
): Listing | null =>
  before &&
  after &&
  [...after].every(
    ([k, v]) => before.get(k) === v || k.startsWith(`${installDir}/`),
  )
    ? after
    : before;

/** HEAD's commit as the git dir's files say it; null when they do not (another way of keeping refs). */
export async function headOnDisk(gitDir: string): Promise<string | null> {
  const text = async (file: string) =>
    (await readTextIfExists(file).catch(() => null))?.trim() ?? null;
  const id = (s: string | null | undefined) =>
    s && /^[0-9a-f]{40,64}$/.test(s) ? s : null;
  const head = await text(path.join(gitDir, 'HEAD'));
  const ref = /^ref: (.+)$/.exec(head ?? '')?.[1];
  if (!ref) return id(head);
  // a worktree keeps its HEAD to itself and shares its branches
  const common = await text(path.join(gitDir, 'commondir'));
  const refs = common ? path.resolve(gitDir, common) : gitDir;
  const loose = await text(path.join(refs, ref));
  if (loose !== null) return id(loose);
  const packed = (await text(path.join(refs, 'packed-refs'))) ?? '';
  return id(
    packed
      .split('\n')
      .find((l) => l.trimEnd().endsWith(` ${ref}`))
      ?.split(' ')[0],
  );
}
