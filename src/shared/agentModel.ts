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
 * `provider/model`, or `claude-code:<sonnet|opus|haiku>` for Claude Code. One string, so "tested" stays one comparison.
 */
export type BotAgent = BrainAgent;
export const BOT_AGENTS: BotAgent[] = ['claude', 'opencode'];
export const BOT_AGENT_LABELS = BRAIN_AGENT_LABELS;
const CLAUDE_BOT = 'claude-code:';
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
export const botAgentOf = (model: string | null): BotAgent =>
  model?.startsWith(CLAUDE_BOT) ? 'claude' : 'opencode';
export const isOpencodeBot = (model: string | null): boolean =>
  model !== null && botAgentOf(model) === 'opencode';
/** A model a bot can run with: a Claude Code one or an OpenCode `provider/model`. */
export const isBotModel = (model: string): boolean =>
  botAgentOf(model) === 'claude'
    ? claudeModelOf(model) !== null
    : isOpencodeModel(model);
/** The model without its agent: "Sonnet", or OpenCode's own `provider/model`. */
export function botModelName(model: string): string {
  const c = claudeModelOf(model);
  return c ? `${c[0].toUpperCase()}${c.slice(1)}` : model;
}
/** The model as a person reads it: "Claude Code · Sonnet", or OpenCode's own `provider/model`. */
export const botModelLabel = (model: string): string =>
  botAgentOf(model) === 'claude'
    ? claudeModelOf(model)
      ? `${BOT_AGENT_LABELS.claude} · ${botModelName(model)}`
      : BOT_AGENT_LABELS.claude
    : model;

/**
 * A brain's agent and model as such a string; null while it leaves OpenCode's model to OpenCode, and while it is on an
 * agent only a newer Shellie knows: it has no model then that anybody chose.
 */
export const brainModelString = (
  o: Pick<BrainOptions, 'agent' | 'model' | 'opencodeModel' | 'newerAgent'>,
): string | null =>
  o.newerAgent
    ? null
    : o.agent === 'claude'
      ? `${CLAUDE_BOT}${o.model}`
      : opencodeModelArg(o.opencodeModel);
