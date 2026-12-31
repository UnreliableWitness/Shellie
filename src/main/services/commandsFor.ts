// The one place that decides which setup, run and apm commands a repository may run on this computer. Every reader
// that runs them (task setup, reopen, `shellie use`, `shellie run`, New task, quick start, the palette) goes through
// `commandsFor`, so a command from the project's brain never runs here before a person accepted it.
import type { Repo, ShellieConfig } from '../../shared/types';
import {
  commandsGate,
  type Commands,
  type Gate,
} from '../../shared/commandsGate';
import {
  PAGE_COMMAND_KEYS,
  pageCommandsOf,
  type PageCommands,
} from '../../shared/repoConfig';
import { isPageUnread, type PageSettingsRead } from '../projects/pageSettings';
import type { EffectiveConfig } from './effectiveConfig';
import { safeEvent } from '../telemetry/helpers';
import { proposedFor } from './repoInspect';
import { loadShellieFile, shellieDefaults } from './ShellieConfig';

export type GatedConfig = {
  /** The effective config with setup, run and apm replaced by what may run here. */
  config: EffectiveConfig;
  gate: Gate;
  /** Null: nothing from the page may run (`never`); otherwise the commands to use. */
  commands: Commands | null;
  /** `asksFirst` only: a yes also lets its own agent packages (`apm.yml`) be installed. */
  packages?: boolean;
  /** Settings from the page only: what Shellie does by itself for a command field nothing sets. */
  defaults?: Commands;
};

type CommandsForDeps = {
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
  /** What Shellie proposes for a repository that asks first and says nothing itself. */
  proposed?: typeof proposedFor;
};

/**
 * What `shellie use` and `shellie run` answer an agent while a repository's commands wait for a yes: changed when
 * some were accepted here before, else (nothing accepted yet) that they wait for a person.
 */
export const agentRefusalOf = (repoName: string, gate: Gate): string =>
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

/**
 * True when setup runs no apm because the page sets agent packages nobody accepted here (no list accepted and no
 * override): then not even Shellie's own default runs, so what installs is never what the person has not seen.
 */
export const apmWaits = (repo: Pick<Repo, 'overrides'>, gate: Gate): boolean =>
  (gate.state === 'never' || gate.state === 'waiting') &&
  gate.next.apm !== null &&
  repo.overrides?.apm === undefined &&
  (gate.state === 'never' || gate.use.apm === null);

/** The setup's one waiting line for a repository: its setup commands, its agent packages, or both; null when none wait. */
export const setupWaitLineOf = (
  repo: Pick<Repo, 'name' | 'overrides' | 'acceptedCommands'>,
  gate: Gate,
): string | null => {
  const setup = setupWaits(repo, gate);
  const apm = apmWaits(repo, gate);
  if (setup && apm)
    return `${setupWaitOf(repo.name)} Its agent packages are not installed until then.`;
  if (setup) return setupWaitOf(repo.name);
  if (apm)
    return `${repo.name}'s agent packages wait for someone to accept them in Shellie. None are installed until then.`;
  return null;
};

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

/** The gate's answer for the commands on the page; a "nothing changed" accept is stored the first time it is met. */
async function gateOf(
  repo: Repo,
  page: PageCommands,
  d: Pick<CommandsForDeps, 'accept' | 'loadFile' | 'autoAccepted'>,
): Promise<Gate> {
  const accepted = repo.acceptedCommands ?? null;
  // The file is only compared while nothing is accepted yet.
  const fileNow = accepted
    ? null
    : await fileNowOf(repo.path, d.loadFile ?? loadShellieFile);
  const { autoAccept, ...gate } = commandsGate({
    page,
    accepted,
    fileNow,
    overrides: repo.overrides ?? {},
  });
  if (autoAccept)
    // A store that cannot be written now is tried again on the next read; the commands are accepted either way.
    await d
      .accept(repo.id, autoAccept)
      .then((stored) => {
        if (stored) safeEvent(() => d.autoAccepted?.());
      })
      .catch(() => undefined);
  return gate;
}

/**
 * Only the gate `commandsFor` gives (leniently), for the list of what waits for a person: it is asked for every
 * repository each time the brain changes, and does not need Shellie's defaults, for which git is asked.
 */
