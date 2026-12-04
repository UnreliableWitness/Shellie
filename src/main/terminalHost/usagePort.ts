import type { UsageReceiver } from '../usage/UsageReceiver';
import type { TerminalHostClient } from './client';

/**
 * At launch, after the reattach: takes the usage port back from the terminal host and replays what it spooled while
 * Shellie was away. With a host connected, its spool lets go of the port first and the bind retries for `retryMs`;
 * without one, a port in use is another program's and is reported at once. Once the receiver listens, nothing else
 * writes the spool, so whatever it holds is replayed: also requests a host left before it exited or crashed.
 */
export async function takeBackUsagePort(o: {
  client: Pick<TerminalHostClient, 'connected' | 'releasePort'>;
  receiver: Pick<UsageReceiver, 'start' | 'replay'>;
  port: number;
  spoolDir: string;
  retryMs: number;
  log(line: string): void;
}): ReturnType<UsageReceiver['start']> {
  const hostConnected = o.client.connected;
  await o.client.releasePort();
  const status = await o.receiver.start(
    o.port,
    hostConnected ? { retryMs: o.retryMs } : {},
  );
  if (!status.listening) return status;
  const { replayed, failed } = await o.receiver.replay(o.spoolDir);
  if (replayed + failed > 0)
    o.log(
      `[usage] replayed ${replayed} request(s) sent while Shellie was away; ${failed} kept for the next launch`,
    );
  return status;
}
