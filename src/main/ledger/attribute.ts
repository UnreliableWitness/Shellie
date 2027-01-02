import { realpathSync } from 'node:fs';
import path from 'node:path';
import type { BudgetRecord } from '../../shared/budget';
import { tokensOf } from '../../shared/budget';
import type { Attribution, CostRecord } from '../../shared/ledger';
import { LEVEL_RANK } from '../../shared/ledger';
import { brainIdOf } from '../../shared/brain';
import type {
  Connection,
  ItemPlace,
  Repo,
  Task,
  WorkItemRef,
} from '../../shared/types';
import { taskWorkspaces } from '../../shared/workspaces';
import { isInside } from '../paths';
import { githubRepoName } from '../trackers/github/repoNames';
import { tabSessionIds } from '../sessions/taskTabs';

type TaskCtx = {
  id: string;
  /** The task-level attribution with the home repo; null when the task has no connection. */
  base: Extract<Attribution, { level: 'task' }> | null;
  /** The task's `itemPlace`; null when its item was never changed. */
  place: ItemPlace | null;
  homeRepo: string;
  sessions: string[];
  /** Those a bot worked in: they count for the task wherever their agent stood. */
  botSessions: string[];
  /** Those in which Shellie drafted something for it, often in a folder of their own. */
  draftSessions: string[];
  worktrees: { path: string; repo: string }[];
  /** Open periods as epoch ms; an open end is Infinity. */
  periods: [number, number][];
};
type RepoCtx = {
  name: string;
  organization: string | null;
  project: string | null;
  /** The main checkout and every task worktree of the repo. */
  paths: string[];
};

type BrainCtx = {
  id: string;
  organization: string;
  project: string;
  /** The brain folder: transcripts of its Claude runs carry a cwd inside it. */
  path: string;
};

/** What attribution needs from the tasks, repos and connections, built once per pass. `key` changes when any of it does. */
export type AttributionContext = {
  key: string;
  tasks: TaskCtx[];
  byId: Map<string, TaskCtx>;
  bySession: Map<string, TaskCtx>;
  byBotSession: Map<string, TaskCtx>;
  repos: RepoCtx[];
  brains: Map<string, BrainCtx>;
  /**
   * Where dream worktrees live (`<dreamsDir>/<repoId>/<dreamId>/wt`), as given and as its real path (OpenCode stores
   * the real one: a junction, a redirected AppData, `/tmp` on macOS); empty when unknown.
   */
  dreamsDirs: string[];
  /** Repo id → the repo's name and where it belongs, for the repo id in a dream worktree's path. */
  dreamRepos: Map<
    string,
    { name: string; organization: string | null; project: string | null }
  >;
  /** Where bots run (`<botsDir>/<connectionId>/work`), as given and as its real path; empty when unknown. */
  botsDirs: string[];
  /** Connection id → where its bots' cost is shown. */
  botProjects: Map<string, { organization: string; project: string }>;
  botRunOf: BotRuns['runOf'];
  botTriedOf: NonNullable<BotRuns['triedOf']>;
  /** `BotRuns.triesKey` when the context was made; not in `key`, as it moves no record. */
  botTries: string;
};

/** The bots folder and the runs made in it. */
export type BotRuns = {
  dir: string;
  /** The run of a session in a project (connection id); null when no run is known for it (yet). */
  runOf: (
    connectionId: string,
    sessionId: string,
    /** The request was made in the project's `ask` folder: an ask or a model test, never a run's. */
    ask?: boolean,
  ) => { bot: string; itemId: number | null; itemTitle: string } | null;
  /**
   * Whether the session's run is a try nobody posted: true, false, or null to leave what is stored (its run is not
   * known, or is from before a failed try was not billed).
   */
  triedOf?: (sessionId: string) => boolean | null;
  /** Changes when what `triedOf` says does: a try got its session, or was posted. */
  triesKey?: () => string;
};

/**
 * The project a cost record or a work item row names. Azure DevOps: the connection's project. GitHub: the work
 * item's repository, else `repoName` (the task's first workspace, the record's repo, by `repoNameOnGithub`), else
 * the connection's project (the board's title or the owner). The record format is the same for both.
 */
export function costProject(
  conn: Pick<Connection, 'provider' | 'project'>,
  workItem: Pick<WorkItemRef, 'project'> | null | undefined,
  repoName: string,
): string {
  if (conn.provider !== 'github') return conn.project;
  return workItem?.project || repoName || conn.project;
}

