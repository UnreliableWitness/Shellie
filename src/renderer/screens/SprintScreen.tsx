import { addRepositoryScreen } from "../addRepository";
import { type AgentChoice, whyMoved } from "../../shared/roomToday";
import { useStartChoice } from "../hooks/useRoomToday";
import { startLabel, StartsOn } from "../components/budget/StartsOn";
import { useTaskCosts } from "../hooks/useTaskCosts";
import { BOT_KINDS } from "../../shared/bots";
import { BOT_TAGS, hasTag, riskOf, sizeOf } from "../../shared/botTags";
import { Failed, Loading } from "../components/ui/LoadState";
import {
  ArrowClockwise16Regular,
  ArrowCollapseAll16Regular,
  ArrowExpandAll16Regular,
  ChevronDown12Regular,
  ChevronRight12Regular,
  Search16Regular,
} from "@fluentui/react-icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  Connection,
  Repo,
  SprintIteration,
  SprintRow,
  TaskView,
  WorkItemSummary,
} from "../../shared/types";
import { NoBoard } from "../components/NoBoard";
import { onTracker } from "../../shared/trackers";
import { api, tryInvoke } from "../api";
import { BotFace } from "../components/bots/BotAvatar";
import { ItemStart, useStartableBots } from "../components/bots/ItemBots";
import type { StartableBot } from "../../shared/botStart";
import {
  CheckMenu,
  PageHeader,
  StateDot,
  TimeBar,
  WorkItemTypeIcon,
} from "../components/ui";
import {
  progress,
  sprintTime,
  type SprintTimeCell,
} from "../../shared/sprintTime";
import { formatDuration, type LocalItemTime } from "../../shared/time";
import { eur, sprintDates } from "../format";
import { repoOfIssue, useGithubRepos } from "../hooks/useGithubRepos";
import { reposForConnection, startRepoFor, useStartTask } from "../startTask";
import { activeConnection, BOT_TAB, useStore } from "../store";
import { taskStatusOf } from "../taskStatus";
import {
  NO_SPRINT_FILTER,
  readSprintChoice,
  readSprintFilter,
  type SprintChoice,
  type SprintFilter,
  writeSprintChoice,
  writeSprintFilter,
} from "../uiPrefs";
import { itemKey, sameItem } from "../../shared/itemKey";
import { hasSprints, type TrackerProvider } from "../../shared/trackers";
import { errorMessage } from "../../shared/errors";
import { taskConnectionId } from "../../shared/workspaces";

/** Window focus refreshes the sprint at most this often. */
const FOCUS_REFRESH_MS = 60_000;
/** Time changes arrive every ~10 s while an agent runs; the column refetches at most this often. */
const TIME_REFRESH_MS = 5_000;

const NO_TIME: Record<string, LocalItemTime> = {};
/** While filtering, every match shows, even under a collapsed parent. */
const NONE_COLLAPSED = new Set<string>();

function TimeCell({
  cell,
  local,
}: {
  cell: SprintTimeCell | undefined;
  local: LocalItemTime | undefined;
}) {
  const spent = cell?.spentSeconds ?? null;
  const est = cell?.estimateHours ?? null;
  if (spent === null && est === null) return <span className="muted">–</span>;
  const { pct, over } = progress(spent, est);
  const text =
    est === null
      ? formatDuration(spent ?? 0)
      : `${spent === null ? "–" : formatDuration(spent)} / ${formatDuration(est * 3600)}`;
  const parts: string[] = [];
  // A local task with no time yet still shows ADO Completed Work (sprintTime), so the hover says where it is from.
  if (cell?.source === "ado") parts.push("from Azure DevOps");
  else if (local)
    parts.push(
      `Measured ${formatDuration(local.measuredSeconds)}`,
      `agent ${formatDuration(local.agentSeconds)}`,
      local.booked ? "booked" : "not booked yet",
    );
  if (cell?.rolledUp) parts.push("includes child items");
  return (
    <span
      className={over ? "sprint-time over" : "sprint-time"}
      title={parts.length ? parts.join(", ") : undefined}
    >
      <span>{text}</span>
      {pct !== null && <TimeBar pct={pct} over={over} />}
    </span>
  );
}

