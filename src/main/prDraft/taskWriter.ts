import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { errorMessage } from '../../shared/errors';
import type { Task } from '../../shared/types';
import { HOME_ID, workspaceById } from '../../shared/workspaces';
import { claudeResult, programMissing } from '../agents/run';
import type { AttentionHub } from '../attention/AttentionHub';
import type { TabActivity } from '../attention/TabActivity';
import { opencodeResultWithSession } from '../brain/opencodeResult';
import type { OpenCodeAsk } from '../budget/openCodeRemote';
import { folderPaths } from '../paths';
import type { Command, Platform } from '../platform/Platform';
import { denyRulesFor } from '../secrets/deny';
import type { LeakMatcher } from '../secrets/LeakMatcher';
import type { GitClient } from '../services/GitClient';
import { prepareOpencodeRun } from '../agents/opencodeRun';
import {
  prOpencodeArgs,
  prOpencodeEnv,
  PR_STYLE_FILE,
  PR_SUMMARY_ENV,
  PR_SUMMARY_TIMEOUT_MS,
  prSummaryFlags,
  prSummaryPrompt,
} from '../services/prSummary';
import type { RepoRegistry } from '../services/RepoRegistry';
import type { TerminalManager } from '../services/TerminalManager';
import {
  lastAgentTurnAt as lastClaudeTurnAt,
  readClaudeTurns,
} from '../sessions/claudeTranscript';
import type { Turn } from '../sessions/sessionDigest';
import { prHeading } from '../tasks/taskPulls';
import type { SettingsStore } from '../usage/SettingsStore';
import { telemetryEnv } from '../usage/telemetryEnv';
import { denyRulesIn } from '../agents/claudeUnattended';
import { withSettingsFile } from '../brain/jobs';
import { askTab } from './askTab';
import { pickTab, tabVerdict, type TabCandidate } from './pickTab';
import type { HeadlessResult, PickResult } from './PrDrafts';
import { prRequestLine, prRequestText } from './protocol';

type TaskWriterDeps = {
  git: Pick<GitClient, 'branchChanges'>;
  platform: Pick<Platform, 'claudeCommand' | 'opencodeCommand'>;
  repos: Pick<RepoRegistry, 'repoName'>;
  settings: Pick<SettingsStore, 'get'>;
  terminals: Pick<TerminalManager, 'isRunning' | 'write'>;
  usageDir: string;
  attention?: Partial<Pick<AttentionHub, 'muteNextDone' | 'unmute'>>;
  /** What each agent tab is doing; undefined in tests that don't care: no tab is asked. */
  tabActivity: () => Pick<TabActivity, 'view' | 'onState'> | undefined;
  opencodeLatestSession?: OpenCodeAsk['latestSession'];
  opencodeTurnsSince?: OpenCodeAsk['turnsSince'];
  /** The Codex session last used in one of these folders since then, and when that was. */
  codexSession?: (
    folders: readonly string[],
    since: number,
  ) => Promise<{ id: string; updatedAt: number } | null>;
  /** False once detection said Claude Code is missing; undefined before it ran. */
  claudeFound: () => boolean | undefined;
  runAgent: (
    cmd: Command,
    o: {
      cwd: string;
      input: string;
      timeoutMs: number;
      env?: Record<string, string>;
      signal?: AbortSignal;
      ownGroup?: boolean;
    },
  ) => Promise<string>;
  taskById: (id: string) => Task;
  taskFile: (task: Task) => string;
  taskTurns: (task: Task) => Promise<Turn[]>;
  /** Every stored value of the task's repositories. */
  diffMatcher: (task: Task) => LeakMatcher;
  /** Whether the tab is paused for a leak. */
  paused: (terminalId: string) => boolean;
  worktreeDenyTargets: (worktreePath: string) => Promise<string[]>;
  /** Where Claude Code saved a session's transcript. */
  sessionFile: (sessionId: string) => string | null;
};

type AgentTab<Kind extends TabCandidate['kind']> = TabCandidate & {
  kind: Kind;
  cwd: string;
  transcript: string | null;
  opencodeSession: string | null;
};

/** The agents whose tab is asked for a pull request text. */
const PR_TABS = ['claude', 'opencode'] as const;

