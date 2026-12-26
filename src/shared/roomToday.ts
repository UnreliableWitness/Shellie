/** Which agent a new task starts on, by what each monthly budget has left today. */

import { z } from 'zod';
import {
  AGENT_IDS,
  AGENT_PICK_ORDER,
  AGENTS,
  type AgentId,
  isAgentKind,
} from './agents';
import { BUDGETS, type Vendor, vendorOf, VENDORS } from './budget';
import type { BudgetToday } from './budgetToday';
import {
  type AgentModels,
  modelsOf,
  orderFor,
  stepLabel,
  type TaskStep,
  tickedAgents,
} from './taskOrder';
import type { DefaultTerminals } from './terminals';

/** An agent on this computer. */
export type AgentRoom = {
  id: AgentId;
  /** The budget its work is paid from; null when that is not known, or more than one. */
  vendor: Vendor | null;
  /** That budget today; null without an amount. */
  budget: BudgetToday | null;
  /** It was used here lately, so it is signed in as far as Shellie can tell. */
  used: boolean;
};

export type RoomToday = {
  agents: AgentRoom[];
  /** "Share tasks between agents": each new task goes to the agent with the most left. */
  share: boolean;
  /** The person's own order of agents and models; absent: Shellie takes the agent with the most left. */
  order?: TaskStep[];
  /** Every budget with an amount: OpenCode's models are paid from different ones. */
  budgets?: BudgetToday[];
};

/**
 * Why a task is on another agent than the person's own. `used`: that one's share of the day was used; `over`: its
 * month; `most`: tasks are shared, and this one had the most left.
 */
export const AgentMovedSchema = z.object({
  from: z.enum(AGENT_IDS),
  to: z.enum(AGENT_IDS),
  /** The budget of `from`. */
  vendor: z.enum(VENDORS as [Vendor, ...Vendor[]]),
  why: z.enum(['used', 'over', 'most']),
  /** The model it went to, when the person's order names one. */
  model: z.string().optional(),
});
export type AgentMoved = z.infer<typeof AgentMovedSchema>;

export type NoRoom = {
  /** The budget that has nothing left. */
  vendor: Vendor;
  /** An agent with room that was not used here lately: it is only taken when the person picks it. */
  unused: AgentId | null;
  /** None in the person's own order has room. */
  ordered?: true;
};

export type AgentChoice = {
  tabs: DefaultTerminals;
  /** Null when the task starts as the person chose in Settings. */
  moved: AgentMoved | null;
  /** The person's own agent has nothing left today, and none can take over. */
  noRoom: NoRoom | null;
  /** The model each agent's tab opens with, by the person's order. */
  models: AgentModels;
};

const isUsed = (a: Pick<AgentRoom, 'budget'> | undefined): boolean =>
  a?.budget?.state === 'used' || a?.budget?.state === 'over';
const hasRoom = (b: BudgetToday | null): b is BudgetToday =>
  b?.state === 'room' || b?.state === 'low';

/** What an agent with this model is paid from. Only OpenCode's model says it; the others go by what they used. */
export function paidFrom(
  room: RoomToday,
  { agent, model }: TaskStep,
): { found: boolean; vendor: Vendor | null; budget: BudgetToday | null } {
  const a = room.agents.find((x) => x.id === agent);
  if (agent !== 'opencode' || !model)
    return {
      found: !!a,
      vendor: a?.vendor ?? null,
      budget: a?.budget ?? null,
    };
  const vendor = vendorOf({ tool: 'opencode', provider: model.split('/')[0]! });
  return {
    found: !!a,
    vendor,
    budget: room.budgets?.find((b) => b.vendor === vendor) ?? null,
  };
}

/** The tabs with this agent as the one that gets the task. */
const withAgent = (
  ticked: DefaultTerminals,
  agent: AgentId,
): DefaultTerminals => ({
  ...ticked,
  ...Object.fromEntries(tickedAgents(ticked).map((id) => [id, false])),
  [agent]: true,
});

/**
 * By the person's own order: the first with room, or when tasks are shared the one of them with the most left. An
 * agent whose budget has no amount always has room, so as the first it is never left; as another one it is taken
 * after those with an amount when tasks are shared.
 */
