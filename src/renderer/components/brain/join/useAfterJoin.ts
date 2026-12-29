import { useCallback } from 'react';
import type { Brain } from '../../../../shared/brain';
import { api } from '../../../api';
import { stepsNow } from '../../../hooks/useOnboardingSteps';
import { anyFetching, nextStep } from '../../../onboardingState';
import { useStore } from '../../../store';

/** Whether the joined project's repositories are being fetched: they count as added, so Get started goes on past them. */
async function isFetching(connectionId: string): Promise<boolean> {
  if (useStore.getState().repos.length > 0) return false;
  try {
    return anyFetching(await api().invoke('project:fetchStates', connectionId));
  } catch {
    return false;
  }
}

/** Where a join leads: the next unfinished step inside first-run setup, else (or when none is left) the brain. */
export function useAfterJoin(from?: 'get-started'): (brain: Brain) => void {
  const go = useStore((s) => s.go);
  return useCallback(
    (brain) => {
      const leave = (fetching: boolean) => {
        const after = from
          ? nextStep(
              stepsNow({ brains: [brain], fetching }),
              'brain',
              brain.connectionId,
            )
          : null;
        go(
          after && after.kind !== 'home'
            ? after
            : { kind: 'brain', brainId: brain.id },
        );
      };
      if (from && useStore.getState().repos.length === 0)
        void isFetching(brain.connectionId).then(leave);
      else leave(false);
    },
    [from, go],
  );
}
