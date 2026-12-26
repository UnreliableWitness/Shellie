import { z } from 'zod';
import { AGENTS, type AgentCard } from './agents';

/** The agent CLIs Shellie counts usage, time and cost for, in the order they are shown. */
export const AGENT_TOOLS = [
  'claude-code',
  'copilot-cli',
  'opencode',
  'codex',
] as const;
export type AgentTool = (typeof AGENT_TOOLS)[number];
export const AgentToolSchema = z.enum(AGENT_TOOLS);

/** A value for every tool: zeros to add to, or something read per tool. */
export const perTool = <T>(of: (tool: AgentTool) => T): Record<AgentTool, T> =>
  Object.fromEntries(AGENT_TOOLS.map((t) => [t, of(t)])) as Record<
    AgentTool,
    T
  >;

const ofCard = (of: (card: AgentCard) => string): Record<AgentTool, string> =>
  perTool((tool) => of(Object.values(AGENTS).find((a) => a.tool === tool)!));

/** Each tool's full name. */
export const TOOL_NAME = ofCard((a) => a.tab);

/** Each tool's short name (a chart bin, a legend's "(Copilot)"). */
export const TOOL_SHORT = ofCard((a) => a.short);

/** Each tool's chart colour. */
export const TOOL_COLOR = ofCard((a) => a.color);
