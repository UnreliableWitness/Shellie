import type { DreamView } from '../../../shared/dreams';
import { createProjectViewStore } from '../../hooks/createProjectViewStore';
import { activeConnection, useStore } from '../../store';

/**
 * Dreams belong to a project (a connection): one view per project for every mounted consumer of it (navigation,
 * Home, the Dreams screens, Settings), with one `dream:get` per change however many components show it.
 */
const useDreamView = createProjectViewStore<DreamView>({
  get: 'dream:get',
  changed: ['dream:changed'],
});

/** The project the shell shows: the one whose dreams every screen but Settings shows. */
const useDreamProject = (): string | null =>
  useStore((s) => activeConnection(s)?.id ?? null);

/**
 * Everything the Dreams screens show for one project: the active one, or `of` (Settings shows the project picked
 * there). Fetched on mount and again on `dream:changed`. `view` is null while loading, when the first load failed
 * (`failed`), and when there is no project; `retry` loads again. `project` is the one the view is of.
 */
export function useDreamsState(of?: string): {
  view: DreamView | null;
  failed: boolean;
  retry: () => void;
  project: string | null;
} {
  const active = useDreamProject();
  const project = of ?? active;
  return { ...useDreamView(project), project };
}

/** The view alone; null while loading, when it could not be loaded, or without a project. */
export function useDreams(of?: string): DreamView | null {
  return useDreamsState(of).view;
}
