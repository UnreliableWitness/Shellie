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
async function closedBy(file: string): Promise<string[]> {
  try {
    const { permissions } = parseJsonc(await fs.readFile(file, 'utf8')) as {
      permissions?: Permissions;
    };
    return [permissions?.deny, permissions?.ask]
      .flatMap((rules) => (Array.isArray(rules) ? (rules as unknown[]) : []))
      .filter((r) => typeof r === 'string');
  } catch {
    // Claude Code itself goes on without a file that it cannot read.
    return [];
  }
}

/**
 * What the settings of a folder close, as deny rules: a run with `PERSON_SETTINGS` still keeps to them. Claude Code
 * reads the local settings also at the top of the repository and, in a worktree, in the main checkout.
 */
export async function denyRulesIn(folder: string): Promise<string[]> {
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
      (await closedBy(file)).flatMap((r) => {
        // `/x` is from the folder of the settings file it is in, and these go into another one.
        const at = /^(\w+\()(\/(?!\/).*)$/s.exec(r);
        return at ? froms.map((from) => at[1] + from + at[2]) : [r];
      }),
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

/** One name of a rule's pattern, as `FolderRules.closed` has it: what that does not know closes more, and never less. */
const asName = (name: string): string =>
  name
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

/** What a rule for files closes; null for a rule about something else. A path from `/` starts in `from`. */
function placeOf(
  rule: string,
  folder: string,
  from: string,
): NonNullable<FolderRules['closed']>[number] | null {
  const [, tool, said = '**'] =
    /^(Read|Edit|Write|MultiEdit|NotebookEdit)(?:\((.*)\))?$/s.exec(rule) ?? [];
  if (!tool || said.startsWith('!')) return null;
  let start = folder;
  let names = said;
  const drive = /^\/\/([A-Za-z]):?(\/.*)$/.exec(said);
  if (path.sep === '\\' && drive) {
    start = `${drive[1]}:\\`;
    names = drive[2]!;
  } else if (said.startsWith('//')) start = path.parse(folder).root;
  else if (/^~(\/|$)/.test(said)) {
    start = os.homedir();
    names = said.slice(1);
  } else if (said.startsWith('/')) start = from;
  // A name alone is one at any depth.
  else if (!/\/./.test(said)) names = `**/${said}`;
  const parts = path.posix
    .normalize(names)
    .split('/')
    .filter((n) => n !== '' && n !== '.');
  while (parts[0] === '..') {
    start = path.dirname(start);
    parts.shift();
  }
  const pattern = parts.map(asName).join('/');
  const patterns = [pattern, pattern.replace(/[{},]/g, '*'), '**']
    .filter((p) => isPattern(folder, p))
    .slice(0, 1);
  return tool === 'Read'
    ? { folder: start, read: patterns }
    : { folder: start, write: patterns };
}

/**
 * The places that the settings of the person, their company and the folder close on Claude Code, for Shellie's own tools:
 * those are not held to these rules by Claude Code itself.
 */
export async function closedInClaude(
  folder: string,
  /** That of the run. */
  env: Record<string, string> = {},
): Promise<NonNullable<FolderRules['closed']>> {
  const own = claudeConfigDir({ ...process.env, ...env });
  const managed = MANAGED[process.platform];
  const [theirs, companys, folders] = await Promise.all([
    closedBy(path.join(own, 'settings.json')),
    managed ? closedBy(path.join(managed, 'managed-settings.json')) : [],
    denyRulesIn(folder),
  ]);
  return [
    ...theirs.map((r) => placeOf(r, folder, own)),
    ...companys.map((r) => placeOf(r, folder, managed ?? folder)),
    ...folders.map((r) => placeOf(r, folder, folder)),
  ].filter((p) => p !== null);
}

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