/** A repository's name on GitHub, read from its remote; its folder's name while the remote was never read. */
export const repoNameOnGithub = (repo: Pick<Repo, 'name' | 'path'>): string =>
  githubRepoName(repo.path) ?? repo.name;

/** The name on GitHub of a task's home repository; '' without one. */
export const homeRepoName = (
  task: Pick<Task, 'repoId'>,
  repos: readonly Repo[],
): string => {
  const home = repos.find((r) => r.id === task.repoId);
  return home ? repoNameOnGithub(home) : '';
};

/** A work item's id as the ledger keeps it: a safe whole number, else none. */
export const workItemNumber = (id: string | undefined): number | null => {
  const n = Number(id);
  return id && Number.isSafeInteger(n) ? n : null;
};

/** A task's work item as its cost records name it. `repoName`: as `costProject` takes it. */
export const ledgerItem = (
  conn: Pick<Connection, 'provider' | 'project' | 'organizationUrl'>,
  task: Pick<Task, 'workItem'>,
  repoName: string,
) => ({
  organization: conn.organizationUrl,
  project: costProject(conn, task.workItem, repoName),
  workItemId: workItemNumber(task.workItem?.id),
});

/** All that a task's cost records say of where they belong, beside the task and the repository. */
export const itemPlaceOf = (
  conn: Pick<Connection, 'provider' | 'project' | 'organizationUrl'>,
  task: Pick<Task, 'workItem'>,
  repoName: string,
): ItemPlace => ({
  ...ledgerItem(conn, task, repoName),
  workItemTitle: task.workItem?.title ?? null,
  workItemType: task.workItem?.type ?? null,
});

export function attributionContext(
  tasks: Task[],
  repos: Repo[],
  connections: Connection[],
  /** Claude sessions the usage store (OTLP) has for a task: `claude` typed in a shell, a resume with a new id. */
  usageSessions: (taskId: string) => Iterable<string> = () => [],
  /** Brains (a folder per Azure DevOps project); their usage is attributed to the brain, never billable. */
  brains: BrainCtx[] = [],
  /** The folder of dream worktrees; usage inside it is a dream's, whatever else its path matches. */
  dreamsDir = '',
  /** Where bots run; usage inside it is a bot's, whatever else its path matches. */
  bots: BotRuns | null = null,
): AttributionContext {
  const repoById = new Map(repos.map((r) => [r.id, r]));
  const connById = new Map(connections.map((c) => [c.id, c]));
  const taskCtx: TaskCtx[] = tasks.map((t) => {
    // A task without a repo (#225) has no home repo; its connection is its own.
    const home = t.repoId === null ? undefined : repoById.get(t.repoId);
    const conn = connById.get(t.connectionId ?? home?.connectionId ?? '');
    const homeRepo = home?.name ?? '';
    const periods: [number, number][] = (
      t.openPeriods.length > 0
        ? t.openPeriods
        : [{ start: t.createdAt, end: t.finishedAt }]
    ).map((p) => [
      Date.parse(p.start),
      p.end === null ? Infinity : Date.parse(p.end),
    ]);
    return {
      id: t.id,
      base: conn
        ? {
            level: 'task',
            taskId: t.id,
            ...(t.itemPlace ??
              itemPlaceOf(conn, t, home ? repoNameOnGithub(home) : '')),
            repo: homeRepo,
          }
        : null,
      place: t.itemPlace ?? null,
      homeRepo,
      sessions: [
        ...new Set([
          ...tabSessionIds(t),
          ...(t.botSessions ?? []),
          ...(t.draftSessions ?? []),
          ...usageSessions(t.id),
        ]),
      ],
      botSessions: t.botSessions ?? [],
      draftSessions: t.draftSessions ?? [],
      worktrees: taskWorkspaces(t).map((w) => ({
        path: w.worktreePath,
        repo: repoById.get(w.repoId)?.name ?? '',
      })),
      periods,
    };
  });
  const repoCtx: RepoCtx[] = repos.map((r) => {
    const conn = r.connectionId ? connById.get(r.connectionId) : undefined;
    return {
      name: r.name,
      organization: conn?.organizationUrl ?? null,
      project: conn ? costProject(conn, null, repoNameOnGithub(r)) : null,
      paths: [
        r.path,
        ...tasks.flatMap((t) =>
          taskWorkspaces(t)
            .filter((w) => w.repoId === r.id)
            .map((w) => w.worktreePath),
        ),
      ],
    };
  });
  const bySession = new Map<string, TaskCtx>();
  for (const t of taskCtx) for (const s of t.sessions) bySession.set(s, t);
  const byBotSession = new Map(
    taskCtx.flatMap((t) =>
      [...t.botSessions, ...t.draftSessions].map((s) => [s, t] as const),
    ),
  );
  const dreamsDirs = dreamsDir === '' ? [] : bothPaths(dreamsDir);
  const botsDirs = bots ? bothPaths(bots.dir) : [];
  return {
    key: JSON.stringify([
      taskCtx,
      repoCtx,
      brains,
      dreamsDirs,
      botsDirs,
      repos.map((r) => [r.id, r.name]),
    ]),
    tasks: taskCtx,
    byId: new Map(taskCtx.map((t) => [t.id, t])),
    bySession,
    byBotSession,
    repos: repoCtx,
    brains: new Map(brains.map((b) => [b.id, b])),
    dreamsDirs,
    dreamRepos: new Map(
      repos.map((r) => {
        const conn = r.connectionId ? connById.get(r.connectionId) : undefined;
        return [
          r.id,
          {
            name: r.name,
            organization: conn?.organizationUrl ?? null,
            project: conn ? costProject(conn, null, repoNameOnGithub(r)) : null,
          },
        ];
      }),
    ),
    botsDirs,
    botProjects: new Map(
      connections.map((c) => [
        c.id,
        { organization: c.organizationUrl, project: c.project },
      ]),
    ),
    botRunOf: bots?.runOf ?? (() => null),
    botTriedOf: bots?.triedOf ?? (() => null),
    botTries: bots?.triesKey?.() ?? '',
  };
}

