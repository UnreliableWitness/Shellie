import { promises as fs } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { errorMessage } from '../../shared/errors';
import { sameItem } from '../../shared/itemKey';
import type { CostRecord } from '../../shared/ledger';
import { withItemSection, withItemState } from '../../shared/naming';
import type { ItemDetails } from '../../shared/tracker';
import {
  WorkItemRefSchema,
  type Connection,
  type Repo,
  type Task,
  type TaskStatus,
  type WorkItemFacts,
  type WorkItemRef,
} from '../../shared/types';
import {
  type ItemAsked,
  type ItemPlaces,
  workTypes,
} from '../../shared/workItemForm';
import { taskConnectionId, taskWorkspaces } from '../../shared/workspaces';
import { stateCategoryOf } from '../../shared/workItemStart';
import { taskFileOf } from '../docs/worktreeFiles';
import { homeRepoName, itemPlaceOf } from '../ledger/attribute';
import type { ConnectionStore } from '../services/ConnectionStore';
import type { RepoRegistry } from '../services/RepoRegistry';
import type { TaskStore } from '../services/TaskStore';
import type { Telemetry } from '../telemetry/AppInsightsClient';
import {
  checkItem,
  type ItemMaker,
  itemPlaces,
  makeChecked,
} from '../trackers/makeItem';
import type { TrackerRegistry } from '../trackers/TrackerRegistry';
import { itemKeyOf } from './itemKeyOf';
import type { TaskOps } from './taskOps';

/** Whose item can be changed: not while the task is set up or finished. */
const CHANGEABLE: TaskStatus[] = ['ready', 'setup-failed', 'done'];

/** How long a stopped draft's agent may take to end. */
const STOP_MAX_MS = 5_000;

type Deps = {
  ops: Pick<TaskOps, 'taskById' | 'withClaim' | 'mutateTask'>;
  store: Pick<TaskStore, 'state'>;
  repos: Pick<RepoRegistry, 'list' | 'find'>;
  connections: Pick<ConnectionStore, 'find'>;
  tracker: (connectionId: string) => ReturnType<TrackerRegistry['tracker']>;
  startsItem: (task: Task, repo: Repo) => boolean;
  startWorkItem: (task: Task) => Promise<{ state: string }>;
  recordBaseline: (task: Task) => Promise<void>;
  /** The ledger's records; null without a ledger. */
  records: () => Promise<Iterable<CostRecord> | null>;
  /** Asks for a ledger pass now, so that the cost does not stand on the old item until the next one. */
  moveCost: () => void;
  /** Resolves once the names on GitHub of the project's repositories were read. */
  namesRead: (connectionId: string) => Promise<unknown>;
  /** The sign-in's name as the tracker assigns by; null when it does not say. */
  me: (conn: Connection) => Promise<string | null>;
  draft: (
    taskId: string,
    signal: AbortSignal,
  ) => Promise<ItemDraft | { error: string }>;
  telemetry: Pick<Telemetry, 'event'>;
  now: () => number;
};

type ItemDraft = { title: string; text: string };

