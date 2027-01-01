import { AGENTS } from './agents';
import {
  BRAIN_AGENT_LABELS,
  isBrainModel,
  isOpencodeModel,
  opencodeModelArg,
  type BrainAgent,
  type BrainModel,
  type BrainOptions,
} from './brain';

/**
 * The agent and model a colleague's computer runs bots with, as one string in `BotsSettings.model`: an OpenCode
 * `provider/model`, `claude-code:<sonnet|opus|haiku>` for Claude Code, or `codex:<model>` for Codex. One string, so
 * "tested" stays one comparison.
 */
export type BotAgent = BrainAgent | 'codex';
export const BOT_AGENTS: BotAgent[] = ['claude', 'opencode', 'codex'];
export const BOT_AGENT_LABELS: Record<BotAgent, string> = {
  ...BRAIN_AGENT_LABELS,
  codex: AGENTS.codex.tab,
};
/** The agents that can build. */
export const BUILD_AGENTS = ['claude', 'opencode'] as const;
const CLAUDE_BOT = 'claude-code:';
export const CODEX_BOT = 'codex:';
/** Claude Code's models as bot model strings, in the order a person is offered them. */
export const CLAUDE_BOT_MODELS: string[] = (
  ['sonnet', 'opus', 'haiku'] satisfies BrainModel[]
).map((m) => `${CLAUDE_BOT}${m}`);
/** Claude Code's model of a bot model string; null when it is an OpenCode one (or names no model Claude Code has). */
export function claudeModelOf(model: string | null): BrainModel | null {
  if (!model?.startsWith(CLAUDE_BOT)) return null;
  const m = model.slice(CLAUDE_BOT.length);
  return isBrainModel(m) ? m : null;
}
/** Codex's own name of a bot model string; null when it is another agent's, or no name (it goes on a command line). */
export function codexModelOf(model: string | null): string | null {
  if (!model?.startsWith(CODEX_BOT)) return null;
  const m = model.slice(CODEX_BOT.length);
  return /^\w[\w.-]*$/.test(m) ? m : null;
}
export const botAgentOf = (model: string | null): BotAgent =>
  model?.startsWith(CLAUDE_BOT)
    ? 'claude'
    : model?.startsWith(CODEX_BOT)
      ? 'codex'
      : 'opencode';
export const isOpencodeBot = (model: string | null): boolean =>
  model !== null && botAgentOf(model) === 'opencode';
const IS_MODEL: Record<BotAgent, (model: string) => boolean> = {
  claude: (model) => claudeModelOf(model) !== null,
  opencode: isOpencodeModel,
  codex: (model) => codexModelOf(model) !== null,
};
/** A model a bot can run with. */
export const isBotModel = (model: string): boolean =>
  IS_MODEL[botAgentOf(model)](model);
/** The agent of a model a brain can run with; null for any other. A brain does not run on Codex yet. */
export function brainAgentOf(model: string): BrainAgent | null {
  const agent = botAgentOf(model);
  return agent !== 'codex' && isBotModel(model) ? agent : null;
}
/** The model without its agent: "Sonnet", Codex's own name, or OpenCode's own `provider/model`. */
export function botModelName(model: string): string {
  const c = claudeModelOf(model);
  return c
    ? `${c[0].toUpperCase()}${c.slice(1)}`
    : (codexModelOf(model) ?? model);
}
/** The model as a person reads it: "Claude Code · Sonnet", "Codex · gpt-6", or OpenCode's own `provider/model`. */
export function botModelLabel(model: string): string {
  const agent = botAgentOf(model);
  if (agent === 'opencode') return model;
  const label = BOT_AGENT_LABELS[agent];
  return isBotModel(model) ? `${label} · ${botModelName(model)}` : label;
}

/**
 * A brain's agent and model as such a string; null while it leaves OpenCode's model to OpenCode, and while it is on an
 * agent only a newer Shellie knows: it has no model then that anybody chose.
 */
export function brainModelString(
  o: Pick<BrainOptions, 'agent' | 'model' | 'opencodeModel' | 'newerAgent'>,
): string | null {
  if (o.newerAgent) return null;
  switch (o.agent) {
    case 'claude':
      return `${CLAUDE_BOT}${o.model}`;
    case 'opencode':
      return opencodeModelArg(o.opencodeModel);
  }
}
