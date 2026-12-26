import { useEffect, useRef, useState } from 'react';
import { type AgentId, AGENT_IDS, AGENTS } from '../../../shared/agents';
import type { RoomToday } from '../../../shared/roomToday';
import {
  CLAUDE_TASK_MODELS,
  MAX_TASK_STEPS,
  stepLabel,
  taskModelName,
  type TaskStep,
  tickedAgents,
} from '../../../shared/taskOrder';
import type { DefaultTerminals } from '../../../shared/terminals';
import { api, saveSettings, tryInvoke } from '../../api';
import { useStore } from '../../store';
import { track } from '../../telemetry';
import { Lane } from './Lane';
import { type Option, StepEditor } from './StepEditor';
import { taskRow } from './taskRow';

/** The value of "its own choice" in the row of models. */
const OWN = '';

/** The models a task can be given, per agent; undefined while read, null when the list cannot be read. */
function useTaskModels(
  listed: string[] | null | undefined,
): Partial<Record<AgentId, string[] | null>> {
  const [codex, setCodex] = useState<string[] | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    api()
      .invoke('agents:codexModels')
      .then(
        (m) => live && setCodex(m),
        () => live && setCodex(null),
      );
    return () => {
      live = false;
    };
  }, []);
  return { claude: CLAUDE_TASK_MODELS, codex, opencode: listed };
}

/** Which agent and model a new task starts on, and which take over. */
export function TaskLane({
  room,
  real,
  ticked,
  listed,
}: {
  /** As it is, or as it would be with a budget used up. */
  room: RoomToday;
  /** As it is. */
  real: RoomToday;
  ticked: DefaultTerminals;
  /** OpenCode's models. */
  listed: string[] | null | undefined;
}) {
  const notify = useStore((s) => s.notify);
  const [open, setOpen] = useState<number | null>(null);
  const lists = useTaskModels(listed);
  const row = taskRow(room, ticked, real);
  const steps = row.cards.map((c) => c.step);

  /** One change at a time: the next one starts from what this one saved. */
  const saving = useRef(false);
  const change = async (how: string, run: () => Promise<unknown>) => {
    if (saving.current) return false;
    saving.current = true;
    track('order.changed', { work: 'tasks', how });
    const saved = await tryInvoke(run, notify, 'The order was not saved.');
    saving.current = false;
    return saved !== undefined;
  };
  const save = (next: TaskStep[] | undefined, how: string) =>
    change(how, () =>
      saveSettings((fresh) => {
        const first = next?.[0]?.agent;
        const ticks = fresh.defaultTerminals;
        // The first one is an agent a task opens, in Settings too: it takes the place of the one that was first.
        return {
          taskOrder: next,
          ...(first && !ticks[first]
            ? {
                defaultTerminals: {
                  ...ticks,
                  ...(steps[0] ? { [steps[0].agent]: false } : {}),
                  [first]: true,
                },
              }
            : {}),
        };
      }),
    );
  const share = (on: boolean) =>
    change(on ? 'share' : 'in-order', () => saveSettings({ shareTasks: on }));
  const put = (i: number, step: TaskStep, how: string) =>
    void save(
      steps.map((s, n) => (n === i ? step : s)),
      how,
    );
  const add = () => {
    const free = room.agents.find(
      (a) => AGENTS[a.id].briefed && !steps.some((s) => s.agent === a.id),
    );
    const agent = free?.id ?? steps[0]?.agent ?? 'claude';
    void save([...steps, { agent, model: null }], 'add').then(
      (ok) => ok && setOpen(steps.length),
    );
  };

  const cur = open === null ? undefined : steps[open];
  const list = cur ? lists[cur.agent] : undefined;
  const known = list ?? [];
  const models: Option[] = cur
    ? [
        { value: OWN, label: 'Its own choice' },
        // One that is not listed any more stays shown.
        ...(cur.model && !known.includes(cur.model)
          ? [cur.model, ...known]
          : known
        ).map((m) => ({ value: m, label: taskModelName(cur.agent, m) })),
      ]
    : [];
  const agents: Option[] = AGENT_IDS.map((id) => ({
    value: id,
    label: AGENTS[id].tab,
    ...(!AGENTS[id].briefed
      ? { off: 'does not get the task' }
      : room.agents.some((a) => a.id === id)
        ? {}
        : { off: 'not on this computer' }),
  }));
  const several = tickedAgents(ticked).length > 1;
  const now = row.cards[row.active];
  return (
    <Lane
      name="Tasks"
      note="A new task starts on the lit one. You can still pick another at Start."
      aside={
        <span
          className="order-switch"
          role="group"
          aria-label="How tasks are divided"
        >
          <button
            type="button"
            aria-pressed={!room.share}
            onClick={() => void share(false)}
          >
            In this order
          </button>
          <button
            type="button"
            aria-pressed={room.share}
            onClick={() => void share(true)}
          >
            Most left goes first
          </button>
        </span>
      }
      cards={row.cards.map((c) => ({
        agent: AGENTS[c.step.agent].tab,
        model: c.step.model
          ? taskModelName(c.step.agent, c.step.model)
          : 'Its own model',
        vendor: c.vendor,
        budget: c.budget,
        state: c.state,
      }))}
      active={row.active}
      shared={room.share}
      open={open}
      onOpen={setOpen}
      onAdd={steps.length < MAX_TASK_STEPS ? add : undefined}
      addLabel={steps.length === 0 ? 'Add an agent' : 'Add another'}
      end={
        row.noRoom
          ? {
              tone: 'warn',
              text: 'None has room. A task you start is never stopped.',
            }
          : steps.length === 0
            ? { tone: 'muted', text: 'New tasks open no agent now.' }
            : row.active > 0 && !room.share && now
              ? { tone: 'muted', text: `Moved to ${stepLabel(now.step)}` }
              : null
      }
    >
      {several && (
        <p className="muted small">
          Settings opens several agents for each task, so a task moves only when
          none of those has room.
        </p>
      )}
      {steps.length > 0 && (
        <p className="muted small">
          {row.own ? (
            <>
              This is your own order.{' '}
              <button
                type="button"
                className="link"
                onClick={() => {
                  setOpen(null);
                  void save(undefined, 'automatic');
                }}
              >
                Let Shellie choose who takes over
              </button>
            </>
          ) : (
            'After the first, Shellie takes the agent with the most left. Change or add a card to make it your own order.'
          )}
        </p>
      )}
      {cur && open !== null && (
        <StepEditor
          title={`Change ${stepLabel(cur)} for tasks`}
          agents={agents}
          agent={cur.agent}
          onAgent={(a) =>
            put(open, { agent: a as AgentId, model: null }, 'agent')
          }
          models={models}
          model={cur.model ?? OWN}
          onModel={(m) =>
            put(open, { agent: cur.agent, model: m || null }, 'model')
          }
          onEarlier={
            open > 0
              ? () => {
                  const next = [...steps];
                  next.splice(open - 1, 0, next.splice(open, 1)[0]!);
                  void save(next, 'move').then((ok) => ok && setOpen(open - 1));
                }
              : undefined
          }
          onRemove={
            steps.length > 1
              ? () => {
                  void save(
                    steps.filter((_, i) => i !== open),
                    'remove',
                  ).then((ok) => ok && setOpen(null));
                }
              : undefined
          }
          onClose={() => setOpen(null)}
        >
          {list === null && (
            <p className="muted small">
              {AGENTS[cur.agent].tab}&rsquo;s models could not be read, so it
              picks its own.
            </p>
          )}
        </StepEditor>
      )}
    </Lane>
  );
}