type Load =
  | { status: "loading" }
  | { status: "error"; message: string }
  | {
      status: "ok";
      iteration: SprintIteration | null;
      rows: SprintRow[];
      /** Without a current sprint: the open work assigned to me. */
      mine: SprintRow[];
    };

const NO_REPO = "Link a repo to this project in Settings to start a task";
/** A GitHub issue's repository is not known until the names are read. */
const READING_REPOS = "Reading the repositories…";

/** Items outside a sprint (assigned to me, a GitHub project's open issues) as flat rows. */
const asRows = (items: WorkItemSummary[]): SprintRow[] =>
  items.map((item) => ({
    item: {
      ...item,
      remainingWork: null,
      originalEstimate: null,
      completedWork: null,
    },
    depth: 0,
    parentId: null,
    hasChildren: false,
  }));

/** A row's key: its `itemKey` (the id for Azure DevOps, repo#number for GitHub), as `parentId` names it. */
const rowKey = (provider: TrackerProvider, r: SprintRow) =>
  itemKey(provider, r.item.project, r.item.id);

/** The assignee filter's value for items nobody is assigned to. */
export const UNASSIGNED = "(unassigned)";

const isFiltering = (f: SprintFilter) =>
  f.query.trim() !== "" || f.states.length > 0 || f.assignees.length > 0;

/**
 * Rows in one of the checked states and of one of the checked assignees whose ID (or repo#number), title or assignee match every
 * word of the query, with their parents so the tree still reads. An empty filter keeps every row.
 */
export function filterRows(
  rows: SprintRow[],
  filter: SprintFilter,
  provider: TrackerProvider,
): SprintRow[] {
  if (!isFiltering(filter)) return rows;
  const words = filter.query.toLowerCase().split(/\s+/).filter(Boolean);
  const byKey = new Map(rows.map((r) => [rowKey(provider, r), r]));
  const keep = new Set<string>();
  for (const r of rows) {
    if (filter.states.length && !filter.states.includes(r.item.state)) continue;
    if (
      filter.assignees.length &&
      !filter.assignees.includes(r.item.assignedTo || UNASSIGNED)
    )
      continue;
    const text =
      `${rowKey(provider, r)} ${r.item.id} ${r.item.title} ${r.item.assignedTo ?? ""}`.toLowerCase();
    if (!words.every((w) => text.includes(w))) continue;
    for (
      let at: SprintRow | undefined = r;
      at && !keep.has(rowKey(provider, at));
      at = at.parentId ? byKey.get(at.parentId) : undefined
    )
      keep.add(rowKey(provider, at));
  }
  return rows.filter((r) => keep.has(rowKey(provider, r)));
}

/** Hides the rows under a collapsed parent; `collapsed` holds row keys. */
export function visibleRows(
  rows: SprintRow[],
  collapsed: Set<string>,
  provider: TrackerProvider,
): SprintRow[] {
  const out: SprintRow[] = [];
  let hideBelow: number | null = null;
  for (const r of rows) {
    if (hideBelow !== null && r.depth > hideBelow) continue;
    hideBelow = null;
    out.push(r);
    if (r.hasChildren && collapsed.has(rowKey(provider, r)))
      hideBelow = r.depth;
  }
  return out;
}

/**
 * The Shellie task for a work item: an open one first, else the latest finished one. Ids are per organization, so
 * only tasks whose work item connection (else their repo's) is this sprint's match; unlinked ones never do.
 */
function taskFor(
  item: { id: string; project: string | null },
  connectionId: string,
  provider: TrackerProvider,
  tasks: TaskView[],
  repos: Repo[],
): TaskView | null {
  const matches = tasks.filter(
    (t) =>
      t.workItem !== null &&
      t.workItem !== undefined &&
      sameItem(provider, t.workItem, item) &&
      taskConnectionId(t, repos) === connectionId,
  );
  return (
    matches.find((t) => t.status !== "done") ??
    matches.sort((a, b) =>
      (b.finishedAt ?? "").localeCompare(a.finishedAt ?? ""),
    )[0] ??
    null
  );
}

