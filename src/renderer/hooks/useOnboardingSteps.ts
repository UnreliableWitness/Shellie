import { stepsFrom, type OnboardingSteps } from '../onboardingState';
import { useStore } from '../store';
import { activeBrainsNow, useActiveBrains } from './useBrains';
import { useFetching } from './useFetching';

type Over = Partial<Omit<Parameters<typeof stepsFrom>[0], 'fetching'>> & {
  fetching?: boolean;
};

/**
 * The first-run steps from the store, the active brains and whether a joined project's repository is being fetched
 * (`useFetching(only)`), so every screen counts them alike. `fetching` is for `stepsNow` in the screen's handlers.
 */
export function useOnboardingSteps(only?: string): {
  steps: OnboardingSteps;
  fetching: boolean;
} {
  const fetching = useFetching(only);
  const steps = stepsFrom({
    settings: useStore((s) => s.settings),
    connections: useStore((s) => s.connections),
    repos: useStore((s) => s.repos),
    brains: useActiveBrains(),
    tasks: useStore((s) => s.tasks),
    fetching,
  });
  return { steps, fetching };
}

/**
 * The steps as they are now, for a handler's 'go on': the store, the window's active brains, then `over` (a brain just
 * made, a repository just added, the hook's `fetching`, which lives in React state).
 */
export function stepsNow(over: Over = {}): OnboardingSteps {
  return stepsFrom({
    ...useStore.getState(),
    brains: activeBrainsNow(),
    ...over,
  });
}
