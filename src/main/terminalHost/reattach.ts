import type { TelemetryProps } from '../../shared/telemetry';
import { withTimeout } from '../async';
import type { TerminalManager } from '../services/TerminalManager';
import type { TerminalHostClient } from './client';
import type { HostTerminal } from './protocol';

/** What reattach needs of the terminal host's client. */
export type ReattachClient = Pick<TerminalHostClient, 'connect' | 'discard'>;

/** Whether `a` is the better of two terminals for one tab: a running one, then the newest. */
const better = (a: HostTerminal, b: HostTerminal) =>
  a.exited !== b.exited ? !a.exited : a.n > b.n;

/**
 * The host's terminals a tab or brain still claims (adopted), and the rest (ended). One terminal per tab id: a host
 * can hold two for one tab (a tab respawned after a reattach that timed out); the other one is ended.
 */
export function claimTerminals(
  list: HostTerminal[],
  claimed: (id: string) => boolean,
): { adopt: HostTerminal[]; kill: HostTerminal[] } {
  const best = new Map<string, HostTerminal>();
  for (const t of list) {
    if (!claimed(t.meta.id)) continue;
    const cur = best.get(t.meta.id);
    if (!cur || better(t, cur)) best.set(t.meta.id, t);
  }
  const adopt: HostTerminal[] = [];
  const kill: HostTerminal[] = [];
  for (const t of list) (best.get(t.meta.id) === t ? adopt : kill).push(t);
  return { adopt, kill };
}

/**
 * At launch, before the main window loads: takes over the terminals a terminal host kept running while the app was
 * away. Those an open tab or a brain claims are adopted; the rest are ended (a closed tab is not running). One that
 * cannot be adopted is ended too, and the others still are. No host running is not a failure: nothing is sent.
 * When the host does not answer in `timeoutMs`, the manager lets go of what it took (the terminals keep running in
 * the host) and the window opens without them. A tab started after that spawns a second terminal for its id in the
 * same host; the next launch keeps one of the two (`claimTerminals`).
 */
export async function reattach(o: {
  client: ReattachClient;
  terminals: Pick<TerminalManager, 'adopt' | 'detachAll'>;
  claimed: (id: string) => boolean;
  timeoutMs: number;
  track(event: string, props?: TelemetryProps): void;
  log?(line: string, error?: unknown): void;
}): Promise<void> {
  const log =
    o.log ??
    ((line, error) =>
      error === undefined ? console.error(line) : console.error(line, error));
  let gaveUp = false;
  const work = async () => {
    const list = await o.client.connect();
    if (!list || gaveUp) return;
    const { adopt, kill } = claimTerminals(list, o.claimed);
    // All at once: each waits for its own scrollback. One that fails is logged and ended with the unclaimed ones.
    const ok = await Promise.all(
      adopt.map((t) =>
        o.terminals.adopt(t).then(
          () => true,
          (e: unknown) => {
            if (!gaveUp) log('[terminals] could not reattach a terminal', e);
            return false;
          },
        ),
      ),
    );
    if (gaveUp) return;
    const adopted = adopt.filter((_, i) => ok[i]);
    kill.push(...adopt.filter((_, i) => !ok[i]));
    for (const t of kill) o.client.discard(t);
    o.track('terminalHost.reattached', {
      terminals: adopted.length,
      exitedMeanwhile: adopted.filter((t) => t.exited).length,
    });
  };
  try {
    const job = work();
    // Once given up, its late failure is of no interest.
    job.catch(() => {});
    const result = await withTimeout(
      job.then(() => 'done' as const),
      o.timeoutMs,
      () => 'timeout' as const,
    );
    if (result !== 'timeout') return;
    gaveUp = true;
    o.terminals.detachAll();
    log('[terminals] reattach failed');
    o.track('terminalHost.connectFailed', { reason: 'timeout' });
  } catch (e) {
    gaveUp = true;
    o.terminals.detachAll();
    log('[terminals] reattach failed', e);
    o.track('terminalHost.connectFailed', { reason: 'refused' });
  }
}
