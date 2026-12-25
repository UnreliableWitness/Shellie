import { useMemo } from 'react';
import { projectBrainOf, projectReady } from '../../shared/brain';
import { commandsWaitSentence } from '../../shared/commandsReview';
import { api } from '../api';
import { useProjectRead } from '../components/brain/project/useProjectRead';
import { useActiveBrains } from '../hooks/useBrains';
import { activeConnection, useStore } from '../store';
import type { NeedsInput } from './needsYou';

/** The repositories of the project in front whose commands wait for a yes here; read again when one or its brain changes. */
export function useCommandNeeds(): NonNullable<NeedsInput['commands']> {
  const connection = useStore(activeConnection);
  const repos = useStore((s) => s.repos);
  const brains = useActiveBrains();
  const project = connection?.id ?? null;
  const brain = projectBrainOf(brains, project, connection?.project);
  const brainId = brain && projectReady(brain) ? brain.id : null;
  const ids = useMemo(
    () =>
      brainId === null
        ? ''
        : repos
            .filter((r) => r.connectionId === project)
            .map((r) => r.id)
            .join('\n'),
    [repos, project, brainId],
  );
  const { value } = useProjectRead(
    async () => {
      if (!ids || brainId === null || project === null) return [];
      const got = await Promise.all(
        ids.split('\n').map(async (repoId) => {
          const r = await api()
            .invoke('project:commands', repoId)
            .catch(() => null);
          return r
            ? [
                {
                  repoId,
                  brainId,
                  project,
                  text: commandsWaitSentence(r.name, r.state),
                },
              ]
            : [];
        }),
      );
      return got.flat();
    },
    { brainId },
    [ids, project],
  );
  return value ?? [];
}