export async function shownGateOf(
  repo: Repo,
  d: Pick<CommandsForDeps, 'accept' | 'loadFile' | 'autoAccepted'> & {
    pageSettings: (repo: Repo) => Promise<PageSettingsRead>;
  },
): Promise<{ gate: Gate }> {
  const page = await d.pageSettings(repo);
  if (!page || isPageUnread(page)) return { gate: { state: 'file' } };
  return { gate: await gateOf(repo, pageCommandsOf(page), d) };
}

/** An empty list or map runs nothing: nobody is asked about it. */
const orNull = <T extends object>(v: T | null | undefined): T | null =>
  v && Object.keys(v).length > 0 ? v : null;

/**
 * The gate of a repository added by its link (`Repo.asksFirst`): every command waits for a yes, whether it comes from
 * the project's page, its `.shellie.yml` or Shellie itself. What nobody accepted has no default here.
 */
async function askingFirst(
  repo: Repo,
  d: Pick<CommandsForDeps, 'proposed'>,
  config: EffectiveConfig,
): Promise<GatedConfig> {
  const overrides = repo.overrides ?? {};
  const accepted = repo.acceptedCommands ?? null;
  const unread = config.pageUnread || config.fileError !== null;
  const own = await (d.proposed ?? proposedFor)(repo.path);
  const says = config.pageCommands ?? {
    setup: config.file.setup ?? null,
    run: config.file.run ?? null,
    // `auto` is what Shellie does by itself: as if the file said nothing.
    apm: config.file.apm === 'auto' ? null : (config.file.apm ?? null),
  };
  const silent = !config.fromPage && !config.found;
  const page: Commands = {
    // Shellie's own install counts as a command when the page or the file leaves the setup out.
    setup: orNull(says.setup ?? own.commands.setup),
    run: orNull(silent ? own.commands.run : says.run),
    apm: says.apm,
  };
  const packages =
    own.packages &&
    page.apm === null &&
    overrides.apm === undefined &&
    // A yes covers only what was shown: an `apm.yml` that came later asks again.
    !accepted?.packages;
  const { autoAccept: _, ...decided } = commandsGate({
    page,
    accepted,
    fileNow: null,
    overrides,
  });
  const gate: Gate = unread
    ? { state: 'file' }
    : packages && !accepted
      ? { state: 'never', next: page }
      : packages && decided.state === 'accepted'
        ? { state: 'waiting', use: decided.use, next: page }
        : decided;
  const out: EffectiveConfig = {
    ...config,
    fromPage: true,
    pageCommands: page,
  };
  if (overrides.setup === undefined) out.setup = accepted?.setup ?? [];
  if (overrides.run === undefined) out.run = accepted?.run ?? {};
  if (overrides.apm === undefined) {
    const apm = accepted?.apm;
    if (!accepted || (page.apm !== null && !apm)) out.apm = false;
    else if (apm !== null && apm !== undefined) out.apm = apm;
    // Its own `apm.yml` installs only after a yes that showed it.
    else if (accepted.packages) delete out.apm;
    else out.apm = false;
  }
  return {
    config: out,
    gate,
    commands: accepted
      ? { setup: out.setup, run: out.run, apm: out.apm ?? null }
      : null,
    ...(packages && { packages }),
    defaults: { setup: [], run: {}, apm: null },
  };
}

export async function commandsFor(
  repo: Repo,
  d: CommandsForDeps,
  opts: { lenient?: boolean } = {},
): Promise<GatedConfig> {
  const config = await d.loadConfig(repo.path, opts);
  if (repo.asksFirst) return askingFirst(repo, d, config);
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
  const gate = await gateOf(repo, config.pageCommands, d);
  const use =
    gate.state === 'accepted' || gate.state === 'waiting' ? gate.use : null;
  const defaults = await (d.defaults ?? ((p) => shellieDefaults(p, true)))(
    repo.path,
  );
  const out: EffectiveConfig = { ...config };
  for (const k of PAGE_COMMAND_KEYS) {
    // The person's own override on this computer needs no yes; else the accepted value, else Shellie's default.
    if (overrides[k] !== undefined) continue;
    const v = use?.[k] ?? null;
    if (k === 'setup') out.setup = (v as string[] | null) ?? defaults.setup;
    else if (k === 'run')
      out.run = (v as Record<string, string> | null) ?? defaults.run;
    else if (v !== null) out.apm = v as false | string[];
    // The page's agent packages wait for a yes: no apm, not even Shellie's default.
    else if (apmWaits(repo, gate)) out.apm = false;
    else if (defaults.apm === undefined) delete out.apm;
    else out.apm = defaults.apm;
  }
  return {
    config: out,
    gate,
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
