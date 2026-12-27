/**
 * Which files of a repository are rules for the agents that work in it: its own instructions, rules and skills, as
 * committed. Not what a package manager puts there.
 */

/** Single files, by their path in the repository. */
export const RULE_FILES = [
  'AGENTS.md',
  'CLAUDE.md',
  '.github/copilot-instructions.md',
] as const;
/** Folders whose Markdown files are rules. */
export const RULE_FOLDERS = [
  '.apm',
  '.claude/rules',
  '.claude/skills',
  '.github/instructions',
] as const;

/** Whether a file, by its path in the repository with forward slashes, is a rule. A `hooks` folder holds scripts. */
export const isRuleFile = (file: string): boolean =>
  RULE_FILES.some((f) => f === file) ||
  (file.endsWith('.md') &&
    RULE_FOLDERS.some((f) => file.startsWith(`${f}/`)) &&
    !file.split('/').includes('hooks'));
