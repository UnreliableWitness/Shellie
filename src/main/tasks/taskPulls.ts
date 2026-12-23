import {
  type Environment,
  LEAK_IN_BRANCH,
  LEAK_UNCHECKED,
} from '../../shared/secrets';
import { errorMessage } from '../../shared/errors';
import type { ItemKey } from '../../shared/tracker';
import type {
  Connection,
  FinishRowResult,
  PullRequestRef,
  Task,
  TaskSummary,
} from '../../shared/types';
import {
  taskConnectionId,
  taskRepoIds,
  taskWorkspaces,
  type WorkspaceView,
} from '../../shared/workspaces';
import { LeakMatcher } from '../secrets/LeakMatcher';
import { branchLeaks } from '../secrets/leakScan';
import type { SecretStore } from '../secrets/SecretStore';
import { AdoError } from '../services/AdoClient';
import {
  orgKeyOf,
  prAvailability,
  prDescription,
  prTitle,
  targetBranch,
} from '../services/azureRepos';
import type { ConnectionStore } from '../services/ConnectionStore';
import { GitAuthError, type GitClient } from '../services/GitClient';
import type { RepoRegistry } from '../services/RepoRegistry';
import type { Telemetry } from '../telemetry/AppInsightsClient';
import type { PullsPart } from '../trackers/Tracker';
import { TrackerError } from '../trackers/TrackerError';
import { itemKeyOf } from './itemKeyOf';
import type { TaskOps } from './taskOps';

/** `itemKeyOf`, or null for a task whose item has no place (a GitHub issue typed by hand). */
const closesKey = (
  task: Task,
  connection: Pick<Connection, 'provider' | 'project'>,
): ItemKey | null => {
  try {
    return itemKeyOf(task, connection);
  } catch (e) {
    if (e instanceof TrackerError) return null;
    throw e;
  }
};

/** Finish refused a push: the branch adds a stored value. Names neither the value nor the secret. */
export class LeakError extends Error {
  /** `found`: the branch adds a stored value; `unchecked`: Shellie could not look, so it does not push either. */
  constructor(readonly kind: 'found' | 'unchecked') {
    super(`${kind === 'found' ? LEAK_IN_BRANCH : LEAK_UNCHECKED}; not pushed`);
    this.name = 'LeakError';
  }
}

/** Base branch names that identify no one; scrubbing them would also blank words like `main` in stack traces. */
const COMMON_BASES = new Set(['main', 'master', 'develop', 'dev', 'trunk']);

/** Why Finish opens no PR when the task's base branch is gone from origin. */
const targetGone = (target: string) =>
  `target branch ${target} no longer exists on origin; pick another base branch`;

/** Azure DevOps's 400 for a PR whose source or target branch it cannot find. */
const isBranchGone = (e: unknown): e is AdoError =>
  e instanceof AdoError &&
  e.status === 400 &&
  /branch no longer exists/i.test(e.message);

/** The `pr.failed` properties: a tracker error's kind and HTTP status, and for Azure DevOps its TF code; else `git`. */
export function prFailedProps(e: unknown): Record<string, string | number> {
  if (!(e instanceof TrackerError)) return { kind: 'git' };
  if (!(e instanceof AdoError))
    return {
      kind: e.kind,
      ...(e.status !== undefined ? { status: e.status } : {}),
    };
  // A rewritten message keeps Azure DevOps's own error as its cause.
  const raw = e.cause instanceof Error ? e.cause.message : e.message;
  const code = /\bTF\d+\b/.exec(raw)?.[0];
  return {
    kind: e.kind,
    ...(e.status !== undefined ? { status: e.status } : {}),
    ...(code ? { code } : {}),
  };
}

/** The PR heading the draft is written for: the work item, else the task name. */
export const prHeading = (task: Task) =>
  task.workItem
    ? `${task.workItem.type} ${task.workItem.id}: ${task.workItem.title}`
    : task.name;

/** A workspace's pull request as `open` found or made it. */
export type OpenedPull = {
  ref: PullRequestRef;
  /** The branch had one already. */
  existed: boolean;
  /** The summary as it is after the push. */
  summary: TaskSummary | null;
  /** Rewrites this pull request's description with the task's other pull requests listed. */
  relink: (also: { repo: string; url: string }[]) => Promise<void>;
};

