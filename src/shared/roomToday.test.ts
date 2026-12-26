import type { TaskStep } from './taskOrder';
import { describe, expect, it } from 'vitest';
import type { AgentId } from './agents';
import type { Vendor } from './budget';
import type { BudgetToday } from './budgetToday';
import {
  type AgentRoom,
  type RoomToday,
  startsOn,
  agentsFor,
  nextStep,
  noRoomWords,
  pickedModel,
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
  models: {},
});

const nextId = (...a: Parameters<typeof nextStep>) =>
  nextStep(...a)?.agent ?? null;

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
    expect(nextId({ agents, share: false }, claude)).toBe('codex');
    expect(nextId({ agents: [agents[0]!], share: false }, claude)).toBeNull();
    expect(nextId({ agents, share: true }, onlyAgent('codex', true))).toBe(
      'codex',
    );
    // Codex has it now, and nobody comes after it.
    expect(
      nextId(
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

describe('the person’s own order', () => {
  const OPUS = { agent: 'claude', model: 'opus' } as const;
  const ASTRA = { agent: 'codex', model: 'gpt-6.3-astra' } as const;
  const GLM = { agent: 'opencode', model: 'zai/glm-5' } as const;
  const GPT = { agent: 'opencode', model: 'openai/gpt-6' } as const;
  const budget = (vendor: Vendor, left: number) =>
    agent('claude', vendor, left).budget!;
  const room = (
    left: Partial<Record<Vendor, number>>,
    order: TaskStep[],
    share = false,
  ): RoomToday => {
    const of = (v: Vendor) => left[v] ?? null;
    return {
      share,
      order,
      budgets: Object.entries(left).map(([v, n]) => budget(v as Vendor, n)),
      agents: [
        agent('claude', 'claude', of('claude')),
        // Not used here lately: in an order the person says so, and that is enough.
        agent('codex', 'openai', of('openai'), { used: false }),
        agent('opencode', null, null),
      ],
    };
  };
  const start = (r: RoomToday, ticked = claude) => {
    const c = agentsFor(r, ticked);
    return { ...c, now: startsOn(c, r.order) };
  };

  it('starts on the first with its model, and goes to the next with room and its model', () => {
    const order = [OPUS, ASTRA, GLM];
    const first = start(room({ claude: 1, openai: 5 }, order));
    expect(first).toMatchObject({ now: OPUS, moved: null, tabs: claude });
    const next = start(room({ claude: 0, openai: 5, other: 9 }, order));
    expect(next.now).toEqual(ASTRA);
    expect(next.tabs).toEqual(onlyAgent('codex', true));
    expect(next.moved).toEqual({
      from: 'claude',
      to: 'codex',
      vendor: 'claude',
      why: 'used',
      model: 'gpt-6.3-astra',
    });
    expect(wasMoved(next.moved!)).toBe(
      'On Codex · GPT-6.3-Astra, because Claude had used its share for the day',
    );
    expect(start(room({ claude: 0, openai: 0, other: 9 }, order)).now).toEqual(
      GLM,
    );
  });
  it('takes one without an amount, which cannot be used up', () => {
    expect(start(room({ claude: 0 }, [OPUS, ASTRA])).now).toEqual(ASTRA);
  });
  it('shares only between those in the order, by what each has left', () => {
    const left = { claude: 1, openai: 5, other: 9 };
    const c = start(room(left, [OPUS, ASTRA], true));
    expect(c.now).toEqual(ASTRA);
    expect(c.moved?.why).toBe('most');
    expect(start(room(left, [OPUS, ASTRA, GLM], true)).now).toEqual(GLM);
  });
  it('goes to another model of the same agent when that is paid from another budget', () => {
    const c = start(
      room({ openai: 0, other: 2 }, [GPT, GLM]),
      onlyAgent('opencode', true),
    );
    expect(c.now).toEqual(GLM);
    expect(c.models).toEqual({ opencode: 'zai/glm-5' });
    expect(c.tabs).toEqual(onlyAgent('opencode', true));
  });
  it('says so when none has room, and still starts on the first', () => {
    const c = start(room({ claude: 0, openai: 0 }, [OPUS, ASTRA]));
    expect(c).toMatchObject({ now: OPUS, moved: null });
    expect(noRoomWords(c.noRoom!)).toBe(
      'Claude has nothing left today, and no other agent you chose for tasks has room. You can still start.',
    );
  });
  it('puts the agent ticked in Settings first, and leaves out one that is not on this computer', () => {
    const order = [OPUS, ASTRA];
    const c = start(
      room({ claude: 5, openai: 5 }, order),
      onlyAgent('codex', true),
    );
    expect(c.now).toEqual(ASTRA);
    const r = room({ claude: 0 }, order);
    r.agents = r.agents.filter((a) => a.id !== 'codex');
    expect(start(r).noRoom).not.toBeNull();
    // A task that opens no agent goes on opening none.
    expect(start(r, onlyAgent(undefined, true)).now).toBeNull();
  });
  it('says who takes over next, with the model', () => {
    const r = room({ claude: 5, openai: 5 }, [OPUS, ASTRA]);
    expect(nextStep(r, claude)).toEqual(ASTRA);
    expect(nextStep(room({ claude: 5 }, [OPUS]), claude)).toBeNull();
  });
  it('opens the first with its model when the room cannot be read', () => {
    expect(agentsFor(null, claude, [OPUS, ASTRA])).toEqual({
      ...same(),
      models: { claude: 'opus', codex: 'gpt-6.3-astra' },
    });
  });

  describe('at the limit of a plan', () => {
    const until = new Date(Date.now() + 3_600_000).toISOString();
    const limit = (model: string | null = null) => ({
      agent: 'claude' as const,
      model,
      at: '',
      until,
    });
    const full = { claude: 5, openai: 5 };
    it('goes to the next one while the budget still has room', () => {
      const c = start({ ...room(full, [OPUS, ASTRA]), limits: [limit()] });
      expect(c.now).toEqual(ASTRA);
      expect(c.moved).toMatchObject({ why: 'plan', vendor: 'claude', until });
      expect(whyMoved(c.moved!)).toMatch(
        /^Claude Code has reached its plan’s limit, until /,
      );
      expect(wasMoved(c.moved!)).toBe(
        'On Codex · GPT-6.3-Astra, because Claude Code had reached its plan’s limit',
      );
    });
    it('goes to another model of the same agent when only one is at its limit', () => {
      const FABLE = { agent: 'claude', model: 'fable' } as const;
      const r = { ...room(full, [FABLE, OPUS]), limits: [limit('fable')] };
      const c = start(r);
      expect(c.now).toEqual(OPUS);
      expect(c.models).toEqual({ claude: 'opus' });
      expect(whyMoved(c.moved!)).toMatch(/^Claude Code · Fable has reached/);
      // One for another model stops nothing.
      expect(start({ ...r, limits: [limit('opus')] }).now).toEqual(FABLE);
    });
    it('gives an agent a person picks its first model with room', () => {
      const FABLE = { agent: 'claude', model: 'fable' } as const;
      const r = { ...room(full, [FABLE, OPUS]), limits: [limit('fable')] };
      expect(pickedModel(r, r.order, 'claude')).toBe('opus');
      expect(pickedModel(null, r.order, 'claude')).toBe('fable');
      expect(pickedModel({ ...r, limits: [limit()] }, r.order, 'claude')).toBe(
        'fable',
      );
      expect(pickedModel(r, undefined, 'claude')).toBeNull();
      // The model of an agent outside the order; in it, the order says it.
      const own = { claude: 'haiku', opencode: 'zai/glm-5' };
      expect(pickedModel(r, r.order, 'opencode', own)).toBe('zai/glm-5');
      expect(pickedModel(r, r.order, 'claude', own)).toBe('opus');
    });
    it('needs no budget to be seen, with or without an order', () => {
      const none = room({}, [OPUS, ASTRA]);
      expect(start({ ...none, limits: [limit()] }).now).toEqual(ASTRA);
      const agents = [
        agent('claude', 'claude', null),
        agent('codex', 'openai', null),
      ];
      const r = { agents, share: false };
      expect(agentsFor(r, claude).moved).toBeNull();
      const c = agentsFor({ ...r, limits: [limit()] }, claude);
      expect(c.moved).toMatchObject({ to: 'codex', why: 'plan' });
    });
    it('starts anyway when none is free, and says until when', () => {
      const c = start({ ...room(full, [OPUS]), limits: [limit()] });
      expect(c.now).toEqual(OPUS);
      expect(noRoomWords(c.noRoom!)).toMatch(
        /^Claude Code has reached its plan’s limit, until .*, and no other agent you chose/,
      );
    });
  });
});
