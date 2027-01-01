import { useStore, type Screen } from './store';
import { track } from './telemetry';

/** Where Cancel on the Add project page leads: here, or to where that page was opened from. */
export function returnFrom(screen: Screen): Screen | undefined {
  return screen.kind === 'add-project' ? screen.returnTo : screen;
}

/**
 * Whether a GitHub sign-in just made is of use on `next`: the pages a project is added from, and the join. Anywhere
 * else it is dropped.
 */
export const keepsSignIn = (next: Screen): boolean =>
  ['add-project', 'brain-join', 'get-started', 'home'].includes(next.kind);

/** Opens Add project from one of its places; Cancel comes back here. */
export function openAddProject(
  from: 'switcher' | 'nav' | 'palette' | 'settings' | 'bots',
): void {
  const { screen, go } = useStore.getState();
  const returnTo = returnFrom(screen);
  track('project.addOpened', { from });
  go({ kind: 'add-project', ...(returnTo && { returnTo }) });
}
