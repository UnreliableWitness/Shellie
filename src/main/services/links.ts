import fsp from 'node:fs/promises';
import path from 'node:path';
import { sameName } from '../../shared/claudeProtected';
import { removeTree } from '../fsRetry';

/**
 * Removes every link in a worktree Shellie laid down, a junction on Windows too, never what it leads to, and names
 * them. The repository's own come back as plain files when git writes them again (`core.symlinks=false`). Git on Windows
 * takes a junction for a folder, so this comes before any git that cleans or adds.
 */
export async function removeLinks(work: string): Promise<string[]> {
  const found: string[] = [];
  const todo = [''];
  while (todo.length > 0) {
    const dir = todo.pop() as string;
    for (const e of await fsp.readdir(path.join(work, dir), {
      withFileTypes: true,
    })) {
      const rel = dir ? `${dir}/${e.name}` : e.name;
      const at = path.join(work, rel);
      // Windows also lists a file or folder it keeps in another way (deduplicated, in the cloud) as a link.
      const is = e.isSymbolicLink() ? await fsp.lstat(at) : e;
      if (is.isSymbolicLink()) {
        await removeTree(at);
        found.push(rel);
      } else if (is.isDirectory()) todo.push(rel);
    }
  }
  return found.sort();
}

/** Whether the path `p` is `at` or lies in it, as a disk may read their names. */
export function atOrIn(at: string, p: string): boolean {
  const names = p.split('/').map(sameName);
  return at.split('/').every((name, i) => names[i] === sameName(name));
}

/** Runs git in the folder that is looked at, with the caller's own settings. */
type Run = (args: string[]) => Promise<string>;

/** How many characters of paths go on one command line: Windows takes 32,767 in all. */
const PATHS_MAX = 20_000;

/** These paths and every folder on their way, a folder before what is in it. */
function withFolders(paths: string[]): Set<string> {
  const all = new Set<string>();
  for (const p of paths) {
    const names = p.split('/').filter((n) => n !== '');
    for (let n = 1; n <= names.length; n++)
      all.add(names.slice(0, n).join('/'));
  }
  return all;
}

/** The links the commit `rev` holds among `paths` and the folders on their way, each with the id of its text. */
export async function linksAt(
  run: Run,
  rev: string,
  paths: string[],
): Promise<Map<string, string>> {
  const all = withFolders(paths);
  const parts: string[][] = [];
  let room = 0;
  for (const p of all) {
    if (room < p.length) {
      parts.push([]);
      room = PATHS_MAX;
    }
    parts.at(-1)?.push(p);
    room -= p.length + 1;
  }
  const found = new Map<string, string>();
  for (const part of parts) {
    const out = await run([
      '--literal-pathspecs',
      'ls-tree',
      '-z',
      rev,
      '--',
      ...part,
    ]);
    for (const row of out.split('\0')) {
      const m = /^120000 blob (\S+)\t(.+)$/s.exec(row);
      // Asked for a folder and what is in it, git also names the rest of that folder.
      if (m && all.has(m[2])) found.set(m[2], m[1]);
    }
  }
  return found;
}

/** A link a run changed; `made`: the commit it started from has none there. */
type ChangedLink = { path: string; made?: true };

/**
 * What of the changed `paths` of a worktree is a link: one that `rev`, the commit it started from, holds, with whatever
 * was put in its place, and one the run `made`, which `removeLinks` took away, with whatever that took the place of.
 * Such a change is never kept: git makes a link of the text an agent wrote in the small file. `links` names each once;
 * `paths` are the changed ones, what lies in one first.
 */
export async function changedLinks(
  run: Run,
  made: string[],
  rev: string,
  paths: string[],
): Promise<{ links: ChangedLink[]; paths: string[] }> {
  const links = new Map<string, ChangedLink>(
    made.map((path) => [path, { path, made: true }]),
  );
  for (const path of (await linksAt(run, rev, [...paths, ...made])).keys())
    links.set(path, { path });
  return {
    links: [...links.values()].sort((a, b) => (a.path < b.path ? -1 : 1)),
    paths: paths
      .filter((p) => [...links.keys()].some((l) => atOrIn(l, p)))
      .sort()
      .reverse(),
  };
}

const FOLLOW_MAX = 40;

/**
 * Where `folder` leads in the commit `rev` when it is a link there, or lies in one: a path of the repository, or null
 * for one outside it, for the whole of it and for a circle. Undefined when no link is on its way.
 */
export async function linkedTo(
  run: Run,
  rev: string,
  folder: string,
): Promise<string | null | undefined> {
  let rest = folder.split('/');
  const at: string[] = [];
  let followed = 0;
  while (rest.length > 0) {
    const [name, ...after] = rest;
    rest = after;
    if (name === '' || name === '.') continue;
    if (name === '..') {
      if (at.length === 0) return null;
      at.pop();
      continue;
    }
    const here = [...at, name].join('/');
    const id = (await linksAt(run, rev, [here])).get(here);
    if (id === undefined) {
      at.push(name);
      continue;
    }
    const to = (await run(['cat-file', 'blob', id])).replaceAll('\\', '/');
    if (++followed > FOLLOW_MAX || /^(\/|[A-Za-z]:)/.test(to)) return null;
    rest = [...to.split('/'), ...rest];
  }
  if (followed === 0) return undefined;
  return at.length === 0 ? null : at.join('/');
}
