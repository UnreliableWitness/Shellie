import { useCallback } from 'react';
import { projectReady } from '../../../../shared/brain';
import type { RepositoryRole } from '../../../../shared/projectPages';
import type { ProjectView } from '../../../../shared/projectView';
import type { Connection } from '../../../../shared/types';
import { api } from '../../../api';
import { repositoryNames } from '../../../components/brain/project/repositoryNames';
import {
  SettingRow,
  SettingsCategory,
} from '../../../components/settings/SettingRow';
import { useActiveBrains, useBrainQuery } from '../../../hooks/useBrains';
import { useStore } from '../../../store';

const ROLE: Record<RepositoryRole, string> = {
  work: 'Work',
  reference: 'Reference',
  sample: 'Sample',
};

/** What the project's brain holds of the project and its repositories, read only; the Project view changes it. */
export function ProjectPagesCategory({
  connection,
  active,
  title,
}: {
  connection: Connection;
  active: boolean;
  title: string;
}) {
  const go = useStore((s) => s.go);
  const openInBrain = useStore((s) => s.openInBrain);
  const brain = useActiveBrains().find((b) => b.connectionId === connection.id);
  const ready = !!brain && projectReady(brain);
  const brainId = brain?.id ?? '';
  const load = useCallback(
    () => api().invoke('brain:project:get', brainId),
    [brainId],
  );
  // Asked only while this scope is shown: it looks at the repositories' remotes.
  const { value: view } = useBrainQuery<ProjectView>(
    active && ready ? load : null,
    brainId,
  );
  const names = view
    ? repositoryNames(view.repositories)
    : new Map<string, string>();
  const openBrains = () =>
    go({
      kind: 'settings',
      scope: 'project',
      connectionId: connection.id,
      section: 'project-brains',
    });
  const openView = () =>
    brain && go({ kind: 'brain', brainId: brain.id, focus: 'project' });
  const row = {
    scope: 'project' as const,
    category: title,
    keywords: ['project', 'repository', 'brain', 'role', 'address'],
  };

  if (!brain)
    return (
      <SettingsCategory id="project-pages" title={title}>
        <SettingRow
          id="project-pages-none"
          {...row}
          title="Project in the brain"
          description="The project and its repositories are described in a brain. This project needs a brain first."
        >
          <button type="button" className="btn btn-sm" onClick={openBrains}>
            Open Brains
          </button>
        </SettingRow>
      </SettingsCategory>
    );

  return (
    <SettingsCategory id="project-pages" title={title}>
      <SettingRow
        id="project-pages-list"
        {...row}
        title="Project in the brain"
        description={
          ready
            ? 'The project and its repositories, as the brain describes them.'
            : 'This brain’s skills are older than the project view needs.'
        }
      >
        {view?.project.facts && (
          <p className="small">
            <strong>{view.project.facts.name}</strong>
            {view.project.state === 'proposed' && (
              <>
                {' '}
                <span className="muted">Not in the brain yet</span>
              </>
            )}
          </p>
        )}
        {view?.repositories.map((r) => {
          const name = names.get(r.path) ?? r.name;
          return (
            <div
              key={r.path}
              role="group"
              aria-label={`Repository ${name}`}
              className="small"
            >
              <strong>{name}</strong>
              {r.facts?.role && (
                <>
                  {' '}
                  <span>{ROLE[r.facts.role]}</span>
                </>
              )}
              {r.state === 'proposed' && (
                <>
                  {' '}
                  <span className="muted">Not in the brain yet</span>
                </>
              )}
              {r.facts && <div className="muted">{r.facts.address}</div>}
              {r.state !== 'proposed' && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => openInBrain(brain.id, r.path)}
                >
                  Open the page
                </button>
              )}
            </div>
          );
        })}
        <div className="actions actions-start">
          <button type="button" className="btn btn-sm" onClick={openView}>
            Open the Project view
          </button>
        </div>
      </SettingRow>
    </SettingsCategory>
  );
}
