import { describe, expect, it } from 'vitest';
import type { AgentId } from './agents';
import type { Vendor } from './budget';
import type { BudgetToday } from './budgetToday';
import {
  type AgentRoom,
  agentsFor,
  nextAgent,
  noRoomWords,
  roomWords,
  wasMoved,
  whyMoved,
} from './roomToday';
import { type DefaultTerminals, onlyAgent } from './terminals';

const agent = (
  id: AgentId,
  vendor: Vendor | null,
  left: number | null,
  o: { state?: BudgetToday['state']; used?: boolean } = {},
): AgentRoom => ({
  id,
  vendor,
  used: o.used ?? true,
  budget:
    left === null || vendor === null
      ? null
      : ({
          vendor,
          leftEur: left,
          state: o.state ?? (left > 0 ? 'room' : 'used'),
        } as BudgetToday),
});
const claude = onlyAgent('claude', true);
const ask = (
  agents: AgentRoom[],
  ticked: DefaultTerminals = claude,
  share = false,
) => agentsFor({ agents, share }, ticked);
const same = (ticked = claude) => ({
  tabs: ticked,
  moved: null,
  noRoom: null,
});

describe('agentsFor', () => {
  it('keeps the person’s own agent while it has room, however much another has', () => {
    expect(
      ask([agent('claude', 'claude', 0.1), agent('codex', 'openai', 9)]),
    ).toEqual(same());
  });
  it('takes the agent with the most left once the share is used, and keeps the shell', () => {
    const c = ask([
      agent('claude', 'claude', 0),
      agent('codex', 'openai', 2),
      agent('opencode', 'other', 3),
    ]);
    expect(c.tabs).toEqual(onlyAgent('opencode', true));
    expect(c.moved).toEqual({
      from: 'claude',
      to: 'opencode',
      vendor: 'claude',
      why: 'used',
    });
  });
  it.each([
    ['without an amount', agent('codex', 'openai', null)],
    [
      'that was not used here lately',
      agent('codex', 'openai', 9, { used: false }),
    ],
    ['that does not get the task', agent('copilot', 'copilot', 9)],
    ['paid from the same budget', agent('opencode', 'claude', 0)],
    ['whose budget is not known', agent('opencode', null, null)],
    [
      'whose usage is being read',
      agent('codex', 'openai', 9, { state: 'reading' }),
    ],
  ])('does not take an agent %s, and says that none has room', (_n, other) => {
    expect(ask([agent('claude', 'claude', 0), other])).toEqual({
      ...same(),
      noRoom: { vendor: 'claude', unused: other.used ? null : 'codex' },
    });
  });
  it('leaves several ticked agents alone while one of them has room', () => {
    const both = { ...claude, codex: true };
    const more = agent('opencode', 'other', 9);
    expect(
      ask(
        [agent('claude', 'claude', 0), agent('codex', 'openai', 1), more],
        both,
      ),
    ).toEqual(same(both));
    // The other one has no amount, so nothing stops it.
    expect(
      ask(
        [agent('claude', 'claude', 0), agent('codex', 'openai', null), more],
        both,
      ),
    ).toEqual(same(both));
    const c = ask(
      [agent('claude', 'claude', 0), agent('codex', 'openai', 0), more],
      both,
    );
    // Not Codex beside it: its share is used too.
    expect(c.tabs).toEqual(onlyAgent('opencode', true));
    expect(c.moved?.to).toBe('opencode');
  });
  it('shares nothing away from who ticked several agents, while one has room', () => {
    const both = { ...claude, codex: true };
    const agents = [
      agent('claude', 'claude', 2),
      agent('codex', 'openai', 3),
      agent('opencode', 'other', 4),
    ];
    expect(ask(agents, both, true)).toEqual(same(both));
  });
  it('goes by the ticked agents that are on this computer', () => {
    const both = { ...claude, codex: true };
    const c = ask(
      [agent('codex', 'openai', 0), agent('opencode', 'other', 4)],
      both,
    );
    expect(c.moved).toMatchObject({ from: 'codex', to: 'opencode' });
  });
  it('keeps Copilot CLI beside the agent that takes over', () => {
    const c = ask([agent('claude', 'claude', 0), agent('codex', 'openai', 2)], {
      ...claude,
      copilot: true,
    });
    expect(c.tabs).toEqual({ ...onlyAgent('codex', true), copilot: true });
  });
  it('changes nothing without a budget, an own agent, or an answer', () => {
    expect(
      ask(
        [agent('claude', 'claude', null), agent('codex', 'openai', 9)],
        claude,
        true,
      ),
    ).toEqual(same());
    const none = onlyAgent(undefined, true);
    expect(ask([agent('codex', 'openai', 9)], none, true)).toEqual(same(none));
    expect(agentsFor(null, claude)).toEqual(same());
    expect(
      ask(
        [
          agent('claude', 'claude', 0, { state: 'reading' }),
          agent('codex', 'openai', 9),
        ],
        claude,
        true,
      ),
    ).toEqual(same());
  });
  it('shares: every task goes to the one with the most left, the own one when equal', () => {
    const room = (left: number) => [
      agent('claude', 'claude', 4),
      agent('codex', 'openai', left),
    ];
    expect(ask(room(5), claude, true).moved).toMatchObject({
      to: 'codex',
      why: 'most',
    });
    expect(ask(room(4), claude, true)).toEqual(same());
    expect(ask(room(3), claude, true)).toEqual(same());
  });
  it('tells a used-up month from a used-up day', () => {
    expect(
      ask([
        agent('claude', 'claude', 0, { state: 'over' }),
        agent('codex', 'openai', 2),
      ]).moved?.why,
    ).toBe('over');
  });
});

