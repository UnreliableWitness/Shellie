/**
 * What every Claude Code run without a person gets, so that text in its prompt is only text. A person's own terminals
 * and tabs do not: there Claude Code works as they set it. It goes in the environment and as `env` in the file of
 * `--settings`: Claude Code puts `env` of the person's own settings over the environment, and that file over those.
 */
export const CLAUDE_UNATTENDED = { CLAUDE_CODE_DISABLE_ATTACHMENTS: '1' };

/**
 * The same for the builder of the Implementer, which works by the `CLAUDE.md` files and rules that a repository has for
 * its own folders: `CLAUDE_UNATTENDED` would leave those out. Claude Code knows it since 2.1.299.
 */
export const CLAUDE_UNATTENDED_BUILD = {
  CLAUDE_CODE_DISABLE_FILE_MENTIONS: '1',
};
