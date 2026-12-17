import { type AgentId, apmTargetsOfList } from './agents';
import { EDITOR_LABELS, type EditorPrefs } from './editors';
import type { TrackerProvider } from './trackers';
import { planStartUpdate } from './workItemStart';
import type {
  SetupSummary,
  ShellieConfig,
  StartSettings,
  WorkItemRef,
  WorkItemTypeMeta,
} from './types';

/** The tabs a task opens, in the order setup opens them. */
export function setupTabLabels(
  flags: {
    startClaude: boolean;
    openShell: boolean;
    openCopilot?: boolean;
    openOpencode?: boolean;
  },
  shellLabel: string,
): string[] {
  return [
    ...(flags.startClaude ? ['Claude Code'] : []),
    ...(flags.openCopilot ? ['Copilot CLI'] : []),
    ...(flags.openOpencode ? ['OpenCode'] : []),
    ...(flags.openShell ? [shellLabel] : []),
  ];
}

/** The harnesses of the tabs a task opens, as apm targets, in the order setup opens them. */
export function setupAgents(flags: {
  startClaude: boolean;
  openShell: boolean;
  openCopilot?: boolean;
  openOpencode?: boolean;
}): AgentId[] {
  return [
    ...(flags.startClaude ? ['claude' as const] : []),
    ...(flags.openCopilot ? ['copilot' as const] : []),
    ...(flags.openOpencode ? ['opencode' as const] : []),
  ];
}

/**
 * The state Start moves a work item of this type to, by Start's own rule (`planStart` in main): with the type's
 * states known (exact name), the override when it is one of its In Progress states, else its first In Progress
 * state; with them unknown, the override as given, else "In Progress".
 */
export function inProgressState(
  type: string,
  start: StartSettings,
  types: WorkItemTypeMeta[] | null,
): string {
  const override = start.stateOverrides[type];
  const states = types?.find((t) => t.name === type)?.states;
  if (!states) return override || 'In Progress';
  const inProgress = states.filter((s) => s.category === 'doing');
  return (
    (override && inProgress.find((s) => s.name === override)?.name) ||
    inProgress[0]?.name ||
    'In Progress'
  );
}

function startSourceText(
  source: 'repo' | 'project' | 'default',
  project: string | null,
): string {
  if (source === 'repo') return 'set on this repo';
  if (source === 'project')
    return project ? `from project ${project}` : 'from project';
  return 'default';
}

/** "This task will…": what a task is given, from the effective config, the New task choices and the repo's settings. */
export function buildSetupSummary(args: {
  repoId: string;
  branch: string;
  base: string;
  config: Pick<ShellieConfig, 'copy' | 'apm' | 'run'>;
  copy: boolean;
  commands: string[];
  tabs: string[];
  /** The harnesses of those tabs (`setupAgents`): a chosen apm list shows only these, as setup installs. */
  agents: string[];
  workItem: WorkItemRef | null;
  /** The item's state and assignee now, when known: the summary then names only what Start will really change. */
  current?: { state: string; assignedTo: string | null } | null;
  /** Default Azure DevOps. */
  provider?: TrackerProvider;
  start: StartSettings;
  /** Where `start` came from (`startSettingsSource`), and the repo's project name for "from project <name>". */
  startSource: 'repo' | 'project' | 'default';
  project: string | null;
  types: WorkItemTypeMeta[] | null;
  editor: EditorPrefs;
  /** The name of the project's brain whose context task.md gets; null when none (or not known yet). */
  brain: string | null;
}): SetupSummary {
  const { workItem, start } = args;
  const states = workItem
    ? args.types?.find((t) => t.name === workItem.type)?.states
    : undefined;
  // With the item and its states known, Start's own rules say what it will change.
  const plan =
    workItem && args.current && states
      ? planStartUpdate(
          {
            type: workItem.type,
            state: args.current.state,
            assignedTo: args.current.assignedTo,
          },
          states,
          start,
          'me',
          args.provider ?? 'azure-devops',
        )
      : null;
  const editorId =
    args.editor.repos[args.repoId]?.editor ?? args.editor.default ?? null;
  return {
    branch: args.branch,
    base: args.base,
    copy: args.copy ? [...args.config.copy] : [],
    commands: [...args.commands],
    apm:
      args.config.apm === undefined
        ? null
        : args.config.apm && apmTargetsOfList(args.config.apm, args.agents),
    tabs: args.tabs,
    run: Object.values(args.config.run),
    workItem: workItem
      ? {
          move: plan
            ? plan.state
            : start.moveToInProgress
              ? inProgressState(workItem.type, start, args.types)
              : null,
          assign: plan ? Boolean(plan.assignTo) : start.assignToMe,
          source: startSourceText(args.startSource, args.project),
        }
      : null,
    editor: editorId ? EDITOR_LABELS[editorId] : null,
    brain: args.brain,
  };
}
