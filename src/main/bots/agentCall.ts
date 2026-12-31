import { botAgentOf, claudeModelOf, codexModelOf } from '../../shared/bots';
import type { Platform } from '../platform/Platform';
import type { runWithInput } from '../agents/run';
import { claudeBotCall } from './claudeBot';
import { codexBotCall } from './codexBot';
import type { CodexHere } from './codexHere';
import { BotCallFailed, botCall } from './opencodeBot';

/**
 * One agent run of a bot with the agent its model names (`claude-code:sonnet` is Claude Code, `codex:gpt-6` Codex,
 * `provider/model` OpenCode).
 */
export function agentCall(
  d: {
    platform: Pick<
      Platform,
      'opencodeCommand' | 'claudeCommand' | 'codexCommand'
    >;
    /** It MUST kill the process when `signal` aborts (`runWithInput` does). */
    run: typeof runWithInput;
    sessionModels: (sessionId: string) => string[] | Promise<string[]>;
    /** Another command line than plain `claude` (a fake in tests). */
    claudeBase?: string;
    codex: CodexHere;
    /**
     * What the run used, when the agent itself reports it: said once when the run ends, well or not. Claude Code
     * and Codex do; OpenCode's use is read from its database afterwards, so it never calls this.
     */
    onUsed?: (used: { tokens: number; eur: number | null }) => void;
    /** What the run used so far, when the agent says it as it goes (all but OpenCode). */
    onUsing?: (used: { tokens: number; eur: number | null }) => void;
  },
  o: Parameters<typeof botCall>[1] & {
    /** Told the session while the run goes, by an agent whose session is needed when it fails too (Codex). */
    onSession?: (id: string) => void;
  },
): Promise<{ sessionId: string | null; others: string[] }> {
  const { platform, run, onUsed, onUsing } = d;
  const no = (why: string) => Promise.reject(new BotCallFailed(why));
  switch (botAgentOf(o.model)) {
    case 'opencode':
      return botCall(d, o);
    case 'claude': {
      const model = claudeModelOf(o.model);
      if (!model) return no('Not a Claude Code model');
      return claudeBotCall(
        { platform, run, base: d.claudeBase, onUsed, onUsing },
        { ...o, model },
      );
    }
    case 'codex': {
      const model = codexModelOf(o.model);
      if (!model) return no('Not a Codex model');
      // `apart` changes nothing here: a reason of Codex never quotes what the agent said.
      return codexBotCall(
        { platform, run, codex: d.codex, onUsed, onUsing },
        { ...o, model },
      );
    }
  }
}