const monthOf = (at: string | number): string => {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

/** Giving a task that is there a work item, another one, or none. */
export function createTaskItem(d: Deps) {
  const { taskById, withClaim, mutateTask } = d.ops;

  const connectionOf = (task: Task): Connection => {
    const id = taskConnectionId(task, d.repos.list());
    const conn = id ? d.connections.find(id) : undefined;
    if (!conn) throw new Error('This task belongs to no project.');
    return conn;
  };

  const assertChangeable = (task: Task) => {
    if (task.botBuild !== undefined)
      throw new Error(
        'This is a task of the Implementer: what it is about cannot be changed.',
      );
  };

  /** The state and whether it is closed; throws when the item cannot be read, so that no task gets one that is not there. */
  const readItem = async (task: Task, conn: Connection) => {
    const { items } = d.tracker(conn.id);
    const now = await items.forStart(itemKeyOf(task, conn), { fresh: true });
    if (now.closed) return { closed: true };
    const states = await items.typeStates(conn.project, now.type);
    const category = stateCategoryOf(
      now.state,
      states,
      conn.provider === 'github',
    );
    return { closed: category === 'done' || category === 'removed' };
  };

  /** Brings `task.md` up to date; a file that is gone, or a tracker that does not answer, is no reason to fail. */
  const writeItem = async (
    task: Task,
    conn: Connection,
    state: string | null,
  ): Promise<void> => {
    const file = taskFileOf(task);
    const old = await fs.readFile(file, 'utf8').catch(() => null);
    if (old === null) return;
    let details: ItemDetails | null = null;
    if (task.workItem)
      details = await d
        .tracker(conn.id)
        .items.details(itemKeyOf(task, conn))
        .catch(() => null);
    if (details && state !== null) details = withItemState(details, state);
    const next = withItemSection(old, task, details);
    if (next !== old) await fs.writeFile(file, next, 'utf8');
  };

  /**
   * Items that were made for a task that did not get them: trying again gives that one. Until the task has an item,
   * or Shellie stops.
   */
  const made = new Map<string, { ref: WorkItemRef; asked: ItemAsked }>();

  /**
   * `setWorkItem` for a caller that holds the task's claim. The link stands once it is stored: what fails after that
   * is said in `note`.
   */
  const setClaimed = async (
    taskId: string,
    given: WorkItemRef | null,
  ): Promise<{ task: Task; note: string | null }> => {
    const workItem = given && WorkItemRefSchema.parse(given);
    const was = taskById(taskId);
    assertChangeable(was);
    const conn = connectionOf(was);
    const closed = workItem
      ? (await readItem({ ...was, workItem }, conn)).closed
      : false;
    // A repository's name on GitHub is part of the place, and is kept for good.
    if (conn.provider === 'github' && !workItem)
      await d.namesRead(conn.id).catch(() => undefined);
    const place = itemPlaceOf(
      conn,
      { workItem },
      homeRepoName(was, d.repos.list()),
    );
    await mutateTask(taskId, (t) => {
      t.workItem = workItem;
      t.itemPlace = place;
      // It was about the item the task had.
      delete t.itemStart;
    });
    made.delete(taskId);
    d.moveCost();
    const task = taskById(taskId);
    const finished = task.status === 'done';
    d.telemetry.event('task.itemChanged', {
      how: workItem ? (was.workItem ? 'changed' : 'given') : 'removed',
      finished,
    });
    let note: string | null = null;
    let state: string | null = null;
    if (workItem) {
      await d.recordBaseline(task);
      const repo = task.repoId ? d.repos.find(task.repoId) : undefined;
      if (repo && !finished && !closed && d.startsItem(task, repo))
        try {
          ({ state } = await d.startWorkItem(task));
        } catch (e) {
          note = `The task has it now, but it could not be started there: ${errorMessage(e)}`;
        }
    }
    await writeItem(task, conn, state).catch((e: unknown) =>
      console.warn('[tasks] task.md not written again', errorMessage(e)),
    );
    return { task: taskById(taskId), note };
  };

  /** Gives the task this item, or none; its earlier cost goes along (`itemPlace`). Its branch and folder stay. */
  const setWorkItem = (taskId: string, item: WorkItemRef | null) =>
    withClaim(taskId, CHANGEABLE, 'change the item of', () =>
      setClaimed(taskId, item),
    );

  const workItemFacts = async (
    taskId: string,
    item: WorkItemRef | null,
  ): Promise<WorkItemFacts> => {
    const task = taskById(taskId);
    const conn = connectionOf(task);
    const other =
      item &&
      d.store.state.tasks.find(
        (t) =>
          t.id !== taskId &&
          t.status !== 'done' &&
          t.workItem !== null &&
          taskConnectionId(t, d.repos.list()) === conn.id &&
          sameItem(conn.provider, t.workItem, item),
      );
    const thisMonth = monthOf(d.now());
    const months = new Map<string, number>();
    for (const r of (await d.records()) ?? []) {
      if (r.attribution.level !== 'task' || r.attribution.taskId !== taskId)
        continue;
      const month = monthOf(r.at);
      if (month < thisMonth && r.costEur)
        months.set(month, (months.get(month) ?? 0) + r.costEur);
    }
    return {
      otherTask: other ? other.name || other.workItem!.title : null,
      earlier: [...months]
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([month, eur]) => ({
          month,
          costEur: Math.round(eur * 1e6) / 1e6,
        })),
      hasPullRequest: taskWorkspaces(task).some((w) => w.pullRequest !== null),
    };
  };

  const makerOf = (conn: Connection): ItemMaker => ({
    ...d.tracker(conn.id),
    place: conn.project,
  });

  /** What a new item of the task can be, and who can read it there. Asks the tracker. */
  const itemForm = async (taskId: string): Promise<ItemPlaces> => {
    const task = taskById(taskId);
    const t = makerOf(connectionOf(task));
    return {
      ...(await itemPlaces(t, homeRepoName(task, d.repos.list()))),
      ...workTypes((await t.items.types(t.place)).map((x) => x.name)),
    };
  };

  const itemFields = (taskId: string, type: string) => {
    const t = makerOf(connectionOf(taskById(taskId)));
    return t.items.fields(t.place, type);
  };

  /** `makeWorkItem` for a caller that holds the task's claim. */
  const makeClaimed = async (taskId: string, given: ItemAsked) => {
    const asked = checkItem(given);
    const task = taskById(taskId);
    assertChangeable(task);
    const conn = connectionOf(task);
    const before = made.get(taskId);
    if (before && !isDeepStrictEqual(before.asked, asked))
      throw new Error(
        `${before.ref.id} was made already, as “${before.ref.title}”. Give the task that one: find it by its number under Pick one.`,
      );
    let ref = before?.ref;
    if (!ref) {
      const assignTo = await d.me(conn);
      if (!assignTo)
        throw new Error(
          'Shellie could not tell who you are there, so nobody would have it. Check the connection in Settings.',
        );
      const item = await makeChecked(makerOf(conn), asked, { assignTo });
      ref = {
        id: String(item.id),
        type: asked.type,
        title: asked.title,
        url: item.url,
        project: item.place,
      };
      made.set(taskId, { ref, asked });
      d.telemetry.event('task.itemMade', {});
    }
    try {
      return await setClaimed(taskId, ref);
    } catch (e) {
      throw new Error(
        `${ref.id} was made, but the task did not get it: ${errorMessage(e)} Try again: Shellie will not make it again.`,
      );
    }
  };

  /** Makes an item, given to the person from the start so that no bot takes it, and gives it to the task. */
  const makeWorkItem = (taskId: string, asked: ItemAsked) =>
    withClaim(taskId, CHANGEABLE, 'change the item of', () =>
      makeClaimed(taskId, asked),
    );

  const drafts = new Map<
    string,
    { stop: AbortController; ended: Promise<unknown> }
  >();
  /** Resolves once its agent has ended, which has the task's folder open until then; not later than STOP_MAX_MS. */
  const stopDraft = async (taskId: string): Promise<void> => {
    const run = drafts.get(taskId);
    if (!run) return;
    drafts.delete(taskId);
    run.stop.abort();
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      run.ended,
      new Promise((done) => {
        timer = setTimeout(done, STOP_MAX_MS);
      }),
    ]);
    clearTimeout(timer);
  };
  /** A title and a text for a new item, by an agent; null when it was stopped, by `stopDraft` or a newer one. */
  const draftItem = async (
    taskId: string,
  ): Promise<ItemDraft | { error: string } | null> => {
    void stopDraft(taskId);
    const stop = new AbortController();
    const draft = d.draft(taskId, stop.signal);
    const run = { stop, ended: draft.catch(() => undefined) };
    drafts.set(taskId, run);
    try {
      const r = await draft;
      return stop.signal.aborted ? null : r;
    } catch (e) {
      return stop.signal.aborted ? null : { error: errorMessage(e) };
    } finally {
      if (drafts.get(taskId) === run) drafts.delete(taskId);
    }
  };

  return {
    setWorkItem,
    setClaimed,
    workItemFacts,
    itemForm,
    itemFields,
    makeWorkItem,
    makeClaimed,
    draftItem,
    stopDraft,
  };
}