/** Who writes a task's pull request text: its own agent tab when one can be asked (`pick`), else a run without one (`headless`). */
export function createTaskWriter(d: TaskWriterDeps) {
  /**
   * The headless writer of a PR draft (#111): Claude Code in print mode, else OpenCode when Claude Code is not there,
   * from the work item (task.md), what was said in the task's sessions, the commits and the diff. Stored secret
   * values are sent as [NAME] and the agent may not read the worktree's secret files.
   */
  const headless = async (
    taskId: string,
    workspaceId: string,
    signal: AbortSignal,
  ): Promise<HeadlessResult> => {
    const task = d.taskById(taskId);
    const w = workspaceById(task, workspaceId);
    const [changes, style, workItem, turns, deny] = await Promise.all([
      d.git.branchChanges(w.worktreePath, w),
      fs
        .readFile(path.join(w.worktreePath, PR_STYLE_FILE), 'utf8')
        .catch(() => null),
      fs.readFile(d.taskFile(task), 'utf8').catch(() => null),
      d.taskTurns(task),
      existsSync(w.worktreePath)
        ? d.worktreeDenyTargets(w.worktreePath)
        : Promise.resolve([] as string[]),
    ]);
    if (!changes)
      return {
        error: 'Where the branch started is unknown',
        reason: 'no-base',
        agent: null,
      };
    const matcher = d.diffMatcher(task);
    const prompt = matcher.mask(
      prSummaryPrompt({
        heading: prHeading(task),
        ...changes,
        workItem,
        turns,
        style,
      }),
      '',
      true,
    ).text;
    const reasonOf = (error: string) =>
      /timed out/.test(error) ? 'timeout' : 'failed';
    if (signal.aborted)
      return { error: 'Skipped', reason: 'skipped', agent: null };
    // Claude Code unless detection already said it is missing; a run that finds no claude goes on to OpenCode.
    if (d.claudeFound() !== false) {
      try {
        const out = await withSettingsFile(
          {
            permissions: {
              deny: [
                ...denyRulesFor(deny),
                ...(await denyRulesIn(w.worktreePath)),
              ],
            },
          },
          (settings) =>
            d.runAgent(
              d.platform.claudeCommand(null, [
                ...prSummaryFlags(d.settings.get().prSummaryModel ?? 'sonnet'),
                '--settings',
                settings,
              ]),
              {
                cwd: w.worktreePath,
                input: prompt,
                timeoutMs: PR_SUMMARY_TIMEOUT_MS,
                signal,
                // The run's cost is the task's, like its Claude Code tabs.
                env: {
                  ...telemetryEnv(
                    task.id,
                    d.settings.get().receiverPort,
                    d.usageDir,
                    'pr-summary',
                  ),
                  ...PR_SUMMARY_ENV,
                },
              },
            ),
        );
        return { text: claudeResult(out), agent: 'claude' };
      } catch (e) {
        if (!programMissing(e))
          return {
            error: errorMessage(e),
            reason: reasonOf(errorMessage(e)),
            agent: 'claude',
          };
      }
    }
    if (signal.aborted)
      return { error: 'Skipped', reason: 'skipped', agent: null };
    try {
      // Only when Claude Code was not found.
      const { person } = await prepareOpencodeRun(
        { platform: d.platform, run: d.runAgent },
        {
          cwd: w.worktreePath,
          signal,
          pluginHint: 'install Claude Code, or write the text yourself',
          guarded: false,
        },
      );
      const out = await d.runAgent(
        d.platform.opencodeCommand(undefined, prOpencodeArgs()),
        {
          cwd: w.worktreePath,
          input: prompt,
          timeoutMs: PR_SUMMARY_TIMEOUT_MS,
          signal,
          env: prOpencodeEnv(w.worktreePath, {}, deny, person),
          ownGroup: true,
        },
      );
      return { text: opencodeResultWithSession(out).result, agent: 'opencode' };
    } catch (e) {
      if (programMissing(e))
        return {
          error: 'Neither Claude Code nor OpenCode was found',
          reason: 'no-agent',
          agent: null,
        };
      return {
        error: errorMessage(e),
        reason: reasonOf(errorMessage(e)),
        agent: 'opencode',
      };
    }
  };

  let prRequestCount = 0;
  /**
   * The task's tabs of these agents that run and are not paused, each with its folder, its session and when its agent
   * last answered: what picking a tab to type into starts from (the PR draft, a brain's answer). None without tab
   * activity (tests).
   */
  const agentTabs = async <Kind extends TabCandidate['kind']>(
    task: Task,
    kinds: readonly Kind[],
  ): Promise<AgentTab<Kind>[]> => {
    const activity = d.tabActivity();
    if (!activity) return [];
    const since = Date.parse(task.createdAt) || 0;
    // The cheap checks first: only a tab that runs and is not paused has its session read, all at once.
    const tabs = task.terminals.filter(
      (def) =>
        (kinds as readonly string[]).includes(def.kind) &&
        d.terminals.isRunning(def.id) &&
        !d.paused(def.id),
    );
    return Promise.all(
      tabs.map(async (def): Promise<AgentTab<Kind>> => {
        const kind = def.kind as Kind;
        const cwd = workspaceById(
          task,
          def.workspaceId ?? HOME_ID,
        ).worktreePath;
        const base = {
          id: def.id,
          label: def.label,
          kind,
          running: true,
          paused: false,
          activity: activity.view(def.id),
          cwd,
        };
        if (kind === 'claude') {
          const transcript = def.sessionId
            ? d.sessionFile(def.sessionId)
            : null;
          return {
            ...base,
            transcript,
            opencodeSession: null,
            lastAgentTurnAt: transcript
              ? await lastClaudeTurnAt(transcript)
              : null,
          };
        }
        const latest =
          (await (kind === 'codex'
            ? d.codexSession?.(folderPaths(cwd), since)
            : d.opencodeLatestSession?.(folderPaths(cwd), since))) ?? null;
        return {
          ...base,
          transcript: null,
          opencodeSession: kind === 'opencode' ? (latest?.id ?? null) : null,
          lastAgentTurnAt: latest?.updatedAt ?? null,
        };
      }),
    );
  };

  /**
   * The task's agent tab to ask for a PR draft, and how to ask it; else why none. A tab qualifies when it runs, is
   * not paused, its session has an agent turn from the last hour, and it waits at an empty prompt (pickTab).
   */
  const pick = async (
    taskId: string,
    workspaceId: string,
  ): Promise<PickResult> => {
    const task = d.taskById(taskId);
    const activity = d.tabActivity();
    if (!activity) return { reason: 'no-tab' };
    const prWs = workspaceById(task, workspaceId);
    const since = Date.parse(task.createdAt) || 0;
    type Found = AgentTab<(typeof PR_TABS)[number]>;
    const found = await agentTabs(task, PR_TABS);
    const picked = pickTab(found, Date.now());
    if ('reason' in picked) return picked;
    const tab = picked.tab as Found;
    const n = ++prRequestCount;
    const rel = `.shellie/pr-request-${n}.md`;
    const abs = path.join(tab.cwd, rel);
    const style = await fs
      .readFile(path.join(prWs.worktreePath, PR_STYLE_FILE), 'utf8')
      .catch(() => null);
    const line = prRequestLine(rel);
    return {
      tab: { id: tab.id, label: tab.label },
      agent: tab.kind,
      ask: (signal, onBlocked) =>
        askTab(
          {
            line,
            writeRequest: async () => {
              await fs.mkdir(path.dirname(abs), { recursive: true });
              await fs.writeFile(
                abs,
                prRequestText({
                  repo: d.repos.repoName(prWs.repoId),
                  branch: prWs.branch,
                  base: prWs.baseRef ?? null,
                  worktree: prWs.worktreePath,
                  style,
                }),
              );
            },
            removeRequest: () =>
              fs.rm(abs, { force: true }).catch(() => undefined),
            begin: async () => {
              if (tab.kind === 'claude' && tab.transcript) {
                const file = tab.transcript;
                const size = await fs
                  .stat(file)
                  .then((st) => st.size)
                  .catch(() => 0);
                return async () =>
                  (await readClaudeTurns(file, { fromByte: size })).turns;
              }
              const from = Date.now() - 1000;
              const dirs = folderPaths(tab.cwd);
              // Looked up at each read: /new in the tab moves it to another session.
              return async () => {
                const session =
                  (await d.opencodeLatestSession?.(dirs, since))?.id ??
                  tab.opencodeSession;
                return session
                  ? (d.opencodeTurnsSince?.(session, from) ?? [])
                  : [];
              };
            },
            canType: () =>
              tabVerdict(
                {
                  ...tab,
                  running: d.terminals.isRunning(tab.id),
                  paused: d.paused(tab.id),
                  activity: activity.view(tab.id),
                },
                Date.now(),
              ) === 'ok',
            type: (data) => d.terminals.write(tab.id, data),
            mute: () => d.attention?.muteNextDone?.(tab.id),
            unmute: () => d.attention?.unmute?.(tab.id),
            onState: (listener) =>
              activity.onState((id, state) => {
                if (id === tab.id) listener(state);
              }),
            alive: () => d.terminals.isRunning(tab.id),
            onBlocked,
            setTimer: (fn, ms) => {
              const t = setTimeout(fn, ms);
              return () => clearTimeout(t);
            },
          },
          signal,
        ),
    };
  };

  return { headless, agentTabs, pick };
}
