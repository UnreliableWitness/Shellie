import { randomUUID } from 'node:crypto';
import {
  BrainAgentSchema,
  brainTaskId,
  opencodeModelArg,
  type Brain,
  type BrainAgent,
} from '../../shared/brain';
import type { TerminalDef } from '../../shared/types';
import { isCodexName } from '../../shared/agentModel';
import { sharedByKey, sleep } from '../async';
import type { Wait } from '../fsRetry';
import type { Command, Platform } from '../platform/Platform';
import { codexProfileArgs } from '../services/codexProfile';
import type { TerminalManager } from '../services/TerminalManager';
import type { BrainStore } from './BrainStore';
import { opencodeTerminalEnv } from './jobs';

/** The brain's one terminal on `agent` (default the brain's): the stored one when it runs that agent, else the definition an open will store. */
function brainTerminalDef(
  brain: Brain,
  agent: BrainAgent = brain.options.agent,
): TerminalDef {
  if (brain.terminal?.kind === agent) return brain.terminal;
  return { id: `brain-${brain.id}`, kind: agent, label: `${brain.name} brain` };
}

/** A brain's terminal has an agent; any other kind in an old file opens Claude Code. */
const agentOf = (def: TerminalDef): BrainAgent =>
  BrainAgentSchema.safeParse(def.kind).data ?? 'claude';

/** Resumes the stored session when it exists, else the latest one in the folder; a new terminal gets its session id. */
export function brainClaudeArgs(
  def: TerminalDef,
  resume: boolean,
  sessionExists: (id: string) => boolean,
  themeFile: string | null,
): string[] {
  const theme = themeFile ? ['--settings', themeFile] : [];
  if (resume && def.sessionId && sessionExists(def.sessionId))
    return ['--resume', def.sessionId, ...theme];
  if (resume && !def.sessionId) return ['--continue', ...theme];
  return ['--session-id', def.sessionId ?? randomUUID(), ...theme];
}

/**
 * OpenCode resumes the stored session, else starts a new one (never `--continue`: jobs run in the same folder). The
 * model only when it is a plain `provider/model`; the first message goes through `opencodeCommand`'s own prompt.
 */
export function brainOpencodeArgs(
  def: TerminalDef,
  model: string | null,
): string[] {
  const m = opencodeModelArg(model);
  return [
    ...(def.sessionId ? ['--session', def.sessionId] : []),
    ...(m ? ['-m', m] : []),
  ];
}

/**
 * Codex goes on with the stored session, which keeps the model it has, or starts a new one. `profile` is the name of
 * the brain's settings file for Codex. Without a model the person's own settings say which.
 */
function brainCodexArgs(
  def: TerminalDef,
  model: string | undefined,
  profile: string,
): string[] {
  const start = model && isCodexName(model) ? ['-m', model] : [];
  return [
    ...(def.sessionId ? ['resume', def.sessionId] : start),
    ...codexProfileArgs(profile),
  ];
}

type BrainTerminalDeps = {
  brains: BrainStore;
  terminals: TerminalManager;
  platform: Platform;
  /** Telemetry and theme env for the brain's terminal (main). */
  env: (brainId: string) => Record<string, string>;
  themeFile: () => string | null;
  sessionExists: (id: string) => boolean;
  /** The newest OpenCode session in the brain folder since `since` that is not a job's (main). */
  opencodeSession: (brain: Brain, since: number) => string | null;
  /** Whether OpenCode still has a session; null when that cannot be told (no database), which resumes it as before. */
  opencodeSessionExists: (id: string) => boolean | null;
  /** The attention route's env and the plugin that reports to it (null while it is not written), for OpenCode (main). */
  opencodeAttention: () => {
    env: Record<string, string>;
    plugin: string | null;
  };
  codex: {
    /** Why the Codex of this computer cannot be used; null when it can. */
    whyNot: () => Promise<string | null>;
    /** The session a person last used in the brain folder since `since`. */
    session: (brain: Brain, since: number) => Promise<string | null>;
    /**
     * Whether Codex has this session of the brain and a person can go on with it: never one of a job or a question.
     * Null when that cannot be read now.
     */
    isConversation: (brain: Brain, id: string) => Promise<boolean | null>;
    /** Writes the brain's settings file for Codex and gives its name. */
    profile: (brain: Brain) => Promise<string>;
  };
  now?: () => number;
  /** Between a message typed into a running terminal and its Enter (default 50 ms). */
  wait?: (ms: number) => Promise<void>;
};

/** How long a typed message settles in the agent's input box before Enter submits it. */
const SUBMIT_DELAY_MS = 50;

