import { AGENT_IDS, AGENTS, type AgentsDetected } from '../../shared/agents';
import type { AgentTool } from '../../shared/agentTools';
import type { Vendor } from '../../shared/budget';
import type { BudgetToday } from '../../shared/budgetToday';
import type { PlanLimit } from '../../shared/planLimit';
import type { TaskStep } from '../../shared/taskOrder';
import type { RoomToday } from '../../shared/roomToday';

/** The budget of an agent with no task here this week; OpenCode has no usual one. */
const USUAL: Partial<Record<AgentTool, Vendor>> = {
  'claude-code': 'claude',
  'copilot-cli': 'copilot',
  codex: 'openai',
};

/** The agents of this computer with what the budget of each has left today. */
export function agentRoom(o: {
  detected: AgentsDetected;
  budgets: BudgetToday[];
  /** `BudgetService.paidLately`. */
  paid: Map<AgentTool, Set<Vendor>>;
  share: boolean;
  order?: TaskStep[];
  limits?: PlanLimit[];
}): RoomToday {
  return {
    share: o.share,
    ...(o.order?.length ? { order: o.order } : {}),
    budgets: o.budgets,
    ...(o.limits?.length ? { limits: o.limits } : {}),
    agents: AGENT_IDS.filter((id) => o.detected.agents[id].found).map((id) => {
      const { tool } = AGENTS[id];
      const paid = [...(o.paid.get(tool) ?? [])];
      // By what it was paid from here: with OpenCode, and Codex too, that depends on how it was set up.
      const vendor = paid.length > 1 ? null : (paid[0] ?? USUAL[tool] ?? null);
      return {
        id,
        vendor,
        budget: o.budgets.find((b) => b.vendor === vendor) ?? null,
        used: o.paid.has(tool),
      };
    }),
  };
}
