import { describe, expect, it } from 'vitest';
import {
  modelOf,
  oneAgent,
  openModels,
  roleOf,
  type TaskChoice,
  taskLine,
  withModel,
  withRole,
} from './agentRoles';
import type { BudgetToday } from './budgetToday';
import { agentsFor, type RoomToday } from './roomToday';
import type { TaskStep } from './taskOrder';
import { onlyAgent } from './terminals';

const OPUS: TaskStep = { agent: 'claude', model: 'opus' };
const ASTRA: TaskStep = { agent: 'codex', model: 'gpt-6.3-astra' };
const GLM: TaskStep = { agent: 'opencode', model: 'zai/glm-5' };
const own = (
  order: TaskStep[],
  more: Partial<TaskChoice> = {},
): TaskChoice => ({
  defaultTerminals: onlyAgent(order[0]!.agent, true),
  taskOrder: order,
  ...more,
});
const set = (
  c: TaskChoice,
  id: Parameters<typeof withRole>[2],
  role: Parameters<typeof withRole>[3],
) => withRole(taskLine(null, c), c, id, role);

describe('what an agent does for new tasks', () => {
  it('follows the person’s order', () => {
    const c = own([OPUS, ASTRA]);
    const line = taskLine(null, c);
    const role = (id: Parameters<typeof roleOf>[2]) =>
      roleOf(line, c.defaultTerminals, id);
    expect([role('claude'), role('codex'), role('opencode')]).toEqual([
      'first',
      'next',
      'pick',
    ]);
  });

  it('without an order, those Shellie would take come after the first, the most left first', () => {
    const budget = (leftEur: number) =>
      ({ vendor: 'claude', leftEur, state: 'room' }) as BudgetToday;
    const room: RoomToday = {
      share: false,
      agents: [
        { id: 'claude', vendor: 'claude', budget: budget(1), used: true },
        { id: 'opencode', vendor: 'other', budget: budget(2), used: true },
        { id: 'codex', vendor: 'openai', budget: budget(5), used: true },
        { id: 'copilot', vendor: 'copilot', budget: budget(9), used: true },
      ],
    };
    const c = { defaultTerminals: onlyAgent('claude', true) };
    expect(taskLine(room, c).map((s) => s.agent)).toEqual([
      'claude',
      'codex',
      'opencode',
    ]);
    // One that was never used here is not one Shellie takes.
    room.agents[1]!.used = false;
    expect(taskLine(room, c).map((s) => s.agent)).toEqual(['claude', 'codex']);
  });

  it('a new agent takes over, then goes first', () => {
    const next = set(own([OPUS]), 'codex', 'next');
    expect(next.taskOrder).toEqual([OPUS, { agent: 'codex', model: null }]);
    expect(next.defaultTerminals).toEqual(onlyAgent('claude', true));
    const first = set(next, 'codex', 'first');
    expect(first.taskOrder?.map((s) => s.agent)).toEqual(['codex', 'claude']);
    expect(first.defaultTerminals).toEqual(onlyAgent('codex', true));
  });

  it('the first that takes over leaves its place to the next', () => {
    const c = set(own([OPUS, ASTRA]), 'claude', 'next');
    expect(c.taskOrder).toEqual([ASTRA, OPUS]);
    expect(c.defaultTerminals.codex).toBe(true);
    // Alone it cannot take over from anyone.
    const alone = own([OPUS]);
    expect(set(alone, 'claude', 'next')).toBe(alone);
  });

  it('one that is only picked by hand keeps its model, also when it comes back', () => {
    const c = set(own([OPUS, ASTRA]), 'claude', 'pick');
    expect(c).toEqual({
      defaultTerminals: onlyAgent('codex', true),
      taskOrder: [ASTRA],
      agentModels: { claude: 'opus' },
    });
    const back = set(c, 'claude', 'next');
    expect(back.taskOrder).toEqual([ASTRA, OPUS]);
    expect(back.agentModels).toBeUndefined();
  });

  it('nobody left: a task opens no agent', () => {
    const c = set(own([OPUS]), 'claude', 'pick');
    expect(c.taskOrder).toBeUndefined();
    expect(c.defaultTerminals).toEqual(onlyAgent(undefined, true));
    // The only one again: Shellie goes on choosing who takes over.
    const again = set({ ...c, agentModels: undefined }, 'codex', 'first');
    expect(again.taskOrder).toBeUndefined();
    expect(again.defaultTerminals.codex).toBe(true);
  });

  it('Copilot can go first and keeps the order for later', () => {
    const c = set(own([OPUS, ASTRA]), 'copilot', 'first');
    expect(c.defaultTerminals).toEqual(onlyAgent('copilot', true));
    expect(c.taskOrder).toEqual([OPUS, ASTRA]);
    expect(roleOf(taskLine(null, c), c.defaultTerminals, 'copilot')).toBe(
      'first',
    );
    expect(set(c, 'copilot', 'pick').defaultTerminals.claude).toBe(true);
    const line = own([OPUS]);
    expect(set(line, 'copilot', 'next')).toBe(line);
  });

  it('a model goes to its place in the order, or beside it', () => {
    const c = own([OPUS, ASTRA]);
    const line = taskLine(null, c);
    expect(withModel(line, c, 'codex', null).taskOrder?.[1]?.model).toBeNull();
    const beside = withModel(line, c, 'opencode', 'zai/glm-5');
    expect(beside.taskOrder).toEqual([OPUS, ASTRA]);
    expect(modelOf(line, beside, 'opencode')).toBe('zai/glm-5');
    expect(modelOf(line, beside, 'claude')).toBe('opus');
  });

  it('an agent that stands in the row twice moves as one', () => {
    const twice = own([
      OPUS,
      GLM,
      { agent: 'opencode', model: 'openai/gpt-6' },
    ]);
    expect(set(twice, 'opencode', 'pick').taskOrder).toEqual([OPUS]);
    expect(set(twice, 'opencode', 'first').taskOrder).toHaveLength(3);
  });

  it('a task opens an agent outside the order with its own model, never one inside it', () => {
    expect(
      openModels(
        { codex: 'gpt-6' },
        [ASTRA, { agent: 'claude', model: null }],
        {
          claude: 'opus',
          opencode: 'zai/glm-5',
        },
      ),
    ).toEqual({ codex: 'gpt-6', opencode: 'zai/glm-5' });
  });
});

