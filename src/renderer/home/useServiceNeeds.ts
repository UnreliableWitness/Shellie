import { projectBrainOf, runningReady } from '../../shared/brain';
import { servicesWaiting } from '../../shared/running';
import { api } from '../api';
import { useProjectRead } from '../components/brain/project/useProjectRead';
import { useActiveBrains } from '../hooks/useBrains';
import { activeConnection, useStore } from '../store';
import type { NeedsInput } from './needsYou';

/** How many services of the project in front nobody said the repository of yet; null when none wait. */
export function useServiceNeeds(): NonNullable<NeedsInput['services']> | null {
  const connection = useStore(activeConnection);
  const brains = useActiveBrains();
  const project = connection?.id ?? null;
  const brain = projectBrainOf(brains, project, connection?.project);
  const brainId = brain && runningReady(brain) ? brain.id : null;
  const { value } = useProjectRead(
    async () => {
      if (brainId === null || project === null) return null;
      const v = await api()
        .invoke('brain:services:list', brainId)
        .catch(() => null);
      const count = servicesWaiting(v).length;
      return count ? { brainId, project, count } : null;
    },
    { brainId },
    [project],
  );
  return value && value.brainId === brainId && value.project === project
    ? value
    : null;
}
