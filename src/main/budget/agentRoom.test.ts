import { expect, it } from 'vitest';
import { AGENT_IDS, type AgentsDetected } from '../../shared/agents';
import type { AgentTool } from '../../shared/agentTools';
import type { Vendor } from '../../shared/budget';
import type { BudgetToday } from '../../shared/budgetToday';
import { agentRoom } from './agentRoom';

const detected = (...found: string[]) =>
  ({
    agents: Object.fromEntries(
      AGENT_IDS.map((id) => [id, { found: found.includes(id) }]),
    ),
  }) as unknown as AgentsDetected;
const budgets = [{ vendor: 'claude' }, { vendor: 'openai' }] as BudgetToday[];
const room = (paid: [AgentTool, Vendor[]][], ...found: string[]) =>
  agentRoom({
    detected: detected(...found),
    budgets,
    paid: new Map(paid.map(([t, v]) => [t, new Set(v)])),
    share: false,
  }).agents;

it('names the agents that are here, each with its own budget', () => {
  const agents = room([['codex', ['openai']]], 'claude', 'codex', 'copilot');
  expect(
    Object.fromEntries(agents.map((a) => [a.id, [a.budget?.vendor, a.used]])),
  ).toEqual({
    claude: ['claude', false],
    codex: ['openai', true],
    copilot: [undefined, false],
  });
});
it('gives OpenCode the budget its last week was paid from, and none for two or for no use', () => {
  const of = (...v: Vendor[]) => room([['opencode', v]], 'opencode')[0];
  expect(of('openai')).toMatchObject({ vendor: 'openai', used: true });
  expect(of('openai', 'claude')).toMatchObject({ vendor: null, budget: null });
  expect(of()).toMatchObject({ vendor: null, used: true });
  // Not used this week.
  expect(room([['codex', []]], 'codex')[0]).toMatchObject({
    vendor: 'openai',
    used: true,
  });
});
