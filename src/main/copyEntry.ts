/** Reading a `copy` entry of a repository: one reading for what is copied and what agents are kept from. Pure. */

/**
 * An entry as path parts inside the repository, on either kind of slash, without empty and `.` parts; null when it is
 * empty, absolute or has a `..`.
 */
export function entryParts(entry: string): string[] | null {
  if (/^([a-zA-Z]:)?[\\/]/.test(entry)) return null;
  const parts = entry.split(/[\\/]+/).filter((s) => s !== '' && s !== '.');
  return parts.length === 0 || parts.includes('..') ? null : parts;
}

/** Git's own folder, as Windows also names it: its short name, and dots and spaces at the end left out. */
const GIT_FOLDER = /^(\.git|git~1)$/i;

/**
 * `entryParts` for what Shellie writes into its own folder; also null for a drive or stream (`:`), a part Windows
 * reads as `..` or nothing (`.. `), and git's own folder at any depth.
 */
export function entrySegments(entry: string): string[] | null {
  if (/[:\0]/.test(entry)) return null;
  const parts = entryParts(entry);
  if (!parts) return null;
  // Windows drops dots and spaces at the end of a name.
  const names = parts.map((s) => s.replace(/[. ]+$/, ''));
  return names.some((s) => s === '' || GIT_FOLDER.test(s)) ? null : parts;
}
