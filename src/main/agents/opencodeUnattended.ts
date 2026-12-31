import { randomBytes } from 'node:crypto';
import { realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  narrowed,
  opens,
  SettingsRefusal,
  type PersonRules,
} from './opencodePerson';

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
 * The agent that such a run is on OpenCode. Its rules come last, after what the person's settings say for every agent and
 * for OpenCode's own. No person can have one of that name, or a server: it is new each time Shellie starts.
 */
export const AGENT = `shellie-${randomBytes(4).toString('hex')}`;
/** The agent of any time that Shellie started. */
export const isOwnAgent = (name: string): boolean =>
  /^shellie-[\da-f]{8}$/.test(name);

/** Named in the command too: a person's plugin can set another default agent as it loads. */
export const AS_AGENT = ['--agent', AGENT];

/**
 * The rules of a run, on that agent only: OpenCode answers each refusal with every rule there is for the tool, and that
 * stays in the conversation. Nothing is open for another agent.
 */
export const asAgent = (permission: Record<string, unknown>, more = {}) => ({
  permission: { '*': 'deny' },
  default_agent: AGENT,
  agent: { [AGENT]: { mode: 'primary', permission, ...more } },
});

/** The rules in such a config. */
export const rulesOf = (config: Pick<ReturnType<typeof asAgent>, 'agent'>) =>
  config.agent[AGENT]!.permission;

/**
 * The inline config of a run that has only the tools `permission` opens, beside those to read, load a skill and keep a list
 * of what to do: a tool that is not named, of the person's own servers and folders too, is not offered. What the person
 * closes in their own settings stays closed.
 */
export function onlyTools(
  permission: object,
  person: PersonRules = {},
  /** Shellie's own tools for this run: no rule of the person is about those. */
  ours: string[] = [],
) {
  const { read = {} } = permission as { read?: unknown };
  const tools: Record<string, unknown> = {
    glob: 'allow',
    grep: 'allow',
    list: 'allow',
    skill: 'allow',
    todowrite: 'allow',
    ...permission,
    read:
      typeof read === 'string'
        ? read
        : {
            '*': 'allow',
            // OpenCode asks a person about these, and nobody is there.
            '*.env': 'deny',
            '*.env.*': 'deny',
            '*.env.example': 'allow',
            ...(read as object),
          },
  };
  const only: Record<string, unknown> = {
    // The last rule that fits wins, so this one goes first.
    '*': 'deny',
    ...Object.fromEntries(
      Object.entries(tools).map(([tool, rule]) => [
        tool,
        narrowed(tool, rule, person, { whole: true }),
      ]),
    ),
    ...Object.fromEntries(ours.map((tool) => [tool, 'allow'])),
  };
  if (opens(tools.edit) && opens(tools.read) && !opens(only.read))
    throw new SettingsRefusal(
      'OpenCode was not started: your own settings of OpenCode leave it no file to read',
    );
  return {
    ...asAgent(only),
    ...UNATTENDED,
  };
}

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

/**
 * The real path, as OpenCode and git report it, or `p` when it does not exist yet: `/tmp` is `/private/tmp` on macOS, the
 * letter case is the disk's, and on Windows there is no short name (`RUNNER~1`).
 */
export const real = (p: string): string => {
  try {
    return realpathSync.native(p);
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
