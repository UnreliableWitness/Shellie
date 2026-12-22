import { useMemo, useState } from 'react';
import { type GraphEdge, projectGraph } from '../../../shared/projectGraph';
import type { Connection } from '../../../shared/types';
import { Band } from '../../components/home/Band';
import { api } from '../../api';
import { useProjectRead } from '../../components/brain/project/useProjectRead';
import { PopupMenu, StateDot } from '../../components/ui';
import { taskLabel } from '../../format';
import { useStore } from '../../store';
import { taskStatusOf } from '../../taskStatus';
import { track } from '../../telemetry';
import { local } from '../../localStorage';
import { RepoGraph } from './RepoGraph';

/** Whether the repositories show as a list or as a graph. */
const VIEW_KEY = 'shellie.project.reposView';

/** The project's repositories and the tasks that tie them together. */
export function ReposBand({ connection }: { connection: Connection }) {
  const id = connection.id;
  const go = useStore((s) => s.go);
  const openTask = useStore((s) => s.openTask);
  const tasks = useStore((s) => s.tasks);
  const repos = useStore((s) => s.repos);
  const connections = useStore((s) => s.connections);
  const { value: pages } = useProjectRead(
    () => api().invoke('repos:pageStates', id),
    {},
    [id],
  );
  const graph = useMemo(
    () =>
      projectGraph({
        tasks,
        repos,
        connections,
        connectionId: id,
        now: new Date(),
        pages: pages ?? {},
      }),
    [tasks, repos, connections, id, pages],
  );
  // A list by default; the graph when asked for, remembered.
  const [view, setView] = useState<'list' | 'graph'>(() =>
    local()?.getItem(VIEW_KEY) === 'graph' ? 'graph' : 'list',
  );
  const choose = (v: 'list' | 'graph') => {
    setView(v);
    try {
      local()?.setItem(VIEW_KEY, v);
    } catch {
      // Not kept: the list comes back next time.
    }
  };
  const [open, setOpen] = useState<{
    edge: GraphEdge;
    anchor: SVGElement;
  } | null>(null);
  const edgeTasks = open
    ? tasks.filter((t) => open.edge.taskIds.includes(t.id))
    : [];

  return (
    <Band
      title="Repositories"
      aside={
        <>
          <button
            type="button"
            className="btn"
            onClick={() =>
              go({ kind: 'add-repo', from: 'settings', connectionId: id })
            }
          >
            Add repository
          </button>
        </>
      }
    >
      {/* Under the head, not in it: beside the title and the button these wrapped into four lines in the narrow column. */}
      <div className="project-repos-sub">
        <span className="muted small">
          {graph.linked.length} linked · {graph.elsewhere.length} used from
          elsewhere
        </span>
        {graph.linked.length > 0 && (
          <button
            type="button"
            className="link small"
            onClick={() => choose(view === 'list' ? 'graph' : 'list')}
          >
            {view === 'list' ? 'Show as a graph' : 'Show as a list'}
          </button>
        )}
      </div>
      {graph.linked.length === 0 ? (
        <p className="muted">No repositories in this project yet</p>
      ) : view === 'list' ? (
        <>
          <ul aria-label="Repositories" className="project-list">
            {graph.linked.map((n) => (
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
                      n.setupMissing || n.settingsUnread
                        ? 'small text-warn'
                        : 'small text-green'
                    }
                  >
                    {n.settingsUnread
                      ? 'settings not readable'
                      : n.setupMissing
                        ? 'no .shellie.yml'
                        : 'setup ready'}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {graph.elsewhere.length > 0 && (
            <>
              <h3 className="project-subtitle">Used from other projects</h3>
              <ul className="project-list">
                {graph.elsewhere.map((n) => (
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
      ) : (
        <>
          <RepoGraph
            graph={graph}
            onNode={(repoId) => {
              track('project.graph', { target: 'node' });
              go({ kind: 'settings', scope: 'repo', repoId });
            }}
            onEdge={(edge, anchor) => {
              track('project.graph', { target: 'edge' });
              setOpen({ edge, anchor });
            }}
            onStart={(repoId) =>
              go({ kind: 'new-task', repoId, connectionId: id })
            }
          />
          <ul className="project-legend muted small">
            <li>
              <i className="project-legend-node" /> linked to this project
            </li>
            <li>
              <i className="project-legend-node is-elsewhere" /> used from
              elsewhere
            </li>
            <li>
              <i className="project-legend-line" /> tasks in both repos, thicker
              for two or more
            </li>
          </ul>
        </>
      )}
      <PopupMenu
        label="Tasks"
        anchor={open?.anchor ?? null}
        open={open !== null}
        onClose={() => setOpen(null)}
        align="start"
      >
        {edgeTasks.map((t) => {
          const s = taskStatusOf(t);
          return (
            <button
              key={t.id}
              type="button"
              role="menuitem"
              className="menu-item"
              onClick={() => {
                setOpen(null);
                openTask(t.id);
              }}
            >
              <span className="project-row-title">{taskLabel(t)}</span>
              <StateDot state={s.label} color={s.color} />
            </button>
          );
        })}
      </PopupMenu>
    </Band>
  );
}
