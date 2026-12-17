import {
  buildSprintTree,
  HIERARCHY_FORWARD,
  type SprintRelation,
} from '../../../shared/sprintTree';
import type {
  Sprint,
  SprintItem,
  SprintIteration,
} from '../../../shared/types';
import type { SprintsPart } from '../Tracker';
import type { BoardIssue, BoardIteration, BoardReader } from './board';
import { itemKey } from '../../../shared/itemKey';
import { fromBoard } from './items';
import { issueCategory, statusCategory } from './states';

const same = (a: string, b: string): boolean =>
  a.toLowerCase() === b.toLowerCase();

/** The local calendar date of a moment, YYYY-MM-DD. */
const localDate = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** A YYYY-MM-DD date some days on. */
function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** A closed issue reads as done ("Closed" unless its Status is a done one) or "Removed" when not planned. */
function stateOf(b: BoardIssue, fallback: string): string {
  if (!b.closed) return fallback;
  if (issueCategory(b) === 'removed') return 'Removed';
  return b.status && statusCategory(b.status) === 'done' ? b.status : 'Closed';
}

function asItem(b: BoardIssue): SprintItem {
  const s = fromBoard(b);
  return {
    ...s,
    state: stateOf(b, s.state),
    iterationPath: b.iterationId ?? '',
    remainingWork: null,
    originalEstimate: null,
    completedWork: null,
  };
}

/** The sprints part for GitHub: the iterations of the board's iteration field. */
export function githubSprints(
  reader: BoardReader,
  me: () => Promise<string>,
  today: () => Date = () => new Date(),
): SprintsPart {
  const asSprint = (i: BoardIteration, now: string): SprintIteration => {
    const finishDate = addDays(i.startDate, i.duration - 1);
    return {
      id: i.id,
      path: i.id,
      name: i.title,
      startDate: i.startDate,
      finishDate,
      timeframe:
        finishDate < now ? 'past' : i.startDate > now ? 'future' : 'current',
    };
  };

  const all = async (): Promise<SprintIteration[]> => {
    const now = localDate(today());
    const { iterations } = await reader.read();
    const byStart = (a: BoardIteration, b: BoardIteration) =>
      a.startDate.localeCompare(b.startDate);
    // By start date alone: a past sprint GitHub has not yet marked completed still sorts with the past ones.
    return [...iterations].sort(byStart).map((i) => asSprint(i, now));
  };

  const current = async () =>
    (await all()).find((s) => s.timeframe === 'current') ?? null;

  /** Rows in board order; a parent counts by repository and number, and only inside the sprint. */
  const rows = (issues: BoardIssue[]) => {
    const relations: SprintRelation[] = issues.map((b, k) => {
      const parent =
        b.parentNumber === null || b.parentRepo === null
          ? -1
          : issues.findIndex(
              (p) => p.number === b.parentNumber && same(p.repo, b.parentRepo!),
            );
      return parent < 0
        ? { rel: null, source: null, target: { id: k } }
        : { rel: HIERARCHY_FORWARD, source: { id: parent }, target: { id: k } };
    });
    // The tree runs on positions, as issue numbers repeat across repositories.
    const items = issues.map(asItem);
    const tree = buildSprintTree(
      relations,
      items.map((item, k) => ({ ...item, id: String(k) })),
    );
    const keyAt = (k: string) =>
      itemKey('github', items[Number(k)].project, items[Number(k)].id);
    return tree.map((r) => ({
      ...r,
      item: items[Number(r.item.id)],
      parentId: r.parentId === null ? null : keyAt(r.parentId),
    }));
  };

  return {
    current: (_project) => current(),

    async sprint(_project, sprintId): Promise<Sprint> {
      const iteration = sprintId
        ? ((await all()).find((s) => s.id === sprintId) ?? null)
        : await current();
      if (!iteration) return { iteration: null, rows: [] };
      const { issues } = await reader.read();
      return {
        iteration,
        rows: rows(issues.filter((b) => b.iterationId === iteration.id)),
      };
    },

    list: (_project) => all(),

    async mine(_project, sprints) {
      if (!sprints.length) return [];
      const ids = new Set(sprints.map((s) => s.id));
      const [{ issues }, login] = await Promise.all([reader.read(), me()]);
      return issues
        .filter(
          (b) =>
            b.iterationId !== null &&
            ids.has(b.iterationId) &&
            b.assignees.some((a) => same(a, login)),
        )
        .map(asItem);
    },
  };
}
