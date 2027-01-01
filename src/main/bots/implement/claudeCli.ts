import { LOOK_SERVER, LOOK_TOOL } from '../look/lookServer';
import { reportKind, type ReportKind } from './buildCli';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { BrainModel } from '../../../shared/brain';
import { BOT_AGENT_LABELS, claudeModelOf } from '../../../shared/bots';
import type { BudgetTokens } from '../../../shared/budget';
import type { Task } from '../../../shared/types';
import { activeWorkspaces } from '../../../shared/workspaces';
import { OUT_OF_USAGE } from '../../brain/jobReason';
import type { Platform } from '../../platform/Platform';
import { sizeOf } from '../../pricing/requests';
import { claudeConfigDir } from '../../services/claudeSessions';
import {
  terminalWorkspace,
  type AgentLaunch,
  type LaunchDef,
} from '../../tasks/agentLaunch';
import {
  claudeLineOf,
  messageMeter,
  SYNTHETIC,
  rulePaths,
  tokensFrom,
  usedOf,
  type ClaudeLine,
} from '../../agents/claudeOutput';
import {
  CLAUDE_UNATTENDED,
  claudeUnattendedBuild,
} from '../../agents/claudeUnattended';
import { mainCheckout } from '../../agents/checkout';
import {
  claudePlaces,
  copiesIn,
  denyRules,
  isShut,
  shutNote,
} from '../../agents/closedPlaces';
import { obj, saidIn } from '../report';
import {
  lastReport,
  pushNowhere,
  PUSHES,
  rows,
  START,
  type BuildAgentCall,
  type BuildCli,
  type ByModel,
  type Ended,
  type Env,
  type Listener,
  type Started,
} from './buildCli';

/**
 * The builder and the reviewer as Claude Code. The builder is an agent of the task as one in a tab is, with the person's
 * own settings and hooks, but nobody answers it: it is asked nothing and may do everything its deny rules do not name.
 * The reviewer gets nothing of the person or the repository but the files they close: it stands in a folder of its own, where Claude Code finds no
 * settings, reads the worktrees from there, and writes only its report.
 */

/**
 * What the builder is denied beside what a tab is. The rules match how a command begins; a push written in another way
 * stops at the address `pushNowhere` gives. The tools ask a person something, leave the task's worktree, reach the person
or their other sessions, or go on after the call.
 */
export const BUILDER_DENY = [
  ...['Bash', 'PowerShell'].flatMap((tool) =>
    PUSHES.map((c) => `${tool}(${c}:*)`),
  ),
  'AskUserQuestion',
  'EnterPlanMode',
  'EnterWorktree',
  'SendMessage',
  'PushNotification',
  'RemoteTrigger',
  'CronCreate',
  'ScheduleWakeup',
  'SavePlugin',
];

/** Said on every call: one JSON line for each thing the agent does. */
const headless = (model: BrainModel, mode: string): string[] => [
  '-p',
  '--output-format',
  'stream-json',
  '--verbose',
  '--model',
  model,
  '--permission-mode',
  mode,
];

/** `env` of the settings files Claude Code reads for a tab in `folder`: it lays them over its environment. */
async function settingsEnvs(
  folder: string,
  processEnv: NodeJS.ProcessEnv,
): Promise<Env[]> {
  const main = await mainCheckout(folder);
  const files = [
    path.join(claudeConfigDir(processEnv), 'settings.json'),
    path.join(folder, '.claude', 'settings.json'),
    path.join(folder, '.claude', 'settings.local.json'),
    ...(main ? [path.join(main, '.claude', 'settings.local.json')] : []),
  ];
  return Promise.all(
    files.map(async (file) => {
      try {
        const text = (await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, '');
        return obj(obj(JSON.parse(text))?.env) ?? {};
      } catch {
        // Not there, or not one Claude Code can read either.
        return {};
      }
    }),
  );
}

export const NO_ACTIVE_TIME = { OTEL_METRICS_EXPORTER: 'none' };

/** What the reviewer may do, as Claude Code's settings: read `read`, write in `out`. */
function reviewSettings(o: {
  read: string[];
  out: string;
  worktrees: string[];
  deny: string[];
  look: boolean;
}) {
  const inside = (folder: string) => rulePaths(folder).map((p) => `${p}/**`);
  return {
    env: CLAUDE_UNATTENDED,
    disableAllHooks: true,
    permissions: {
      allow: [
        ...[...o.read, o.out].flatMap(inside).map((p) => `Read(${p})`),
        ...(o.look
          ? [`mcp__${LOOK_SERVER}__${LOOK_TOOL}`]
          : // `Edit` is the rule that governs writing a file.
            inside(o.out).map((p) => `Edit(${p})`)),
      ],
      deny: [
        ...o.deny,
        ...o.worktrees.flatMap(inside).map((p) => `Edit(${p})`),
        // The task's brief and what the builder may have noted there: a reviewer judges without them.
        ...o.worktrees
          .flatMap((w) => inside(path.join(w, '.shellie')))
          .map((p) => `Read(${p})`),
      ],
      additionalDirectories: [...o.read, o.out],
    },
  };
}

