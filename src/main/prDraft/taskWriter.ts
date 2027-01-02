import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { errorMessage } from '../../shared/errors';
import type { Task } from '../../shared/types';
import {
  activeWorkspaces,
  HOME_ID,
  workspaceById,
} from '../../shared/workspaces';
import { claudeResult, programMissing } from '../agents/run';
import type { AttentionHub } from '../attention/AttentionHub';
import type { TabActivity } from '../attention/TabActivity';
import {
  opencodeResultWithSession,
  opencodeSession,
} from '../brain/opencodeResult';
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
import {
  invoicePrompt,
  readInvoiceText,
  type InvoiceMaterial,
} from '../invoice/prompt';
import { itemPrompt, readItemDraft } from './itemDraft';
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
  /** What the Implementer last said it did in the task; null where it did not work. */
  buildReport: (taskId: string) => string | null;
  /** A run without a tab used AI for the task in this session. */
  ran: (
    taskId: string,
    tool: 'claude-code' | 'opencode',
    sessionId: string,
  ) => Promise<void>;
};

type AgentTab = TabCandidate & {
  cwd: string;
  transcript: string | null;
  opencodeSession: string | null;
};

/** Who writes a task's pull request text: its own agent tab when one can be asked (`pick`), else a run without one (`headless`). */
export function createTaskWriter(d: TaskWriterDeps) {
  /** Notes whose the run was. A note that cannot be kept takes no text away. */
  const noted = async (
    taskId: string,
    tool: 'claude-code' | 'opencode',
    sessionId: string | null,
  ) => {
    if (!sessionId) return;
    try {
      await d.ran(taskId, tool, sessionId);
    } catch (e) {
      console.warn('[draft] run not noted', e);
    }
  };

  /**
   * One run without a tab that reads and answers, whose cost is the task's: Claude Code in print mode, else OpenCode
   * when Claude Code is not there. `deny`: the files in `cwd` it may not read.
   */
  const unattended = async ({
    taskId,
    cwd,
    prompt,
    deny,
    reads = true,
    signal,
  }: {
    taskId: string;
    cwd: string;
    prompt: string;
    deny: string[];
    /** False: it gets no tools, as all it needs is in `prompt`. */
    reads?: boolean;
    signal: AbortSignal;
  }): Promise<HeadlessResult> => {
    const reasonOf = (error: string) =>
      /timed out/.test(error) ? 'timeout' : 'failed';
    if (signal.aborted)
      return { error: 'Skipped', reason: 'skipped', agent: null };
    // Claude Code unless detection already said it is missing; a run that finds no claude goes on to OpenCode.
    if (d.claudeFound() !== false) {
      // Noted before it starts: what a run that fails or is stopped used is the task's too.
      const sessionId = randomUUID();
      await noted(taskId, 'claude-code', sessionId);
      try {
        const out = await withSettingsFile(
          {
            permissions: {
              // A rule and not an empty `--tools`, which a Windows shell may drop.
              deny: [
                ...(reads ? [] : ['Read', 'Grep', 'Glob']),
                ...denyRulesFor(deny),
                ...(await denyRulesIn(cwd)),
              ],
            },
          },
          (settings) =>
            d.runAgent(
              d.platform.claudeCommand(null, [
                ...prSummaryFlags(d.settings.get().prSummaryModel ?? 'sonnet'),
                '--session-id',
                sessionId,
                '--settings',
                settings,
              ]),
              {
                cwd,
                input: prompt,
                timeoutMs: PR_SUMMARY_TIMEOUT_MS,
                signal,
                // The run's cost is the task's, like its Claude Code tabs.
                env: {
                  ...telemetryEnv(
                    taskId,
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
          cwd,
          signal,
          pluginHint: 'install Claude Code, or write the text yourself',
          guarded: false,
        },
      );
      const out = await d.runAgent(
        d.platform.opencodeCommand(undefined, prOpencodeArgs()),
        {
          cwd,
          input: prompt,
          timeoutMs: PR_SUMMARY_TIMEOUT_MS,
          signal,
          env: prOpencodeEnv(cwd, {}, deny, person, reads),
          ownGroup: true,
        },
      );
      // First: a run that stopped with an error used tokens too.
      await noted(taskId, 'opencode', opencodeSession(out));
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
    return unattended({
      taskId,
      cwd: w.worktreePath,
      prompt,
      deny,
      signal,
    });
  };

  /**
   * A title and a text for a work item of the task, from what was said and done in it. Always a run without a tab: the
   * open one may be at work. A finished task may have no folder any more: then from its
   * sessions and the titles of its commits.
   */
  const draftItem = async (
    taskId: string,
    signal: AbortSignal,
  ): Promise<{ title: string; text: string } | { error: string }> => {
    const task = d.taskById(taskId);
    const home = workspaceById(task, HOME_ID);
    const isHere = existsSync(home.worktreePath);
    const [onBranch, brief, turns, deny] = await Promise.all([
      isHere && task.repoId !== null
        ? d.git.branchChanges(home.worktreePath, home).catch(() => null)
        : null,
      fs.readFile(d.taskFile(task), 'utf8').catch(() => null),
      d.taskTurns(task),
      isHere ? d.worktreeDenyTargets(home.worktreePath) : [],
    ]);
    if (signal.aborted) return { error: 'Stopped' };
    // A finished task's folder may be gone: the titles of its commits were kept.
    const commits = isHere ? undefined : task.summary?.commits;
    const changes = commits?.length
      ? { log: commits.map((c) => c.subject).join('\n'), stat: '', diff: '' }
      : onBranch;
    if (!turns.length && !changes?.log.trim() && !changes?.diff.trim())
      return { error: 'Shellie found nothing yet to draft it from' };
    const matcher = d.diffMatcher(task);
    const masked = (text: string) => matcher.mask(text, '', true).text;
    const empty = isHere
      ? null
      : await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-draft-'));
    try {
      const out = await unattended({
        taskId,
        cwd: empty ?? home.worktreePath,
        prompt: masked(itemPrompt({ name: task.name, brief, turns, changes })),
        deny,
        signal,
      });
      if ('error' in out) return { error: out.error };
      return (
        readItemDraft(masked(out.text)) ?? {
          error: 'The agent gave no title and text',
        }
      );
    } finally {
      if (empty) await fs.rm(empty, { recursive: true, force: true });
    }
  };

  /**
   * What the text for the task's invoice is written from, and `basis`, which changes when more was said or done. Null
   * when nothing was. Gathered before the run, so the run needs no folder of the task.
   */
  const invoiceMaterial = async (
    taskId: string,
  ): Promise<{ material: InvoiceMaterial; basis: string } | null> => {
    const task = d.taskById(taskId);
    const isBuild = task.botBuild !== undefined;
    const [changes, brief, turns] = await Promise.all([
      Promise.all(
        activeWorkspaces(task).map(async (w) => {
          const now = existsSync(w.worktreePath)
            ? await d.git.branchChanges(w.worktreePath, w).catch(() => null)
            : null;
          const kept = w.summary?.commits.map((c) => c.subject).join('\n');
          return {
            repo: d.repos.repoName(w.repoId),
            ...(now ?? { log: kept ?? '', stat: '', diff: '' }),
          };
        }),
      ),
      fs.readFile(d.taskFile(task), 'utf8').catch(() => null),
      // Some of a build's sessions read the log of a live app, which must not reach a customer.
      isBuild ? [] : d.taskTurns(task),
    ]);
    const done = changes.filter((c) => c.log.trim() || c.diff.trim());
    const report = isBuild ? d.buildReport(taskId) : null;
    if (!turns.length && !done.length && !report) return null;
    return {
      material: {
        heading: prHeading(task),
        brief,
        turns,
        changes: done,
        report,
      },
      basis: createHash('sha256')
        .update(
          JSON.stringify([
            done.map((c) => [c.repo, c.log]),
            turns.map((t) => t.text),
            report,
          ]),
        )
        .digest('hex')
        .slice(0, 16),
    };
  };

  /** The text for the invoice, by a run in an empty folder: Finish may remove the task's own meanwhile. */
  const writeInvoice = async (
    taskId: string,
    material: InvoiceMaterial,
    language: string,
    signal: AbortSignal,
  ): Promise<
    { text: string; agent: 'claude' | 'opencode' } | { error: string }
  > => {
    const matcher = d.diffMatcher(d.taskById(taskId));
    const masked = (text: string) => matcher.mask(text, '', true).text;
    const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-draft-'));
    try {
      const out = await unattended({
        taskId,
        cwd,
        prompt: masked(invoicePrompt(material, language)),
        deny: [],
        reads: false,
        signal,
      });
      if ('error' in out) return { error: out.error };
      const text = readInvoiceText(masked(out.text));
      return text === null
        ? { error: 'The agent gave no text' }
        : { text, agent: out.agent };
    } finally {
      await fs.rm(cwd, { recursive: true, force: true });
    }
  };

  let prRequestCount = 0;
  /**
   * The task's Claude Code and OpenCode tabs that run and are not paused, each with its folder, its session and when
   * its agent last answered: what picking a tab to type into starts from (the PR draft, a brain's answer). None
   * without tab activity (tests).
   */
  const agentTabs = async (task: Task): Promise<AgentTab[]> => {
    const activity = d.tabActivity();
    if (!activity) return [];
    const since = Date.parse(task.createdAt) || 0;
    // The cheap checks first: only a tab that runs and is not paused has its session read, all at once.
    const tabs = task.terminals.filter(
      (def) =>
        (def.kind === 'claude' || def.kind === 'opencode') &&
        d.terminals.isRunning(def.id) &&
        !d.paused(def.id),
    );
    return Promise.all(
      tabs.map(async (def): Promise<AgentTab> => {
        const kind = def.kind as 'claude' | 'opencode';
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
          (await d.opencodeLatestSession?.(folderPaths(cwd), since)) ?? null;
        return {
          ...base,
          transcript: null,
          opencodeSession: latest?.id ?? null,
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
    type Found = AgentTab;
    const found = await agentTabs(task);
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

  return {
    headless,
    draftItem,
    invoiceMaterial,
    writeInvoice,
    agentTabs,
    pick,
  };
}