describe('nextAgent', () => {
  it('names who takes over, and nobody when none can', () => {
    const agents = [agent('claude', 'claude', 3), agent('codex', 'openai', 2)];
    expect(nextAgent({ agents, share: false }, claude)).toBe('codex');
    expect(
      nextAgent({ agents: [agents[0]!], share: false }, claude),
    ).toBeNull();
    expect(nextAgent({ agents, share: true }, onlyAgent('codex', true))).toBe(
      'codex',
    );
    // Codex has it now, and nobody comes after it.
    expect(
      nextAgent(
        { agents: [agent('claude', 'claude', 0), agents[1]!], share: false },
        claude,
      ),
    ).toBeNull();
  });
});

describe('the words', () => {
  const m = { from: 'claude', to: 'codex', vendor: 'claude' } as const;
  it('say why', () => {
    expect(whyMoved({ ...m, why: 'used' })).toBe(
      'Claude has used today’s share',
    );
    expect(whyMoved({ ...m, why: 'most' })).toBe(
      'Codex has the most left today',
    );
    expect(wasMoved({ ...m, why: 'used' })).toBe(
      'On Codex, because Claude had used its share for the day',
    );
    expect(noRoomWords({ vendor: 'claude', unused: null })).toBe(
      'Claude has nothing left today, and no other agent with a budget has room. You can still start.',
    );
    expect(noRoomWords({ vendor: 'claude', unused: 'codex' }, true)).toBe(
      'Claude has nothing left today. Codex has room, but was not used here lately: choose it yourself once, and tasks can go to it. The task started anyway.',
    );
  });
  it('say what each agent has left', () => {
    const eur = (n: number) => `€${n.toFixed(2)}`;
    expect(roomWords(agent('codex', 'openai', 3.1), eur)).toBe(
      '€3.10 left today',
    );
    expect(roomWords(agent('opencode', 'claude', 0), eur)).toBe(
      'Paid from Claude, today’s share is used',
    );
    expect(roomWords(agent('copilot', 'copilot', 0.4), eur)).toBe(
      '€0.40 left today, does not get the task',
    );
    expect(roomWords(agent('claude', 'claude', null), eur)).toBeNull();
  });
});
