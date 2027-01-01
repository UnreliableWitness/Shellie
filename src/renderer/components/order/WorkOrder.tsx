import { useEffect, useRef, useState } from 'react';
import {
  botAgentOf,
  brainAgentOf,
  brainModelString,
} from '../../../shared/agentModel';
import {
  agentReady,
  NEWER_AGENT_WORDS,
  brainLimitOf,
  type BrainAgent,
  type BrainOptions,
  type BrainView,
} from '../../../shared/brain';
import { BUDGETS, type Vendor, VENDORS } from '../../../shared/budget';
import type { BudgetToday } from '../../../shared/budgetToday';
import { paidModel } from '../../../shared/brainWork';
import { DREAMS_NOT_ON_CODEX, dreamModelOf } from '../../../shared/dreams';
import { botModelOf, defaultModelOf } from '../../../shared/bots';
import type { BotCard, BotsView, BotWait } from '../../../shared/botView';
import { errorMessage } from '../../../shared/errors';
import { withUsedUp } from '../../../shared/roomToday';
import type { Connection } from '../../../shared/types';
import { api } from '../../api';
import { offHere } from '../../brainAgent';
import { eur } from '../../format';
import { useBrains } from '../../hooks/useBrains';
import { useBudgetsToday } from '../../hooks/useBudgetsToday';
import { useUnattended } from '../../hooks/useUnattended';
import { useRoomToday } from '../../hooks/useRoomToday';
import { activeConnection, useStore } from '../../store';
import { track } from '../../telemetry';
import { planLimitOfModel } from '../../../shared/unattended';
import { vendorOfModel } from '../../../shared/unattended';
import { agentWords } from '../bots/buildHere';
import { useBots } from '../bots/useBots';
import { healthUsed, shareOf } from '../cost/limitWords';
import { Loading } from '../ui/LoadState';
import { HelpTip } from '../ui/HelpTip';
import { BrainWorkModels, keepBrainModel } from '../models/BrainModels';
import { useAgents } from '../models/useAgents';
import { LeftBar } from './Lane';
import { TaskLane } from './TaskLane';
import { type AgentsHere, type Budgets, WorkerLane } from './WorkerLane';

/** One budget, and what would happen without it. */
function BudgetTile({
  vendor,
  budget,
  tried,
  onTry,
}: {
  vendor: Vendor;
  /** Null without an amount. */
  budget: BudgetToday | null;
  tried: boolean;
  onTry: () => void;
}) {
  const go = useStore((s) => s.go);
  const { name } = BUDGETS[vendor];
  const left = !budget
    ? 'No amount'
    : tried
      ? 'Used up, as a try'
      : budget.state === 'reading'
        ? 'Reading…'
        : budget.state === 'over'
          ? 'Month used'
          : budget.state === 'used'
            ? 'Used today'
            : `${eur(budget.leftEur)} left`;
  return (
    <li className={`order-budget is-${vendor}`} aria-label={`${name} budget`}>
      <span className="order-budget-name">
        <i className="order-dot" aria-hidden="true" />
        {name}
        <span className="order-budget-left">{left}</span>
      </span>
      <LeftBar
        budget={budget && tried ? { ...budget, state: 'over' } : budget}
      />
      {budget ? (
        <button
          type="button"
          className="btn"
          aria-pressed={tried}
          disabled={budget.state === 'over' && !tried}
          aria-label={`Try ${name} used up`}
          onClick={onTry}
        >
          {tried ? 'Put it back' : 'Try used up'}
        </button>
      ) : (
        <button
          type="button"
          className="link"
          aria-label={`Set an amount for ${name}`}
          onClick={() => go({ kind: 'cost', tab: 'budgets' })}
        >
          Set an amount
        </button>
      )}
    </li>
  );
}

const OLD_SKILLS = 'Update this brain’s skills first';

/** What the lane says while the brain names no model. */
const UNNAMED: Record<
  BrainAgent,
  { agent: string; model: string } | undefined
> = {
  claude: undefined,
  opencode: { agent: 'OpenCode', model: 'Its own model' },
  codex: { agent: 'Codex', model: 'The first model it lists' },
};

/** Where the dreams of a brain run. */
function dreamsOn(o: BrainOptions): string {
  const { model, held } = dreamModelOf(o);
  if (held) return DREAMS_NOT_ON_CODEX;
  if (!model) return 'Choose a model, or its dreams cannot run.';
  return `Its dreams run on the ${o.agent === 'codex' ? 'second' : 'first'}.`;
}

/**
 * Why a Codex that is used here cannot run, known before a run fails on it. One that is missing is looked for again.
 */
function useNoCodex(
  { detected, wantCodex }: AgentsHere,
  isUsed: boolean,
): string | null {
  useEffect(() => {
    if (isUsed) wantCodex();
  }, [isUsed, wantCodex]);
  if (!isUsed) return null;
  const off = offHere('codex', detected);
  return off && !detected?.agents.codex.found ? `Codex is ${off}` : off;
}
const isOnCodex = (model: string | null): boolean =>
  model !== null && botAgentOf(model) === 'codex';

