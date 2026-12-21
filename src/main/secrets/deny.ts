import path from 'node:path';
import type { DiscoveredFile } from './discover';

/**
 * What agents are kept from: the untracked files discovery found values in (repo-relative with `/`, or absolute for
 * .NET user secrets) and each `secrets` folder as a `dir/**` glob. Tracked config stays readable: agents need to
 * edit it, and its values are in git already.
 */
export function denyTargets(r: {
  files: DiscoveredFile[];
  secretDirs: string[];
}): string[] {
  return [
    ...new Set([
      ...r.files.filter((f) => !f.tracked).map((f) => f.path),
      ...r.secretDirs.map((d) => `${d}/**`),
    ]),
  ];
}

const isAbsolute = (p: string) => /^([a-zA-Z]:[\\/]|[\\/])/.test(p);

/** Claude Code reads a Windows path as POSIX: `C:\x\y` is `/c/x/y`. */
const posix = (p: string) =>
  p
    .replace(/^([a-zA-Z]):/, (_, d: string) => `/${d.toLowerCase()}`)
    .replace(/\\/g, '/');

const quoted = (p: string) => (/\s/.test(p) ? `"${p}"` : p);

/** `Read(...)` takes gitignore patterns: a literal `[ ] * ? ! #` or edge space needs a backslash. */
const gitignoreEscape = (p: string) =>
  p.replace(/[[\]*?!#\\]/g, '\\$&').replace(/^ | $/g, '\\ ');

/** The commands an agent prints a file with. */
const PRINTERS = ['cat', 'type', 'Get-Content'] as const;

const GLOB = /[\\/]\*\*$/;

/**
 * A deny target as an agent tab of another worktree sees it: absolute. A folder glob stays on forward slashes (a
 * Windows `C:\\w\\secrets\\**` would be a literal name to Claude and a backslash key to OpenCode).
 */
export function inWorktree(
  worktreePath: string,
  target: string,
  pathModule: Pick<typeof path, 'isAbsolute' | 'join'> = path,
): string {
  if (pathModule.isAbsolute(target)) return target;
  const joined = pathModule.join(worktreePath, target);
  return GLOB.test(target) ? joined.replace(/\\/g, '/') : joined;
}

/**
 * Claude Code `permissions.deny` rules for secret files: `Read` plus the three print commands as prefix rules
 * (`Bash(cat p:*)`). A relative path is relative to the tab's folder (`./`); an absolute one (another worktree of a
 * multi-repo task, user secrets) uses `//`. A `dir/**` glob gets the Read rule only.
 */
export function denyRulesFor(paths: string[]): string[] {
  return paths.flatMap((p) => {
    const abs = isAbsolute(p);
    const shown = abs ? posix(p) : p;
    const glob = GLOB.test(shown);
    const body = gitignoreEscape(glob ? shown.replace(GLOB, '') : shown);
    const read = `${abs ? '/' : './'}${body}${glob ? '/**' : ''}`;
    return [
      `Read(${read})`,
      ...(GLOB.test(p)
        ? []
        : PRINTERS.map((c) => `Bash(${c} ${quoted(shown)}:*)`)),
    ];
  });
}

/**
 * OpenCode's `permission` entries for the same files. Patterns are matched against the path relative to the
 * project, so the tab's own files stay relative; a path outside it is absolute (checked against opencode 1.19.3).
 */
export function opencodePermission(paths: string[]): {
  read: Record<string, 'deny'>;
  bash: Record<string, 'deny'>;
} {
  const read: Record<string, 'deny'> = {};
  const bash: Record<string, 'deny'> = {};
  for (const p of paths) read[p] = 'deny';
  for (const p of paths)
    if (!GLOB.test(p))
      for (const c of PRINTERS) bash[`${c} ${quoted(p)}*`] = 'deny';
  return { read, bash };
}

/** A folder without trailing separators (`C:\` keeps its root). */
const bare = (folder: string) => folder.replace(/(?<=[^\\/:])[\\/]+$/, '');

/**
 * Claude Code `permissions.deny` rules that keep its edit tools out of each folder: `Edit(//<posix>/**)`, escaped as
 * `denyRulesFor` escapes a Read path (Claude's Edit rule covers Write and NotebookEdit too).
 */
export function editDenyRulesFor(folders: string[]): string[] {
  return folders.map((f) => `Edit(/${gitignoreEscape(posix(bare(f)))}/**)`);
}

/** OpenCode `permission.edit` entries for the same folders: absolute globs on forward slashes. */
export function opencodeEditPermission(
  folders: string[],
): Record<string, 'deny'> {
  const edit: Record<string, 'deny'> = {};
  for (const f of folders) edit[`${bare(f).replace(/\\/g, '/')}/**`] = 'deny';
  return edit;
}

/** Claude Code deny rules for everything in a folder (absolute): `Read` on it, and the print commands. */
export function folderDenyRules(folder: string): string[] {
  const shown = posix(bare(folder));
  return [
    `Read(/${gitignoreEscape(shown)}/**)`,
    ...PRINTERS.map((c) => `Bash(${c} ${quoted(`${shown}/*`)}:*)`),
  ];
}

/** OpenCode `bash` entries for the same folder. */
export const opencodeFolderBash = (folder: string): string[] =>
  PRINTERS.map((c) => {
    const inside = `${bare(folder).replace(/\\/g, '/')}/*`;
    // The closing quote is part of what the star matches.
    return /\s/.test(inside) ? `${c} "${inside}` : `${c} ${inside}`;
  });

/** A `copy:` entry of a repository's `.shellie.yml`; `dir` when it is a folder. */
export type CopyEntry = { path: string; dir: boolean };

/** An entry inside a worktree on forward slashes, without `./` or a trailing slash; null when it leaves the worktree. */
const insideEntry = (entry: string): string | null => {
  const p = entry
    .replace(/\\/g, '/')
    .replace(/^(\.\/)+/, '')
    .replace(/\/+$/, '');
  if (!p || isAbsolute(p) || p.split('/').includes('..')) return null;
  return p;
};

/** Each usable entry with its glob suffix. */
const copyBodies = (entries: CopyEntry[]) =>
  entries.flatMap((e) => {
    const p = insideEntry(e.path);
    return p ? [{ p, dir: e.dir }] : [];
  });

/**
 * Claude Code `Read` deny rules for the files `shellie use` copies into a worktree of a task folder, set at a tab's
 * start: `//<taskFolder>/*\/<entry>` (a folder with `/**`), so a worktree made later is covered. A file also gets
 * the print-command rules.
 */
export function taskFolderCopyDenyRules(
  taskFolder: string,
  entries: CopyEntry[],
): string[] {
  const shown = posix(bare(taskFolder));
  const folder = gitignoreEscape(shown);
  return copyBodies(entries).flatMap(({ p, dir }) => [
    `Read(/${folder}/*/${gitignoreEscape(p)}${dir ? '/**' : ''})`,
    // A file also gets the print commands, as `denyRulesFor` gives them.
    ...(dir
      ? []
      : PRINTERS.map((c) => `Bash(${c} ${quoted(`${shown}/*/${p}`)}:*)`)),
  ]);
}

/** OpenCode `read` deny patterns for the same files: absolute globs on forward slashes. */
export function taskFolderCopyTargets(
  taskFolder: string,
  entries: CopyEntry[],
): string[] {
  const folder = bare(taskFolder).replace(/\\/g, '/');
  return copyBodies(entries).map(
    ({ p, dir }) => `${folder}/*/${p}${dir ? '/**' : ''}`,
  );
}
