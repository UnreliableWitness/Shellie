import { useRef, useState } from 'react';
import { type AgentId, AGENT_IDS, AGENTS } from '../../../shared/agents';
import type { RoomToday } from '../../../shared/roomToday';
import {
  MAX_TASK_STEPS,
  stepLabel,
  taskModelName,
  type TaskStep,
} from '../../../shared/taskOrder';
import { type DefaultTerminals, onlyAgent } from '../../../shared/terminals';
import { saveSettings, tryInvoke } from '../../api';
import { useStore } from '../../store';
import { track } from '../../telemetry';
import {
  modelOptions,
  OWN_CHOICE,
  useModelTest,
  useTaskModels,
} from '../models/taskModels';
import { Lane } from './Lane';
import { type Option, StepEditor } from './StepEditor';
import { taskRow } from './taskRow';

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
  const [open, setOpenCard] = useState<number | null>(null);
  const { testing, said, forget, test } = useModelTest();
  const setOpen = (i: number | null) => {
    setOpenCard(i);
    forget();
  };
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
        // The first one is the agent a task opens, on the page of the coding agents too.
        return {
          taskOrder: next,
          ...(first
            ? {
                defaultTerminals: onlyAgent(
                  first,
                  fresh.defaultTerminals.shell,
                ),
              }
            : {}),
        };
      }),
    );
  const share = (on: boolean) =>
    change(on ? 'share' : 'in-order', () => saveSettings({ shareTasks: on }));
  const put = (i: number, step: TaskStep, how: string) =>
    save(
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
  const models = cur ? modelOptions(cur.agent, list, cur.model) : [];
  const agents: Option[] = AGENT_IDS.map((id) => ({
    value: id,
    label: AGENTS[id].tab,
    ...(!AGENTS[id].briefed
      ? { off: 'does not get the task' }
      : room.agents.some((a) => a.id === id)
        ? {}
        : { off: 'not on this computer' }),
  }));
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
      onAdd={
        steps.length < MAX_TASK_STEPS && testing === null ? add : undefined
      }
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
      {steps.length > 0 && (
        <p className="muted small">
          {row.own ? (
            <>
              This is your own order.{' '}
              <button
                type="button"
                className="link"
                disabled={testing !== null}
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
            void put(open, { agent: a as AgentId, model: null }, 'agent')
          }
          models={models}
          model={cur.model ?? OWN_CHOICE}
          onModel={(m) =>
            void test(cur.agent, m, () =>
              put(open, { agent: cur.agent, model: m || null }, 'model'),
            )
          }
          busy={testing !== null}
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
          {(testing || said) && (
            <p
              role="status"
              className={
                testing
                  ? 'muted small'
                  : said?.ok
                    ? 'text-green small'
                    : 'text-warn small'
              }
            >
              {testing
                ? `Trying ${testing} with one short question…`
                : said?.text}
            </p>
          )}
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
