import { type ReactNode, useState } from 'react';
import {
  BOT_AGENT_LABELS,
  botAgentOf,
  botModelLabel,
  botModelName,
  brainAgentOf,
  isBotModel,
  WORKER_AGENTS,
  type BotAgent,
} from '../../../shared/agentModel';
import type { Vendor } from '../../../shared/budget';
import type { BudgetToday } from '../../../shared/budgetToday';
import { atLimitWords, type PlanLimit } from '../../../shared/planLimit';
import { type BudgetStop, vendorOfModel } from '../../../shared/unattended';
import { track } from '../../telemetry';
import { offHere } from '../../brainAgent';
import {
  failure,
  isLostByCodex,
  listSaysHere,
  lostByCodexWords,
  modelsOf,
  NOT_LISTED,
} from '../models/ModelChoice';
import type { Here, Listed } from '../models/useAgents';
import { Lane, type LaneCard } from './Lane';
import { type Option, StepEditor } from './StepEditor';
import type { CardState } from './taskRow';

/** What the budgets say of work that starts by itself. */
export type Budgets = {
  of: (vendor: Vendor | null) => BudgetToday | null;
  stops: (model: string | null) => BudgetStop | null;
  /** The limit of the plan this model runs on, once that is reached. */
  limit: (model: string | null) => PlanLimit | null;
};

/** The agents of this computer and the models they list, as `useAgents` reads them. */
export type AgentsHere = Here & { listed: Listed };

/** The choice of agent that follows this computer's default. */
const DEFAULT = 'default';

const STOPPED: Record<Exclude<BudgetStop, 'plan'>, string> = {
  month: 'This month’s budget is used',
  today: 'Today’s share is used',
};

/**
 * A bot or a brain: its model, and the second one that takes over while a budget holds the first. A model is tried
 * with one short question and kept only when it answers.
 */
