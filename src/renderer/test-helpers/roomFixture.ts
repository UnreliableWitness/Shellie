import type { BudgetToday } from '../../shared/budgetToday';
import type { AgentRoom, RoomToday } from '../../shared/roomToday';

const budget = (o: Partial<BudgetToday>): BudgetToday => ({
  vendor: 'claude',
  budgetEur: 150,
  spentEur: 62,
  forecastEur: null,
  shareEur: 4,
  todayEur: 1,
  leftEur: 3,
  unpriced: false,
  state: 'room',
  holds: false,
  ...o,
});
const claude = (left: number): AgentRoom => ({
  id: 'claude',
  vendor: 'claude',
  used: true,
  budget: budget({ leftEur: left, state: left > 0 ? 'room' : 'used' }),
});
const codex: AgentRoom = {
  id: 'codex',
  vendor: 'openai',
  used: true,
  budget: budget({ vendor: 'openai', leftEur: 3.1 }),
};

/** Claude has €3 left, Codex €3.10. */
export const bothHaveRoom: RoomToday = {
  agents: [claude(3), codex],
  share: false,
};
/** Claude has used its share, Codex has room. */
export const claudeUsed: RoomToday = {
  agents: [claude(0), codex],
  share: false,
};
/** Claude has used its share, and there is no other agent. */
export const noneHasRoom: RoomToday = { agents: [claude(0)], share: false };
