import {
  opencodeAgents,
  projectConfigDisabled,
} from '../attention/opencodeAgents';
import { lostConfig, opencodeConfigContent } from '../attention/opencodePlugin';
import type { RunHub } from '../secrets/RunHub';
import { agentRunEnv } from '../secrets/shim';
import type { UsageReceiver } from '../usage/UsageReceiver';
import type { LaunchContext, LaunchDef } from './agentLaunch';

/** The environment of a tab only main knows: the attention route, `shellie run` for agents, and OpenCode's config. */
export function createTerminalEnv(d: {
  receiverPort: () => number;
  receiver: Pick<UsageReceiver, 'status'>;
  attentionEnv: () => Record<string, string>;
  runs: Pick<RunHub, 'tokenFor'>;
  shimDir: string;
  /** Whether the shims are written; asked at each spawn, as they are written while the app starts. */
  shimsReady: () => boolean;
  /** Shellie's OpenCode plugin file; null until it is written. */
  opencodePlugin: () => string | null;
  /** The file with a task's context for OpenCode, written for this start; undefined when it could not be. */
  opencodeTaskInstructions: (
    taskId: string,
    context: string,
  ) => string | undefined;
}): (def: LaunchDef, ctx: LaunchContext) => Record<string, string> {
  return (def, ctx) => {
    const port = d.receiverPort();
    const env: Record<string, string> = {
      ...d.attentionEnv(),
      // Agent tabs only: their task's `shellie run` link and the shim on PATH.
      ...(d.shimsReady()
        ? agentRunEnv(def.kind, {
            url: `http://127.0.0.1:${port}/v1/run`,
            // Down only once a bind failed: before the first start the receiver is about to listen.
            listening:
              d.receiver.status.listening || d.receiver.status.error === null,
            token: d.runs.tokenFor(ctx.taskId),
            shimDir: d.shimDir,
            env: process.env,
          })
        : {}),
    };
    if (def.kind === 'opencode') {
      // The deny entries do not depend on the plugin loading.
      const content = opencodeConfigContent(
        process.env.OPENCODE_CONFIG_CONTENT,
        d.opencodePlugin(),
        ctx.context
          ? d.opencodeTaskInstructions(ctx.taskId, ctx.context)
          : undefined,
        ctx.denyPaths,
        ctx.brainDir,
        ctx.worktrees,
        ctx.brainAgent,
        ctx.folders,
        // OpenCode does not read the project's own agents then: an entry for one would make it.
        opencodeAgents(
          ctx.withoutProjectConfig || projectConfigDisabled()
            ? []
            : (ctx.worktrees ?? []),
        ),
      );
      if (content) env.OPENCODE_CONFIG_CONTENT = content;
      else if (
        process.env.OPENCODE_CONFIG_CONTENT &&
        (ctx.denyPaths?.length ||
          ctx.brainDir ||
          ctx.folders ||
          d.opencodePlugin())
      )
        console.warn(
          `[terminals] OPENCODE_CONFIG_CONTENT is not a JSON object; OpenCode starts without Shellie's config (${lostConfig(ctx.denyPaths?.length ?? 0, Boolean(ctx.brainDir), Boolean(ctx.folders))})`,
        );
    }
    return env;
  };
}
