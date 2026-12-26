/** What each coding agent does for new tasks, as Settings › Coding agents shows and changes it. */

import { AGENT_IDS, AGENTS, type AgentId } from './agents';
import { agentsFor, type RoomToday } from './roomToday';
import {
  type AgentModels,
  MAX_TASK_STEPS,
  orderFor,
  type TaskStep,
  tickedAgents,
} from './taskOrder';
import { type DefaultTerminals, onlyAgent } from './terminals';

/** `first`: a new task starts on it; `next`: it takes over; `pick`: only when a person picks it at Start. */
export type AgentRole = 'first' | 'next' | 'pick';

/** The settings that say it. */
export type TaskChoice = {
  defaultTerminals: DefaultTerminals;
  taskOrder?: TaskStep[];
  /** The model of an agent outside the order, for when a person picks it. */
  agentModels?: AgentModels;
};

/** Only what says it, to save it over the rest of the settings. */
export const choicePatch = ({
  defaultTerminals,
  taskOrder,
  agentModels,
}: TaskChoice): TaskChoice => ({ defaultTerminals, taskOrder, agentModels });

/** The agent a new task opens; also one that does not read the work item. */
export const firstAgent = (ticked: DefaultTerminals): AgentId | null =>
  tickedAgents(ticked)[0] ?? AGENT_IDS.find((id) => ticked[id]) ?? null;

/**
 * The agents that get new tasks, in order: the person's own order, else the first and those Shellie would take after
 * it, the most left first. Empty while a task opens no agent that reads its work item.
 */
export function taskLine(room: RoomToday | null, c: TaskChoice): TaskStep[] {
  const own = orderFor(c.taskOrder, c.defaultTerminals);
  if (own) return own;
  const first = tickedAgents(c.defaultTerminals)[0];
  if (!first) return [];
  // One without an amount takes over only when the plan of the first is at its limit: then it is `moved.to`.
  const moved = agentsFor(room, c.defaultTerminals).moved?.to;
  const others = (room?.agents ?? [])
    .filter(
      (a) =>
        a.id !== first &&
        AGENTS[a.id].briefed &&
        ((a.used && a.budget) || a.id === moved),
    )
    .sort((a, b) => (b.budget?.leftEur ?? 0) - (a.budget?.leftEur ?? 0));
  return [first, ...others.map((a) => a.id)]
    .slice(0, MAX_TASK_STEPS)
    .map((agent) => ({ agent, model: c.agentModels?.[agent] ?? null }));
}

export function roleOf(
  line: TaskStep[],
  ticked: DefaultTerminals,
  id: AgentId,
): AgentRole {
  if (line.length === 0) return firstAgent(ticked) === id ? 'first' : 'pick';
  if (line[0]!.agent === id) return 'first';
  return line.some((s) => s.agent === id) ? 'next' : 'pick';
}

/** The model it opens with; null when it picks its own. */
export const modelOf = (
  line: TaskStep[],
  c: TaskChoice,
  id: AgentId,
): string | null => {
  // An order stays while an agent outside it (Copilot CLI) goes first: Start takes the models from it then too.
  const step = [...line, ...(c.taskOrder ?? [])].find((s) => s.agent === id);
  return (step ? step.model : c.agentModels?.[id]) ?? null;
};

const withOwn = (
  models: AgentModels | undefined,
  id: AgentId,
  model: string | null,
): AgentModels | undefined => {
  const { [id]: _was, ...rest } = models ?? {};
  const next = model ? { ...rest, [id]: model } : rest;
  return Object.keys(next).length > 0 ? next : undefined;
};

/** The settings once this agent has this role. `line` is what the person sees, so it becomes their own order. */
export function withRole(
  line: TaskStep[],
  c: TaskChoice,
  id: AgentId,
  role: AgentRole,
): TaskChoice {
  if (roleOf(line, c.defaultTerminals, id) === role) return c;
  const { shell } = c.defaultTerminals;
  if (!AGENTS[id].briefed)
    return role === 'first'
      ? { ...c, defaultTerminals: onlyAgent(id, shell) }
      : role === 'pick'
        ? {
            ...c,
            defaultTerminals: onlyAgent(c.taskOrder?.[0]?.agent, shell),
          }
        : c;
  const base = line.length > 0 ? line : (c.taskOrder ?? []);
  const mine = base.filter((s) => s.agent === id);
  const others = base.filter((s) => s.agent !== id);
  const steps =
    mine.length > 0
      ? mine
      : [{ agent: id, model: c.agentModels?.[id] ?? null }];
  if (role === 'pick')
    return {
      defaultTerminals: c.defaultTerminals[id]
        ? onlyAgent(others[0]?.agent, shell)
        : c.defaultTerminals,
      taskOrder: others.length > 0 ? others : undefined,
      agentModels: withOwn(c.agentModels, id, mine[0]?.model ?? null),
    };
  // Nobody comes before it.
  if (role === 'next' && others.length === 0) return c;
  const next = (
    role === 'first' ? [...steps, ...others] : [...others, ...steps]
  ).slice(0, MAX_TASK_STEPS);
  return {
    defaultTerminals: onlyAgent(next[0]!.agent, shell),
    // The only agent with nothing said of it: Shellie goes on choosing who takes over.
    taskOrder:
      !c.taskOrder && next.length === 1 && !next[0]!.model ? undefined : next,
    agentModels: withOwn(c.agentModels, id, null),
  };
}

/** The settings once this agent opens with this model; null leaves it to the agent. */
export function withModel(
  line: TaskStep[],
  c: TaskChoice,
  id: AgentId,
  model: string | null,
): TaskChoice {
  const base = line.length > 0 ? line : (c.taskOrder ?? []);
  const at = base.findIndex((s) => s.agent === id);
  if (at < 0) return { ...c, agentModels: withOwn(c.agentModels, id, model) };
  return {
    ...c,
    agentModels: withOwn(c.agentModels, id, null),
    taskOrder: base.map((s, i) => (i === at ? { agent: id, model } : s)),
  };
}

/** The models a task's tabs open with: those of the order, and of the agents outside it. */
export function openModels(
  models: AgentModels,
  order: TaskStep[] | undefined,
  own: AgentModels | undefined,
): AgentModels {
  const outside = Object.entries(own ?? {}).filter(
    ([id]) => !order?.some((s) => s.agent === id),
  );
  return { ...Object.fromEntries(outside), ...models };
}

/** A new task opens one agent: of several ticked, the one that gets the task stays. Null when nothing changes. */
export function oneAgent(
  c: Pick<TaskChoice, 'defaultTerminals' | 'taskOrder'>,
): DefaultTerminals | null {
  const ticked = c.defaultTerminals;
  if (AGENT_IDS.filter((id) => ticked[id]).length < 2) return null;
  const own = c.taskOrder?.[0]?.agent;
  return onlyAgent(
    own && ticked[own] ? own : (firstAgent(ticked) ?? undefined),
    ticked.shell,
  );
}
