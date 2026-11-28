import { useHomeStats } from '../../hooks/useHomeStats';
import { railTag } from '../railTag';
import type { AgentId } from '../../../shared/agents';
import type { HomeItem, HomeSnapshot } from '../../../shared/home';
import type { TaskView } from '../../../shared/types';
import { taskConnectionId } from '../../../shared/workspaces';
import { eur, formatDuration } from '../../format';
import { useTaskCosts } from '../../hooks/useTaskCosts';
import { upNext } from '../../homeView';
import { reposForConnection, useStartTask } from '../../startTask';
import { useStore } from '../../store';
import { taskStatusOf } from '../../taskStatus';
import { track } from '../../telemetry';
import { stateMeta, useWorkItemTypes } from '../../workItemTypes';
import { StartAgentMenu } from '../StartAgentMenu';
import { WorkItemTypeIcon } from '../ui';
import { Band } from './Band';

const NO_REPO = 'Link a repo to this project in Settings to start a task';

/** A task as one row: its tag, its title, its state in a word, its time today and its cost so far. */
function TaskRow({ task, today }: { task: TaskView; today: number }) {
  const openTask = useStore((s) => s.openTask);
  const repos = useStore((s) => s.repos);
  const connections = useStore((s) => s.connections);
  const cost = useTaskCosts([task.id])[task.id] ?? 0;
  const attention = task.status === 'setup-failed' || task.worktreeMissing;
  const status = taskStatusOf(task);
  const connection = connections.find(
    (c) => c.id === taskConnectionId(task, repos),
  );
  const label = task.workItem
    ? `${task.workItem.type} ${task.workItem.id} ${task.workItem.title}`
    : task.name || task.branch;
  const title = task.workItem?.title ?? (task.name || task.branch);
  return (
    <button
      type="button"
      className={attention ? 'home-row is-attention' : 'home-row'}
      aria-label={`${label}, ${attention ? 'needs attention' : status.label}${connection ? `, ${connection.name}/${connection.project}` : ''}${today > 0 ? `, ${formatDuration(today)} today` : ''}${cost > 0 ? `, ${eur(cost)}` : ''}`}
      onClick={() => {
        track('home.clicked', { band: 'task' });
        openTask(task.id);
      }}
    >
      <span className="mono muted home-row-tag">{railTag(task)}</span>
      <span className="home-row-title">{title}</span>
      <span className="small home-row-state">
        <span className="dot" style={{ background: status.color }} />{' '}
        {attention ? 'Needs attention' : status.label}
      </span>
      <span className="mono muted small home-row-num">
        {today > 0 ? formatDuration(today) : '–'}
      </span>
      <span className="mono small home-row-num">{eur(cost)}</span>
    </button>
  );
}

function UpNextRow({
  connectionId,
  item,
}: {
  connectionId: string;
  item: HomeItem;
}) {
  const repos = useStore((s) => s.repos);
  const linked = reposForConnection(repos, connectionId);
  const repoId = linked[0]?.id ?? null;
  const label = `${item.type} ${item.id} ${item.title}`;
  // Several repos share the project: New task asks which one.
  const { starting, start: startTask } = useStartTask(
    repoId,
    item,
    linked.length > 1,
  );
  const start = (agent?: AgentId) => {
    if (!repoId || starting) return;
    track('home.clicked', { band: 'up-next' });
    void startTask(agent);
  };
  const startButton = (
    <button
      type="button"
      className="btn"
      aria-label={`Start a task for ${label}`}
      aria-disabled={!repoId || undefined}
      title={repoId ? undefined : NO_REPO}
      disabled={starting}
      onClick={() => start()}
    >
      {starting ? 'Starting' : 'Start'}
    </button>
  );
  return (
    <div className="home-upnext-row">
      <span>
        <WorkItemTypeIcon type={item.type} connectionId={connectionId} />{' '}
        {item.id} {item.title}
      </span>
      {repoId && linked.length === 1 ? (
        <StartAgentMenu
          label={label}
          className="btn"
          disabled={starting}
          onPick={(agent) => start(agent)}
        >
          {startButton}
        </StartAgentMenu>
      ) : (
        startButton
      )}
    </div>
  );
}

export function TasksBand() {
  const tasks = useStore((s) => s.tasks);
  const today = useHomeStats('today');
  const open = tasks
    .filter((t) => t.status !== 'done')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return (
    <Band
      title="My tasks"
      aside={<span className="muted small">today · cost</span>}
    >
      <div className="home-rows">
        {open.map((t) => (
          <TaskRow key={t.id} task={t} today={today?.activeByTask[t.id] ?? 0} />
        ))}
        {open.length === 0 && <p className="muted">No open tasks.</p>}
      </div>
    </Band>
  );
}

/** The sprint items with no task yet, to start one from: its own card on Home, under My tasks. */
export function UpNextBand({ snapshot }: { snapshot: HomeSnapshot | null }) {
  const tasks = useStore((s) => s.tasks);
  const repos = useStore((s) => s.repos);
  const go = useStore((s) => s.go);
  const types = useWorkItemTypes((s) => s.byConnection);
  const next = upNext(snapshot, tasks, repos, (connectionId, type, state) => {
    const e = types[connectionId];
    return e?.status === 'ok'
      ? stateMeta(e.types.get(type.toLowerCase()), state)?.category
      : undefined;
  });
  if (next.length === 0) return null;
  return (
    <Band
      title="Up next"
      aside={
        <button
          type="button"
          className="link small"
          onClick={() => go({ kind: 'sprint' })}
        >
          Open the sprint
        </button>
      }
    >
      <div role="group" aria-label="Up next" className="home-upnext">
        {next.map((n) => (
          <UpNextRow key={`${n.connectionId}:${n.item.id}`} {...n} />
        ))}
      </div>
    </Band>
  );
}
