import { AGENTS } from '../../../shared/agents';
import type { Vendor } from '../../../shared/budget';
import type { BudgetToday } from '../../../shared/budgetToday';
import {
  agentsFor,
  nextStep,
  paidFrom,
  type RoomToday,
  startsOn,
} from '../../../shared/roomToday';
import {
  MAX_TASK_STEPS,
  orderFor,
  stepLabel,
  type TaskStep,
  tickedAgents,
} from '../../../shared/taskOrder';
import { atLimitWords } from '../../../shared/planLimit';
import type { DefaultTerminals } from '../../../shared/terminals';
import { eur } from '../../format';

/** What a card says of itself, under its bar. */
export type CardState = { text: string; tone: 'now' | 'warn' | 'muted' };

export type TaskCard = {
  step: TaskStep;
  vendor: Vendor | null;
  budget: BudgetToday | null;
  state: CardState;
};

export type TaskRow = {
  cards: TaskCard[];
  /** The card a new task starts on; -1 when it opens no agent. */
  active: number;
  /** The person's own order; else Shellie picks who comes after the first. */
  own: boolean;
  /** None has room: a task still starts, with a warning. */
  noRoom: boolean;
};

const same = (a: TaskStep, b: TaskStep) =>
  a.agent === b.agent && a.model === b.model;

/** The agents Shellie would take after the person's own, while there is no order. */
function picked(room: RoomToday, ticked: DefaultTerminals): TaskStep[] {
  const own = tickedAgents(ticked)[0];
  const { moved } = agentsFor(room, ticked);
  if (room.share)
    return room.agents
      .filter(
        (a) =>
          a.id !== own &&
          AGENTS[a.id].briefed &&
          // Without an amount one takes over only for a plan at its limit.
          ((a.used && a.budget) || a.id === moved?.to),
      )
      .map((a) => ({ agent: a.id, model: null }));
  const next = moved
    ? { agent: moved.to, model: null }
    : nextStep(room, ticked);
  return next ? [next] : [];
}

/** The row of tasks, by the same rule a start goes by (`agentsFor`). */
export function taskRow(
  room: RoomToday,
  ticked: DefaultTerminals,
  /** The room as it is, when `room` is a try: who Shellie would take then stays in the row. */
  real: RoomToday = room,
): TaskRow {
  const order = orderFor(room.order, ticked);
  const first = tickedAgents(ticked)[0];
  const steps =
    order ??
    (first
      ? [
          { agent: first, model: null },
          ...picked(real, ticked),
          ...picked(room, ticked),
        ]
          .filter((s, i, all) => all.findIndex((x) => same(x, s)) === i)
          .slice(0, MAX_TASK_STEPS)
      : []);
  const choice = agentsFor(room, ticked);
  const now = startsOn(choice, room.order);
  const active = now ? steps.findIndex((s) => same(s, now)) : -1;
  const paid = steps.map((s) => paidFrom(room, s));
  const free = (i: number) => {
    const p = paid[i]!;
    return (
      p.found &&
      !p.limit &&
      (!p.budget || p.budget.state === 'room' || p.budget.state === 'low')
    );
  };
  /** An earlier card paid from the same budget: this one is used up with it. */
  const twin = (i: number) =>
    paid.findIndex(
      // One stopped by its plan says nothing of the budget.
      (p, n) =>
        n < i && !p.limit && p.budget && p.budget.vendor === paid[i]!.vendor,
    );
  const next = steps.findIndex((_, i) => i > active && free(i) && twin(i) < 0);
  const stateOf = (i: number): CardState => {
    const { found, budget, limit } = paid[i]!;
    if (!found) return { tone: 'warn', text: 'Not on this computer' };
    if (limit && i !== active)
      return { tone: 'warn', text: atLimitWords(limit) };
    if (i === active)
      return choice.noRoom
        ? {
            tone: 'warn',
            text: limit
              ? `${atLimitWords(limit)}. Starts anyway`
              : 'Starts anyway, with a warning',
          }
        : {
            tone: 'now',
            text:
              room.share && !budget && steps.length > 1
                ? 'No budget amount, so always first'
                : 'Gets the next task',
          };
    if (budget?.state === 'reading')
      return { tone: 'muted', text: 'Reading the usage…' };
    if (!free(i))
      return {
        tone: 'warn',
        text:
          budget?.state === 'over'
            ? 'This month’s budget is used'
            : 'Today’s share is used',
      };
    if (twin(i) >= 0)
      return {
        tone: 'warn',
        text: `Same budget as ${stepLabel(steps[twin(i)]!)}`,
      };
    if (room.share)
      return {
        tone: 'muted',
        text: budget
          ? `${eur(budget.leftEur)} left today`
          : 'When the others are used',
      };
    if (i < active) return { tone: 'muted', text: 'Has room' };
    return {
      tone: 'muted',
      text: i === next ? 'Takes over next' : 'Takes over after that',
    };
  };
  return {
    cards: steps.map((step, i) => ({
      step,
      vendor: paid[i]!.vendor,
      budget: paid[i]!.budget,
      state: stateOf(i),
    })),
    active,
    own: order !== null,
    noRoom: choice.noRoom !== null,
  };
}