function TaskCell({
  task,
  label,
  cost,
}: {
  task: TaskView;
  label: string;
  /** The ledger's cost, as the report and the Sprint band count it. */
  cost: number;
}) {
  const openTask = useStore((s) => s.openTask);
  const setTab = useStore((s) => s.setTab);
  const bot = useStore((s) => s.botWork[task.id]);
  const s = taskStatusOf(task);
  // What the bot does there says more than that the task is active.
  if (bot && task.status !== "done") {
    const { says } = bot;
    const name = bot.bot && says.startsWith(`${bot.bot} `) ? bot.bot : null;
    const state =
      bot.state === "stuck" ? "failed" : bot.yours ? "yours" : "busy";
    return (
      <button
        type="button"
        className={`item-bot-says is-${state}`}
        aria-label={`Open the task for ${label}: ${says}`}
        title={cost > 0 ? `${says}, ${eur(cost)}` : says}
        onClick={(e) => {
          e.stopPropagation();
          setTab(task.id, BOT_TAB);
          openTask(task.id);
        }}
      >
        <BotFace creature={BOT_KINDS.implementer.creature} />
        <span className="item-bot-text">
          {name && <span className="item-bot-name">{name} </span>}
          {name ? says.slice(name.length + 1) : says}
        </span>
      </button>
    );
  }
  return (
    <button
      type="button"
      className="sprint-task"
      aria-label={`Open the task for ${label}`}
      onClick={(e) => {
        e.stopPropagation();
        openTask(task.id);
      }}
    >
      <span className="dot" style={{ background: s.color }} />
      {s.label}
      {cost > 0 && <span className="muted">{eur(cost)}</span>}
    </button>
  );
}

/** Size and risk as a Triage bot rated the item; nothing for an item no bot has rated. */
function TriageTags({ tags }: { tags: string[] }) {
  if (!hasTag(tags, BOT_TAGS.done)) return null;
  const size = sizeOf(tags);
  const risk = riskOf(tags);
  if (!size && !risk) return null;
  return (
    <span className="sprint-tags">
      {size && <span className="sprint-tag">size {size}</span>}
      {risk && <span className={`sprint-tag is-${risk}`}>risk {risk}</span>}
    </span>
  );
}

