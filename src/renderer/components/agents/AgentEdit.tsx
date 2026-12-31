import { type ReactNode, useEffect } from 'react';
import {
  AGENTS,
  agentCard,
  type AgentId,
  CODEX_CLOSED_FROM,
  codexOff,
} from '../../../shared/agents';
import { BRAIN_AGENT_LABELS, BRAIN_AGENTS } from '../../../shared/brain';
import {
  type AgentRole,
  modelOf,
  roleOf,
  type TaskChoice,
  taskLine,
  withModel,
  withRole,
} from '../../../shared/agentRoles';
import { BOT_AGENT_LABELS, BOT_AGENTS } from '../../../shared/bots';
import { BUDGETS } from '../../../shared/budget';
import { paidFrom, type RoomToday } from '../../../shared/roomToday';
import { MAX_TASK_STEPS, type TaskStep } from '../../../shared/taskOrder';
import { andList } from '../../../shared/text';
import { eur } from '../../format';
import { useStore } from '../../store';
import { track } from '../../telemetry';
import {
  modelOptions,
  OWN_CHOICE,
  useModelsOf,
  useModelTest,
} from '../models/taskModels';
import { ModelTestNote } from '../models/ModelTestNote';
import { useDetected } from '../models/useAgents';
import { Choice } from '../order/StepEditor';

/** Saves one change of the settings; false when that failed. */
export type ChangeTasks = (
  next: (line: ReturnType<typeof taskLine>, c: TaskChoice) => TaskChoice,
) => Promise<boolean>;

type RoleCard = { role: AgentRole; name: string; text: string; off?: string };

function roleCards(
  id: AgentId,
  room: RoomToday | null,
  line: TaskStep[],
): RoleCard[] {
  const { briefed } = AGENTS[id];
  const share = room?.share === true;
  const alone = line.every((s) => s.agent === id);
  const inLine = line.some((s) => s.agent === id);
  return [
    {
      role: 'first',
      name: 'Goes first',
      text: !briefed
        ? 'New tasks open it, without the work item.'
        : share
          ? 'New tasks start on it, unless another has more left.'
          : 'New tasks start on it.',
    },
    {
      role: 'next',
      name: share ? 'Shares the tasks' : 'Takes over',
      text: share
        ? 'It gets a task when it has the most left.'
        : 'When those before it have nothing left.',
      ...(!briefed
        ? { off: 'It cannot read the work item.' }
        : alone
          ? { off: 'There is no other agent before it.' }
          : !inLine && line.length >= MAX_TASK_STEPS
            ? { off: `Tasks have ${MAX_TASK_STEPS} places, all taken.` }
            : {}),
    },
    {
      role: 'pick',
      name: 'Only when I pick it',
      text: 'You choose it yourself beside Start.',
    },
  ];
}

function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="agent-fact">
      <span className="muted">{name}</span>
      <div>{children}</div>
    </div>
  );
}

/** "Claude Code, OpenCode or Codex". */
const orList = (names: string[]): string =>
  `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`;

/** What Codex cannot do for bots and brains that the others can. */
function CodexForBots() {
  const { detected, wantCodex } = useDetected();
  useEffect(wantCodex, [wantCodex]);
  const isOld = codexOff(detected?.agents.codex ?? null) !== null;
  return (
    <>
      {' '}
      Only bots: a brain does not run on Codex yet.
      {isOld && (
        <span className="text-warn">
          {' '}
          Bots need Codex {CODEX_CLOSED_FROM} or later.
        </span>
      )}
    </>
  );
}

