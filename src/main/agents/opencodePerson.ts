import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { sameName } from '../../shared/claudeProtected';
import { isRecord } from '../../shared/guards';
import { covers, patterns } from '../attention/opencodePlugin';
import type { Platform } from '../platform/Platform';
import type { Use } from './folderRules';
import { abortable, RUN_GRACE_MS, settledWithin } from './endRun';
import { programMissing, type runWithInput } from './run';

/**
 * What a person, or their company, closes in OpenCode's own settings, for the runs without a person: those keep to it
 * beside Shellie's rules (`closedBy` in `claudeUnattended.ts` is the same for Claude Code).
 */

/**
 * The rules in the person's settings: for every agent, and those of their default agent (`build` when they name none),
 * which come after them.
 */
export type PersonRules = { every?: unknown; own?: unknown };

/** The person's settings keep the run from starting; the message is for the person. */
export class SettingsRefusal extends Error {}

/** Where OpenCode says that a settings file is wrong. What is in the file comes after it, and is not looked at. */
const WRONG_FILE =
  /(?:Config file at|Configuration is invalid at) (.+?\.(?:jsonc?|md|plist))(?= is not valid|\s*$)/;

const NOT_READ = 'OpenCode was not started: it could not read its settings';

/** Whether OpenCode takes an agent as the default one; with another it ends each run. */
const leads = (agent: Record<string, unknown>): boolean =>
  !agent.disable && !agent.hidden && agent.mode !== 'subagent';

/**
 * The settings in what OpenCode printed: a block from a `{` to a `}` at the start of a line. A login shell's profile
 * and the person's plugins may print before and after it.
 */