/** What a context's paths say about one folder: everything `attribute` compares a record's cwd with. */
type FolderFacts = {
  botsDir: string | undefined;
  dreamsDir: string | undefined;
  /** The known brain whose folder holds it (longest path wins). */
  brain: BrainCtx | null;
  /** The repo whose main checkout or task worktree holds it (longest path wins). */
  repo: RepoCtx | null;
  /** Every task worktree that holds it, in the order of the tasks: which one counts depends on the record's time. */
  worktrees: { t: TaskCtx; repo: string; len: number }[];
};

/**
 * The facts per folder, kept with their context. Records share a few hundred folders, while comparing one with every
 * repo, brain and worktree takes some fifty path comparisons: per record that made the ledger's first pass seconds
 * long. A context is never changed once built (a pass builds a new one), so its facts stay true.
 */
const folderFacts = new WeakMap<AttributionContext, Map<string, FolderFacts>>();

function factsOf(cwd: string, ctx: AttributionContext): FolderFacts {
  let known = folderFacts.get(ctx);
  if (!known) folderFacts.set(ctx, (known = new Map()));
  const kept = known.get(cwd);
  if (kept) return kept;
  let brain: BrainCtx | null = null;
  for (const b of ctx.brains.values())
    if (isInside(b.path, cwd) && (!brain || b.path.length > brain.path.length))
      brain = b;
  let repo: { r: RepoCtx; len: number } | null = null;
  for (const x of ctx.repos)
    for (const p of x.paths)
      if (isInside(p, cwd) && (!repo || p.length > repo.len))
        repo = { r: x, len: p.length };
  const facts: FolderFacts = {
    botsDir: ctx.botsDirs.find((d) => isInside(d, cwd)),
    dreamsDir: ctx.dreamsDirs.find((d) => isInside(d, cwd)),
    brain,
    repo: repo?.r ?? null,
    worktrees: ctx.tasks.flatMap((t) =>
      t.worktrees
        .filter((w) => isInside(w.path, cwd))
        .map((w) => ({ t, repo: w.repo, len: w.path.length })),
    ),
  };
  known.set(cwd, facts);
  return facts;
}

/** The task's attribution naming `repo`; a task without a connection is attributed to that repo instead. */
function forTask(
  t: TaskCtx,
  repo: string,
  ctx: AttributionContext,
): Attribution {
  if (t.base) return { ...t.base, repo };
  const r = ctx.repos.find((x) => x.name === repo);
  return {
    level: 'repo',
    organization: r?.organization ?? null,
    project: r?.project ?? null,
    repo,
  };
}

/**
 * The task a record belongs to, and the repo it names: by task id, a Claude session of its tabs or usage, an OpenCode
 * session of a bot or of a draft (a helper's by the session that started it), or the folder OpenCode or Codex ran in within an open
 * period.
 */
