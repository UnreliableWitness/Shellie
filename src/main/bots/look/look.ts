import { FOUND_LIMITS, type LookedAsk } from '../../../shared/botLook';
import type { AzureEnvironment } from '../../../shared/brainAzure';
import { AzError, type AzRun } from '../../brain/azure/az';
import { obj } from '../report';
import { LookFailed, logsOf, readLog, type LookLog } from './azureLook';
import { cleanLine } from './cleanLine';
import { startLookServer, type LookServer } from './lookServer';

export type LookDeps = {
  /** The environments a person let this bot look at, on this computer. */
  environments: (project: string, bot: string) => Promise<AzureEnvironment[]>;
  az: AzRun;
  fetcher: typeof fetch;
};

/** Opens the way to the logs of these environments; null when there is no log. `asked` hears each thing that is read. */
export async function openLook(
  d: Pick<LookDeps, 'az' | 'fetcher'>,
  environments: AzureEnvironment[],
  asked: (ask: LookedAsk) => void,
  signal: AbortSignal,
): Promise<LookServer | null> {
  const logs = new Map<string, { log: LookLog; subscriptionId: string }>();
  let problem: unknown = null;
  for (const e of environments)
    try {
      for (const log of await logsOf(d.az, e, signal))
        logs.set(`${e.name}/${log.name}`, {
          log,
          subscriptionId: e.subscriptionId,
        });
    } catch (x) {
      signal.throwIfAborted();
      problem = x;
    }
  if (logs.size === 0) {
    if (problem === null) return null;
    throw new LookFailed(
      problem instanceof AzError && problem.problem === 'signed-out'
        ? 'This computer is not signed in to Azure.'
        : problem instanceof AzError && problem.problem === 'missing'
          ? 'Azure CLI is not installed on this computer.'
          : 'The logs in Azure could not be listed.',
    );
  }
  return startLookServer({
    logs: [...logs.keys()],
    read: (ask) => {
      const at = logs.get(ask.log);
      if (!at) throw new LookFailed('There is no such log.');
      asked({
        log: ask.log,
        question: ask.question,
        hours: ask.hours,
        word: ask.word ?? null,
        at: new Date().toISOString(),
      });
      return readLog(
        { run: d.az, fetcher: d.fetcher },
        at.subscriptionId,
        at.log,
        ask,
        signal,
      );
    },
  });
}

/** What the agent says it found, cleaned once more: it can have seen what no rule knows, and wrote it itself. */
export function readFound(report: string): { found: string | null } | null {
  let said: unknown;
  try {
    said = obj(JSON.parse(report))?.found;
  } catch {
    return null;
  }
  if (said === null) return { found: null };
  if (typeof said !== 'string') return null;
  const lines = said
    .split(/\r?\n/)
    .map((l) => cleanLine(l, FOUND_LIMITS.line))
    .filter(Boolean)
    .slice(0, FOUND_LIMITS.lines);
  return { found: lines.join('\n') || null };
}

/**
 * Whether a line an agent printed holds what it read. Those are kept nowhere by Shellie: not in the run log and not on
 * the page.
 */
export function holdsWhatWasRead(line: string): boolean {
  try {
    const e = obj(JSON.parse(line));
    // Claude Code gives a tool's answer as a line of the user; OpenCode with the line that says the tool ran.
    return (
      e?.type === 'user' ||
      (e?.type === 'tool_use' &&
        String(obj(e.part)?.tool ?? '').startsWith('shellie'))
    );
  } catch {
    return true;
  }
}
