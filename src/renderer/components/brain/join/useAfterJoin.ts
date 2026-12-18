import { useCallback } from 'react';
import type { Brain } from '../../../../shared/brain';
import { nextStep, stepsFrom } from '../../../onboardingState';
import { useStore } from '../../../store';

/** Where a join leads: the next unfinished step inside first-run setup, else (or when none is left) the brain. */
export function useAfterJoin(from?: 'get-started'): (brain: Brain) => void {
  const go = useStore((s) => s.go);
  return useCallback(
    (brain) => {
      const after = from
        ? nextStep(
            stepsFrom({ ...useStore.getState(), brains: [brain] }),
            'brain',
          )
        : null;
      go(
        after && after.kind !== 'home'
          ? after
          : { kind: 'brain', brainId: brain.id },
      );
    },
    [from, go],
  );
}
