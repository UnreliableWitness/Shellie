import path from 'node:path';

/** What a skill run writes; committed after a job succeeds so Health does not count it as an outside edit. */
export const JOB_OUTPUT = [
  'wiki',
  'index.md',
  'log.md',
  'brain/state.json',
  'brain/pictures-skipped.json',
  'brain/book.json',
  'reads',
  'brain/reads.json',
];

/** The native path of a brain page or source given as a posix-relative path (`notes/a.md`). */
export const absPath = (brainDir: string, rel: string): string =>
  path.join(brainDir, ...rel.split('/').filter(Boolean));

/**
 * `rel` (either slash) as a normalized posix path when it lies under the brain folder `dir` (`sources`, `wiki`);
 * null for anything else, a path that climbs out with `..` included. Guards what a window asks to open or change.
 */
export function relUnder(rel: string, dir: string): string | null {
  const p = path.posix.normalize(rel.replace(/\\/g, '/'));
  return p.startsWith(`${dir}/`) && !p.startsWith(`${dir}/../`) ? p : null;
}

/** `rel` (either slash) as a normalized posix path inside the brain folder; null for an absolute path or one climbing out. */
export function brainRel(rel: string): string | null {
  const p = path.posix.normalize(rel.replace(/\\/g, '/'));
  if (!p || p === '.' || p.startsWith('/') || /^[A-Za-z]:/.test(p)) return null;
  return p === '..' || p.startsWith('../') ? null : p;
}
