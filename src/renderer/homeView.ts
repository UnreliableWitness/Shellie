import {
  stateCategory,
  type HomeConnection,
  type HomeItem,
  type HomeSnapshot,
  type HomeSprint,
} from '../shared/home';
import { itemKey, sameItem } from '../shared/itemKey';
import { sprintTime } from '../shared/sprintTime';
import type { LocalItemTime } from '../shared/time';
import type { TrackerProvider } from '../shared/trackers';
import type { Connection, Repo, TaskView } from '../shared/types';
import { taskConnectionId } from '../shared/workspaces';
import { hhmm } from './format';

/** The health chip of a connection: red when its token was refused or it never loaded, amber when unreachable or Home shows old data. */
export function chipState(
  home: HomeConnection | undefined,
  connection: Connection,
): 'ok' | 'stale' | 'error' {
  if (connection.status === 'unauthorized' || home?.status === 'error')
    return 'error';
  if (connection.status === 'unreachable' || home?.status === 'stale')
    return 'stale';
  return 'ok';
}

type CategoryOf = (
  connectionId: string,
  type: string,
  state: string,
) => string | null | undefined;

/**
 * The task of a work item on a connection: an open one first, else the first match (the Sprint page takes the
 * latest finished one). Whether two items are one depends on the connection's provider (`sameItem`).
 */
export function taskForItem(
  item: { id: string; project: string | null },
  connectionId: string,
  provider: TrackerProvider,
  tasks: TaskView[],
  repos: Pick<Repo, 'id' | 'connectionId'>[],
): TaskView | null {
  const matches = tasks.filter(
    (t) =>
      t.workItem !== null &&
      t.workItem !== undefined &&
      sameItem(provider, t.workItem, item) &&
      taskConnectionId(t, repos) === connectionId,
  );
  return matches.find((t) => t.status !== 'done') ?? matches[0] ?? null;
}

/** My not-started items in current sprints without a Shellie task, soonest sprint end first. */
export function upNext(
  snapshot: HomeSnapshot | null,
  tasks: TaskView[],
  repos: Pick<Repo, 'id' | 'connectionId'>[],
  categoryOf: CategoryOf,
  limit = 3,
  providerOf: (connectionId: string) => TrackerProvider | null,
): {
  connectionId: string;
  item: HomeItem;
  sprint: { name: string; finishDate: string | null };
}[] {
  const out: {
    connectionId: string;
    item: HomeItem;
    end: string;
    sprint: { name: string; finishDate: string | null };
  }[] = [];
  for (const c of snapshot?.connections ?? []) {
    // A connection removed since the snapshot has no tracker to key its items by: skip it.
    const provider = providerOf(c.connectionId);
    if (!provider) continue;
    for (const s of c.sprints)
      for (const item of s.items)
        if (
          stateCategory(
            categoryOf(c.connectionId, item.type, item.state),
            item.state,
          ) === 'todo' &&
          !taskForItem(item, c.connectionId, provider, tasks, repos)
        )
          out.push({
            connectionId: c.connectionId,
            item,
            end: s.finishDate ?? '9',
            sprint: { name: s.name, finishDate: s.finishDate },
          });
  }
  return out
    .sort((a, b) => a.end.localeCompare(b.end))
    .slice(0, limit)
    .map(({ connectionId, item, sprint }) => ({ connectionId, item, sprint }));
}

/** My items of a sprint by state category, and their spent and estimated time (the Sprint page's rules per item). */
export function sprintTotals(
  sprint: Pick<HomeSprint, 'items'>,
  local: Record<string, LocalItemTime>,
  categoryOf: (type: string, state: string) => string | null | undefined,
  provider: TrackerProvider,
): {
  todo: number;
  doing: number;
  done: number;
  spentSeconds: number;
  estimateHours: number | null;
} {
  const items = sprint.items.filter(
    (i) => stateCategory(categoryOf(i.type, i.state), i.state) !== 'removed',
  );
  const cells = sprintTime(
    items.map((item) => ({
      item,
      depth: 0,
      parentId: null,
      hasChildren: false,
    })),
    local,
    provider,
  );
  let todo = 0;
  let doing = 0;
  let done = 0;
  let spent = 0;
  let estimate = 0;
  let anyEstimate = false;
  for (const i of items) {
    const c = stateCategory(categoryOf(i.type, i.state), i.state);
    if (c === 'todo') todo++;
    else if (c === 'done') done++;
    else doing++;
    const cell = cells.get(itemKey(provider, i.project, i.id));
    spent += cell?.spentSeconds ?? 0;
    if (cell?.estimateHours != null) {
      estimate += cell.estimateHours;
      anyEstimate = true;
    }
  }
  return {
    todo,
    doing,
    done,
    spentSeconds: spent,
    estimateHours: anyEstimate ? estimate : null,
  };
}

/** The visible line for a connection that is not ok: its data is old, or it never loaded; null when all is well. */
export function connectionNote(c: HomeConnection): string | null {
  const name = `${c.name}/${c.project}`;
  if (c.status === 'stale')
    return `Stale since ${c.fetchedAt ? hhmm(c.fetchedAt) : '?'} for ${name}${c.error ? `: ${c.error}` : ''}`;
  if (c.status === 'error')
    return `Couldn't load ${name}${c.error ? `: ${c.error}` : ''}`;
  return null;
}

/** A sprint's end in words: days left, "Ends today" within a day of the finish date, how long ago after it. */
export const daysLeft = (finish: string | null): string | null => {
  if (!finish) return null;
  const days = Math.ceil((Date.parse(finish) - Date.now()) / 86_400_000);
  if (Number.isNaN(days)) return null;
  if (days < -1) return `Ended ${-days} days ago`;
  if (days === -1) return 'Ended yesterday';
  // Math.ceil gives -0 during the finish day itself.
  if (days === 0) return 'Ends today';
  return days === 1 ? '1 day left' : `${days} days left`;
};
