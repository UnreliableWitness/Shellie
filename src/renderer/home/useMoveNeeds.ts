import { useMemo } from 'react';
import { projectBrainOf, projectReady } from '../../shared/brain';
import { api } from '../api';
import { useProjectRead } from '../components/brain/project/useProjectRead';
import { useActiveBrains } from '../hooks/useBrains';
import { activeConnection, useStore } from '../store';
import type { NeedsInput } from './needsYou';

/**
 * The repositories of the project in front whose settings are still in `.shellie.yml` and can move to their page in
 * the brain. Asked once: one the person keeps (`keepShellieYml`) is left out. Without a page there is nothing to move
 * them to yet, so those are not asked about.
 */
export function useMoveNeeds(): NonNullable<NeedsInput['moves']> {
  const connection = useStore(activeConnection);
  const repos = useStore((s) => s.repos);
  const keep = useStore((s) => s.settings?.keepShellieYml);
  const ready = useStore((s) => s.settings !== null);
  const brains = useActiveBrains();
  const project = connection?.id ?? null;
  const brain = projectBrainOf(brains, project, connection?.project);
  const brainId = brain && projectReady(brain) ? brain.id : null;
  // Until the settings are read nothing is asked: the person may have said no already.
  const ids = useMemo(
    () =>
      brainId === null || !ready
        ? ''
        : repos
            .filter(
              (r) =>
                r.connectionId === project &&
                r.configFound &&
                !keep?.includes(r.id),
            )
            .map((r) => r.id)
            .join('\n'),
    [repos, project, brainId, ready, keep],
  );
  const { value } = useProjectRead(
    async () => {
      if (!ids || brainId === null || project === null) return [];
      const got = await Promise.all(
        ids.split('\n').map(async (repoId) => {
          const s = await api()
            .invoke('project:settings', project, repoId, brainId)
            .catch(() => null);
          return s &&
            s.page === null &&
            s.file.state === 'found' &&
            Object.keys(s.file.settings).length > 0
            ? [{ repoId, brainId, project }]
            : [];
        }),
      );
      return got.flat();
    },
    { brainId },
    [ids, project],
  );
  const asked = new Set(ids.split('\n'));
  return (value ?? []).flatMap((m) => {
    const name = repos.find((r) => r.id === m.repoId)?.name;
    return name && asked.has(m.repoId) ? [{ ...m, name }] : [];
  });
}
