/** Which agent a new task starts on, by what each monthly budget has left today. */

import { z } from 'zod';
import {
  AGENT_IDS,
  AGENT_PICK_ORDER,
  AGENTS,
  type AgentId,
  isAgentKind,
} from './agents';
import { BUDGETS, type Vendor, VENDORS } from './budget';
import type { BudgetToday } from './budgetToday';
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
});
export type AgentMoved = z.infer<typeof AgentMovedSchema>;

export type NoRoom = {
  /** The budget that has nothing left. */
  vendor: Vendor;
  /** An agent with room that was not used here lately: it is only taken when the person picks it. */
  unused: AgentId | null;
};

export type AgentChoice = {
  tabs: DefaultTerminals;
  /** Null when the task starts as the person chose in Settings. */
  moved: AgentMoved | null;
  /** The person's own agent has nothing left today, and none can take over. */
  noRoom: NoRoom | null;
};

const isUsed = (a: AgentRoom | undefined): boolean =>
  a?.budget?.state === 'used' || a?.budget?.state === 'over';

/**
 * The tabs a new task opens. `ticked`: those of Settings. Without an answer on the room, nothing changes. Who ticked
 * several agents wants them all: nothing changes while one of them has room, also when tasks are shared.
 */
export function agentsFor(
  room: RoomToday | null,
  ticked: DefaultTerminals,
): AgentChoice {
  const asChosen = { tabs: ticked, moved: null, noRoom: null };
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
  };
}

/** The agent a new task starts with, for "Start on …" and "New tasks go to …"; null without one that gets the task. */
export const startsOn = (tabs: DefaultTerminals): AgentId | null =>
  AGENT_PICK_ORDER.find((id) => tabs[id] && AGENTS[id].briefed) ?? null;

/** The agent that takes over once the share of the one tasks go to is used; null when none can. */
export function nextAgent(
  room: RoomToday,
  ticked: DefaultTerminals,
): AgentId | null {
  const now = startsOn(agentsFor(room, ticked).tabs);
  const vendor = room.agents.find((a) => a.id === now)?.vendor;
  if (!now || !vendor) return null;
  const later = agentsFor(
    {
      share: false,
      agents: room.agents.map((a) =>
        a.vendor === vendor && a.budget
          ? { ...a, budget: { ...a.budget, leftEur: 0, state: 'used' } }
          : a,
      ),
    },
    ticked,
  );
  const next = startsOn(later.tabs);
  return later.noRoom === null && next !== now ? next : null;
}

/** Why, before and at the start: "Claude has used today's share". */
export const whyMoved = (m: AgentMoved): string =>
  m.why === 'most'
    ? `${AGENTS[m.to].tab} has the most left today`
    : m.why === 'over'
      ? `${BUDGETS[m.vendor].name} has used this month’s budget`
      : `${BUDGETS[m.vendor].name} has used today’s share`;

/** The same on the task, for as long as it exists. */
export const wasMoved = (m: AgentMoved): string => {
  const on = `On ${AGENTS[m.to].tab}, because `;
  if (m.why === 'most') return `${on}it had the most left that day`;
  return m.why === 'over'
    ? `${on}${BUDGETS[m.vendor].name} had used its budget for the month`
    : `${on}${BUDGETS[m.vendor].name} had used its share for the day`;
};

/** Before a start with no agent to move to; at the start too, with `started`. The start always goes on. */
export function noRoomWords(n: NoRoom, started = false): string {
  const none = `${BUDGETS[n.vendor].name} has nothing left today`;
  const end = started ? 'The task started anyway.' : 'You can still start.';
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
