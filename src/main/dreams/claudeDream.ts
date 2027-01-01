/**
 * The Claude Code run of a dream, held to the folders an OpenCode run of one is held to (`dreamEnv`): it reads the
 * worktree, the data folder and the brain's worktree, and writes what the run is for. No shell, no web, no
 * sub-agents, no MCP servers, no skills, and none of the settings, hooks or instructions of the person or the
 * repository. The files that those settings close stay closed (`closedInDream`).
 *
 * Seen for real on 2026-12-25 (Claude Code 2.1.358, macOS), with rules like these: a write, a read, a search and a
 * listing outside the folders were refused, also through a link inside the worktree; so were `index.md` and
 * `sources/` of the brain and every folder named `hooks`. The repository's own `SessionStart` hook did not run and
 * its CLAUDE.md was not followed. Claude Code writes nothing in a folder named `.claude`, whatever a rule allows,
 * while that is where many repositories keep their rules: see `STAGED`.
 */

import { INSTRUCTION_FILES } from '../brain/templates';
import { CLAUDE_UNATTENDED, closeGit } from '../agents/claudeUnattended';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { BrainModel } from '../../shared/brain';
import {
  DREAM_PROTECTED,
  DREAM_PROTECTED_SETTINGS,
  isProtectedPath,
} from '../../shared/dreams';
import { rulePaths } from '../agents/claudeOutput';
import {
  claudePlaces,
  closedPlaces,
  denyRules,
  isShut,
} from '../agents/closedPlaces';
import { judge, type FolderRules } from '../agents/folderRules';
import { isInside } from '../paths';

/**
 * The folder in the data folder where the agent leaves files that belong in a `.claude` folder, at their path in the
 * repository with `.claude` written as `dot-claude`. Shellie puts them in the worktree when the run ended, where the
 * allowed folders are checked as for every other change.
 */
const STAGED = 'for-dot-claude';
const DOT_CLAUDE = 'dot-claude';

export type DreamFolders = {
  worktree: string;
  dataDir: string;
  /** The check run: writes only in the data folder. */
  readOnlyWorktree?: boolean;
  /** The brain's worktree beside the worktree: read, and its `wiki/` written. */
  brainWorktree?: string;
  /** An ask about a brain proposal: only the brain's `wiki/` and the data folder are written. */
  brainPagesOnly?: boolean;
};

/** Whether the run may change the repository's files. */
const changesRepo = (o: DreamFolders): boolean =>
  !o.readOnlyWorktree && !o.brainPagesOnly;

export type DreamPlaces = Awaited<ReturnType<typeof closedInDream>>;

/** What the person, their company and the repositories close in the worktrees; null when they close one of them whole. */
export async function closedInDream(o: DreamFolders) {
  const folders = [o.worktree, ...(o.brainWorktree ? [o.brainWorktree] : [])];
  const places = await claudePlaces(folders);
  const writes = (f: string) =>
    f === o.worktree && o.brainWorktree ? changesRepo(o) : !o.readOnlyWorktree;
  return folders.some((f) => isShut(places, f, writes(f) ? 'write' : 'read'))
    ? null
    : places;
}

/** What the run may do, as Claude Code's settings. A deny wins from every allow. */
export function claudeDreamSettings(
  o: DreamFolders,
  /** What others close. */
  closed: NonNullable<DreamPlaces> = [],
): {
  env: Record<string, string>;
  permissions: { allow: string[]; deny: string[] };
} {
  const work = rulePaths(o.worktree);
  const data = rulePaths(o.dataDir);
  const brain = o.brainWorktree ? rulePaths(o.brainWorktree) : [];
  // Without a brain worktree beside it, an ask about a brain proposal runs in the brain's own.
  const wiki = o.readOnlyWorktree
    ? []
    : brain.length > 0
      ? brain
      : o.brainPagesOnly
        ? work
        : [];
  const under = (tool: string, folders: string[], sub = '') =>
    folders.map((f) => `${tool}(${f}${sub}/**)`);
  return {
    env: CLAUDE_UNATTENDED,
    permissions: {
      allow: [
        ...under('Read', [...work, ...data, ...brain]),
        ...under('Edit', data),
        ...(changesRepo(o) ? under('Edit', work) : []),
        ...under('Edit', wiki, '/wiki'),
      ],
      deny: [
        ...closeGit([...work, ...data, ...brain]),
        ...[...work, ...data, ...brain].flatMap((f) => [
          ...[...DREAM_PROTECTED, '.git'].flatMap((n) => [
            `Edit(${f}/**/${n})`,
            `Edit(${f}/**/${n}/**)`,
          ]),
          `Edit(${f}/**/${DREAM_PROTECTED_SETTINGS})`,
        ]),
        // In a repository a dream may propose these.
        ...wiki.flatMap((f) =>
          INSTRUCTION_FILES.map((n) => `Edit(${f}/wiki/**/${n})`),
        ),
        ...denyRules(closed),
      ],
    },
  };
}

