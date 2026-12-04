import type { TelemetryProps } from '../../shared/telemetry';
import type { TerminalManager } from '../services/TerminalManager';
import type { TerminalHostClient } from './client';
import type { HostTerminal } from './protocol';

/** What reattach needs of the terminal host's client. */
export type ReattachClient = Pick<TerminalHostClient, 'connect' | 'discard'>;

/** The host's terminals a tab or brain still claims (adopted), and the rest (ended). */
export function claimTerminals(
  list: HostTerminal[],
  claimed: (id: string) => boolean,
): { adopt: HostTerminal[]; kill: HostTerminal[] } {
  const adopt: HostTerminal[] = [];
  const kill: HostTerminal[] = [];
  for (const t of list) (claimed(t.meta.id) ? adopt : kill).push(t);
  return { adopt, kill };
}

/**
 * At launch, before the main window loads: takes over the terminals a terminal host kept running while the app was
 * away. Those an open tab or a brain claims are adopted; the rest are ended (a closed tab is not running). No host
 * running is not a failure: nothing is sent. When the host does not answer in `timeoutMs`, or an adopt fails, the
 * manager lets go of what it took (the terminals keep running in the host) and the window opens without them.
 */
export async function reattach(o: {
  client: ReattachClient;
  terminals: Pick<TerminalManager, 'adopt' | 'detachAll'>;
  claimed: (id: string) => boolean;
  timeoutMs: number;
  track(event: string, props?: TelemetryProps): void;
  log?(line: string, error?: unknown): void;
}): Promise<void> {
  const log = o.log ?? ((line, error) => console.error(line, error));
  let gaveUp = false;
  const work = async () => {
    const list = await o.client.connect();
    if (!list || gaveUp) return;
    const { adopt, kill } = claimTerminals(list, o.claimed);
    for (const t of adopt) {
      if (gaveUp) return;
      await o.terminals.adopt(t);
    }
    if (gaveUp) return;
    for (const t of kill) o.client.discard(t);
    o.track('terminalHost.reattached', {
      terminals: adopt.length,
      exitedMeanwhile: adopt.filter((t) => t.exited).length,
    });
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), o.timeoutMs);
  });
  try {
    const job = work();
    // Once given up, its late failure is of no interest.
    job.catch(() => {});
    const result = await Promise.race([job, timeout]);
    if (result !== 'timeout') return;
    gaveUp = true;
    o.terminals.detachAll();
    log('[terminals] reattach failed', new Error('timed out'));
    o.track('terminalHost.connectFailed', { reason: 'timeout' });
  } catch (e) {
    gaveUp = true;
    o.terminals.detachAll();
    log('[terminals] reattach failed', e);
    o.track('terminalHost.connectFailed', { reason: 'refused' });
  } finally {
    clearTimeout(timer);
  }
}