/** What an agent's output says as it comes. */
function listener(kind: ReportKind, resumed: boolean): Listener {
  const meter = messageMeter();
  /** What the results say was used. */
  let told: ByModel = {};
  let model = '';
  let peak = 0;
  /** The tool calls without an answer yet. */
  const open = new Set<unknown>();
  let background = 0;
  /** What it waited for in the background has ended after its result: it goes on, unless it was made to stop. */
  let turnDue = false;
  let message: unknown = null;
  /** What the last message of the agent itself says, and the result after it. */
  let lastSaid: string[] = [];
  let resultSaid: string[] = [];

  /**
   * The messages tell the output only in part, the results all of it. `modelUsage` is of every model, over the whole
   * session: of one that goes on it holds the earlier calls too (seen with 2.1.356). There `usage` is taken, which is
   * of the one result.
   */
  const count = (e: ClaudeLine): void => {
    if (!resumed) {
      for (const [m, u] of Object.entries(e.modelUsage ?? {}))
        if (m !== SYNTHETIC) told[m] = tokensFrom(u);
      return;
    }
    const usage = obj(e.usage);
    if (!usage || !model) return;
    const own = tokensFrom(usage);
    const sum = (told[model] ??= tokensFrom({}));
    for (const k of Object.keys(own) as (keyof BudgetTokens)[])
      sum[k] += own[k];
  };

  const newTurn = (): void => {
    heard.result = null;
    turnDue = false;
    lastSaid = [];
    resultSaid = [];
  };

  const heard = {
    session: null as string | null,
    /**
     * How the agent says its last turn ended: null while it did not, `failed` null when it ended well. While a command
     * runs in the background it can go on after it and end again.
     */
    result: null as Ended | null,
    /** The report when it said it, at the very end, instead of writing the file. */
    said: () =>
      lastReport(resultSaid.join('\n'), kind) ??
      lastReport(lastSaid.join('\n'), kind),
    toolRuns: () => open.size > 0,
    inBackground: () => background > 0,
    /** Its last word was that it waits for a command in the background. */
    leftRunning: () =>
      turnDue || (heard.result?.failed === null && background > 0),
    used: () => usedOf(meter.requests(), told),
    peak: () => peak,
    take(line: string): void {
      const e = claudeLineOf(line);
      if (!e) return;
      if (typeof e.session_id === 'string' && e.session_id)
        heard.session = e.session_id;
      if (e.type === 'system' && e.subtype === 'init') newTurn();
      if (e.type === 'system' && e.subtype === 'background_tasks_changed') {
        const now = Array.isArray(e.tasks) ? e.tasks.length : 0;
        if (background > 0 && now === 0 && heard.result?.failed === null) {
          newTurn();
          turnDue = true;
        }
        background = now;
      }
      const main = typeof e.parent_tool_use_id !== 'string';
      const content = rows(e.message?.content);
      if (e.type === 'assistant') {
        const real = e.message?.model !== SYNTHETIC;
        meter.add(e);
        if (main && real && e.message?.usage)
          peak = Math.max(peak, sizeOf(tokensFrom(e.message.usage)));
        // The agent only goes on when every tool it called has answered.
        if (main && e.message?.id !== message) {
          message = e.message?.id;
          if (real) model = String(e.message?.model);
          open.clear();
          newTurn();
        }
        for (const c of content) if (c.type === 'tool_use') open.add(c.id);
        if (main) lastSaid.push(...saidIn(line));
      }
      if (e.type === 'user')
        for (const c of content)
          if (c.type === 'tool_result') open.delete(c.tool_use_id);
      if (e.type !== 'result') return;
      open.clear();
      turnDue = false;
      resultSaid = saidIn(line);
      count(e);
      if (e.is_error !== true && e.subtype === 'success') {
        heard.result = { failed: null, limit: false };
        return;
      }
      const why = [e.result, ...(Array.isArray(e.errors) ? e.errors : [])]
        .filter((x): x is string => typeof x === 'string' && x !== '')
        .join(' ');
      heard.result = {
        failed: why || String(e.subtype ?? 'without a reason'),
        limit: e.api_error_status === 429 || OUT_OF_USAGE.test(why),
      };
    },
  };
  return heard;
}