function BrainLane({
  brain,
  ...rest
}: {
  brain: BrainView;
  budgets: Budgets;
  agents: AgentsHere;
}) {
  const o = brain.options;
  const limit = brainLimitOf(o);
  const second = o.secondModel ? brainAgentOf(o.secondModel) : null;
  const paid = paidModel(o);
  const noCodex = useNoCodex(
    rest.agents,
    isOnCodex(paid) || second === 'codex',
  );
  const notReady = o.newerAgent ? NEWER_AGENT_WORDS : OLD_SKILLS;
  return (
    <WorkerLane
      work="brain"
      name={`Brain ${brain.name}`}
      note={`What it does by itself. ${dreamsOn(o)}`}
      first={brainModelString(o)}
      paid={paid}
      unnamed={
        o.newerAgent
          ? { agent: 'Unknown agent', model: 'Choose a model', swaps: true }
          : UNNAMED[o.agent]
      }
      second={o.secondModel ?? null}
      held={
        !agentReady(brain)
          ? notReady
          : brain.health && shareOf(limit, healthUsed(brain.health)) >= 1
            ? 'Its daily limit is used'
            : null
      }
      firstHeld={isOnCodex(paid) ? noCodex : null}
      secondHeld={
        !o.secondModel
          ? null
          : !second
            ? NEWER_AGENT_WORDS
            : agentReady({ ...brain, options: { ...o, agent: second } })
              ? second === 'codex'
                ? noCodex
                : null
              : notReady
      }
      onSwap={() =>
        api()
          .invoke('brain:swap', brain.id)
          .then(() => null, errorMessage)
      }
      onFirst={(model) => keepBrainModel(brain, null, model)}
      onSecond={(model) =>
        api()
          .invoke('brain:second', brain.id, model)
          .then((r) => (r.ok ? null : r.message), errorMessage)
      }
      {...rest}
    >
      <BrainWorkModels
        brain={brain}
        listed={rest.agents.listed}
        detected={rest.agents.detected}
      />
    </WorkerLane>
  );
}

/** Why the project's bots start nothing now, whatever model they have. */
const PAUSED: Partial<Record<BotWait, string>> = {
  'switched-off': 'Bots switched themselves off here',
  'team-paused': 'Paused for the team',
  paused: 'Paused on this computer',
  'computer-limit': 'The limit of all bots is used',
  limit: 'The project’s limit is used',
};
/** The same for one bot. What the others fail on, and their limits, do not hold the Security auditor. */
const pausedFor = (view: BotsView, card: BotCard): string | undefined =>
  card.bot.kind !== 'auditor'
    ? PAUSED[view.wait]
    : view.teamPause
      ? PAUSED['team-paused']
      : view.settings.paused
        ? PAUSED.paused
        : undefined;
const NOT_ON: Partial<Record<BotCard['state'], string>> = {
  'off-here': 'Switched off here',
  'needs-tick': 'Waits for your OK',
};

/** A hold that comes from a budget: the lane works that out itself, also as a try. */
const BY_BUDGET = new Set(['budget', 'budget-today', 'plan-limit']);

function BotLane({
  project,
  view,
  card,
  ...rest
}: {
  project: string;
  view: BotsView;
  card: BotCard;
  budgets: Budgets;
  agents: AgentsHere;
}) {
  const s = view.settings;
  const { id, name, kind } = card.bot;
  const { hold } = card;
  const first = botModelOf(s, id);
  const second = s.seconds?.[id] ?? null;
  const noCodex = useNoCodex(
    rest.agents,
    isOnCodex(first) || isOnCodex(second),
  );
  const test = (channel: 'bot:test' | 'bot:second', model: string) =>
    (channel === 'bot:test'
      ? api().invoke('bot:test', project, model, id)
      : api().invoke('bot:second', project, id, model)
    ).then((r) => (r.ok ? null : r.message), errorMessage);
  return (
    <WorkerLane
      work="bot"
      note={
        kind === 'implementer' && view.building
          ? (agentWords(view, first) ?? undefined)
          : undefined
      }
      name={name}
      first={first}
      standard={{
        model: defaultModelOf(s),
        follows: card.agent.own === null,
        choose: () =>
          api()
            .invoke('bot:useDefault', project, id)
            .then(() => null, errorMessage),
      }}
      second={second}
      held={
        NOT_ON[card.state] ??
        pausedFor(view, card) ??
        (!hold || BY_BUDGET.has(hold.why) || hold.why === 'no-model'
          ? null
          : (hold.reason ?? 'It waits, see its page'))
      }
      firstHeld={isOnCodex(first) ? noCodex : null}
      secondHeld={card.secondHold ?? (isOnCodex(second) ? noCodex : null)}
      onSwap={() =>
        api()
          .invoke('bot:swap', project, id)
          .then(() => null, errorMessage)
      }
      onFirst={(model) => test('bot:test', model)}
      onSecond={(model) =>
        model === null
          ? api()
              .invoke('bot:second', project, id, null)
              .then(() => null, errorMessage)
          : test('bot:second', model)
      }
      single={
        kind === 'implementer'
          ? 'One model only: your OK for it is for this model.'
          : undefined
      }
      {...rest}
    />
  );
}