export function WorkerLane({
  work,
  name,
  note,
  first,
  paid = first,
  unnamed,
  standard,
  second,
  held,
  firstHeld = null,
  secondHeld = null,
  onFirst,
  onSecond,
  onSwap,
  single,
  budgets,
  agents: { listed, detected, wantCodex },
  children,
}: {
  work: 'bot' | 'brain';
  name: string;
  note?: string;
  /** What it runs on; null when nothing is chosen. */
  first: string | null;
  /** The model that says what the first is paid from, where it names none itself. */
  paid?: string | null;
  /**
   * What it runs on while it names no model; absent: it cannot run then. `swaps`: the second can be put in its place.
   */
  unnamed?: { agent: string; model: string; swaps?: boolean };
  /** This computer's default, for a bot; `follows`: it runs on that. */
  standard?: {
    model: string | null;
    follows: boolean;
    choose: () => Promise<string | null>;
  };
  second: string | null;
  /** Another reason than a budget that it does not run. */
  held: string | null;
  /** Why its first model alone cannot run. A budget that holds it hands over to the second all the same. */
  firstHeld?: string | null;
  /** The same for its second model alone. */
  secondHeld?: string | null;
  /** Each tests and keeps the model; resolves to why not, or null. */
  onFirst: (model: string) => Promise<string | null>;
  onSecond: (model: string | null) => Promise<string | null>;
  /** Puts the second first and the first second; neither is tested again. */
  onSwap: () => Promise<string | null>;
  /** Why it can have no second model. */
  single?: string;
  budgets: Budgets;
  agents: AgentsHere;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState<number | null>(null);
  /** The agent looked at while no model of it is picked. */
  const [looking, setLooking] = useState<BotAgent | typeof DEFAULT | null>(
    null,
  );
  const [testing, setTesting] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const runs = first !== null || unnamed !== undefined;
  const stop = [paid, second].map((m) => budgets.stops(m));
  const active = held
    ? -1
    : !stop[0]
      ? !runs || firstHeld
        ? -1
        : 0
      : second && !stop[1] && !secondHeld
        ? 1
        : -1;
  const sameBudget =
    second !== null &&
    vendorOfModel(paid) !== null &&
    vendorOfModel(paid) === vendorOfModel(second) &&
    // The plan's limit can be for the first model alone.
    stop[0] !== 'plan';
  const stateOf = (i: number): CardState => {
    if (i === 0 && held) return { tone: 'warn', text: held };
    if (i === 0 && firstHeld) return { tone: 'warn', text: firstHeld };
    if (i === 1 && secondHeld) return { tone: 'warn', text: secondHeld };
    const s = stop[i];
    const limit = budgets.limit(i === 0 ? paid : second);
    if (s === 'plan' && limit)
      return { tone: 'warn', text: atLimitWords(limit) };
    if (s && s !== 'plan') return { tone: 'warn', text: STOPPED[s] };
    if (i === active) return { tone: 'now', text: 'Does the next one' };
    if (i === 1 && sameBudget)
      return { tone: 'warn', text: 'Same budget, so it waits too' };
    return {
      tone: 'muted',
      text: i === 0 ? 'Choose an agent and model' : 'Takes over next',
    };
  };
  const card = (model: string | null, i: number): LaneCard => ({
    agent: model
      ? BOT_AGENT_LABELS[botAgentOf(model)]
      : (i === 0 && unnamed?.agent) || 'No agent',
    model: model
      ? botModelName(model)
      : (i === 0 && unnamed?.model) || 'Choose a model',
    vendor: vendorOfModel(i === 0 ? paid : model),
    budget: budgets.of(vendorOfModel(i === 0 ? paid : model)),
    state:
      model === null && i === 1
        ? { tone: 'muted', text: 'Nothing changes until one answers' }
        : stateOf(i),
  });
  const adding = open === 1 && second === null;
  const cards = [
    card(first, 0),
    ...(second !== null || adding ? [card(second, 1)] : []),
  ];

  const show = (i: number | null) => {
    if (i !== null) wantCodex();
    setOpen(i);
    setLooking(null);
    setProblem(null);
  };
  /** One change; `model` is the one that is tested. */
  const run = async (
    how: string,
    model: string | null,
    change: () => Promise<string | null>,
  ): Promise<boolean> => {
    setTesting(model ?? '');
    setProblem(null);
    const why = await change();
    track('order.changed', { work, how, ok: why === null });
    setTesting(null);
    setLooking(null);
    if (why !== null) setProblem(model ? failure(model, why) : why);
    return why === null;
  };

  const follows = open === 0 && standard?.follows === true;
  const cur = open === 0 ? first : second;
  const runsOn = open === 0 ? paid : second;
  const agent = looking ?? (follows ? DEFAULT : runsOn && botAgentOf(runsOn));
  const agents: Option[] = [
    ...(open === 0 && standard
      ? [
          {
            value: DEFAULT,
            label: standard.model
              ? `This computer’s default (${botModelName(standard.model)})`
              : 'This computer’s default',
            ...(standard.model ? {} : { off: 'none yet' }),
          },
        ]
      : []),
    ...WORKER_AGENTS.map((a) => ({
      value: a,
      label: BOT_AGENT_LABELS[a],
      off: offHere(a, detected) ?? undefined,
    })),
  ];
  const lists = agent === DEFAULT ? null : agent;
  const known = lists ? modelsOf(lists, listed) : [];
  const ofList = lists ? listSaysHere(lists, listed, detected) : null;
  const mine = cur !== null && botAgentOf(cur) === agent ? cur : null;
  const isLost = (m: string) => isLostByCodex(m, listed, detected);
  const models =
    agent === null || agent === DEFAULT
      ? null
      : (mine && !known.includes(mine) ? [mine, ...known] : known).map((m) => ({
          value: m,
          label: `${botModelName(m)}${isLost(m) ? NOT_LISTED : ''}`,
        }));

  return (
    <Lane
      name={name}
      note={note}
      cards={cards}
      active={active}
      open={open}
      onOpen={show}
      onAdd={
        single === undefined && second === null && !adding && runs
          ? () => show(1)
          : undefined
      }
      addLabel="Add a second"
      end={
        held || !runs || (firstHeld && !stop[0])
          ? null
          : active === 1
            ? { tone: 'muted', text: `Moved to ${botModelLabel(second!)}` }
            : active === -1
              ? {
                  tone: 'warn',
                  text: secondHeld
                    ? 'It waits: the second cannot take over.'
                    : stop.includes('plan')
                      ? 'It waits until its plan resets.'
                      : 'Waits until a budget has room again.',
                }
              : single !== undefined
                ? { tone: 'muted', text: single }
                : second === null
                  ? {
                      tone: 'muted',
                      text: 'It waits when this budget or plan is used.',
                    }
                  : null
      }
    >
      {open !== null && (
        <StepEditor
          title={`Change the ${open === 0 ? 'first' : 'second'} model of ${name}`}
          agents={agents}
          agent={agent}
          onAgent={(a) => {
            if (a === DEFAULT)
              return void run('default', null, () => standard!.choose());
            setProblem(null);
            setLooking(a as BotAgent);
          }}
          models={models}
          model={mine}
          onModel={(m) =>
            void run('model', m, () => (open === 0 ? onFirst(m) : onSecond(m)))
          }
          busy={testing !== null}
          onEarlier={
            open === 1 &&
            second !== null &&
            (work === 'brain'
              ? brainAgentOf(second) !== null
              : isBotModel(second)) &&
            (first !== null || unnamed?.swaps)
              ? () =>
                  void run('move', null, onSwap).then((ok) => ok && setOpen(0))
              : undefined
          }
          onRemove={
            second === null
              ? undefined
              : open === 1
                ? () =>
                    void run('remove', null, () => onSecond(null)).then(
                      (ok) => ok && setOpen(null),
                    )
                : () =>
                    void run('remove', second, async () => {
                      const why = await onFirst(second);
                      return why ?? (await onSecond(null));
                    }).then((ok) => ok && setOpen(null))
          }
          onClose={() => show(null)}
        >
          {testing !== null ? (
            <p role="status" className="muted small">
              {testing
                ? `Trying ${botModelLabel(testing)} with one short question…`
                : 'Saving…'}
            </p>
          ) : problem !== null ? (
            <p role="alert" className="text-red small">
              Not changed: {problem}
            </p>
          ) : ofList !== null ? (
            <p
              className={
                ofList.tone === 'warn' ? 'text-warn small' : 'muted small'
              }
            >
              {ofList.text}
            </p>
          ) : mine !== null && isLost(mine) ? (
            <p className="text-warn small">{lostByCodexWords(work)}</p>
          ) : looking !== null ? (
            <p className="muted small">
              Nothing changes until a model you pick here answers.
            </p>
          ) : null}
        </StepEditor>
      )}
      {children}
    </Lane>
  );
}
