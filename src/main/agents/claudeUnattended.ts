import fs from 'node:fs/promises';
import path from 'node:path';
import { compareVersions } from '../../shared/projectNeeds';
import { parseJsonc } from '../jsonc';
import { checkoutTop, mainCheckout } from './checkout';
import { rulePaths } from './claudeOutput';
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
