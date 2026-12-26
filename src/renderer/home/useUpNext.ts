import type { HomeSnapshot } from '../../shared/home';
import { upNext } from '../homeView';
import { useStore } from '../store';
import { categoryIn, useWorkItemTypes } from '../workItemTypes';

/** The person's items in the current sprints that nobody started, the soonest sprint first. */
export function useUpNext(snapshot: HomeSnapshot | null, limit: number) {
  const tasks = useStore((s) => s.tasks);
  const repos = useStore((s) => s.repos);
  const connections = useStore((s) => s.connections);
  const types = useWorkItemTypes((s) => s.byConnection);
  return upNext(
    snapshot,
    tasks,
    repos,
    (id, type, state) => categoryIn(types[id], type, state),
    limit,
    (id) => connections.find((c) => c.id === id)?.provider ?? null,
  );
}
