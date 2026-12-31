/**
 * What Claude Code itself never lets a run without a person change, whatever Shellie allows: files that start
 * something by themselves (hooks, package managers, editors, shells) or say what an agent may do. An agent that has
 * only Shellie's tools does not have that rule, so Shellie keeps it for it (`neverWrite`).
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
export const CLAUDE_PROTECTED = [
  // Folders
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
  // Files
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