function byOrder(
  room: RoomToday,
  ticked: DefaultTerminals,
  order: TaskStep[],
): AgentChoice {
  const steps = order
    .map((step) => ({ step, ...paidFrom(room, step) }))
    .filter((s) => s.found && AGENTS[s.step.agent].briefed);
  const own = steps[0];
  const models = modelsOf(order);
  if (!own) return { tabs: ticked, moved: null, noRoom: null, models };
  const mine: AgentChoice = {
    tabs: ticked[own.step.agent] ? ticked : withAgent(ticked, own.step.agent),
    moved: null,
    noRoom: null,
    models: modelsOf(steps.map((s) => s.step)),
  };
  const { vendor, budget } = own;
  if (vendor === null || !budget || budget.state === 'reading') return mine;
  const open = tickedAgents(ticked).filter((id) =>
    room.agents.some((a) => a.id === id),
  );
  // Who ticked several agents wants them all while one of them has room.
  if (
    open.length > 1 &&
    open.some(
      (id) =>
        !isUsed(
          steps.find((s) => s.step.agent === id) ??
            room.agents.find((a) => a.id === id),
        ),
    )
  )
    return mine;
  const free = steps.filter((s) => s.budget === null || hasRoom(s.budget));
  const best = room.share
    ? (free
        .filter((s) => s.budget)
        .sort((a, b) => b.budget!.leftEur - a.budget!.leftEur)[0] ?? free[0])
    : free[0];
  if (!best)
    return { ...mine, noRoom: { vendor, unused: null, ordered: true } };
  if (best === own) return mine;
  const { agent, model } = best.step;
  const { [agent]: _first, ...others } = mine.models;
  return {
    tabs: withAgent(ticked, agent),
    moved: {
      from: own.step.agent,
      to: agent,
      vendor,
      why: !isUsed(own) ? 'most' : budget.state === 'over' ? 'over' : 'used',
      ...(model ? { model } : {}),
    },
    noRoom: null,
    models: model ? { ...others, [agent]: model } : others,
  };
}

/**
 * The tabs a new task opens. `ticked`: those of Settings. Without an answer on the room, nothing changes. Who ticked
 * several agents wants them all: nothing changes while one of them has room, also when tasks are shared.
 */
export function agentsFor(
  room: RoomToday | null,
  ticked: DefaultTerminals,
  /** The person's order as the settings have it, for when the room could not be read. */
  fallback?: TaskStep[],
): AgentChoice {
  const order = orderFor(room ? room.order : fallback, ticked);
  if (order && room) return byOrder(room, ticked, order);
  const asChosen = {
    tabs: ticked,
    moved: null,
    noRoom: null,
    models: order ? modelsOf(order) : {},
  };
  const of = (id: AgentId) => room?.agents.find((a) => a.id === id);
  const mine = AGENT_PICK_ORDER.filter(
    (id) => ticked[id] && AGENTS[id].briefed && of(id),
  );
  const own = mine[0];
  const from = own && of(own);
  if (!room || !own || !from?.budget || from.vendor === null) return asChosen;
  const ownUsed = isUsed(from);
  if (mine.length > 1 && mine.some((id) => !isUsed(of(id)))) return asChosen;
  if (!ownUsed && !room.share) return asChosen;

  const withRoom = AGENT_PICK_ORDER.flatMap((id) => {
    const a = of(id);
    const has = a?.budget?.state === 'room' || a?.budget?.state === 'low';
    return a?.budget && has && AGENTS[id].briefed
      ? [{ id, left: a.budget.leftEur, used: a.used || id === own }]
      : [];
  })
    // The person's own agent first when two have the same left.
    .sort(
      (a, b) => b.left - a.left || Number(b.id === own) - Number(a.id === own),
    );
  const best = withRoom.find((a) => a.used);
  if (!best)
    return ownUsed
      ? {
          ...asChosen,
          noRoom: { vendor: from.vendor, unused: withRoom[0]?.id ?? null },
        }
      : asChosen;
  // Also while its usage is still being read: nothing moves on a guess.
  if (best.id === own || from.budget.state === 'reading') return asChosen;
  return {
    tabs: {
      ...ticked,
      ...Object.fromEntries(mine.map((id) => [id, false])),
      [best.id]: true,
    },
    moved: {
      from: own,
      to: best.id,
      vendor: from.vendor,
      why: !ownUsed ? 'most' : from.budget.state === 'over' ? 'over' : 'used',
    },
    noRoom: null,
    models: {},
  };
}

