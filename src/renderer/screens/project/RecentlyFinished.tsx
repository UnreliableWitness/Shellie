import { useMemo } from 'react';
import { tasksOfProject } from '../../../shared/projectGraph';
import type { Connection } from '../../../shared/types';
import { api, tryInvoke } from '../../api';
import { Band } from '../../components/home/Band';
import { eur, taskLabel } from '../../format';
import { useTaskCosts } from '../../hooks/useTaskCosts';
import { useStore } from '../../store';

const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

/** How many finished tasks the card lists. */
const RECENT = 5;

/** The project's last finished tasks, newest first: each with its pull request, its day and what it cost. */
export function RecentlyFinished({ connection }: { connection: Connection }) {
  const id = connection.id;
  const openTask = useStore((s) => s.openTask);
  const notify = useStore((s) => s.notify);
  const tasks = useStore((s) => s.tasks);
  const repos = useStore((s) => s.repos);
  const finished = useMemo(
    () =>
      tasksOfProject(tasks, repos, id)
        .filter((t) => t.status === 'done' && t.finishedAt !== null)
        .sort((a, b) => (b.finishedAt ?? '').localeCompare(a.finishedAt ?? ''))
        .slice(0, RECENT),
    [tasks, repos, id],
  );
  const costs = useTaskCosts(finished.map((t) => t.id));
  if (finished.length === 0) return null;
  return (
    <Band title="Recently finished">
      <ul className="project-list">
        {finished.map((t) => (
          <li key={t.id} className="project-finished">
            <button
              type="button"
              className="project-row project-row-button"
              onClick={() => openTask(t.id)}
            >
              <span className="project-row-title">{taskLabel(t)}</span>
              <span className="muted small">
                {t.finishedAt && shortDate(t.finishedAt)}
              </span>
              <span className="small mono">{eur(costs[t.id] ?? 0)}</span>
            </button>
            {t.pullRequest?.url && (
              <button
                type="button"
                className="link small"
                aria-label={`Pull request ${t.pullRequest.id}`}
                onClick={() =>
                  void tryInvoke(
                    () =>
                      api().invoke(
                        'shell:openExternal',
                        t.pullRequest?.url ?? '',
                      ),
                    notify,
                  )
                }
              >
                {`!${t.pullRequest.id}`}
              </button>
            )}
          </li>
        ))}
      </ul>
    </Band>
  );
}