export function taskOf(
  r: BudgetRecord,
  ctx: AttributionContext,
): { t: TaskCtx; repo: string } | null {
  const byId = r.taskId ? ctx.byId.get(r.taskId) : undefined;
  if (byId) return { t: byId, repo: byId.homeRepo };
  if (r.tool === 'claude-code') {
    const t = ctx.bySession.get(r.sessionId);
    if (t) return { t, repo: t.homeRepo };
  }
  const cwd = r.cwd;
  if (!cwd || (r.tool !== 'opencode' && r.tool !== 'codex')) return null;
  const { worktrees } = factsOf(cwd, ctx);
  const ofBot =
    ctx.byBotSession.get(r.sessionId) ??
    (r.parentSessionId ? ctx.byBotSession.get(r.parentSessionId) : undefined);
  if (ofBot)
    return {
      t: ofBot,
      repo: worktrees.find((w) => w.t === ofBot)?.repo ?? ofBot.homeRepo,
    };
  if (worktrees.length === 0) return null;
  const at = Date.parse(r.at);
  let best: { t: TaskCtx; repo: string; len: number } | null = null;
  for (const w of worktrees)
    if (
      (!best || w.len > best.len) &&
      w.t.periods.some(([s, e]) => at >= s && at <= e)
    )
      best = w;
  return best ? { t: best.t, repo: best.repo } : null;
}

/** A known brain by the record's `brain:` task id. */
function brainById(r: BudgetRecord, ctx: AttributionContext): BrainCtx | null {
  const id = brainIdOf(r.taskId);
  return (id === null ? undefined : ctx.brains.get(id)) ?? null;
}

/** The known brain whose folder holds the record's cwd (longest path wins). */
const brainByCwd = (
  r: BudgetRecord,
  ctx: AttributionContext,
): BrainCtx | null => (r.cwd ? factsOf(r.cwd, ctx).brain : null);

/**
 * Whether a record is brain usage, also when its brain is unknown (deleted, not loaded yet): such a record is never
 * billable. A record of a task (by id or session) is the task's, also when its cwd is inside a brain folder.
 */
export function isBrainRecord(
  r: BudgetRecord,
  ctx: AttributionContext,
): boolean {
  if (brainIdOf(r.taskId) !== null) return true;
  return !taskOf(r, ctx) && brainByCwd(r, ctx) !== null;
}

const brainAttribution = (b: BrainCtx): Attribution => ({
  level: 'brain',
  brainId: b.id,
  organization: b.organization,
  project: b.project,
});

/**
 * A folder as given and as its real path. A folder not made yet (no dream ran) takes the real path of its nearest
 * existing parent, so the first ledger pass already knows where OpenCode will say a dream ran.
 */
function bothPaths(folder: string): string[] {
  const given = path.resolve(folder);
  let real: string | null = null;
  for (let at = given, rest = ''; ;) {
    try {
      real = path.join(realpathSync(at), rest);
      break;
    } catch {
      const up = path.dirname(at);
      if (up === at) break;
      rest = path.join(path.basename(at), rest);
      at = up;
    }
  }
  return real === null || real === given ? [given] : [given, real];
}

/**
 * A request made in the dreams folder (given or real path), as a dream's; null when it ran elsewhere. The folders
 * below it are `<repoId>/<dreamId>/wt`: the repo id gives the repo's name ('' when unknown) and its project, the
 * dream id is taken only from a path of that shape (the setup's model test runs in `.test-<x>/wt` and is no dream).
 */
export function dreamOf(
  cwd: string | null,
  ctx: AttributionContext,
): Extract<Attribution, { level: 'dream' }> | null {
  if (!cwd) return null;
  const root = factsOf(cwd, ctx).dreamsDir;
  if (root === undefined) return null;
  const [repoId = '', dreamId = '', wt] = path
    .relative(root, path.resolve(cwd))
    .split(/[\\/]/);
  const repo = ctx.dreamRepos.get(repoId);
  return {
    level: 'dream',
    repo: repo?.name ?? '',
    ...(repo?.organization != null && repo.project != null
      ? { organization: repo.organization, project: repo.project }
      : {}),
    ...(wt === 'wt' && dreamId !== '' ? { dreamId } : {}),
  };
}

/** A record made in the bots folder, as the bot's run on its work item; null when it ran elsewhere. */
function botOf(r: BudgetRecord, ctx: AttributionContext): Attribution | null {
  const cwd = r.cwd;
  if (!cwd) return null;
  const root = factsOf(cwd, ctx).botsDir;
  if (root === undefined) return null;
  const [connectionId = '', folder = ''] = path
    .relative(root, path.resolve(cwd))
    .split(/[\\/]/);
  const where = ctx.botProjects.get(connectionId);
  const run = ctx.botRunOf(connectionId, r.sessionId, folder === 'ask');
  return {
    level: 'bot',
    organization: where?.organization ?? '',
    project: where?.project ?? '',
    bot: run?.bot ?? '',
    workItemId: run?.itemId ?? null,
    workItemTitle: run?.itemTitle ?? null,
  };
}