function Row({
  row,
  connectionId,
  task,
  cost,
  repoId,
  chooseRepo,
  choice,
  collapsed,
  onToggle,
  timeCell,
  localTime,
  github,
  columns,
  notAdded,
  reading,
  bots,
}: {
  /** The bots that can be started on an item of this project. */
  bots: StartableBot[];
  row: SprintRow;
  /** A GitHub issue whose repository is not known yet: Start waits. */
  reading: boolean;
  /** A GitHub issue: read as repo#number. */
  github: boolean;
  columns: Columns;
  /** A GitHub issue whose repository is not added: Add its repository in place of Start. */
  notAdded: boolean;
  cost: number;
  timeCell: SprintTimeCell | undefined;
  localTime: LocalItemTime | undefined;
  connectionId: string;
  task: TaskView | null;
  repoId: string | null;
  /** Several repos share the project: Start opens New task to pick one. */
  chooseRepo: boolean;
  /** What Start would do now. */
  choice: AgentChoice | null;
  collapsed: boolean;
  onToggle: () => void;
}) {
  const notify = useStore((s) => s.notify);
  const go = useStore((s) => s.go);
  const w = row.item;
  const label = `${w.type} ${w.id} ${w.title}`;
  const site = onTracker({ provider: github ? "github" : undefined });
  const { starting, start } = useStartTask(repoId, w, chooseRepo);
  // The row opens the work item in Azure DevOps; the title is the same link for keyboard users.
  const openInAdo = () =>
    void tryInvoke(() => api().invoke("shell:openExternal", w.url), notify);
  const why = reading ? READING_REPOS : NO_REPO;
  // With several repositories New task asks, and says it there.
  const here = chooseRepo ? null : choice;
  const moved = here?.moved ? whyMoved(here.moved) : undefined;
  const startButton = (
    <button
      type="button"
      className="btn btn-primary sprint-start"
      // aria-disabled, not disabled: the button stays focusable so keyboard users hear why.
      aria-disabled={!repoId || undefined}
      title={repoId ? moved : why}
      aria-label={`Start a task for ${label}`}
      aria-description={repoId ? moved : why}
      disabled={starting}
      onClick={(e) => {
        e.stopPropagation();
        void start();
      }}
    >
      {starting ? "Starting" : startLabel(here)}
    </button>
  );
  return (
    <div
      role="row"
      className="grid-row sprint-row"
      aria-level={row.depth + 1}
      onClick={openInAdo}
    >
      <span role="cell" className="sprint-chevron">
        {row.hasChildren && (
          <button
            type="button"
            className="ibtn sprint-toggle"
            aria-expanded={!collapsed}
            aria-label={`${collapsed ? "Expand" : "Collapse"} ${w.type} ${w.id}`}
            onClick={(e) => {
              e.stopPropagation();
              onToggle();
            }}
          >
            {collapsed ? (
              <ChevronRight12Regular aria-hidden="true" />
            ) : (
              <ChevronDown12Regular aria-hidden="true" />
            )}
          </button>
        )}
      </span>
      <span
        role="cell"
        className="sprint-title"
        style={{ paddingLeft: row.depth * 24 }}
        title={w.areaPath}
      >
        <WorkItemTypeIcon type={w.type} connectionId={connectionId} />
        <span className="grid-id">
          {github ? `${w.project ?? ""}#${w.id}` : w.id}
        </span>
        <button
          type="button"
          className="sprint-open grid-title"
          aria-label={`Open ${label} ${site}`}
          onClick={(e) => {
            e.stopPropagation();
            openInAdo();
          }}
        >
          {w.title}
        </button>
        <TriageTags tags={w.tags} />
      </span>
      <span role="cell">
        <StateDot state={w.state} type={w.type} connectionId={connectionId} />
      </span>
      <span role="cell" className="grid-muted sprint-assigned">
        {w.assignedTo ?? ""}
      </span>
      {columns.remaining && (
        <span role="cell" className="sprint-num">
          {w.remainingWork ?? ""}
        </span>
      )}
      {columns.time && (
        <span role="cell">
          <TimeCell cell={timeCell} local={localTime} />
        </span>
      )}
      <span role="cell" className="sprint-shellie">
        {task ? (
          <TaskCell task={task} label={label} cost={cost} />
        ) : notAdded ? (
          <button
            type="button"
            className="btn sprint-start"
            onClick={(e) => {
              e.stopPropagation();
              go(
                addRepositoryScreen(
                  useStore.getState().connections,
                  connectionId,
                  {
                    repository: w.project,
                    returnTo: useStore.getState().screen,
                  },
                ),
              );
            }}
          >
            Add its repository
          </button>
        ) : (
          <ItemStart
            connectionId={connectionId}
            item={{ itemId: Number(w.id), repo: github ? w.project : null }}
            title={w.title}
            label={label}
            className="btn btn-primary sprint-start"
            bots={bots}
            disabled={starting}
            // No repo, or New task picks the repo and its agents: no agents in the menu.
            onPick={
              repoId && !chooseRepo ? (agent) => void start(agent) : undefined
            }
            onStart={repoId ? () => void start() : undefined}
          >
            {startButton}
          </ItemStart>
        )}
      </span>
    </div>
  );
}

/** The grid's optional columns. */
type Columns = { remaining: boolean; time: boolean };

