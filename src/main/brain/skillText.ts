/** What an agent is told for a skill of a brain when Shellie hands it over as text. */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

/** What stands behind `/<kind>` in what a job or a question asks; all of it when it does not begin so. */
export const argumentOf = (kind: string, input: string): string =>
  input === `/${kind}`
    ? ''
    : input.startsWith(`/${kind} `)
      ? input.slice(kind.length + 2)
      : input;

/** A skill as an agent gets it: without its front matter, and the argument where it asks for that. */
export async function skillText(
  dir: string,
  kind: string,
  argument: string,
  /** The skill to use when the brain has none. */
  other?: string,
): Promise<{
  text: string;
  /** The folder of the brain's own skill. */
  folder: string;
  /** The argument is in the text. */
  isFilled: boolean;
} | null> {
  const folder = path.join(dir, '.claude', 'skills', kind);
  const skill = await readFile(path.join(folder, 'SKILL.md'), 'utf8').catch(
    () => other ?? null,
  );
  if (skill === null) return null;
  const text = skill.replace(/^---\r?\n[^]*?\r?\n---\r?\n/, '').trim();
  return {
    text: text.replaceAll('$ARGUMENTS', () => argument),
    folder,
    isFilled: text.includes('$ARGUMENTS'),
  };
}

/** Which tools do what the skills do with commands. A brain's own copy of a skill may still name git's. */
export const insteadOfCommands = (tools: {
  git: string;
  remove: string;
}): string =>
  [
    'You cannot run commands in this work.',
    // As a command of npm on Windows, Claude Code gets this without double quotes and percent signs.
    `Where the skill names a git command, call ${tools.git} instead. Its args are the words after git, each on its own and without shell quotes: for \`git diff --stat HEAD~1 HEAD\` they are diff, --stat, HEAD~1 and HEAD.`,
    `To delete a file, call ${tools.remove}.`,
  ].join(' ');

/** For a job that writes: these names are closed to it (`INSTRUCTION_FILES`), and a page may be about one of them. */
export const PAGE_NAMES =
  'A page cannot be named claude, agents or context: use a longer name, such as claude-code.';
