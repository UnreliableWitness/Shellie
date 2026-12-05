import { botAgentOf, claudeModelOf } from '../../shared/bots';
import type { Platform } from '../platform/Platform';
import type { runWithInput } from '../services/prSummary';
import { claudeBotCall } from './claudeBot';
import { BotCallFailed, botCall } from './opencodeBot';

/**
 * One agent run of a bot with the agent its model names (`claude-code:sonnet` is Claude Code, `provider/model` is
 * OpenCode). `used` is what the run itself reported: Claude Code says it when it ends, OpenCode's use is read from
 * its database afterwards (null here).
 */
export async function agentCall(
  d: {
    platform: Pick<Platform, 'opencodeCommand' | 'claudeCommand'>;
    /** It MUST kill the process when `signal` aborts (`runWithInput` does). */
    run: typeof runWithInput;
    sessionModels: (sessionId: string) => string[];
    /** Another command line than plain `claude` (a fake in tests). */
    claudeBase?: string;
    /** What a Claude Code run used, said once when it ends, well or not. */
    onClaudeUsed?: (used: { tokens: number; eur: number | null }) => void;
  },
  o: Parameters<typeof botCall>[1],
): Promise<{
  sessionId: string | null;
  others: string[];
  used: { tokens: number; eur: number | null } | null;
}> {
  if (botAgentOf(o.model) === 'opencode')
    return { ...(await botCall(d, o)), used: null };
  const model = claudeModelOf(o.model);
  if (!model) throw new BotCallFailed('Not a Claude Code model');
  return claudeBotCall(
    {
      platform: d.platform,
      run: d.run,
      ...(d.claudeBase ? { base: d.claudeBase } : {}),
      ...(d.onClaudeUsed ? { onUsed: d.onClaudeUsed } : {}),
    },
    { ...o, model },
  );
}