export function claudeCli(d: {
  launch: Pick<AgentLaunch, 'prepare' | 'build' | 'readOnly'>;
  platform: Pick<Platform, 'claudeCommand'>;
  sessionExists: (id: string) => boolean;
  /** The names of the remotes in the task's worktrees. */
  remotes: (task: Task) => Promise<string[]>;
  newId: () => string;
  /** The version of the Claude Code of this computer; null when it is not known. */
  version: () => Promise<string | null>;
  env: NodeJS.ProcessEnv;
}): BuildCli {
  const processEnv = d.env;

  async function builder(
    o: Extract<BuildAgentCall, { kind: 'build' }>,
    model: BrainModel,
    session: string,
  ): Promise<Started> {
    const def: LaunchDef = {
      kind: 'claude',
      label: 'Implementer',
      sessionId: session,
    };
    const prepared = await d.launch.prepare(o.task, def);
    const folder = terminalWorkspace(o.task, def).worktreePath;
    // In the settings file too: `env` in the settings of the person or the repository goes over the process's own.
    const noPush = pushNowhere(
      await d.remotes(o.task),
      processEnv,
      ...(await settingsEnvs(folder, processEnv)),
    );
    // Looked up for each build: Claude Code updates itself.
    const asText = claudeUnattendedBuild(await d.version().catch(() => null));
    const start = d.launch.build(o.task, def, prepared, {
      resume: o.resume !== null,
      claude: {
        // With the MCP servers of the person and the project, as a tab has them: it works as the person does.
        flags: headless(model, 'bypassPermissions'),
        deny: BUILDER_DENY,
        start: START,
        env: {
          ...noPush,
          ...asText,
          ...(o.practising ? NO_ACTIVE_TIME : {}),
        },
      },
    });
    return {
      ...start,
      named: session,
      env: {
        ...start.env,
        // As a tab has them. It has no tab: one that Shellie itself was started in is not its own.
        SHELLIE_TASK_ID: o.task.id,
        MIAC_TASK_ID: o.task.id,
        SHELLIE_TERMINAL_ID: '',
        ...noPush,
        ...asText,
      },
    };
  }

  async function reviewer(
    o: Extract<BuildAgentCall, { kind: 'review' }>,
    model: BrainModel,
    session: string,
  ): Promise<Started> {
    // The one place it still reads settings from.
    if (existsSync(path.join(o.work, '.claude')))
      throw new Error('The folder of the review holds Claude Code settings');
    const prepared = await d.launch.prepare(o.task, {
      kind: 'claude',
      label: 'Implementer',
    });
    const { read, deny, env } = d.launch.readOnly(o.task, prepared);
    const worktrees = activeWorkspaces(o.task).map((w) => w.worktreePath);
    // The others are the person's own: the brain.
    const copies = await copiesIn(o.work);
    const closed = await claudePlaces(
      [...worktrees, o.work, ...copies],
      read.filter((f) => !worktrees.includes(f)),
    );
    if ([...worktrees, o.work].some((f) => isShut(closed, f, 'read')))
      throw new Error(
        'Settings for Claude Code on this computer close a folder this reads',
      );
    const file = path.join(path.dirname(o.out), 'review-settings.json');
    await fs.writeFile(
      file,
      JSON.stringify(
        reviewSettings({
          read: [...read, o.work],
          out: o.out,
          worktrees,
          deny: [...deny, ...denyRules(closed)],
          look: o.look !== undefined,
        }),
      ),
    );
    const servers = path.join(path.dirname(o.out), 'look-server.json');
    if (o.look)
      await fs.writeFile(
        servers,
        JSON.stringify({
          mcpServers: { [LOOK_SERVER]: { type: 'http', ...o.look } },
        }),
        { mode: 0o600 },
      );
    const cmd = d.platform.claudeCommand(null, [
      ...headless(model, 'dontAsk'),
      '--session-id',
      session,
      '--tools',
      o.look ? 'Read,Glob,Grep' : 'Read,Glob,Grep,Write',
      '--strict-mcp-config',
      ...(o.look ? ['--mcp-config', servers] : []),
      '--disable-slash-commands',
      // Only `.claude/settings.local.json` of the folder it stands in, which is not there.
      '--setting-sources',
      'local',
      '--settings',
      file,
    ]);
    const note = shutNote(
      o.work,
      copies.filter((f) => isShut(closed, f, 'read')),
    );
    return {
      ...(note ? { note } : {}),
      command: cmd.command,
      args: cmd.args,
      cwd: o.work,
      named: session,
      ...(o.look ? { secrets: [o.look.headers.authorization] } : {}),
      env: {
        ...env,
        ...cmd.env,
        ...CLAUDE_UNATTENDED,
        // The repository's instructions are for it to read, not to follow: the builder may have changed them.
        CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1',
      },
    };
  }

  return {
    name: BOT_AGENT_LABELS.claude,
    program: 'claude',
    newSession: d.newId,
    // With the id alone: what is given can take more (`claudeSessionExists`).
    sessionExists: (id) => d.sessionExists(id),
    start: async (o, session) => {
      if (session === null) throw new Error('A session needs its id');
      const model = claudeModelOf(o.model);
      if (!model) throw new Error(`Not a model of ${BOT_AGENT_LABELS.claude}`);
      return o.kind === 'build'
        ? builder(o, model, session)
        : reviewer(o, model, session);
    },
    listen: (o, resumed) => listener(reportKind(o), resumed),
    saysGone: (why) => /no conversation found/i.test(why),
  };
}
