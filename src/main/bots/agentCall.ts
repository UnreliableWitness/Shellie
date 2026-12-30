import { botAgentOf, claudeModelOf } from '../../shared/bots';
import type { Platform } from '../platform/Platform';
import type { runWithInput } from '../services/prSummary';
import { claudeBotCall } from './claudeBot';
import { BotCallFailed, botCall } from './opencodeBot';

/**
 * One agent run of a bot with the agent its model names (`claude-code:sonnet` is Claude Code, `provider/model` is
 * OpenCode).
 */
export function agentCall(
  d: {
    platform: Pick<Platform, 'opencodeCommand' | 'claudeCommand'>;
    /** It MUST kill the process when `signal` aborts (`runWithInput` does). */
    run: typeof runWithInput;
    sessionModels: (sessionId: string) => string[] | Promise<string[]>;
    /** Another command line than plain `claude` (a fake in tests). */
    claudeBase?: string;
    /**
     * What the run used, when the agent itself reports it: said once when the run ends, well or not. Claude Code
     * does; OpenCode's use is read from its database afterwards, so it never calls this.
     */
    onUsed?: (used: { tokens: number; eur: number | null }) => void;
    /** What the run used so far, when the agent says it as it goes (Claude Code does). */
    onUsing?: (used: { tokens: number; eur: number | null }) => void;
  },
  o: Parameters<typeof botCall>[1],
): Promise<{ sessionId: string | null; others: string[] }> {
  if (botAgentOf(o.model) === 'opencode') return botCall(d, o);
  const model = claudeModelOf(o.model);
  if (!model)
    return Promise.reject(new BotCallFailed('Not a Claude Code model'));
  return claudeBotCall(
    {
      platform: d.platform,
      run: d.run,
      base: d.claudeBase,
      onUsed: d.onUsed,
      onUsing: d.onUsing,
    },
    { ...o, model },
  );
}
