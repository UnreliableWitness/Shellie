/** Names and the marker of a brain's shared folder: the files Shellie adds there and how it finds them again. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { readTextIfExists, writeJsonAtomic } from '../../../fsRetry';
import { slugify } from '../../sourceFile';

/** Who makes every merge of the line: the same on every machine, and never a person. */
export const LINE_MERGER = { name: 'Shellie', email: 'merge@install.shellie' };

/** The folder inside the shared folder that holds the marker and one subfolder per install. */
export const CHANGES_DIR = 'Shellie';
export const MARKER = 'brain.json';

/** Written once at share. `root`: the share commit; a change file not built on it is not of this brain. */
export type SharedFolderInfo = {
  format: 1;
  id: string;
  name: string;
  organizationUrl: string;
  project: string;
  root: string;
  sharedBy: string;
  sharedAt: string;
  /** The repository its GitHub project was made from. */
  repository?: string;
};

export type ChangeFile = {
  /** '<install dir>/<name>' */
  rel: string;
  installDir: string;
  seq: number;
  /** 12 hex */
  tip: string;
  whole: boolean;
};

/** The marker comes from a newer Shellie: this one must not guess at it. */
export class NewerFormatError extends Error {}

const markerShape = z.object({
  format: z.literal(1),
  id: z.string(),
  name: z.string(),
  organizationUrl: z.string(),
  project: z.string(),
  root: z.string(),
  sharedBy: z.string(),
  sharedAt: z.string(),
  repository: z.string().min(1).optional().catch(undefined),
});

/** How an install's own folder ends: the start of its id, e.g. `-3f2a9c`. */
export const installTag = (installId: string): string =>
  `-${installId
    .replace(/[^0-9a-f]/gi, '')
    .toLowerCase()
    .slice(0, 6)}`;

/** The install's own folder: the person's name and the start of the install id, e.g. `dries-3f2a9c`. */
export function installDirName(person: string, installId: string): string {
  return `${slugify(person) || 'shellie'}${installTag(installId)}`;
}

/** `000012-<12 hex>[-all].bundle`: the number keeps the order, the commit says what it reaches. */
export function changeFileName(
  seq: number,
  commit: string,
  whole: boolean,
): string {
  const n = String(seq).padStart(6, '0');
  return `${n}-${commit.slice(0, 12)}${whole ? '-all' : ''}.bundle`;
}

// nine digits at most: a longer number's next one would print as 1e+30, a name no reader takes
const NAME = /^(\d{6,9})-([0-9a-f]{12})(-all)?\.bundle$/;

/** Null for anything that is not exactly our name (OneDrive copies, temp files, files people drop). */
export function parseChangeFileName(
  name: string,
): { seq: number; tip: string; whole: boolean } | null {
  const m = NAME.exec(name);
  if (!m) return null;
  return { seq: Number(m[1]), tip: m[2], whole: m[3] !== undefined };
}

const markerPath = (folder: string): string =>
  path.join(folder, CHANGES_DIR, MARKER);

/** The marker; null when there is none. One that is there but unreadable throws, so it never reads as missing. */
export async function readMarker(
  folder: string,
): Promise<SharedFolderInfo | null> {
  const text = await readTextIfExists(markerPath(folder));
  if (text === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error(`The marker ${MARKER} in the shared folder is not JSON.`);
  }
  const format = (value as { format?: unknown } | null)?.format;
  if (typeof format === 'number' && format > 1) {
    throw new NewerFormatError(
      'The shared folder was made by a newer Shellie: update Shellie.',
    );
  }
  const parsed = markerShape.safeParse(value);
  if (!parsed.success) {
    throw new Error(`The marker ${MARKER} in the shared folder is not valid.`);
  }
  return parsed.data;
}

/** Whether a marker is there, readable or not. Asks for its name only, so OneDrive downloads nothing. */
export async function markerThere(folder: string): Promise<boolean> {
  try {
    await fs.stat(markerPath(folder));
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw e;
  }
}

/** The marker's name and those of the copies OneDrive makes of it (`brain-LAPTOP.json`), as far as they are there. */
export async function markerNames(folder: string): Promise<string[]> {
  try {
    const names = await fs.readdir(path.join(folder, CHANGES_DIR));
    return names.filter((n) => /^brain.*\.json$/i.test(n));
  } catch (e) {
    // a file named Shellie holds none either
    if (
      ['ENOENT', 'ENOTDIR'].includes(String((e as NodeJS.ErrnoException).code))
    )
      return [];
    throw e;
  }
}

/** Writes the marker once; refuses when one is there (even an unreadable one), so the first stays. */
export async function writeMarker(
  folder: string,
  info: SharedFolderInfo,
): Promise<void> {
  if (await markerThere(folder)) {
    throw new Error('This folder already has a brain marker.');
  }
  await writeJsonAtomic(markerPath(folder), info);
}

/** Whether `p` leads to a folder; false for a link to nowhere. Any other trouble rejects, so it never reads as empty. */
export async function isFolder(p: string): Promise<boolean> {
  try {
    return (await fs.stat(p)).isDirectory();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw e;
  }
}

/** The names of the install folders, sorted. Rejects when `Shellie/` is missing. */
export async function listInstallDirs(folder: string): Promise<string[]> {
  const root = path.join(folder, CHANGES_DIR);
  const dirs: string[] = [];
  for (const d of await fs.readdir(root, { withFileTypes: true })) {
    // a name starting with '.' is never an install's (OneDrive's and the system's own)
    if (d.name.startsWith('.') || d.isFile()) continue;
    // a folder OneDrive keeps in the cloud is a reparse point, which reads as a link: ask what it points at
    if (d.isDirectory() || (await isFolder(path.join(root, d.name))))
      dirs.push(d.name);
  }
  return dirs.sort();
}

/** Every change file in every install folder, by folder then number. Rejects when `Shellie/` is missing. */
export async function listChangeFiles(folder: string): Promise<ChangeFile[]> {
  const root = path.join(folder, CHANGES_DIR);
  const out: ChangeFile[] = [];
  for (const installDir of await listInstallDirs(folder)) {
    const entries = await fs.readdir(path.join(root, installDir), {
      withFileTypes: true,
    });
    const files: ChangeFile[] = [];
    for (const e of entries) {
      // not only plain files: a cloud placeholder may not read as one; git tells whether it can be read
      if (e.isDirectory()) continue;
      const p = parseChangeFileName(e.name);
      if (p) files.push({ rel: `${installDir}/${e.name}`, installDir, ...p });
    }
    files.sort((a, b) => a.seq - b.seq);
    out.push(...files);
  }
  return out;
}
