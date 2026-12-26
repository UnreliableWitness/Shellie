import { type AgentChoice, whyMoved } from '../../../shared/roomToday';
import { useStartChoice } from '../../hooks/useRoomToday';
import { startLabel } from '../budget/StartsOn';
import { useSignals } from '../../hooks/useTaskSignals';
import { taskMark } from '../../taskMark';
import type { StartableBot } from '../../../shared/botStart';
import type { TaskSignal } from '../../../shared/pulse';
import { railTag } from '../railTag';
import type { AgentId } from '../../../shared/agents';
import type { HomeItem, HomeSnapshot, HomeStats } from '../../../shared/home';
import type { TaskView } from '../../../shared/types';
import { taskConnectionId } from '../../../shared/workspaces';
import { eur, formatDuration } from '../../format';
import { useTaskCosts } from '../../hooks/useTaskCosts';
import { daysLeft, upNext } from '../../homeView';
import {
  reposForConnection,
  startRepoFor,
  useStartTask,
} from '../../startTask';
import { useStore } from '../../store';
import { taskStatusOf } from '../../taskStatus';
import { track } from '../../telemetry';
import { stateMeta, useWorkItemTypes } from '../../workItemTypes';
import { ItemStart, useStartableBotsOf } from '../bots/ItemBots';
import { WorkItemTypeIcon } from '../ui';
import { Band } from './Band';

const NO_REPO = 'Link a repo to this project in Settings to start a task';

/** A task as one row: its tag, its title, its state in a word, its time today and its cost so far. */
function TaskRow({
  task,
  today,
  cost,
  signal,
}: {
  task: TaskView;
  today: number;
  /** Its billable EUR from the ledger. */
  cost: number;
  signal: TaskSignal | null;
}) {
  const openTask = useStore((s) => s.openTask);
  const repos = useStore((s) => s.repos);
  const connections = useStore((s) => s.connections);
  const attention = task.status === 'setup-failed' || task.worktreeMissing;
  const status = taskStatusOf(task);
  // The nav's mark when the task has one (what it waits for); its status otherwise.
  const bot = useStore((s) => s.botWork[task.id]);
  const mark = taskMark(task, signal, bot);
  const state = mark?.label ?? status.label;
  const tone =
    mark?.kind === 'waits' || mark?.kind === 'broken'
      ? 'is-waits'
      : mark?.kind === 'merged'
        ? 'is-merged'
        : '';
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
      aria-label={`${label}, ${state}${connection ? `, ${connection.name}/${connection.project}` : ''}${today > 0 ? `, ${formatDuration(today)} today` : ''}${cost > 0 ? `, ${eur(cost)}` : ''}`}
      onClick={() => {
        track('home.clicked', { band: 'task' });
        openTask(task.id);
      }}
    >
      <span className="mono muted home-row-tag">{railTag(task)}</span>
      <span className="home-row-title">{title}</span>
      <span className={`small home-row-state ${tone}`}>
        {!mark && <span className="dot" style={{ background: status.color }} />}{' '}
        {state}
      </span>
      <span className="mono muted small home-row-num">
        {today > 0 ? formatDuration(today) : '–'}
      </span>
      <span className="mono small home-row-num">
        {cost > 0 ? eur(cost) : '–'}
      </span>
    </button>
  );
}

function UpNextRow({
  connectionId,
  item,
  bots,
  choice,
}: {
  /** What Start would do now. */
  choice: AgentChoice | null;
  bots: StartableBot[];
  connectionId: string;
  item: HomeItem;
}) {
  const repos = useStore((s) => s.repos);
  const connections = useStore((s) => s.connections);
  const linked = reposForConnection(repos, connectionId);
  const repoId = startRepoFor(repos, connections, connectionId)?.id ?? null;
  const label = `${item.type} ${item.id} ${item.title}`;
  const github =
    connections.find((c) => c.id === connectionId)?.provider === 'github';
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
  // With several repositories New task asks, and says it there.
  const here = linked.length === 1 ? choice : null;
  const why = here?.moved ? whyMoved(here.moved) : undefined;
  const startButton = (
    <button
      type="button"
      className="btn"
      aria-label={`Start a task for ${label}`}
      aria-disabled={!repoId || undefined}
      title={repoId ? why : NO_REPO}
      aria-description={repoId ? why : undefined}
      disabled={starting}
      onClick={() => start()}
    >
      {starting ? 'Starting' : startLabel(here)}
    </button>
  );
  return (
    <div className="home-upnext-row">
      <span>
        <WorkItemTypeIcon type={item.type} connectionId={connectionId} />{' '}
        {item.id} {item.title}
      </span>
      <ItemStart
        connectionId={connectionId}
        item={{ itemId: Number(item.id), repo: github ? item.project : null }}
        title={item.title}
        label={label}
        className="btn"
        bots={bots}
        disabled={starting}
        onPick={
          repoId && linked.length === 1 ? (agent) => start(agent) : undefined
        }
        onStart={repoId ? () => start() : undefined}
      >
        {startButton}
      </ItemStart>
    </div>
  );
}

export function TasksBand({ today }: { today?: HomeStats | null }) {
  const tasks = useStore((s) => s.tasks);
  const go = useStore((s) => s.go);
  const { signal } = useSignals();
  const open = tasks
    .filter((t) => t.status !== 'done')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  // One ledger read for every row, not one per row.
  const costs = useTaskCosts(open.map((t) => t.id));
  return (
    <Band
      title="My tasks"
      aside={<span className="muted small">today · cost</span>}
    >
      <div className="home-rows">
        {open.map((t) => (
          <TaskRow
            key={t.id}
            task={t}
            today={today?.activeByTask[t.id] ?? 0}
            cost={costs[t.id] ?? 0}
            signal={signal(t)}
          />
        ))}
        {open.length === 0 && (
          <p className="muted home-rows-none">
            No open tasks.{' '}
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => go({ kind: 'new-task' })}
            >
              New task
            </button>
          </p>
        )}
      </div>
    </Band>
  );
}

/** The sprint items with no task yet, to start one from: its own card on Home, under My tasks. */
export function UpNextBand({ snapshot }: { snapshot: HomeSnapshot | null }) {
  const choice = useStartChoice()?.choice ?? null;
  const tasks = useStore((s) => s.tasks);
  const repos = useStore((s) => s.repos);
  const connections = useStore((s) => s.connections);
  const go = useStore((s) => s.go);
  const types = useWorkItemTypes((s) => s.byConnection);
  const next = upNext(
    snapshot,
    tasks,
    repos,
    (connectionId, type, state) => {
      const e = types[connectionId];
      return e?.status === 'ok'
        ? stateMeta(e.types.get(type.toLowerCase()), state)?.category
        : undefined;
    },
    5,
    (connectionId) =>
      connections.find((c) => c.id === connectionId)?.provider ?? null,
  );
  const botsOf = useStartableBotsOf(next.map((n) => n.connectionId));
  if (next.length === 0) return null;
  // The soonest sprint's name and how long it has left.
  const sprint = next[0].sprint;
  const left = daysLeft(sprint.finishDate);
  return (
    <Band
      title={['Up next', sprint.name, left].filter(Boolean).join(' · ')}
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
          <UpNextRow
            choice={choice}
            key={`${n.connectionId}:${n.item.id}`}
            bots={botsOf(n.connectionId)}
            {...n}
          />
        ))}
      </div>
    </Band>
  );
}
