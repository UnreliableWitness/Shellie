import { useCallback } from 'react';
import { projectBrainOf, projectReady } from '../../../../shared/brain';
import {
  ROLE_WORDS,
  trackerWords,
  type RepositoryRole,
} from '../../../../shared/projectPages';
import type {
  ProjectPageState,
  ProjectView,
} from '../../../../shared/projectView';
import type { Connection } from '../../../../shared/types';
import { api } from '../../../api';
import { repositoryNames } from '../../../components/brain/project/repositoryNames';
import {
  SettingRow,
  SettingsCategory,
} from '../../../components/settings/SettingRow';
import { useActiveBrains, useBrainQuery } from '../../../hooks/useBrains';
import { useStore } from '../../../store';
import { Failed } from '../../../components/ui/LoadState';
import { ComputerSummary } from '../../../components/brain/project/ProjectComputer';

/** One page of the brain, in any state: in the brain (opens), not yet (only the Project view adds it) or not fitting. */
function PageRow({
  label,
  name,
  role = null,
  state,
  detail,
  onOpen,
}: {
  label: string;
  name: string;
  role?: RepositoryRole | null;
  state: ProjectPageState;
  detail?: string | null;
  onOpen: () => void;
}) {
  return (
    <div role="group" aria-label={label} className="small">
      <strong>{name}</strong>
      {role && (
        <>
          {' '}
          <span>{ROLE_WORDS[role]}</span>
        </>
      )}
      {state === 'proposed' && (
        <>
          {' '}
          <span className="muted">Not in the brain yet</span>
        </>
      )}
      {detail && <div className="muted">{detail}</div>}
      {state === 'broken' && (
        <div className="muted">This page does not fit its form.</div>
      )}
      {state !== 'proposed' && (
        <button type="button" className="btn btn-ghost btn-sm" onClick={onOpen}>
          Open the page
        </button>
      )}
    </div>
  );
}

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
  // The project's brain, by the one rule the New task screen and the project report use.
  const brain = projectBrainOf(
    useActiveBrains(),
    connection.id,
    connection.project,
  );
  const ready = !!brain && projectReady(brain);
  const brainId = brain?.id ?? '';
  const load = useCallback(
    () => api().invoke('brain:project:get', brainId),
    [brainId],
  );
  // Asked only while this scope is shown: it looks at the repositories' remotes.
  const {
    value: view,
    error: failed,
    reload,
  } = useBrainQuery<ProjectView>(active && ready ? load : null, brainId);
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
          title="Project and repositories"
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
        title="Project and repositories"
        description={
          ready
            ? 'The project and its repositories, as the brain describes them.'
            : 'This brain’s skills are older than the project view needs.'
        }
      >
        {failed && !view && (
          <Failed what="The project could not be read." onRetry={reload} />
        )}
        {view && (
          <PageRow
            label="Project"
            name={view.project.facts?.name ?? 'Project'}
            state={view.project.state}
            detail={
              view.project.facts &&
              trackerWords(view.project.facts.tracker, view.project.boardTitle)
            }
            onOpen={() => openInBrain(brain.id, view.project.path)}
          />
        )}
        {view?.repositories.map((r) => {
          const name = names.get(r.path) ?? r.name;
          return (
            <PageRow
              key={r.path}
              label={`Repository ${name}`}
              name={name}
              role={r.facts?.role ?? null}
              state={r.state}
              detail={r.facts?.address}
              onOpen={() => openInBrain(brain.id, r.path)}
            />
          );
        })}
        {ready && (
          // What this computer still lacks for the project, in one line; the Project view has the lines.
          <ComputerSummary
            connectionId={active ? connection.id : null}
            brainId={brain.id}
          />
        )}
        <div className="actions actions-start">
          <button type="button" className="btn btn-sm" onClick={openView}>
            Open the Project view
          </button>
        </div>
      </SettingRow>
    </SettingsCategory>
  );
}
