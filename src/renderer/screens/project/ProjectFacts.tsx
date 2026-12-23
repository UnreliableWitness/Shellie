import { useEffect, useState } from 'react';
import { tasksOfProject } from '../../../shared/projectGraph';
import type { Connection } from '../../../shared/types';
import { api } from '../../api';
import { waitingCount } from '../../components/dreams/dreamWords';
import { useDreamsState } from '../../components/dreams/useDreams';
import { eur, plural } from '../../format';
import { daysLeft, sprintTotals } from '../../homeView';
import { useBrains } from '../../hooks/useBrains';
import { useHomeStats } from '../../hooks/useHomeStats';
import { useProjectBrains } from '../../hooks/useProjectBrains';
import { useSprint } from '../../hooks/useSprint';
import { useSignals } from '../../hooks/useTaskSignals';
import { hasSprints } from '../../../shared/trackers';
import { useStore } from '../../store';
import { taskMark } from '../../taskMark';
import { track } from '../../telemetry';
import { stateMeta, useWorkItemTypes } from '../../workItemTypes';

type Fact = {
  key: string;
  label: string;
  value: string;
  note: string | null;
  /** The note says something waits for the owner. */
  waits?: boolean;
  /** Where the fact leads; none when there is nowhere to go. */
  go: (() => void) | null;
};

/** How many pages the project's brains hold, one light call each. */
function usePages(ids: string[]): number | null {
  const [pages, setPages] = useState<number | null>(null);
  const key = ids.join(',');
  useEffect(() => {
    let live = true;
    if (!key) {
      setPages(0);
      return;
    }
    void Promise.all(
      key.split(',').map((id) =>
        api()
          .invoke('brain:counts', id)
          .then((c) => c.pages)
          .catch(() => 0),
      ),
    ).then((all) => {
      if (live) setPages(all.reduce((a, b) => a + b, 0));
    });
    return () => {
      live = false;
    };
  }, [key]);
  return pages;
}

/** Project's head: how the project stands in five facts, each a way into its page. */
export function ProjectFacts({ connection }: { connection: Connection }) {
  const id = connection.id;
  const go = useStore((s) => s.go);
  const tasks = useStore((s) => s.tasks);
  const repos = useStore((s) => s.repos);
  const openTask = useStore((s) => s.openTask);
  const sprints = hasSprints(connection);
  // Without sprints (a GitHub board with no iteration field) there is no sprint to read.
  const { sprint } = useSprint(sprints ? id : null);
  const types = useWorkItemTypes((s) => s.byConnection[id]);
  const month = useHomeStats('month');
  const { signal } = useSignals();
  const botWork = useStore((s) => s.botWork);
  const brains = useBrains().filter(
    (b) => b.connectionId === id && !b.archived,
  );
  const { toRead } = useProjectBrains();
  const pages = usePages(brains.map((b) => b.id));
  const { view } = useDreamsState(id);

  const categoryOf = (type: string, state: string) =>
    types?.status === 'ok'
      ? stateMeta(types.types.get(type.toLowerCase()), state)?.category
      : undefined;
  const totals = sprint
    ? sprintTotals(
        { items: sprint.rows.map((r) => r.item) },
        {},
        categoryOf,
        connection.provider,
      )
    : null;
  const total = totals ? totals.todo + totals.doing + totals.done : 0;
  // The store's own task views (tasksOfProject keeps their type loose).
  const ofProject = new Set(tasksOfProject(tasks, repos, id).map((t) => t.id));
  const open = tasks.filter((t) => ofProject.has(t.id) && t.status !== 'done');
  const waiting = open.filter((t) => {
    const m = taskMark(t, signal(t), botWork[t.id]);
    return m?.kind === 'waits' || m?.kind === 'broken' || m?.kind === 'merged';
  });
  const cost = month?.costByConnection.find((c) => c.connectionId === id);
  const newToRead = brains.filter((b) => toRead.has(b.id));
  const dreamsWaiting = view ? waitingCount(view) : 0;

  const facts: Fact[] = [
    sprints
      ? {
          key: 'sprint',
          label: 'Sprint',
          value: sprint?.iteration
            ? (daysLeft(sprint.iteration.finishDate) ?? sprint.iteration.name)
            : '–',
          note: totals && total > 0 ? `${totals.done} of ${total} done` : null,
          go: () => go({ kind: 'sprint' }),
        }
      : {
          key: 'sprint',
          label: 'Issues',
          value: 'No sprints',
          note: null,
          go: () => go({ kind: 'sprint' }),
        },
    {
      key: 'tasks',
      label: 'Tasks',
      value: `${open.length} open`,
      note: waiting.length > 0 ? `${waiting.length} wait for you` : null,
      waits: waiting.length > 0,
      // To the first that waits; nowhere when none does.
      go: waiting[0] ? () => openTask(waiting[0].id) : null,
    },
    {
      key: 'cost',
      label: 'AI cost this month',
      value: month === null ? '–' : eur(cost?.costEur ?? 0),
      note: cost ? plural(cost.tasks, 'task') : null,
      go: () => go({ kind: 'cost' }),
    },
    {
      key: 'brains',
      label: 'Brains',
      value: pages === null ? '–' : plural(pages, 'page'),
      note: newToRead.length > 0 ? 'Something new to read' : null,
      waits: newToRead.length > 0,
      go: () => {
        const b = newToRead[0] ?? brains[0];
        if (b) go({ kind: 'brain', brainId: b.id });
        else
          go({
            kind: 'settings',
            scope: 'project',
            connectionId: id,
            section: 'project-brains',
          });
      },
    },
    {
      key: 'dreams',
      label: 'Dreams',
      value:
        view === null
          ? '–'
          : !view.settings.enabled
            ? 'Off'
            : dreamsWaiting > 0
              ? `${dreamsWaiting} to review`
              : 'Nothing to review',
      note: view && !view.settings.enabled ? 'Set up' : null,
      waits: dreamsWaiting > 0,
      go: () =>
        go(
          view && !view.settings.enabled
            ? { kind: 'dream-setup' }
            : { kind: 'dreams' },
        ),
    },
  ];

  return (
    <ul aria-label="How the project stands" className="project-facts">
      {facts.map((f) => {
        const body = (
          <>
            <span className="project-fact-label">{f.label}</span>
            <span className="project-fact-value">{f.value}</span>
            {f.note && (
              <span className={f.waits ? 'small text-link' : 'muted small'}>
                {f.note}
              </span>
            )}
          </>
        );
        const to = f.go;
        return (
          <li key={f.key}>
            {to ? (
              <button
                type="button"
                className="project-fact"
                onClick={() => {
                  track('project.fact', { fact: f.key });
                  to();
                }}
              >
                {body}
              </button>
            ) : (
              <div className="project-fact">{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