function SprintGrid({
  rows,
  connectionId,
  provider,
  collapsed,
  onToggle,
  label,
  allRows,
  local,
  issues = false,
}: {
  /** A GitHub project's open-issue list: no Remaining work and no time. */
  issues?: boolean;
  allRows: SprintRow[];
  local: Record<string, LocalItemTime>;
  rows: SprintRow[];
  connectionId: string;
  provider: TrackerProvider;
  collapsed: Set<string>;
  onToggle: (id: string) => void;
  label: string;
}) {
  const tasks = useStore((s) => s.tasks);
  const repos = useStore((s) => s.repos);
  const connections = useStore((s) => s.connections);
  const linked = reposForConnection(repos, connectionId);
  const repoId = startRepoFor(repos, connections, connectionId)?.id ?? null;
  const github = provider === "github";
  // GitHub has no estimates: Remaining work only shows when an item has one.
  const columns: Columns = {
    remaining:
      !issues &&
      (!github || allRows.some((r) => r.item.remainingWork !== null)),
    time: !issues,
  };
  // A GitHub issue starts in its own repository; until the names are read (or when that failed), nowhere.
  const githubRepos = useGithubRepos(connectionId, github);
  const reading = github && githubRepos === null;
  const issueRepo = (project: string | null) =>
    !github ? repoId : githubRepos ? repoOfIssue(githubRepos, project) : null;
  // Totals cover the whole sprint, so a filter never changes a parent's roll-up.
  const times = useMemo(
    () => sprintTime(allRows, local, provider),
    [allRows, local, provider],
  );
  const shown = visibleRows(rows, collapsed, provider).map((r) => ({
    row: r,
    key: rowKey(provider, r),
    task: taskFor(r.item, connectionId, provider, tasks, repos),
  }));
  const choice = useStartChoice()?.choice ?? null;
  const bots = useStartableBots(connectionId);
  const botWork = useStore((s) => s.botWork);
  const onItems = useStore((s) => s.onItems);
  // Words of a bot need more room than a Start button.
  const saysMore =
    onItems.some((i) => i.project === connectionId) ||
    shown.some(({ task }) => task && botWork[task.id]);
  // One ledger read for every shown task, not one per row.
  const costs = useTaskCosts(
    shown.flatMap(({ task }) => (task ? [task.id] : [])),
  );
  return (
    <>
      <StartsOn choice={choice} />
      <div
        role="table"
        aria-label={label}
        className={[
          "grid sprint-grid",
          !columns.remaining && "no-remaining",
          !columns.time && "no-time",
          saysMore && "has-bots",
          !saysMore && choice?.moved && linked.length === 1 && "says-agent",
        ]
          .filter(Boolean)
          .join(" ")}
      >
        <div role="row" className="grid-head">
          <span role="columnheader" aria-label="Expand" />
          <span role="columnheader">Title</span>
          <span role="columnheader">State</span>
          <span role="columnheader" className="sprint-assigned">
            Assigned to
          </span>
          {columns.remaining && (
            <span role="columnheader" className="sprint-num">
              Remaining work
            </span>
          )}
          {columns.time && <span role="columnheader">Spent / est.</span>}
          <span
            role="columnheader"
            title="The item's task in Shellie: its status and the task's whole AI cost (also from before this sprint), or Start to make one"
          >
            Task
          </span>
        </div>
        <div role="rowgroup" className="grid-body">
          {shown.map(({ row: r, key, task }) => (
            <Row
              key={key}
              row={r}
              github={github}
              columns={columns}
              notAdded={
                github && !reading && issueRepo(r.item.project) === null
              }
              reading={reading}
              bots={bots}
              connectionId={connectionId}
              task={task}
              cost={task ? (costs[task.id] ?? 0) : 0}
              repoId={issueRepo(r.item.project)}
              chooseRepo={linked.length > 1}
              choice={choice}
              collapsed={collapsed.has(key)}
              onToggle={() => onToggle(key)}
              timeCell={times.get(key)}
              localTime={local[key]}
            />
          ))}
        </div>
      </div>
    </>
  );
}

/** A filter's boxes: the values alphabetically; checked ones stay listed when a refresh or another sprint has none. */
const boxes = (values: string[], picked: string[]) =>
  [...new Set([...values, ...picked])]
    .sort((a, b) => a.localeCompare(b))
    .map((value) => ({ value, label: value }));

/** A backlog grid, or a note when the filter hides every row. */
function Backlog({
  filter,
  onClear,
  ...grid
}: Parameters<typeof SprintGrid>[0] & {
  filter: SprintFilter;
  onClear(): void;
}) {
  const go = useStore((s) => s.go);
  const text = filter.query.trim();
  const everything = text !== "" && (
    <>
      {" "}
      <button
        type="button"
        className="link"
        onClick={() =>
          go({
            kind: "new-task",
            connectionId: grid.connectionId,
            search: text,
          })
        }
      >
        Search everything open
      </button>
    </>
  );
  return grid.rows.length === 0 ? (
    <div className="empty">
      {filter.states.length || filter.assignees.length ? (
        <>
          No work items match the filters.{" "}
          <button type="button" className="link" onClick={onClear}>
            Clear filters
          </button>
        </>
      ) : (
        `No work items match "${text}".`
      )}
      {everything}
    </div>
  ) : (
    <SprintGrid {...grid} />
  );
}