/** The brain and the bots of one project. */
function Project({
  connection,
  brains,
  open,
  ...rest
}: {
  connection: Connection;
  brains: BrainView[];
  open: boolean;
  budgets: Budgets;
  agents: AgentsHere;
}) {
  const view = useBots(connection.id);
  const bots = view?.settings.enabled ? view.bots : [];
  if (brains.length + bots.length === 0) return null;
  return (
    <details className="order-project" open={open || undefined}>
      <summary>
        <h2>{connection.name}</h2>
      </summary>
      {brains.map((b) => (
        <BrainLane key={b.id} brain={b} {...rest} />
      ))}
      {view &&
        bots.map((c) => (
          <BotLane
            key={c.bot.id}
            project={connection.id}
            view={view}
            card={c}
            {...rest}
          />
        ))}
    </details>
  );
}

/**
 * Who does the work: for tasks, the brain and every bot, which agent and model goes first and which takes over when
 * a budget is used. A budget can be tried as used up, which changes nothing but this page.
 */
export function WorkOrder() {
  const [tried, setTried] = useState<ReadonlySet<Vendor>>(() => new Set());
  const settings = useStore((s) => s.settings);
  const read = useRoomToday();
  // A saved change asks again: the page stays as it was until the answer, so the open card does.
  const last = useRef(read);
  if (read) last.current = read;
  const now = last.current && {
    ...last.current,
    // From the settings: a saved change shows at once.
    share: settings?.shareTasks === true,
    order: settings?.taskOrder,
  };
  const today = useBudgetsToday();
  const connections = useStore((s) => s.connections);
  const activeId = useStore((s) => activeConnection(s)?.id ?? null);
  const brains = useBrains().filter((b) => !b.archived);
  const agents = useAgents();
  const usedUp = useUnattended()?.usedUp;

  if (!now || !today || !settings)
    return <Loading text="Reading the budgets…" />;
  const room = withUsedUp(now, tried);
  const of = (v: Vendor | null) => {
    const b = today.find((x) => x.vendor === v) ?? null;
    return b && tried.has(b.vendor)
      ? { ...b, leftEur: 0, state: 'over' as const }
      : b;
  };
  const budgets: Budgets = {
    of,
    limit: (m) => planLimitOfModel(now.limits, m),
    stops: (m) => {
      const v = vendorOfModel(m);
      const b = of(v);
      const plan = planLimitOfModel(now.limits, m) ? 'plan' : null;
      if (!b) return plan;
      if (b.state === 'over')
        return !tried.has(b.vendor) &&
          usedUp?.some((u) => u.vendor === v && u.goesOn)
          ? plan
          : 'month';
      return plan ?? (b.holds ? 'today' : null);
    },
  };
  const loose = brains.filter(
    (b) => !connections.some((c) => c.id === b.connectionId),
  );
  return (
    <div className="order">
      <p>
        Who goes first, and who takes over when a budget or a plan is used.{' '}
        <HelpTip label="who does the work">
          <p>
            The lit card does the next piece of work. The bar on a card is what
            today&rsquo;s share of its budget has left, all use on this computer
            counted. &ldquo;Try used up&rdquo; shows what would happen, and
            changes nothing.
          </p>
          <p>
            Your plan with Anthropic or OpenAI has limits of its own, for
            example per five hours. When Claude Code or Codex says that one is
            reached, its card waits until that resets, also when the budget has
            room.
          </p>
          <p>
            A second model of a bot or a brain is only for what it starts by
            itself. What you start, dreams and pictures stay on the first. Only
            the dreams of a brain on Codex run on its second, as they cannot run
            on Codex yet.
          </p>
          <p>
            Bots and brains run on Claude Code, OpenCode or Codex. A model you
            pick for them is tried with one short question, and kept only when
            it answers.
          </p>
        </HelpTip>
      </p>
      <ul className="order-budgets">
        {VENDORS.map((v) => (
          <BudgetTile
            key={v}
            vendor={v}
            budget={today.find((b) => b.vendor === v) ?? null}
            tried={tried.has(v)}
            onTry={() => {
              track('order.tried', { vendor: v });
              setTried((t) => {
                const next = new Set(t);
                if (!next.delete(v)) next.add(v);
                return next;
              });
            }}
          />
        ))}
      </ul>
      <TaskLane
        room={room}
        real={now}
        choice={settings}
        listed={agents.listed.opencode}
      />
      {loose.map((b) => (
        <BrainLane key={b.id} brain={b} budgets={budgets} agents={agents} />
      ))}
      {connections.map((c) => (
        <Project
          key={c.id}
          connection={c}
          brains={brains.filter((b) => b.connectionId === c.id)}
          open={c.id === activeId || connections.length === 1}
          budgets={budgets}
          agents={agents}
        />
      ))}
    </div>
  );
}
