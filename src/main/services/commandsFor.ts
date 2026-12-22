// The one place that decides which setup, run and apm commands a repository may run on this computer. Every reader
// that runs them (task setup, reopen, `shellie use`, `shellie run`, New task, quick start, the palette) goes through
// `commandsFor`, so a command from the project's brain never runs here before a person accepted it.
import type { Repo, ShellieConfig } from '../../shared/types';
import {
  commandsGate,
  type Commands,
  type Gate,
} from '../../shared/commandsGate';
import type { OverrideKey } from '../../shared/repoConfig';
import type { EffectiveConfig } from './effectiveConfig';
import { loadShellieFile, shellieDefaults } from './ShellieConfig';

export type GatedConfig = {
  /** The effective config with setup, run and apm replaced by what may run here. */
  config: EffectiveConfig;
  gate: Gate;
  /** Null: nothing from the page may run (`never`); otherwise the commands to use. */
  commands: Commands | null;
  /** Settings from the page only: what Shellie does by itself for a command field nothing sets. */
  defaults?: Commands;
};

export type CommandsForDeps = {
  loadConfig: (
    repoPath: string,
    opts?: { lenient?: boolean },
  ) => Promise<EffectiveConfig>;
  /** `RepoRegistry.acceptUnchanged`: the "nothing changed" accept is stored the first time it is met; false: it was. */
  accept: (repoId: string, commands: Commands) => Promise<boolean>;
  loadFile?: typeof loadShellieFile;
  /** Called once when a "nothing changed" accept was stored (`commands.accepted`, source `auto`). */
  autoAccepted?: () => void;
  /** Shellie's own defaults for a repository (`npm ci` with a lock file, no run commands, apm's own file). */
  defaults?: (repoPath: string) => Promise<ShellieConfig>;
};

/**
 * What `shellie use` and `shellie run` answer an agent while a repository's commands wait for a yes: changed when
 * some were accepted here before, else (nothing accepted yet) that they wait for a person.
 */
export const agentRefusalOf = (
  repoName: string,
  gate: Gate,
): string =>
  gate.state === 'never'
    ? `${repoName}'s commands wait for a person to accept them in Shellie.`
    : `${repoName}'s commands changed in the project. A person must accept them in Shellie first.`;

/** The setup's line for a repository whose page commands were never accepted on this computer. */
export const setupWaitOf = (repoName: string): string =>
  `${repoName}'s commands wait for someone to accept them in Shellie.`;

/**
 * True when setup runs without the page's setup commands because nobody accepted any here: nothing was accepted, or
 * only other fields were. An older setup that was accepted runs instead, so then there is nothing to say.
 */
export const setupWaits = (
  repo: Pick<Repo, 'overrides' | 'acceptedCommands'>,
  gate: Gate,
): boolean =>
  gate.state === 'never' ||
  (gate.state === 'waiting' &&
    gate.next.setup !== null &&
    repo.overrides?.setup === undefined &&
    repo.acceptedCommands?.setup === undefined);

/** True when an agent asking by name must be refused: the page's commands wait for a person's yes. */
export const refusesAgents = (gate: Gate): boolean =>
  gate.state === 'waiting' || gate.state === 'never';

/**
 * The setup commands a task holds that may run here, given its repository's gated config. A repository whose settings
 * come from the page runs only what that config gives now; one with `.shellie.yml` runs what New task sent, as before.
 */
export const runnableOf = (
  config: Pick<ShellieConfig, 'setup'> & { fromPage?: boolean },
  commands: string[],
): string[] =>
  config.fromPage ? commands.filter((c) => config.setup.includes(c)) : commands;

/**
 * The setup commands of a task's home that may run here. When its commands waited for a yes as it was set up
 * (`waited`), the ones it was given do not name them: it runs what the gated config gives now.
 */
export const setupOf = (
  config: Pick<ShellieConfig, 'setup'> & { fromPage?: boolean },
  given: string[],
  waited: boolean,
): string[] =>
  waited && config.fromPage ? config.setup : runnableOf(config, given);

/** The command fields `.shellie.yml` sets in `repoPath` right now; null when absent or unparsable. */
async function fileNowOf(
  repoPath: string,
  load: typeof loadShellieFile,
): Promise<Commands | null> {
  try {
    const { config, fileKeys } = await load(repoPath);
    if (!config.found) return null;
    return {
      setup: fileKeys.has('setup') ? config.setup : null,
      run: fileKeys.has('run') ? config.run : null,
      apm: fileKeys.has('apm') && config.apm !== undefined ? config.apm : null,
    };
  } catch {
    return null;
  }
}

const COMMAND_KEYS = ['setup', 'run', 'apm'] as const satisfies OverrideKey[];

export async function commandsFor(
  repo: Repo,
  d: CommandsForDeps,
  opts: { lenient?: boolean } = {},
): Promise<GatedConfig> {
  const config = await d.loadConfig(repo.path, opts);
  if (!config.fromPage || !config.pageCommands)
    return {
      config,
      gate: { state: 'file' },
      commands: {
        setup: config.setup,
        run: config.run,
        apm: config.apm ?? null,
      },
    };
  const overrides = repo.overrides ?? {};
  const accepted = repo.acceptedCommands ?? null;
  // The file is only compared while nothing is accepted yet.
  const fileNow = accepted
    ? null
    : await fileNowOf(repo.path, d.loadFile ?? loadShellieFile);
  const gate = commandsGate({
    page: config.pageCommands,
    accepted,
    fileNow,
    overrides,
  });
  if (gate.autoAccept)
    // A store that cannot be written now is tried again on the next read; the commands are accepted either way.
    await d
      .accept(repo.id, gate.autoAccept)
      .then((stored) => {
        if (!stored) return;
        try {
          d.autoAccepted?.();
        } catch {
          // Telemetry never fails a read.
        }
      })
      .catch(() => undefined);
  const { autoAccept: _, ...plain } = gate;
  const use =
    gate.state === 'accepted' || gate.state === 'waiting' ? gate.use : null;
  const defaults = await (d.defaults ?? ((p) => shellieDefaults(p, true)))(
    repo.path,
  );
  const out: EffectiveConfig = { ...config };
  for (const k of COMMAND_KEYS) {
    // The person's own override on this computer needs no yes; else the accepted value, else Shellie's default.
    if (overrides[k] !== undefined) continue;
    const v = use?.[k] ?? null;
    if (k === 'setup') out.setup = (v as string[] | null) ?? defaults.setup;
    else if (k === 'run')
      out.run = (v as Record<string, string> | null) ?? defaults.run;
    else if (v !== null) out.apm = v as false | string[];
    else if (defaults.apm === undefined) delete out.apm;
    else out.apm = defaults.apm;
  }
  return {
    config: out,
    gate: plain,
    commands: use
      ? { setup: out.setup, run: out.run, apm: out.apm ?? null }
      : null,
    defaults: {
      setup: defaults.setup,
      run: defaults.run,
      apm: defaults.apm ?? null,
    },
  };
}