/** The dropdown value of a sprint: two teams can share one iteration, so the team is part of it. */
const iterationKey = (i: SprintIteration) =>
  i.team ? `${i.team.id}|${i.id}` : i.id;

/** The sprints per team name, teams alphabetically, each in the list's order; one unnamed group without teams. */
function byTeam(
  iterations: SprintIteration[],
): [string | null, SprintIteration[]][] {
  const groups = new Map<string | null, SprintIteration[]>();
  for (const i of iterations) {
    const team = i.team?.name ?? null;
    groups.set(team, [...(groups.get(team) ?? []), i]);
  }
  return [...groups].sort(([a], [b]) => (a ?? "").localeCompare(b ?? ""));
}

const iterationOption = (i: SprintIteration) => {
  const name = i.team ? `${i.team.name}: ${i.name}` : i.name;
  return (
    <option key={iterationKey(i)} value={iterationKey(i)}>
      {i.timeframe === "current" ? `${name} (current)` : name}
    </option>
  );
};

function SprintPage({ connection }: { connection: Connection }) {
  // A GitHub project whose board has no iteration field has no sprints: its open issues.
  const issues = !hasSprints(connection);
  const setSprint = useStore((s) => s.setSprint);
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [busy, setBusy] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  /** Remembered per connection, like the picked sprint. */
  const [filter, setFilter] = useState(() => readSprintFilter(connection.id));
  useEffect(
    () => writeSprintFilter(connection.id, filter),
    [connection.id, filter],
  );
  /** The sprint picked in the dropdown, with its team's name when it has one; null follows the current sprint. Remembered per connection (#165). */
  const [selected, setSelected] = useState<SprintChoice | null>(() =>
    readSprintChoice(connection.id),
  );
  const [iterations, setIterations] = useState<SprintIteration[]>([]);
  const lastLoad = useRef(0);
  const seq = useRef(0);
  const [local, setLocal] = useState(NO_TIME);
  const lastTime = useRef(0);
  const timeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadTime = useCallback(async () => {
    lastTime.current = Date.now();
    try {
      setLocal(await api().invoke("time:sprint", connection.id));
    } catch {
      // The column falls back to Azure DevOps figures.
    }
  }, [connection.id]);

  useEffect(() => {
    // The open-issue list shows no time column.
    if (issues) return;
    const off = api().on("time:changed", () => {
      if (timeTimer.current) return;
      const wait = Math.max(
        0,
        TIME_REFRESH_MS - (Date.now() - lastTime.current),
      );
      timeTimer.current = setTimeout(() => {
        timeTimer.current = null;
        void loadTime();
      }, wait);
    });
    return () => {
      off();
      if (timeTimer.current) clearTimeout(timeTimer.current);
      timeTimer.current = null;
    };
  }, [loadTime, issues]);

  const refresh = useCallback(async () => {
    const mine = ++seq.current;
    lastLoad.current = Date.now();
    setBusy(true);
    try {
      if (issues) {
        const open = await api().invoke("workItems:search", connection.id, {
          scope: "open",
          text: "",
          screen: "issues",
        });
        if (mine !== seq.current) return;
        setLoad({
          status: "ok",
          iteration: null,
          rows: asRows(open),
          mine: [],
        });
        return;
      }
      const [sprint] = await Promise.all([
        api().invoke(
          "workItems:sprint",
          connection.id,
          selected?.id,
          selected?.team,
        ),
        loadTime(),
      ]);
      // The picked sprint is gone: go back to the current one.
      if (selected && !sprint.iteration) {
        if (mine === seq.current) {
          writeSprintChoice(connection.id, null);
          setSelected(null);
        }
        return;
      }
      const assigned = sprint.iteration
        ? []
        : asRows(
            await api().invoke("workItems:search", connection.id, {
              scope: "mine",
              text: "",
              screen: "sprint",
            }),
          );
      if (mine !== seq.current) return;
      setLoad({
        status: "ok",
        iteration: sprint.iteration,
        rows: sprint.rows,
        mine: assigned,
      });
      if (!selected) setSprint(connection.id, sprint);
    } catch (e) {
      if (mine !== seq.current) return;
      setLoad({
        status: "error",
        message: errorMessage(e),
      });
    } finally {
      if (mine === seq.current) setBusy(false);
    }
  }, [connection.id, selected, setSprint, loadTime, issues]);

  useEffect(() => {
    if (issues) return;
    let live = true;
    api()
      .invoke("workItems:iterations", connection.id)
      .then((list) => {
        if (live) setIterations(list);
      })
      .catch(() => {
        // Without the list there is no dropdown; the current sprint still shows.
      });
    return () => {
      live = false;
    };
  }, [connection.id, issues]);

  useEffect(() => {
    void refresh();
    const onFocus = () => {
      if (Date.now() - lastLoad.current >= FOCUS_REFRESH_MS) void refresh();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      seq.current++;
    };
  }, [refresh]);

  const rows = load.status === "ok" ? load.rows : [];
  const filtering = isFiltering(filter);
  const narrow = (part: Partial<SprintFilter>) =>
    setFilter((f) => ({ ...f, ...part }));
  const clearFilter = () => setFilter(NO_SPRINT_FILTER);
  const parents = rows
    .filter((r) => r.hasChildren)
    .map((r) => rowKey(connection.provider, r));
  const allCollapsed =
    parents.length > 0 && parents.every((id) => collapsed.has(id));
  const toggle = (id: string) => {
    const next = new Set(collapsed);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setCollapsed(next);
  };
  const iteration = load.status === "ok" ? load.iteration : null;
  const dates =
    iteration && sprintDates(iteration.startDate, iteration.finishDate);
  const picked = selected
    ? iterations.find(
        (i) => i.id === selected.id && i.team?.name === selected.team,
      )
    : // The default team's sprint is not known here: with several teams on
      // that iteration, none is highlighted so each stays choosable.
      (() => {
        const same = iterations.filter((i) => i.id === iteration?.id);
        return same.length === 1 ? same[0] : undefined;
      })();
  const pickedKey = picked ? iterationKey(picked) : "";
  /** Between sprints the page lists my own work, so there is no one else to filter on. */
  const onlyMine = load.status === "ok" && !issues && !iteration;
  const listed = load.status === "ok" && onlyMine ? load.mine : rows;

  return (
    <div className="page page-sprint">
      <PageHeader
        title={
          issues
            ? "Issues"
            : (iteration?.name ??
              (load.status === "ok" ? "No current sprint" : "Sprint"))
        }
        after={dates && <span className="muted">{dates}</span>}
        inline
        commands={
          <>
            {iterations.length > 1 && (
              <select
                className="field"
                aria-label="Sprint"
                value={pickedKey}
                onChange={(e) => {
                  const i = iterations.find(
                    (i) => iterationKey(i) === e.target.value,
                  );
                  const choice = i
                    ? { id: i.id, ...(i.team && { team: i.team.name }) }
                    : null;
                  writeSprintChoice(connection.id, choice);
                  setSelected(choice);
                }}
              >
                {!pickedKey && (
                  <option value="">
                    {iteration ? iteration.name : "No current sprint"}
                  </option>
                )}
                {byTeam(iterations).map(([team, list]) =>
                  team ? (
                    <optgroup key={team} label={team}>
                      {list.map(iterationOption)}
                    </optgroup>
                  ) : (
                    list.map(iterationOption)
                  ),
                )}
              </select>
            )}
            {(listed.length > 0 || filter.states.length > 0) && (
              <CheckMenu
                label="Filter by state"
                text="State"
                options={boxes(
                  listed.map((r) => r.item.state),
                  filter.states,
                )}
                picked={filter.states}
                onChange={(states) => narrow({ states })}
              />
            )}
            {((listed.length > 0 && !onlyMine) ||
              filter.assignees.length > 0) && (
              <CheckMenu
                label="Filter by assignee"
                text="Assigned to"
                options={[
                  { value: UNASSIGNED, label: "Unassigned" },
                  ...boxes(
                    listed.flatMap((r) => r.item.assignedTo || []),
                    filter.assignees.filter((a) => a !== UNASSIGNED),
                  ),
                ]}
                picked={filter.assignees}
                onChange={(assignees) => narrow({ assignees })}
              />
            )}
            <label className="sprint-search">
              <Search16Regular aria-hidden="true" />
              <input
                type="search"
                className="field"
                placeholder="Filter by ID or text"
                aria-label="Filter work items by ID or text"
                value={filter.query}
                onChange={(e) => narrow({ query: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Escape") narrow({ query: "" });
                }}
              />
            </label>
            <button
              type="button"
              className="btn btn-subtle"
              disabled={busy}
              onClick={() => void refresh()}
            >
              <ArrowClockwise16Regular aria-hidden="true" />
              Refresh
            </button>
            {parents.length > 0 && !filtering && (
              <button
                type="button"
                className="btn btn-subtle"
                onClick={() =>
                  setCollapsed(allCollapsed ? new Set() : new Set(parents))
                }
              >
                {allCollapsed ? (
                  <ArrowExpandAll16Regular aria-hidden="true" />
                ) : (
                  <ArrowCollapseAll16Regular aria-hidden="true" />
                )}
                {allCollapsed ? "Expand all" : "Collapse all"}
              </button>
            )}
          </>
        }
      />
      <div className="sprint-body" aria-busy={busy}>
        {load.status === "loading" && (
          <Loading
            text={issues ? "Reading the issues…" : "Reading the sprint…"}
          />
        )}
        {load.status === "error" && (
          <Failed
            what={
              issues
                ? "The issues could not be read."
                : "The sprint could not be read."
            }
            note={load.message}
            onRetry={() => void refresh()}
            busy={busy}
          />
        )}
        {load.status === "ok" && load.iteration && (
          <>
            {rows.length === 0 ? (
              <div className="empty">No work items in this sprint.</div>
            ) : (
              <Backlog
                filter={filter}
                onClear={clearFilter}
                label={`${load.iteration.name} backlog`}
                rows={filterRows(rows, filter, connection.provider)}
                allRows={rows}
                local={local}
                connectionId={connection.id}
                provider={connection.provider}
                collapsed={filtering ? NONE_COLLAPSED : collapsed}
                onToggle={toggle}
              />
            )}
          </>
        )}
        {load.status === "ok" && issues && (
          <>
            <NoBoard
              connectionId={connection.id}
              className="sprint-note muted"
            />
            {rows.length === 0 ? (
              <div className="empty">No open issues.</div>
            ) : (
              <Backlog
                filter={filter}
                onClear={clearFilter}
                label="Open issues"
                rows={filterRows(rows, filter, connection.provider)}
                allRows={rows}
                local={local}
                connectionId={connection.id}
                provider={connection.provider}
                collapsed={collapsed}
                onToggle={toggle}
                issues
              />
            )}
          </>
        )}
        {load.status === "ok" && !issues && !load.iteration && (
          <>
            <div className="sprint-note">
              <p>This project has no current sprint.</p>
              <h2>Assigned to me</h2>
            </div>
            {load.mine.length === 0 ? (
              <div className="empty">
                No open work items are assigned to you.
              </div>
            ) : (
              <Backlog
                filter={filter}
                onClear={clearFilter}
                label="Assigned to me"
                rows={filterRows(load.mine, filter, connection.provider)}
                allRows={load.mine}
                local={local}
                connectionId={connection.id}
                provider={connection.provider}
                collapsed={collapsed}
                onToggle={toggle}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** The home page: the current sprint of the active project, in ADO's backlog order. */
export function SprintScreen() {
  const connection = useStore(activeConnection);
  const go = useStore((s) => s.go);
  if (!connection)
    return (
      <div className="page page-sprint">
        <PageHeader title="Sprint" />
        <div className="empty sprint-empty">
          <p>Connect Azure DevOps in Settings to see the current sprint.</p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => go({ kind: "settings" })}
          >
            Open Settings
          </button>
        </div>
      </div>
    );
  return <SprintPage key={connection.id} connection={connection} />;
}