describe('oneAgent', () => {
  it('keeps the one that got the task', () => {
    const two = { ...onlyAgent('claude', false), codex: true, copilot: true };
    expect(oneAgent({ defaultTerminals: two })).toEqual(
      onlyAgent('claude', false),
    );
    expect(oneAgent({ defaultTerminals: two, taskOrder: [ASTRA] })).toEqual(
      onlyAgent('codex', false),
    );
  });
  it('leaves one, or none, as it is', () => {
    expect(
      oneAgent({ defaultTerminals: onlyAgent('copilot', true) }),
    ).toBeNull();
    expect(
      oneAgent({ defaultTerminals: onlyAgent(undefined, true) }),
    ).toBeNull();
  });
});

describe('while Copilot CLI goes first', () => {
  const c = set(own([OPUS, ASTRA]), 'copilot', 'first');
  it('shows and changes the models that Start takes from the order', () => {
    expect(modelOf(taskLine(null, c), c, 'claude')).toBe('opus');
    const next = withModel(taskLine(null, c), c, 'claude', 'sonnet');
    expect(modelOf(taskLine(null, next), next, 'claude')).toBe('sonnet');
    expect(
      agentsFor(null, next.defaultTerminals, next.taskOrder).models.claude,
    ).toBe('sonnet');
  });
  it('gives the order back whole to who goes first after it', () => {
    expect(set(c, 'claude', 'first').taskOrder).toEqual([OPUS, ASTRA]);
    expect(set(c, 'codex', 'first').taskOrder).toEqual([ASTRA, OPUS]);
  });
});

it('without an order, says the own model of who takes over, and names one without an amount at a plan limit', () => {
  const c: TaskChoice = {
    defaultTerminals: onlyAgent('claude', true),
    agentModels: { codex: ASTRA.model! },
  };
  const room: RoomToday = {
    share: false,
    agents: [
      { id: 'claude', vendor: 'claude', budget: null, used: true },
      { id: 'codex', vendor: 'openai', budget: null, used: true },
    ],
  };
  expect(taskLine(room, c)).toHaveLength(1);
  const limits = [
    { agent: 'claude', model: null, until: '2999-01-01T00:00:00.000Z' },
  ];
  expect(
    taskLine({ ...room, limits: limits as RoomToday['limits'] }, c),
  ).toEqual([{ agent: 'claude', model: null }, ASTRA]);
});