/** What the agent does, on which model, and what it is paid from. */
export function AgentEdit({
  id,
  room,
  choice,
  fresh,
  workers,
  onChange,
  onSignIn,
  busy,
  onClose,
}: {
  id: AgentId;
  room: RoomToday | null;
  choice: TaskChoice;
  /** Another value reads its models again: it may be signed in to more. */
  fresh: string;
  /** The brains and bots on it; null when they cannot run on it. */
  workers: string[] | null;
  onChange: ChangeTasks;
  onSignIn: () => void;
  /** Another install or sign-in runs. */
  busy: boolean;
  onClose: () => void;
}) {
  const go = useStore((s) => s.go);
  const { testing, said, test } = useModelTest();
  const { tab } = AGENTS[id];
  const line = taskLine(room, choice);
  const role = roleOf(line, choice.defaultTerminals, id);
  const model = modelOf(line, choice, id);
  const paid = room && paidFrom(room, { agent: id, model });
  const list = useModelsOf(id, fresh);
  const card = agentCard(id);

  const pickRole = (next: AgentRole) => {
    if (next === role) return;
    track('agent.changed', { agent: id, what: 'role', role: next });
    void onChange((l, c) => withRole(l, c, id, next));
  };
  const pickModel = (m: string) =>
    void test(id, m, () =>
      onChange((l, c) => withModel(l, c, id, m === OWN_CHOICE ? null : m)),
    ).then((ok) => track('agent.changed', { agent: id, what: 'model', ok }));
  const toOrder = (
    <button
      type="button"
      className="link"
      onClick={() => go({ kind: 'cost', tab: 'order' })}
    >
      Who does the work
    </button>
  );

  return (
    <div className="agent-edit" role="group" aria-label={`Change ${tab}`}>
      <Fact name="For new tasks">
        <div className="agent-roles" role="group" aria-label="For new tasks">
          {roleCards(id, room, line).map((r) => (
            <button
              key={r.role}
              type="button"
              className="agent-role"
              aria-pressed={r.role === role}
              disabled={r.off !== undefined && r.role !== role}
              onClick={() => pickRole(r.role)}
            >
              <strong>{r.name}</strong>
              <span className="muted">
                {(r.role !== role && r.off) || r.text}
              </span>
            </button>
          ))}
        </div>
      </Fact>
      {AGENTS[id].briefed ? (
        <div className="agent-model">
          <Choice
            label="Model"
            options={modelOptions(id, list, model)}
            value={model ?? OWN_CHOICE}
            busy={testing !== null}
            onPick={pickModel}
          />
          <ModelTestNote testing={testing} said={said}>
            {list === undefined
              ? 'Reading the models…'
              : list === null
                ? `${tab}’s models could not be read. Start it once, then look again.`
                : 'A model you pick is tried with one short question, and kept only when it answers.'}
          </ModelTestNote>
        </div>
      ) : (
        <Fact name="Model">It picks its model itself.</Fact>
      )}
      <Fact name="Bots and brains">
        {workers === null ? (
          `Not with ${tab}. Bots run on ${orList(BOT_AGENTS.map((a) => BOT_AGENT_LABELS[a]))}, brains on ${orList(BRAIN_AGENTS.map((a) => BRAIN_AGENT_LABELS[a]))}.`
        ) : (
          <>
            {workers.length > 0 ? `${words(workers)}. ` : 'None on it now. '}
            You choose that on {toOrder}.{id === 'codex' && <CodexForBots />}
          </>
        )}
      </Fact>
      <Fact name="Paid from">
        {paid?.vendor ? (
          <>
            Your {BUDGETS[paid.vendor].name} budget
            {paid.budget
              ? paid.budget.state === 'reading'
                ? ''
                : `, ${eur(Math.max(0, paid.budget.leftEur))} left today`
              : ', which has no amount yet'}
            .{' '}
            <button
              type="button"
              className="link"
              onClick={() => go({ kind: 'cost', tab: 'budgets' })}
            >
              Budgets
            </button>
          </>
        ) : (
          (card.paidFrom ?? 'Not known yet: it was not used here lately.')
        )}
      </Fact>
      <Fact name="Cost counted">{AGENTS[id].countedBy}.</Fact>
      {card.note && <Fact name="Good to know">{card.note}</Fact>}
      <div className="agent-foot">
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={onSignIn}
        >
          {card.signInAgain}
        </button>
        <span className="small muted">Opens {tab}&rsquo;s own sign-in.</span>
        <button type="button" className="btn btn-primary" onClick={onClose}>
          Done
        </button>
      </div>
    </div>
  );
}

/** "The brain Shellie, Triage and Wiki keeper". */
export function words(names: string[]): string {
  const all = andList(names);
  return all.charAt(0).toUpperCase() + all.slice(1);
}
