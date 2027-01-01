import { api } from './api';
import { joinsRun } from './components/brain/join/joinRun';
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

/**
 * Drops a GitHub sign-in nobody used once the person goes from My work or Get started to a page that adds no project.
 * Add a project and the join do so themselves. A join that runs still needs it. Returns how to stop.
 */
export const dropSignInElsewhere = (): (() => void) =>
  useStore.subscribe((now, was) => {
    if (now.screen === was.screen || keepsSignIn(now.screen)) return;
    if (!['home', 'get-started'].includes(was.screen.kind) || joinsRun())
      return;
    void api()
      .invoke('github:connect:cancel')
      .catch(() => undefined);
  });

/** Opens Add project from one of its places; Cancel comes back here. */
export function openAddProject(
  from: 'switcher' | 'nav' | 'palette' | 'settings' | 'bots',
): void {
  const { screen, go } = useStore.getState();
  const returnTo = returnFrom(screen);
  track('project.addOpened', { from });
  go({ kind: 'add-project', ...(returnTo && { returnTo }) });
}
