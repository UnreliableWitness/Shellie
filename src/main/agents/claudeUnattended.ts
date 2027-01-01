import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { compareVersions } from '../../shared/projectNeeds';
import { parseJsonc } from '../jsonc';
import { checkoutTop, mainCheckout } from './checkout';
import { rulePaths } from './claudeOutput';
import { claudeConfigDir } from '../services/claudeSessions';
import { closedOf, type FolderRules } from './folderRules';
import type { runWithInput } from './run';

/**
 * What every Claude Code run without a person gets, so that text in its prompt is only text. A person's own terminals
 * and tabs do not: there Claude Code works as they set it. It goes in the environment and as `env` in the file of
 * `--settings`: Claude Code puts `env` of the person's own settings over the environment, and that file over those.
 */
export const CLAUDE_UNATTENDED = { CLAUDE_CODE_DISABLE_ATTACHMENTS: '1' };

/** The first Claude Code that knows `CLAUDE_CODE_DISABLE_FILE_MENTIONS`. */
const KNOWS_MENTIONS = '2.1.299';

/**
 * The same for the builder of the Implementer, which works by the `CLAUDE.md` files and rules that a repository has for
 * its own folders: `CLAUDE_UNATTENDED` leaves those out. So it gets that one only when the Claude Code here is older than
 * the narrower one, or its version is not known.
 */
export const claudeUnattendedBuild = (
  version: string | null,
): Record<string, string> =>
  version !== null && compareVersions(version, KNOWS_MENTIONS) >= 0
    ? { CLAUDE_CODE_DISABLE_FILE_MENTIONS: '1' }
    : CLAUDE_UNATTENDED;

/**
 * For a run in a brain or a repository that works by the person's own settings and Shellie's, and not by those of the
 * folder: its hooks, variables, helpers and servers are not started.
 */
export const PERSON_SETTINGS = ['--setting-sources', 'user'];

type Permissions = { deny?: unknown; ask?: unknown };

/** The deny and ask rules of one settings file: nobody is there to ask, so those close too. */
async function closedBy(
  file: string,
  lists: ('deny' | 'ask')[] = ['deny', 'ask'],
): Promise<string[]> {
  try {
    const { permissions } = parseJsonc(await fs.readFile(file, 'utf8')) as {
      permissions?: Permissions;
    };
    return lists
      .map((list) => permissions?.[list])
      .flatMap((rules) => (Array.isArray(rules) ? (rules as unknown[]) : []))
      .filter((r) => typeof r === 'string');
  } catch {
    // Claude Code itself goes on without a file that it cannot read.
    return [];
  }
}

/** `/x` is from the folder of the settings file it is in: the same rule from each of `froms`, for another file. */
const from = (rule: string, froms: string[]): string[] => {
  const at = /^(\w+\()(\/(?!\/).*)$/s.exec(rule);
  return at ? froms.map((f) => at[1] + f + at[2]) : [rule];
};

/**
 * What the settings of a folder close, as deny rules. Claude Code reads the local settings also at the top of the
 * repository and, in a worktree, in the main checkout.
 */
async function closedInFolder(
  folder: string,
  keep: (rule: string) => boolean = () => true,
): Promise<string[]> {
  const top = await checkoutTop(folder);
  const main = top && (await mainCheckout(top));
  const local = path.join('.claude', 'settings.local.json');
  const files: [string, string[]][] = [
    [path.join(folder, '.claude', 'settings.json'), ['.']],
    [path.join(folder, local), ['.']],
  ];
  const isTop = top === path.resolve(folder);
  if (top && !isTop) files.push([path.join(top, local), rulePaths(top)]);
  if (top && main)
    files.push([
      path.join(main, local),
      // The same file in the worktree, and the one in the main checkout.
      [...(isTop ? ['.'] : rulePaths(top)), ...rulePaths(main)],
    ]);
  const rules = await Promise.all(
    files.map(async ([file, froms]) =>
      (await closedBy(file)).filter(keep).flatMap((r) => from(r, froms)),
    ),
  );
  return [...new Set(rules.flat())];
}

/** Where a company has its settings for Claude Code. */
const MANAGED: Partial<Record<NodeJS.Platform, string>> = {
  darwin: '/Library/Application Support/ClaudeCode',
  win32: 'C:\\Program Files\\ClaudeCode',
  linux: '/etc/claude-code',
};

/** The settings files of the person and their company, and the folder that `/` starts in there. */
function ownFiles(env: Record<string, string>): [file: string, at: string][] {
  const own = claudeConfigDir({ ...process.env, ...env });
  const managed = MANAGED[process.platform];
  return [
    [path.join(own, 'settings.json'), own],
    ...(managed
      ? [[path.join(managed, 'managed-settings.json'), managed] as const]
      : []),
  ].map(([file, at]) => [file!, at!]);
}

/** A rule for files or folders, and not for all a tool can reach: `Edit`, `Read(*)` and `Edit(./**)` are for the tool. */
export function isPlace(rule: string): boolean {
  const said = FILE_RULE.exec(rule)?.[2];
  return (
    said !== undefined &&
    said.split('/').some((n) => n !== '' && n !== '.' && !/^\*+$/.test(n))
  );
}

/**
 * The deny rules for a run in `folder` with `PERSON_SETTINGS`: what the settings of the folder close, and the files that
 * the person or their company want to be asked about. Claude Code refuses those without anyone to ask, but a search in
 * a folder above them still finds them.
 */
export async function denyRulesIn(
  folder: string,
  /** That of the run. */
  env: Record<string, string> = {},
): Promise<string[]> {
  const [folders, ...asked] = await Promise.all([
    closedInFolder(folder),
    ...ownFiles(env).map(async ([file, at]) =>
      (await closedBy(file, ['ask']))
        .filter(isPlace)
        .flatMap((r) => from(r, rulePaths(at))),
    ),
  ]);
  return [...new Set([...folders, ...asked.flat()])];
}

/**
 * Closes git's own folders to a run without a person, and the `.git` file of a worktree: git's settings can hold a
 * sign-in. In the folder of the run, or below each of `folders` (`rulePaths`).
 */
export const closeGit = (folders?: string[]): string[] =>
  (folders?.map((f) => `${f}/`) ?? ['']).flatMap((f) => [
    `Read(${f}**/.git)`,
    `Read(${f}**/.git/**)`,
  ]);

/** No name on a disk is longer, and a long pattern takes long to read. */
const NAME_MAX = 255;

/** One name of a rule's pattern, as `FolderRules.closed` has it: what that does not know closes more, and never less. */
export const asName = (name: string): string =>
  name.length > NAME_MAX
    ? '**'
    : name
        .replace(/\\.|\[[^\]]*\]/g, '?')
        .replace(/\{([^{},]*)\}/g, '?$1?')
        .replace(/[[\]\\]/g, '?');