/** Asked right before a workspace is pushed; it rejects with why it may not be. Finish has none. */
export type MayPush = (w: WorkspaceView) => Promise<void>;

/** One workspace `openAll` pushes, and for `pr` opens a pull request of. */
export type PullAsk = {
  workspace: WorkspaceView;
  action: 'pr' | 'push';
  summary: TaskSummary | null;
  text: string | null;
  confirmLeak: boolean;
  draft?: boolean;
};

/** What `openAll` did with one workspace. */
export type PullRow = {
  result: FinishRowResult;
  /** The summary as it is after the push; as it was given when the row failed. */
  summary: TaskSummary | null;
  /** Why the new pull request's description does not list the task's others; null when it does, or need not. */
  linkError: string | null;
};

/** The pull requests of tasks: where they go, the secret check before a push, the push, and making and linking them. */
export function createTaskPulls(deps: {
  ops: Pick<TaskOps, 'taskById' | 'patchWorkspace'>;
  git: Pick<
    GitClient,
    'remotes' | 'remoteUrl' | 'remoteBranchExists' | 'resolveBase' | 'push'
  >;
  repos: Pick<RepoRegistry, 'get' | 'list' | 'repoName'>;
  connections: Pick<ConnectionStore, 'get' | 'find'>;
  trackers: {
    tracker(connectionId: string): {
      pulls: Pick<PullsPart, 'findOpen' | 'create' | 'updateDescription'>;
    };
  };
  secrets: Pick<SecretStore, 'allValues'>;
  telemetry: Pick<Telemetry, 'event'>;
  /** Names that must not leave the machine in telemetry. */
  rememberSensitive: (values: string[]) => void;
}) {
  const { ops, git, repos, connections, trackers, secrets } = deps;
  const { telemetry: tel, rememberSensitive } = deps;

  /** Where a repo's pull requests go: its connection and `origin` parsed as an Azure Repos or GitHub remote. */
  const targetOf = async (repoId: string) => {
    const repo = repos.get(repoId);
    const connection = repo.connectionId
      ? connections.get(repo.connectionId)
      : null;
    const remotes = await git.remotes(repo.path).catch(() => [] as string[]);
    const remoteUrl = remotes.includes('origin')
      ? await git.remoteUrl(repo.path, 'origin')
      : null;
    const availability = prAvailability({
      remoteUrl,
      connectionOrgUrl: connection?.organizationUrl ?? null,
      provider: connection?.provider,
    });
    // ADO 404 messages and git push errors name them; they may differ from the connection and folder names.
    if (availability.target)
      rememberSensitive([
        availability.target.project,
        availability.target.repo,
      ]);
    return { connection, remotes, availability };
  };

  /**
   * Where a workspace's pull request would go (the home's by default), see `targetOf`. The PR links the
   * work item only when the repo's connection is in the work item's organization.
   */
  const contextOf = async (
    task: Task,
    w: WorkspaceView = taskWorkspaces(task)[0],
  ) => {
    const { connection, remotes, availability } = await targetOf(w.repoId);
    const taskConn = connections.find(taskConnectionId(task, repos.list()));
    const taskOrg = taskConn ? orgKeyOf(taskConn) : null;
    return {
      connection,
      availability,
      target: targetBranch(w.baseRef, remotes),
      linksWorkItem:
        Boolean(task.workItem) &&
        connection !== null &&
        taskOrg !== null &&
        orgKeyOf(connection) === taskOrg,
    };
  };

  /**
   * Before a push: refuses when any commit it would send (`base..HEAD`) adds a stored value of any environment, and
   * when the branch cannot be checked (no base, git failing), unless Finish confirmed the push for this workspace.
   */
  const assertNoLeak = async (
    task: Task,
    w: { worktreePath: string; baseRef: string; baseSha: string | null },
    confirmed: boolean,
  ) => {
    if (confirmed) return;
    const values = secrets.allValues(taskRepoIds(task));
    if (values.length === 0) return;
    const matcher = LeakMatcher.from(values);
    if (matcher.empty) return;
    const base = await git.resolveBase(w.worktreePath, w).catch(() => null);
    if (!base) throw new LeakError('unchecked');
    let leak: Environment | null;
    try {
      leak = await branchLeaks(w.worktreePath, base, matcher);
    } catch {
      // Never with the error: git's output could hold the lines it was reading.
      throw new LeakError('unchecked');
    }
    if (leak !== null) {
      tel.event('secrets.leakDetected', { where: 'push', environment: leak });
      throw new LeakError('found');
    }
  };

  /** A summary taken before the push would say "local only" on the Done page. */
  const markPushed = (
    summary: TaskSummary | null,
    branch: string,
  ): TaskSummary | null =>
    summary ? { ...summary, pushed: true, upstream: `origin/${branch}` } : null;

  /** True when `origin/<branch>` already contains HEAD, so a retry does not push again. */
  const onOrigin = (summary: TaskSummary | null, branch: string) =>
    Boolean(summary?.pushed && summary.upstream === `origin/${branch}`);

  /** Pushes a workspace's branch unless `origin` already has it; returns the summary as it is after the push. */
  const push = async (
    task: Task,
    w: WorkspaceView,
    summary: TaskSummary | null,
    confirmLeak: boolean,
    mayPush?: MayPush,
  ) => {
    if (onOrigin(summary, w.branch)) return summary;
    await assertNoLeak(task, w, confirmLeak);
    await mayPush?.(w);
    await git.push(w.worktreePath, 'origin', w.branch);
    return markPushed(summary, w.branch);
  };

  /**
   * Pushes a workspace's branch (unless already there) and finds its active pull request, else creates one: a draft
   * unless `o.draft` is false. One that exists is linked as it is, draft or not. A branch that adds a stored secret
   * value, or could not be checked, is refused with `LeakError` unless `confirmLeak`. Storing the result is up to
   * the caller.
   */
  const open = async (
    task: Task,
    w: WorkspaceView,
    summary: TaskSummary | null,
    o: {
      /** The "what changed and why", put above the commits. */
      text: string | null;
      confirmLeak: boolean;
      draft?: boolean;
      mayPush?: MayPush;
    },
  ): Promise<OpenedPull> => {
    const c = await contextOf(task, w);
    if (!c.availability.available || !c.availability.target || !c.connection)
      throw new Error(
        c.availability.reason ?? 'pull requests are not available',
      );
    const connection = c.connection;
    const { project, repo: repoName } = c.availability.target;
    summary = await push(task, w, summary, o.confirmLeak, o.mayPush);
    const pulls = trackers.tracker(connection.id).pulls;
    const repo = { place: project, name: repoName };
    const existing = await pulls.findOpen(repo, w.branch);
    // baseRef is stored when the task starts; the branch may have been deleted or renamed on origin since.
    const onRemote = (branch: string) =>
      git.remoteBranchExists(w.worktreePath, 'origin', branch);
    // The errors below name it; a base like release/customer-x must not leave the machine.
    if (!COMMON_BASES.has(c.target)) rememberSensitive([c.target]);
    if (!existing && (await onRemote(c.target)) === false)
      throw new Error(targetGone(c.target));
    const describe = (also?: { repo: string; url: string }[]) =>
      prDescription({
        heading: prHeading(task),
        commits: summary?.commits ?? [],
        commitCount: summary?.commitCount ?? 0,
        workItemUrl: c.linksWorkItem ? null : (task.workItem?.url ?? null),
        summary: o.text ?? undefined,
        environment: task.environment,
        alsoInThisTask: also,
      });
    const create = () =>
      pulls.create(repo, {
        source: w.branch,
        target: c.target,
        title: prTitle(task),
        description: describe(),
        // The item's place is its own (its repository on GitHub), not the pull request target's.
        // An issue typed by hand has no repository: the pull request is made without its Closes line.
        item:
          task.workItem && c.linksWorkItem ? closesKey(task, connection) : null,
        ...(o.draft !== undefined && { isDraft: o.draft }),
      });
    const pr =
      existing ??
      (await create().catch(async (e: unknown) => {
        if (!isBranchGone(e)) throw e;
        const [source, target] = await Promise.all([
          onRemote(w.branch),
          onRemote(c.target),
        ]);
        const named = new AdoError(
          e.kind,
          e.path,
          target === false
            ? targetGone(c.target)
            : source === false
              ? `source branch ${w.branch} no longer exists on origin; push it again`
              : `Azure DevOps says source branch ${w.branch} or target branch ${c.target} no longer exists (${e.message})`,
          e.status,
        );
        named.cause = e;
        throw named;
      }));
    tel.event(existing ? 'pr.linked' : 'pr.created');
    return {
      existed: existing !== null,
      summary,
      relink: (also) => pulls.updateDescription(repo, pr.id, describe(also)),
      ref: {
        id: pr.id,
        url: pr.url,
        repositoryId: pr.repositoryId,
        project,
        repo: repoName,
        status: pr.status,
        isDraft: pr.isDraft,
      },
    };
  };

  /**
   * Pushes the workspaces given and opens the pull requests asked for, one after the other. Each reference is stored
   * on the task as soon as it is there; a row that fails does not stop the next. With several, each new one then
   * lists the others. Which pull request a branch has is asked of the tracker, except for those in `keep`. The
   * caller holds the task's claim or has a guard of its own.
   */
  const openAll = async (
    taskId: string,
    rows: PullAsk[],
    o: {
      /**
       * By workspace id, the stored pull requests to keep without looking, even if completed or abandoned since: for
       * a retry, those the attempt before it made or linked.
       */
      keep?: ReadonlyMap<string, number>;
      /** Told of each pull request made now, or linked as it `existed`, as soon as it is stored. */
      opened?: (ref: PullRequestRef, existed: boolean) => void;
      mayPush?: MayPush;
    } = {},
  ): Promise<PullRow[]> => {
    const task = ops.taskById(taskId);
    const out: PullRow[] = [];
    const made: {
      row: PullRow;
      repo: string;
      url: string;
      /** Null for one that existed: its description is not Shellie's to rewrite. */
      relink: OpenedPull['relink'] | null;
    }[] = [];
    for (const r of rows) {
      const w = r.workspace;
      const result: FinishRowResult = {
        workspaceId: w.id,
        action: r.action,
        ok: true,
        pushed: false,
        pullRequest: null,
        error: null,
      };
      const row: PullRow = { result, summary: r.summary, linkError: null };
      out.push(row);
      const has = (
        ref: PullRequestRef,
        linked: boolean,
        relink: OpenedPull['relink'] | null,
      ) => {
        result.pullRequest = { id: ref.id, url: ref.url, linked };
        made.push({
          row,
          repo: repos.repoName(w.repoId),
          url: ref.url,
          relink,
        });
      };
      try {
        const stored = w.pullRequest;
        if (r.action === 'push') {
          row.summary = await push(
            task,
            w,
            r.summary,
            r.confirmLeak,
            o.mayPush,
          );
        } else if (stored && o.keep?.get(w.id) === stored.id) {
          // Only new commits are pushed.
          row.summary = await push(
            task,
            w,
            r.summary,
            r.confirmLeak,
            o.mayPush,
          );
          has(stored, true, null);
        } else {
          const pr = await open(task, w, r.summary, {
            ...r,
            mayPush: o.mayPush,
          });
          row.summary = pr.summary;
          await ops.patchWorkspace(taskId, w.id, { pullRequest: pr.ref });
          o.opened?.(pr.ref, pr.existed);
          has(pr.ref, pr.existed, pr.existed ? null : pr.relink);
        }
        result.pushed = true;
      } catch (e) {
        result.ok = false;
        result.error = errorMessage(e);
        if (e instanceof LeakError) result.leak = e.kind;
        else tel.event('pr.failed', prFailedProps(e));
        if (e instanceof GitAuthError) result.auth = e.hint;
      }
    }
    // One task, several pull requests: each new one lists the others. A failure here is a warning only.
    if (made.length >= 2)
      for (const m of made) {
        if (!m.relink) continue;
        const others = made
          .filter((o) => o !== m)
          .map((o) => ({ repo: o.repo, url: o.url }));
        try {
          await m.relink(others);
        } catch (e) {
          m.row.linkError = errorMessage(e);
        }
      }
    return out;
  };

  return { targetOf, contextOf, push, open, openAll };
}

export type TaskPulls = ReturnType<typeof createTaskPulls>;