/** Codex can have a menu of its own open without saying so, and what is typed there chooses. */
const NO_TYPING_IN_CODEX =
  'This brain’s terminal is open on Codex, and Shellie does not type in it. Type it there yourself.';

const NO_CODEX_SETTINGS =
  'Shellie could not write the settings of this terminal for Codex, so it did not start.';

export function createBrainTerminals(d: BrainTerminalDeps) {
  const ownerOf = (terminalId: string): Brain | undefined =>
    d.brains.list().find((b) => b.terminal?.id === terminalId);

  const wait: Wait = d.wait ?? sleep;
  const now = d.now ?? Date.now;

  /** The agents that make a session's id themselves: how it is found after a spawn, and whether it is still there. */
  const SESSIONS: Partial<
    Record<
      TerminalDef['kind'],
      {
        name: string;
        latest: (brain: Brain, since: number) => Promise<string | null>;
        exists: (brain: Brain, id: string) => Promise<boolean | null>;
      }
    >
  > = {
    opencode: {
      name: 'OpenCode',
      latest: async (brain, since) => d.opencodeSession(brain, since),
      exists: async (_brain, id) => d.opencodeSessionExists(id),
    },
    codex: {
      name: 'Codex',
      latest: d.codex.session,
      exists: d.codex.isConversation,
    },
  };

  /**
   * A terminal of such an agent without a session id gets the one its last spawn made, stored. Never spawned (no
   * `spawnedAt`): nothing to find. Sessions that cannot be read find nothing.
   */
  const withFoundSession = async (
    brain: Brain,
    def: TerminalDef,
  ): Promise<TerminalDef> => {
    const sessions = SESSIONS[def.kind];
    if (!sessions || def.sessionId || def.spawnedAt === undefined) return def;
    let sessionId: string | null = null;
    try {
      sessionId = await sessions.latest(brain, def.spawnedAt);
    } catch (e) {
      console.error(`[brain] could not read ${sessions.name} sessions`, e);
    }
    if (!sessionId) return def;
    const found: TerminalDef = { ...def, sessionId };
    await d.brains.patch(brain.id, { terminal: found });
    return found;
  };

  /** A session its agent no longer has is not resumed: a new session, looked up after this spawn time. */
  const unlessGone = async (
    brain: Brain,
    def: TerminalDef,
  ): Promise<TerminalDef> => {
    const sessions = SESSIONS[def.kind];
    if (!sessions || !def.sessionId) return def;
    let exists: boolean | null = null;
    try {
      exists = await sessions.exists(brain, def.sessionId);
    } catch (e) {
      console.error(`[brain] could not read ${sessions.name} sessions`, e);
    }
    if (exists !== false) return def;
    const { sessionId: _, ...rest } = def;
    return { ...rest, spawnedAt: now() };
  };

  type Started = { command: Command; env: Record<string, string> };
  type Start = (
    brain: Brain,
    def: TerminalDef,
    resume: boolean,
    prompt?: string,
  ) => Promise<Started>;
  /**
   * `prompt` is the agent's first message: Claude's and Codex's positional argument, OpenCode's `--prompt`. OpenCode
   * gets the brain's own rules as its inline config, as a job does (a developer's own cannot loosen them), with the
   * attention plugin, so the brain terminal says when it waits or is done like a task tab. Codex gets them in the
   * brain's settings file, and says by itself when it waits.
   */
  const START: Record<BrainAgent, Start> = {
    claude: async (brain, def, resume, prompt) => ({
      command: d.platform.claudeCommand(
        null,
        brainClaudeArgs(def, resume, d.sessionExists, d.themeFile()),
        undefined,
        prompt,
      ),
      env: d.env(brain.id),
    }),
    opencode: async (brain, def, _resume, prompt) => {
      const attention = d.opencodeAttention();
      return {
        command: d.platform.opencodeCommand(
          undefined,
          brainOpencodeArgs(def, brain.options.opencodeModel),
          prompt,
        ),
        env: opencodeTerminalEnv(
          { ...d.env(brain.id), ...attention.env },
          attention.plugin,
        ),
      };
    },
    codex: async (brain, def, _resume, prompt) => {
      const profile = await d.codex.profile(brain).catch((e: unknown) => {
        console.error('[brain] could not write the settings for Codex', e);
        throw new Error(NO_CODEX_SETTINGS);
      });
      return {
        command: d.platform.codexCommand(
          undefined,
          brainCodexArgs(def, brain.options.codexModel, profile),
          // A dash at the start would make it an option.
          prompt?.replace(/^-/, ' -'),
        ),
        env: d.env(brain.id),
      };
    },
  };
  /** Said before anything is kept or closed. */
  const checkAgent = async (agent: BrainAgent): Promise<void> => {
    const why = agent === 'codex' ? await d.codex.whyNot() : null;
    if (why !== null) throw new Error(why);
  };
  const spawn = async (
    brain: Brain,
    def: TerminalDef,
    { command, env }: Started,
  ) => {
    await d.terminals.spawn({
      id: def.id,
      taskId: brainTaskId(brain.id),
      cwd: brain.path,
      command: command.command,
      args: command.args,
      env: { ...env, ...command.env },
    });
  };

  // An open in flight, so a double click or effect does not spawn twice.
  const opening = sharedByKey();

  /**
   * Shows the brain's terminal: a running one as it is (typing `prompt` and submitting it), unless another session is
   * asked for; else a new process (resuming `resumeSession`, or the stored session) with `prompt` as its first message.
   * `agent` (default the brain's) other than the running terminal's replaces it with one on that agent.
   */
  const open = async (
    brainId: string,
    resumeSession?: string | null,
    prompt?: string,
    agent?: BrainAgent,
  ): Promise<TerminalDef> => {
    const brain = d.brains.get(brainId);
    if (!brain) throw new Error(`Unknown brain ${brainId}`);
    const wanted = brainTerminalDef(brain, agent);
    const on = agentOf(wanted);
    const isOpen = () =>
      brain.terminal?.kind === wanted.kind && d.terminals.isRunning(wanted.id);
    // One that runs is shown all the same: it is where a person puts right what Codex needs.
    const wasOpen = isOpen();
    if (!wasOpen) await checkAgent(on);
    // On Codex a job's session, or another agent's, is none to go on with: the terminal keeps its own.
    const asked =
      resumeSession &&
      (on !== 'codex' ||
        (await d.codex.isConversation(brain, resumeSession)) === true)
        ? resumeSession
        : null;
    // Continue names its session: nothing to look up.
    const stored = asked ? wanted : await withFoundSession(brain, wanted);
    const otherSession = asked !== null && asked !== stored.sessionId;
    if (isOpen() && !otherSession) {
      if (prompt) {
        if (on === 'codex') throw new Error(NO_TYPING_IN_CODEX);
        // xterm's Enter is \r; typed on its own after the text so the agent submits it rather than adding a line.
        d.terminals.write(stored.id, prompt);
        await wait(SUBMIT_DELAY_MS);
        d.terminals.write(stored.id, '\r');
      }
      return stored;
    }
    if (wasOpen) await checkAgent(on);
    const sessionId = asked ?? stored.sessionId;
    const resume = Boolean(sessionId);
    // A new session: its id is looked up after this spawn time on a later open.
    const lookedUp = async (): Promise<TerminalDef> =>
      sessionId
        ? unlessGone(brain, { ...stored, sessionId })
        : { ...stored, spawnedAt: now() };
    const withSession: Record<BrainAgent, () => Promise<TerminalDef>> = {
      claude: async () => ({ ...stored, sessionId: sessionId || randomUUID() }),
      opencode: lookedUp,
      codex: lookedUp,
    };
    const def = await withSession[on]();
    const started = await START[on](brain, def, resume, prompt);
    await d.brains.patch(brainId, { terminal: def });
    // An exited process stays in the manager until it is killed; a running one on another session is replaced.
    if (d.terminals.has(def.id)) await d.terminals.kill(def.id);
    await spawn(brain, def, started);
    return def;
  };

  return {
    open(
      brainId: string,
      resumeSession?: string | null,
      prompt?: string,
      agent?: BrainAgent,
    ) {
      return opening(brainId, () =>
        open(brainId, resumeSession, prompt, agent),
      );
    },
    ownerOf,
    /** The pseudo task of the brain whose terminal this is, when it runs on `agent`. */
    taskOf: (terminalId: string, agent: BrainAgent): string | null => {
      const brain = ownerOf(terminalId);
      return brain?.terminal?.kind === agent ? brainTaskId(brain.id) : null;
    },
    async restart(terminalId: string): Promise<boolean> {
      const brain = ownerOf(terminalId);
      if (!brain?.terminal) return false;
      const on = agentOf(brain.terminal);
      await checkAgent(on);
      const found = await withFoundSession(brain, brain.terminal);
      const def = await unlessGone(brain, found);
      const started = await START[on](brain, def, true);
      if (def !== found) await d.brains.patch(brain.id, { terminal: def });
      if (d.terminals.has(terminalId)) await d.terminals.kill(terminalId);
      await spawn(brain, def, started);
      return true;
    },
    async kill(terminalId: string): Promise<boolean> {
      if (!ownerOf(terminalId)) return false;
      await d.terminals.kill(terminalId);
      return true;
    },
  };
}