const isPattern = (folder: string, pattern: string): boolean => {
  try {
    return (
      closedOf({
        base: folder,
        read: [],
        write: [],
        closed: [{ folder, read: [pattern] }],
      }).length > 0
    );
  } catch {
    return false;
  }
};

/** `pattern` as `FolderRules.closed` can have it; a wider one when it cannot. */
export const patternFor = (
  pattern: string,
  folder: string = path.parse(os.homedir()).root,
): string =>
  [pattern, pattern.replace(/[{},]/g, '*')].find((p) => isPattern(folder, p)) ??
  '**';

const FILE_RULE = /^(Read|Edit|Write|MultiEdit|NotebookEdit)(?:\((.*)\))?$/s;

/** Names, or patterns for them, from a folder on. What is closed for reading is closed for writing too. */
export type Spot = { start: string; names: string[]; use: 'read' | 'write' };

/** What a rule for files closes; null for a rule about something else. A path from `/` starts in `at`. */
function spotOf(rule: string, folder: string, at: string): Spot | null {
  const [, tool, said = '**'] = FILE_RULE.exec(rule) ?? [];
  if (!tool || said.startsWith('!')) return null;
  let start = folder;
  let pattern = said;
  const drive = /^\/\/([A-Za-z]):?(\/.*)$/.exec(said);
  if (path.sep === '\\' && drive) {
    start = `${drive[1]}:\\`;
    pattern = drive[2]!;
  } else if (said.startsWith('//')) start = path.parse(folder).root;
  else if (/^~(\/|$)/.test(said)) {
    start = os.homedir();
    pattern = said.slice(1);
  } else if (said.startsWith('/')) start = at;
  // A name alone is one at any depth.
  else if (!/\/./.test(said)) pattern = `**/${said}`;
  const names = path.posix
    .normalize(pattern)
    .split('/')
    .filter((n) => n !== '' && n !== '.');
  while (names[0] === '..') {
    start = path.dirname(start);
    names.shift();
  }
  return { start, names, use: tool === 'Read' ? 'read' : 'write' };
}

/** What the settings of the person, their company and the folder close on Claude Code. */
export async function claudeSpots(
  folder: string,
  /** That of the run. */
  env: Record<string, string> = {},
  keep: (rule: string) => boolean = () => true,
): Promise<Spot[]> {
  const [folders, ...own] = await Promise.all([
    closedInFolder(folder, keep),
    ...ownFiles(env).map(async ([file, at]) =>
      (await closedBy(file)).filter(keep).map((r) => spotOf(r, folder, at)),
    ),
  ]);
  return [
    ...own.flat(),
    ...folders.map((r) => spotOf(r, folder, folder)),
  ].filter((p) => p !== null);
}

/** The same for Shellie's own tools, which Claude Code does not hold to its rules. */
export async function closedInClaude(
  folder: string,
  env: Record<string, string> = {},
): Promise<NonNullable<FolderRules['closed']>> {
  return (await claudeSpots(folder, env)).map(asClosed(folder));
}

export const asClosed =
  (folder: string) =>
  ({ start, names, use }: Spot) => ({
    folder: start,
    [use]: [patternFor(names.map(asName).join('/'), folder)],
  });

/**
 * The first Claude Code that leaves out every settings file when `--setting-sources` names none: an older one reads
 * them all then (tried on 2026-12-31, 2.0.71 and 2.0.72; its changelog does not say).
 */
const KEEPS_SOURCES_OUT = '2.0.72';

/** Said when a run without a person is not started for that. */
export const CLAUDE_TOO_OLD = `This Claude Code is too old to work without a person. Update it to ${KEEPS_SOURCES_OUT} or later (claude update).`;
export class ClaudeTooOld extends Error {
  constructor() {
    super(CLAUDE_TOO_OLD);
  }
}

/**
 * Starts programs as `run` does, but not a Claude Code that is told which settings to read and is too old to keep to
 * that. One whose version is not known starts.
 */
export function needsClaude(
  run: typeof runWithInput,
  /** The version of the Claude Code of this computer; asked until it is new enough. */
  version: () => Promise<string | null>,
): typeof runWithInput {
  let isNew = false;
  return async (cmd, o) => {
    if (!isNew && cmd.args.some((a) => a.includes('--setting-sources'))) {
      const v = await version().catch(() => null);
      if (v !== null) isNew = compareVersions(v, KEEPS_SOURCES_OUT) >= 0;
      if (v !== null && !isNew) throw new ClaudeTooOld();
    }
    return run(cmd, o);
  };
}
