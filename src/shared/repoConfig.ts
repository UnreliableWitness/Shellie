import type { PageSettings } from './projectPages';
import type { RepoOverrides, ShellieConfig } from './types';

export type OverrideKey = keyof RepoOverrides;
/** Where a field's value comes from: Settings › Repository, the repository's page in the project, `.shellie.yml`, or Shellie. */
export type ConfigSource = 'default' | 'file' | 'page' | 'override';

export const OVERRIDE_KEYS: readonly OverrideKey[] = [
  'base',
  'branch',
  'copy',
  'copyAgentConfig',
  'setup',
  'run',
  'apm',
  'reviewCollapse',
];

/** Each setting's field on the repository page. */
export const PAGE_FIELD = {
  base: 'baseBranch',
  branch: 'branchName',
  copy: 'copyFiles',
  copyAgentConfig: 'copyAgentConfig',
  setup: 'setupCommands',
  run: 'runCommands',
  apm: 'agentPackages',
  reviewCollapse: 'reviewCollapse',
} as const satisfies Record<OverrideKey, keyof PageSettings>;

/** The settings that are commands, which a person accepts before they run. */
export const PAGE_COMMAND_KEYS = [
  'setup',
  'run',
  'apm',
] as const satisfies readonly OverrideKey[];

/** The commands a page gives a repository (null: the page does not set that field). What a person accepts. */
export type PageCommands = {
  setup: string[] | null;
  run: Record<string, string> | null;
  apm: false | string[] | null;
};

export const pageCommandsOf = (s: PageSettings): PageCommands => ({
  setup: s.setupCommands ?? null,
  run: s.runCommands ?? null,
  apm: s.agentPackages ?? null,
});

/**
 * The config a repository page's settings give, over `defaults` (what no file gives), and the keys the page sets.
 * A field the page leaves out keeps its default.
 */
export function pageConfig(
  settings: PageSettings,
  defaults: ShellieConfig,
): { config: ShellieConfig; keys: Set<OverrideKey> } {
  const config: ShellieConfig = { ...defaults, found: true };
  const keys = new Set<OverrideKey>();
  for (const k of OVERRIDE_KEYS) {
    const v = settings[PAGE_FIELD[k]];
    if (v === undefined) continue;
    keys.add(k);
    Object.assign(config, { [k]: v });
  }
  return { config, keys };
}

/**
 * Layers a repo's own overrides over what `.shellie.yml` gave (`base` is what
 * `loadShellieConfig` returned). `fileKeys` are the keys the file sets; `from: 'page'` when `base` and `fileKeys` come
 * from the repository's page instead (then the file is not read at all).
 * Base: override, then the file's, then `repoBase` (the caller passes it only without a file), then `base.base`.
 */
export function mergeConfig(
  base: ShellieConfig,
  opts: {
    overrides: RepoOverrides;
    repoBase: string | null;
    fileKeys: ReadonlySet<OverrideKey>;
    from?: 'file' | 'page';
  },
): { config: ShellieConfig; sources: Record<OverrideKey, ConfigSource> } {
  const { overrides, repoBase, fileKeys, from = 'file' } = opts;
  const config: ShellieConfig = { ...base };
  const sources = {} as Record<OverrideKey, ConfigSource>;
  for (const k of OVERRIDE_KEYS) {
    sources[k] =
      overrides[k] !== undefined
        ? 'override'
        : fileKeys.has(k)
          ? from
          : 'default';
  }
  if (overrides.base !== undefined) config.base = overrides.base;
  else if (!fileKeys.has('base') && repoBase) config.base = repoBase;
  if (overrides.branch !== undefined) config.branch = overrides.branch;
  if (overrides.copy !== undefined) config.copy = overrides.copy;
  if (overrides.copyAgentConfig !== undefined)
    config.copyAgentConfig = overrides.copyAgentConfig;
  if (overrides.setup !== undefined) config.setup = overrides.setup;
  if (overrides.run !== undefined) config.run = overrides.run;
  if (overrides.apm === 'auto') delete config.apm;
  else if (overrides.apm !== undefined) config.apm = overrides.apm;
  if (overrides.reviewCollapse !== undefined)
    config.reviewCollapse = overrides.reviewCollapse;
  return { config, sources };
}