function settingsIn(
  printed: string,
): (Record<string, unknown> & { agent: Record<string, unknown> }) | null {
  for (const { index } of printed.matchAll(/^\{/gm)) {
    const block = /^\{[^]*?^\}/m.exec(printed.slice(index))?.[0];
    try {
      const said: unknown = JSON.parse(block ?? '');
      // OpenCode always tells the agents.
      if (isRecord(said) && isRecord(said.agent))
        return { ...said, agent: said.agent };
    } catch {
      // Another text; its words are not said, as they can hold keys.
    }
  }
  return null;
}

const inHome = (file: string): string => {
  const rel = path.relative(os.homedir(), file);
  return rel.startsWith('..') || path.isAbsolute(rel)
    ? file
    : path.join('~', rel);
};

/**
 * Asks OpenCode itself for the person's rules, started as the run is: files, variables, agents and a company's settings
 * are as the run has them. It starts the person's plugins, as the run does, and no servers. What it prints is all of
 * their settings, so nothing else of it is kept or said.
 */
export async function personRules(
  d: { platform: Pick<Platform, 'opencodeCommand'>; run: typeof runWithInput },
  o: {
    cwd: string;
    /** That of the run. */
    env: Record<string, string>;
    signal?: AbortSignal;
  },
): Promise<PersonRules> {
  let file: string | undefined;
  let printed: string;
  let running: Promise<string>;
  const cmd = d.platform.opencodeCommand(undefined, ['debug', 'config']);
  const state = await mkdtemp(path.join(os.tmpdir(), 'shellie-job-state-'));
  const env = {
    ...cmd.env,
    ...o.env,
    // The person's alone.
    OPENCODE_CONFIG_CONTENT: '',
    // OpenCode can end here while it still installs its plugin package, and leaves its lock on that: the run would wait
    // a minute for it.
    XDG_STATE_HOME: state,
  };
  try {
    running = d.run(
      { ...cmd, env },
      {
        cwd: o.cwd,
        input: '',
        timeoutMs: 30_000,
        env,
        signal: o.signal,
        ownGroup: true,
        bothOutputs: true,
        onLine: (line) => {
          file ??= WRONG_FILE.exec(line)?.[1];
        },
      },
    );
    printed = await (o.signal ? abortable(running, o.signal) : running);
  } catch (e) {
    // Stopped: it gets time to end before its folder goes or is used again.
    if (o.signal?.aborted) await settledWithin(running!, RUN_GRACE_MS);
    if (programMissing(e) || o.signal?.aborted) throw e;
    throw new SettingsRefusal(
      file
        ? `OpenCode was not started: its settings in ${inHome(file)} cannot be read`
        : NOT_READ,
    );
  } finally {
    await rm(state, { recursive: true, force: true }).catch(() => undefined);
  }
  const settings = settingsIn(printed);
  if (!settings) throw new SettingsRefusal(NOT_READ);
  const agents: Record<string, unknown> = {
    build: {},
    plan: {},
    ...settings.agent,
  };
  const name = settings.default_agent;
  const own = agents[typeof name === 'string' && name ? name : 'build'];
  if (!isRecord(own) || (name && !leads(own)))
    throw new SettingsRefusal(
      'OpenCode was not started: the default agent in your settings of OpenCode is not there, or cannot be one',
    );
  return { every: settings.permission, own: own.permission };
}

type Rule = [pattern: string, action: unknown];

/** The rules for `tool` in the order OpenCode reads them, by patterns that the guard knows too. */
const rulesFor = (tool: string, permission: unknown): Rule[] =>
  Object.entries(patterns(permission))
    .filter(([name]) => covers(name, tool))
    .flatMap(([, rule]) => Object.entries(patterns(rule)))
    .map(([p, action]) => [
      p.replace(/^(~|\$HOME)(?=\/|$)/, () => os.homedir()),
      action,
    ]);

/**
 * What the rules of a run on OpenCode close, for Shellie's own tools; a file is named from the run's folder. OpenCode
 * names it from the top of the repository and the write guard from the run's folder: a rule for either name counts. In
 * any letter case, as the write guard has it.
 */
export const closedIn =
  (
    permission: object,
    /** The run's folder as it is named from the top of its repository; empty when it is the top. */
    below = '',
  ) =>
  (use: Use, file: string): boolean => {
    const names = [file, path.posix.join(below, file)].map(sameName);
    const may = (tool: string) => {
      const rules = rulesFor(tool, permission);
      return names.every(
        (name) =>
          rules.findLast(([p]) => covers(sameName(p), name))?.[1] === 'allow',
      );
    };
    return !may('read') || (use !== 'read' && !may('edit'));
  };

const isAll = (pattern: string) => !/[^*/]/.test(pattern);

/** Whether a rule lets the tool do anything. */
export const opens = (rule: unknown): boolean =>
  Object.values(patterns(rule)).includes('allow');

/** One rule for each pattern, at the place of the last. */
const inOrder = (rules: Rule[]) => {
  const out = new Map<string, unknown>();
  for (const [p, action] of rules) {
    out.delete(p);
    out.set(p, action);
  }
  return Object.fromEntries(out);
};

/**
 * The rule Shellie has for a tool, narrowed to what the person has open: never wider. An `ask` closes, as nobody is there.
 * The last rule that fits wins, so what Shellie closes goes after what the person opens.
 */
export function narrowed(
  tool: string,
  rule: unknown,
  person: PersonRules,
  o: {
    /**
     * A rule for a whole tool counts as OpenCode takes it. Not for dreams and bots: these never went by it, and with
     * `"*": "ask"` they could do nothing.
     */
    whole: boolean;
    /** Where copies of repositories are, when the run's folder is no repository: the person's rules are for those. */
    copies?: string;
  },
): unknown {
  const own: Rule[] = Object.entries(patterns(rule));
  if (!opens(rule)) return rule;
  const every = rulesFor(tool, person.every);
  const all = [...every, ...rulesFor(tool, person.own)];
  /** Whether a rule for everything counts. Shellie's own rules for these two stood over the person's for every agent. */
  const counts = ([, action]: Rule, i: number) => {
    if (action === 'allow') return true;
    const ofOwn = o.whole && i >= every.length;
    const isList = all
      .slice(i + 1)
      .some(([p, a]) => a === 'allow' && !isAll(p));
    if (tool === 'external_directory') return ofOwn;
    if (tool === 'edit') return isList || (ofOwn && action === 'deny');
    return action === 'deny' || isList || o.whole;
  };
  const at = all.findLastIndex((r, i) => isAll(r[0]) && counts(r, i));
  const closed = at !== -1 && all[at][1] !== 'allow';
  const theirs = all
    .slice(at + 1)
    .filter(([p]) => !isAll(p))
    .flatMap(([p, action]): Rule[] => {
      if (action !== 'allow') return [[p, 'deny']];
      if (!closed) return [];
      // What both open: the person's pattern when it is within one of Shellie's, else those of Shellie's within it.
      return own.findLast(([q]) => covers(q, p))?.[1] === 'allow'
        ? [[p, action]]
        : own.filter(([q, a]) => a === 'allow' && covers(p, q));
    })
    .flatMap(([p, action]): Rule[] =>
      o.copies
        ? [
            [p, action],
            [`*/${p}`, action],
          ]
        : [[p, action]],
    );
  if (!closed) return theirs.length ? inOrder([...own, ...theirs]) : rule;
  if (!o.copies && !theirs.some(([, action]) => action === 'allow')) {
    if (tool === 'edit')
      throw new SettingsRefusal(
        'OpenCode was not started: your own settings of OpenCode leave it no file to change',
      );
    return 'deny';
  }
  return inOrder([
    ...(o.copies
      ? [...own, [o.copies, 'deny'] as Rule]
      : [['*', 'deny'] as Rule]),
    ...theirs,
    ...own.filter(([p, action]) => action !== 'allow' && !isAll(p)),
  ]);
}
