import { z } from 'zod';
import { AGENT_IDS, AGENT_PICK_ORDER, AGENTS, type AgentId } from './agents';
import type { DefaultTerminals } from './terminals';

/** It goes on a command line, so never anything that could be read as a flag or by a shell. */
export const TaskModelSchema = z
  .string()
  .max(200)
  .regex(/^[A-Za-z0-9][\w./:@-]*$/);

/** An agent a new task can start on, and its model; null leaves the model to the agent. */
export const TaskStepSchema = z.object({
  agent: z.enum(AGENT_IDS),
  model: TaskModelSchema.nullable().catch(null),
});
export type TaskStep = z.infer<typeof TaskStepSchema>;

/** The most agents a person can put in a row for tasks. */
export const MAX_TASK_STEPS = 4;

/** The model per agent a task's tabs open with. */
export type AgentModels = Partial<Record<AgentId, string>>;
export const AgentModelsSchema = z.partialRecord(
  z.enum(AGENT_IDS),
  TaskModelSchema,
);

/** Claude Code's own names for its latest models. */
export const CLAUDE_TASK_MODELS = ['opus', 'sonnet', 'haiku', 'fable'];

/** A model as a person reads it: "Opus", "GPT-6.3-Astra", or OpenCode's own `provider/model`. */
export const taskModelName = (agent: AgentId, model: string): string =>
  agent === 'opencode'
    ? model
    : model
        .split('-')
        .map((w) =>
          w === 'gpt' ? 'GPT' : w.charAt(0).toUpperCase() + w.slice(1),
        )
        .join('-');

/** "Codex · GPT-6.3-Astra", or only the agent when it picks its model itself. */
export const stepLabel = (s: { agent: AgentId; model?: string | null }) =>
  s.model
    ? `${AGENTS[s.agent].tab} · ${taskModelName(s.agent, s.model)}`
    : AGENTS[s.agent].tab;

/** The agents ticked in Settings that get the task, in Shellie's order. */
export const tickedAgents = (ticked: DefaultTerminals): AgentId[] =>
  AGENT_PICK_ORDER.filter((id) => ticked[id] && AGENTS[id].briefed);

/**
 * The person's own order, with the agent ticked in Settings in front: the two are changed in two places, and the
 * agent a person ticks is always the one that goes first. Null without an order, or when a task opens no agent.
 */
export function orderFor(
  order: TaskStep[] | undefined,
  ticked: DefaultTerminals,
): TaskStep[] | null {
  const open = tickedAgents(ticked);
  if (!order?.length || open.length === 0) return null;
  if (open.includes(order[0]!.agent)) return order;
  const own = order.find((s) => s.agent === open[0]) ?? {
    agent: open[0]!,
    model: null,
  };
  return [own, ...order.filter((s) => s !== own)];
}

/** The model of each agent: that of its first place in the order. */
export function modelsOf(order: TaskStep[]): AgentModels {
  const models: AgentModels = {};
  const seen = new Set<AgentId>();
  for (const { agent, model } of order) {
    if (!seen.has(agent) && model) models[agent] = model;
    seen.add(agent);
  }
  return models;
}
