/**
 * What Claude Code itself never lets a run without a person change, whatever Shellie allows: files that start
 * something by themselves (hooks, package managers, editors, shells) or say what an agent may do. Other agents do not
 * have that rule, so Shellie keeps it for them: Codex by Shellie's tools and OpenCode by its rules (both `neverWrite`),
 * and after a repair of a build `isFixProtected` puts back what was changed all the same.
 *
 * The names are those of "Protected paths" on https://code.claude.com/docs/en/permission-modes, read on 2026-12-31
 * (Claude Code 2.1.358); add none that are not there. NOTHING TELLS US WHEN THAT LIST GROWS: read the page again
 * whenever another agent gets Shellie's tools or more to write, and when Claude Code's changelog names protected paths.
 *
 * Left out, since they are no names in a repository: the files of Claude Code's own folder in the person's home
 * (`remote-settings.json`, `dev-mods`), plugin folders and files named when Claude Code starts, and the file a linked
 * settings file leads to. The page has exceptions within `.claude`, such as `.claude/worktrees`; there are none here,
 * because Shellie closes all of `.claude` on Claude Code too (`claudeBotSettings`).
 */
export const CLAUDE_PROTECTED_FOLDERS = [
  '.git',
  '.config/git',
  '.vscode',
  '.idea',
  '.husky',
  '.cargo',
  '.devcontainer',
  '.yarn',
  '.mvn',
  '.claude',
];
export const CLAUDE_PROTECTED_FILES = [
  '.gitconfig',
  '.gitmodules',
  '.bashrc',
  '.bash_profile',
  '.bash_login',
  '.bash_aliases',
  '.bash_logout',
  '.zshrc',
  '.zprofile',
  '.zshenv',
  '.zlogin',
  '.zlogout',
  '.profile',
  '.envrc',
  '.npmrc',
  '.yarnrc',
  '.yarnrc.yml',
  '.pnp.cjs',
  '.pnp.loader.mjs',
  '.pnpmfile.cjs',
  'bunfig.toml',
  '.bunfig.toml',
  '.bazelrc',
  '.bazelversion',
  '.bazeliskrc',
  '.pre-commit-config.yaml',
  'lefthook.yml',
  'lefthook.yaml',
  '.lefthook.yml',
  '.lefthook.yaml',
  'gradle-wrapper.properties',
  'maven-wrapper.properties',
  '.devcontainer.json',
  '.ripgreprc',
  'pyrightconfig.json',
  '.mcp.json',
  '.claude.json',
];
export const CLAUDE_PROTECTED = [
  ...CLAUDE_PROTECTED_FOLDERS,
  ...CLAUDE_PROTECTED_FILES,
];

/** One form for the ways a disk may read the same name: case, look-alike letters, characters that are not shown. */
export const sameName = (name: string): string =>
  name
    .replace(/\p{Default_Ignorable_Code_Point}/gu, '')
    .normalize('NFKC')
    .toUpperCase()
    .toLowerCase();

/** The first of `names` that is, or holds, the path of these `parts`, at any depth. `.config/git` is two parts. */
export function nameIn(
  names: readonly string[],
  parts: string[],
): string | undefined {
  const path = parts.map(sameName);
  return names.find((name) => {
    const wanted = name.split('/').map(sameName);
    return path.some((_, i) => wanted.every((w, j) => path[i + j] === w));
  });
}

/** Whether a repo-relative path is one that Claude Code protects. */
export const isClaudeProtected = (path: string): boolean =>
  nameIn(CLAUDE_PROTECTED, path.split(/[\\/]/)) !== undefined;