/** The agent and model a new task starts with; null without an agent that gets the task. */
export function startsOn(
  c: Pick<AgentChoice, 'tabs' | 'moved' | 'models'>,
  order?: TaskStep[],
): TaskStep | null {
  const open = tickedAgents(c.tabs);
  const first = orderFor(order, c.tabs)?.[0]?.agent;
  const agent =
    c.moved?.to ?? (first && open.includes(first) ? first : open[0]);
  return agent ? { agent, model: c.models[agent] ?? null } : null;
}

/** The room as it would be with these monthly budgets used up. */
export function withUsedUp(room: RoomToday, used: ReadonlySet<Vendor>) {
  const spent = <T extends BudgetToday | null>(b: T): T =>
    b && used.has(b.vendor) ? { ...b, leftEur: 0, state: 'over' } : b;
  return {
    ...room,
    budgets: room.budgets?.map(spent),
    agents: room.agents.map((a) => ({ ...a, budget: spent(a.budget) })),
  } satisfies RoomToday;
}

/** The agent and model that take over once the share of the one tasks go to is used; null when none can. */
export function nextStep(
  room: RoomToday,
  ticked: DefaultTerminals,
): TaskStep | null {
  const now = startsOn(agentsFor(room, ticked), room.order);
  const vendor = now && paidFrom(room, now).vendor;
  if (!vendor) return null;
  const later = agentsFor(
    { ...withUsedUp(room, new Set([vendor])), share: false },
    ticked,
  );
  const next = startsOn(later, room.order);
  return later.noRoom === null &&
    (next?.agent !== now.agent || next.model !== now.model)
    ? next
    : null;
}

/** Where it went, with the model the person's order names. */
export const movedTarget = (m: AgentMoved): string =>
  stepLabel({ agent: m.to, model: m.model });

/** Why, before and at the start: "Claude has used today's share". */
export const whyMoved = (m: AgentMoved): string =>
  m.why === 'most'
    ? `${movedTarget(m)} has the most left today`
    : m.why === 'over'
      ? `${BUDGETS[m.vendor].name} has used this month’s budget`
      : `${BUDGETS[m.vendor].name} has used today’s share`;

/** The same on the task, for as long as it exists. */
export const wasMoved = (m: AgentMoved): string => {
  const on = `On ${movedTarget(m)}, because `;
  if (m.why === 'most') return `${on}it had the most left that day`;
  return m.why === 'over'
    ? `${on}${BUDGETS[m.vendor].name} had used its budget for the month`
    : `${on}${BUDGETS[m.vendor].name} had used its share for the day`;
};

/** Before a start with no agent to move to; at the start too, with `started`. The start always goes on. */
export function noRoomWords(n: NoRoom, started = false): string {
  const none = `${BUDGETS[n.vendor].name} has nothing left today`;
  const end = started ? 'The task started anyway.' : 'You can still start.';
  if (n.ordered)
    return `${none}, and no other agent you chose for tasks has room. ${end}`;
  if (n.unused === null)
    return `${none}, and no other agent with a budget has room. ${end}`;
  const { tab } = AGENTS[n.unused];
  return `${none}. ${tab} has room, but was not used here lately: choose it yourself once, and tasks can go to it. ${end}`;
}

/** What an agent has left, for the start menu; null when there is nothing to say. */
export function roomWords(
  a: AgentRoom,
  eur: (n: number) => string,
): string | null {
  const paid =
    a.id === 'opencode' && a.vendor && a.budget
      ? `paid from ${BUDGETS[a.vendor].name}, `
      : '';
  const left = !a.budget
    ? null
    : a.budget.state === 'reading'
      ? 'reading the usage'
      : a.budget.state === 'over'
        ? 'this month’s budget is used'
        : a.budget.state === 'used'
          ? 'today’s share is used'
          : `${eur(a.budget.leftEur)} left today`;
  const parts = [
    ...(left ? [paid + left] : []),
    ...(AGENTS[a.id].briefed ? [] : ['does not get the task']),
  ];
  if (parts.length === 0) return null;
  const words = parts.join(', ');
  return words[0]!.toUpperCase() + words.slice(1);
}

/** The reason still holds: the task opens the agent it was moved to. */
export const movedTo = (
  m: AgentMoved | undefined,
  kind: string,
): AgentMoved | null => (m && isAgentKind(kind) && m.to === kind ? m : null);
