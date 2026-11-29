import { z } from 'zod';

/** The agent CLIs Shellie counts usage, time and cost for, in the order they are shown. */
export const AGENT_TOOLS = ['claude-code', 'copilot-cli', 'opencode'] as const;
export type AgentTool = (typeof AGENT_TOOLS)[number];
export const AgentToolSchema = z.enum(AGENT_TOOLS);

/** Each tool's full name. */
export const TOOL_NAME: Record<AgentTool, string> = {
  'claude-code': 'Claude Code',
  'copilot-cli': 'Copilot CLI',
  opencode: 'OpenCode',
};

/** Each tool's short name (a chart bin, a legend's "(Copilot)"). */
export const TOOL_SHORT: Record<AgentTool, string> = {
  'claude-code': 'Claude',
  'copilot-cli': 'Copilot',
  opencode: 'OpenCode',
};

/** Each tool's chart colour. */
export const TOOL_COLOR: Record<AgentTool, string> = {
  'claude-code': 'var(--chart-claude)',
  'copilot-cli': 'var(--chart-copilot)',
  opencode: 'var(--chart-opencode)',
};