/** Claude Code's command line for a dream; the prompt goes on stdin, the rules in a file. */
export function claudeDreamArgs(
  model: BrainModel,
  settingsFile: string,
  o: DreamFolders,
): string[] {
  return [
    '-p',
    '--output-format',
    'stream-json',
    '--verbose',
    '--model',
    model,
    // What the rules do not allow is refused, not asked.
    '--permission-mode',
    'dontAsk',
    '--tools',
    'Read,Glob,Grep,Write,Edit',
    '--strict-mcp-config',
    '--disable-slash-commands',
    // None of the person's settings and none of the repository's. With the equals sign: a separate empty argument
    // does not survive every Windows shell.
    '--setting-sources=',
    ...[o.dataDir, ...(o.brainWorktree ? [o.brainWorktree] : [])].flatMap(
      (d) => ['--add-dir', d],
    ),
    '--settings',
    settingsFile,
  ];
}

/** The variables of the run: the repository's instructions are for it to read, not to follow. */
export const CLAUDE_DREAM_ENV: Record<string, string> = {
  ...CLAUDE_UNATTENDED,
  CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1',
};

/** Said after the prompt of a run that may change the repository's files. */
export function stagedNote(o: DreamFolders): string {
  if (!changesRepo(o)) return '';
  const at = path.join(o.dataDir, STAGED);
  return `

One thing about writing: you cannot write in a folder named .claude. When a file you change or add belongs in one, write the whole file to ${at} instead, at its path in the repo with .claude written as ${DOT_CLAUDE}: .claude/rules/a.md becomes ${path.join(at, DOT_CLAUDE, 'rules', 'a.md')}. Shellie puts it in its place. In the JSON you name it by its real path (.claude/rules/a.md).`;
}

/** Nothing of an earlier run is put in the worktree by this one. */
export const clearStaged = (dataDir: string): Promise<void> =>
  fs.rm(path.join(dataDir, STAGED), { recursive: true, force: true });

/** The deepest folder of `abs` that exists, by its real path. */
async function realParent(abs: string): Promise<string> {
  let dir = path.dirname(abs);
  for (;;) {
    try {
      return await fs.realpath(dir);
    } catch {
      const up = path.dirname(dir);
      if (up === dir) return dir;
      dir = up;
    }
  }
}

/**
 * Puts the files the agent left for `.claude` folders in the worktree. Left out: a path outside a `.claude` folder,
 * a protected one, Claude Code's settings, one that others close, and one that a link would take outside the worktree.
 */
export async function placeStaged(
  o: DreamFolders,
  closed: NonNullable<DreamPlaces> = [],
): Promise<void> {
  if (!changesRepo(o)) return;
  const from = path.join(o.dataDir, STAGED);
  const entries = await fs
    .readdir(from, { recursive: true, withFileTypes: true })
    .catch(() => []);
  const root = await fs.realpath(o.worktree);
  const rules: FolderRules = {
    base: root,
    read: [],
    write: [root],
    closed: closedPlaces(closed),
  };
  for (const e of entries) {
    if (!e.isFile()) continue;
    const file = path.join(e.parentPath, e.name);
    const parts = path
      .relative(from, file)
      .split(path.sep)
      .map((s) => (s === DOT_CLAUDE ? '.claude' : s));
    const rel = parts.join('/');
    if (
      !parts.slice(0, -1).includes('.claude') ||
      parts.some((s) => s.toLowerCase() === '.git') ||
      isProtectedPath(rel)
    )
      continue;
    const to = path.join(root, ...parts);
    if (!isInside(root, await realParent(to))) continue;
    if (!(await judge(rules, 'write', to)).ok) continue;
    const there = await fs.lstat(to).catch(() => null);
    if (there && !there.isFile()) continue;
    await fs.mkdir(path.dirname(to), { recursive: true });
    await fs.copyFile(file, to);
  }
  await clearStaged(o.dataDir);
}
