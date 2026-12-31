import fs from 'node:fs/promises';
import path from 'node:path';
import { compareVersions } from '../../shared/projectNeeds';
import { parseJsonc } from '../jsonc';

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

/** The deny rules in the settings of a folder: a run with `PERSON_SETTINGS` still keeps to them. */
export async function denyRulesIn(folder: string): Promise<string[]> {
  const rules = await Promise.all(
    ['settings.json', 'settings.local.json'].map(async (name) => {
      try {
        const text = await fs.readFile(
          path.join(folder, '.claude', name),
          'utf8',
        );
        const { permissions } = parseJsonc(text) as {
          permissions?: { deny?: unknown };
        };
        return Array.isArray(permissions?.deny) ? permissions.deny : [];
      } catch {
        // Claude Code itself goes on without a file that it cannot read.
        return [];
      }
    }),
  );
  return (
    rules
      .flat()
      .filter((r) => typeof r === 'string')
      // `/x` is from the folder of the settings file it is in, and these go into another one.
      .map((r) => r.replace(/^(\w+\()\/(?!\/)/, '$1./'))
  );
}