/** A bot's run folder, else a dream worktree, else a `brain:` task id, else task (see taskOf), else brain by folder, else repo by folder, else none. */
export function attribute(
  r: BudgetRecord,
  ctx: AttributionContext,
): Attribution {
  const bot = botOf(r, ctx);
  if (bot) return bot;
  const dream = dreamOf(r.cwd, ctx);
  if (dream) return dream;
  const byId = brainById(r, ctx);
  if (byId) return brainAttribution(byId);
  const task = taskOf(r, ctx);
  if (task) return forTask(task.t, task.repo, ctx);
  const byCwd = brainByCwd(r, ctx);
  if (byCwd) return brainAttribution(byCwd);
  const cwd = r.cwd;
  if (!cwd) return { level: 'none' };
  const { repo } = factsOf(cwd, ctx);
  if (repo)
    return {
      level: 'repo',
      organization: repo.organization,
      project: repo.project,
      repo: repo.name,
    };
  return { level: 'none' };
}

/** Whether `next` may replace the stored attribution `prev`: only a higher level, or a repo that got its connection. Task, brain, dream and bot level are frozen (a task's moves by `movedTo` alone). */
export function raises(prev: Attribution, next: Attribution): boolean {
  if (
    prev.level === 'task' ||
    prev.level === 'brain' ||
    prev.level === 'dream' ||
    prev.level === 'bot'
  )
    return false;
  if (LEVEL_RANK[next.level] > LEVEL_RANK[prev.level]) return true;
  return (
    prev.level === 'repo' &&
    next.level === 'repo' &&
    prev.organization === null &&
    next.organization !== null
  );
}

/**
 * A task's record with the place its task's item was changed to; `prev` itself for a record of a task whose item was
 * never changed, of one that is gone, and of no task. Only who gave the task another item moves its cost: what a renamed
 * connection or item would say now never does.
 */
export function movedTo(
  prev: Attribution,
  ctx: Pick<AttributionContext, 'byId'>,
): Attribution {
  if (prev.level !== 'task') return prev;
  const place = ctx.byId.get(prev.taskId)?.place;
  if (!place) return prev;
  const there =
    prev.organization === place.organization &&
    prev.project === place.project &&
    prev.workItemId === place.workItemId &&
    prev.workItemTitle === place.workItemTitle &&
    prev.workItemType === place.workItemType;
  return there ? prev : { ...prev, ...place };
}

/**
 * The one change a frozen level allows beside `movedTo`: a stored dream attribution with what a newer reading of its folder adds
 * (the dream's id, its repo's project), for a record stored before dreams knew them or before the repo had a
 * connection. The level stays `dream`, and the stored repo name stays when the repo is gone. `prev` itself when
 * nothing is added.
 */
export function dreamFilled(
  prev: Attribution,
  next: Attribution | null,
): Attribution {
  if (prev.level !== 'dream' || next?.level !== 'dream') return prev;
  const adds =
    (prev.dreamId === undefined && next.dreamId !== undefined) ||
    (prev.organization === undefined && next.organization !== undefined);
  return adds
    ? { ...prev, ...next, repo: next.repo === '' ? prev.repo : next.repo }
    : prev;
}

/**
 * The stored version and a new one of the same request: attribution never goes down (and is frozen at task or brain; a
 * dream may gain its id and project, `dreamFilled`), the
 * larger token copy wins, billable is the new one's. An unpriced stored copy takes the new copy's price when the
 * tokens are the same (a Shellie update brought a rate for its model).
 */
export function merge(
  prev: CostRecord | undefined,
  next: CostRecord,
): CostRecord {
  if (!prev) return next;
  const body = tokensOf(next) > tokensOf(prev) ? next : prev;
  const price =
    body === prev &&
    prev.costEur === null &&
    next.costEur !== null &&
    tokensOf(next) === tokensOf(prev)
      ? {
          costUsd: next.costUsd,
          costEur: next.costEur,
          rateId: next.rateId,
          modelLabel: next.modelLabel,
        }
      : {};
  return {
    ...body,
    ...price,
    attribution: raises(prev.attribution, next.attribution)
      ? next.attribution
      : dreamFilled(prev.attribution, next.attribution),
    billable: next.billable,
    developer: next.developer ?? prev.developer,
  };
}
