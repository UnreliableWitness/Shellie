import { addRepositoryScreen } from '../../addRepository';
import { useMemo } from 'react';
import { projectBrainOf } from '../../../shared/brain';
import { projectRepos } from '../../../shared/projectRepos';
import type { Connection } from '../../../shared/types';
import { Band } from '../../components/home/Band';
import { api } from '../../api';
import { useProjectRead } from '../../components/brain/project/useProjectRead';
import { useActiveBrains } from '../../hooks/useBrains';
import { useStore } from '../../store';

/** The project's repositories those of other projects its tasks used, and the way to the brain's map. */
export function ReposBand({ connection }: { connection: Connection }) {
  const id = connection.id;
  const go = useStore((s) => s.go);
  const tasks = useStore((s) => s.tasks);
  const repos = useStore((s) => s.repos);
  const connections = useStore((s) => s.connections);
  const { value: pages } = useProjectRead(
    () => api().invoke('repos:pageStates'),
    {},
    [],
  );
  const view = useMemo(
    () =>
      projectRepos({
        tasks,
        repos,
        connections,
        connectionId: id,
        now: new Date(),
        pages: pages ?? {},
      }),
    [tasks, repos, connections, id, pages],
  );
  // The one drawing of how they fit together is the brain's map.
  const brain = projectBrainOf(useActiveBrains(), id, connection.project);

  return (
    <Band
      title="Repositories"
      aside={
        <>
          <button
            type="button"
            className="btn"
            onClick={() => go(addRepositoryScreen(connections, id, {}))}
          >
            Add repository
          </button>
        </>
      }
    >
      {/* Under the head, not in it: beside the title and the button these wrapped into four lines in the narrow column. */}
      <div className="project-repos-sub">
        <span className="muted small">
          {view.linked.length} linked · {view.elsewhere.length} used from
          elsewhere
        </span>
        {brain && view.linked.length > 0 && (
          <button
            type="button"
            className="link small"
            onClick={() =>
              go({ kind: 'brain', brainId: brain.id, focus: 'project' })
            }
          >
            See how they fit together
          </button>
        )}
      </div>
      {view.linked.length === 0 ? (
        <p className="muted">No repositories in this project yet</p>
      ) : (
        <>
          <ul aria-label="Repositories" className="project-list">
            {view.linked.map((n) => (
              <li key={n.repoId}>
                <button
                  type="button"
                  className="project-row project-row-button project-repo"
                  onClick={() =>
                    go({ kind: 'settings', scope: 'repo', repoId: n.repoId })
                  }
                >
                  <span className="project-row-title mono">{n.name}</span>
                  <span className="muted small">
                    {n.openTasks === 0
                      ? 'no tasks'
                      : n.openTasks === 1
                        ? '1 open task'
                        : `${n.openTasks} open tasks`}
                  </span>
                  <span
                    className={
                      n.settingsUnread || (n.setupMissing && !brain)
                        ? 'small text-warn'
                        : n.setupMissing
                          ? 'small muted'
                          : 'small text-green'
                    }
                  >
                    {n.settingsUnread
                      ? 'settings not readable'
                      : n.setupMissing
                        ? brain
                          ? 'Shellie’s defaults'
                          : 'no .shellie.yml'
                        : 'setup ready'}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {view.elsewhere.length > 0 && (
            <>
              <h3 className="project-subtitle">Used from other projects</h3>
              <ul className="project-list">
                {view.elsewhere.map((n) => (
                  <li key={n.repoId}>
                    <button
                      type="button"
                      className="project-row project-row-button project-repo"
                      onClick={() =>
                        go({
                          kind: 'settings',
                          scope: 'repo',
                          repoId: n.repoId,
                        })
                      }
                    >
                      <span className="project-row-title mono">{n.name}</span>
                      <span className="muted small">{n.projectName ?? ''}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </Band>
  );
}
