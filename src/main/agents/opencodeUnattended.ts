import { realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * What every OpenCode run without a person gets in its inline config, whatever it is for. A person's own terminals and
 * tabs do not: there OpenCode works as they set it.
 *
 * `snapshot`: what OpenCode keeps to be able to undo; nothing of Shellie's reads that. `lsp` and `formatter`: programs it starts for the files it opens or changes.
 */
export const UNATTENDED = {
  snapshot: false,
  lsp: false,
  formatter: false,
} as const;

/**
 * The global config folder as OpenCode 1.19.3 computes it on every platform (`xdg-basedir`): `$XDG_CONFIG_HOME`, or
 * `~/.config` when that is unset or empty, joined with `opencode`.
 */
function opencodeConfigDir(env: NodeJS.ProcessEnv): string {
  return path.join(
    env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'),
    'opencode',
  );
}

/** The real path (OpenCode and git report real paths; `/tmp` is `/private/tmp` on macOS), or `p` when it does not exist yet. */
export const real = (p: string): string => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};

/**
 * What every OpenCode run without a person gets in its environment: it works by the person's own global settings and by
 * Shellie's inline config, never by what the folder it runs in brings along (settings, plugins, tools, servers).
 */
export const unattendedEnv = (
  /** The folder it runs in. */
  folder: string,
  base: Record<string, string> = {},
): Record<string, string> => ({
  ...base,
  // `opencode run` takes its folder from PWD before the process folder (checked live): an inherited PWD would run it
  // elsewhere.
  PWD: real(folder),
  OPENCODE_DISABLE_PROJECT_CONFIG: '1',
  // Each of these would add to or override the inline config. The spawn helpers spread process.env under this env, so
  // they cannot be left out. OpenCode 1.19.3 reads OPENCODE_PERMISSION and OPENCODE_CONFIG only for truthiness (every
  // read checked), so empty is unset for them. Not for OPENCODE_CONFIG_DIR: its `?? Global.config` keeps an empty value,
  // and the process folder would become the global config folder, its AGENTS.md the global instructions. It is set to the
  // real global folder instead.
  OPENCODE_PERMISSION: '',
  OPENCODE_CONFIG_DIR: opencodeConfigDir({ ...process.env, ...base }),
  OPENCODE_CONFIG: '',
});

/**
 * A name in every letter case: OpenCode's rules look at the case where a disk may not. A `?` in it is any one character
 * to OpenCode. FEW: OpenCode answers each refused write with every `edit` rule there is, and that stays in the
 * conversation.
 */
export function inEveryCase(name: string): string[] {
  let names = [''];
  for (const c of name)
    names = [...new Set([c, c.toUpperCase()])].flatMap((x) =>
      names.map((n) => n + x),
    );
  return names;
}

const deny = (globs: string[]): Record<string, 'deny'> =>
  Object.fromEntries(globs.map((g) => [g, 'deny' as const]));

/** `edit` rules that close files by name, at any depth. All of these go last: the last rule that fits wins. */
export const denyFiles = (names: readonly string[]): Record<string, 'deny'> =>
  deny(names.flatMap((n) => [n, `**/${n}`]));

/** The same for what is in folders of these names. */
export const denyFolders = (names: readonly string[]): Record<string, 'deny'> =>
  deny(names.flatMap((n) => [`${n}/**`, `**/${n}/**`]));

/** The same for names that can be either. */
export const denyNames = (
  names: readonly string[],
): Record<string, 'deny'> => ({
  ...denyFiles(names),
  ...denyFolders(names),
});

/** OpenCode's own files are not changed during a run. */
export const DENY_OPENCODE: Record<string, 'deny'> = {
  ...denyFolders(inEveryCase('.o??????e')),
  ...denyFiles(['op????d?.????', 'op????d?.?????'].flatMap(inEveryCase)),
};

/** Git's own files. */
export const DENY_GIT: Record<string, 'deny'> = denyNames(inEveryCase('.g?t'));
