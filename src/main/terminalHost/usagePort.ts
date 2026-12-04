import type { UsageReceiver } from '../usage/UsageReceiver';
import type { TerminalHostClient } from './client';

/**
 * At launch, after the reattach: takes the usage port back from the terminal host and replays what it spooled while
 * Shellie was away. With a host connected, its spool lets go of the port first and the bind retries for `retryMs`;
 * without one, a port in use is another program's and is reported at once. Once the receiver listens, nothing else
 * writes the spool, so whatever it holds is replayed: also requests a host left before it exited or crashed.
 */
type Args = {
  client: Pick<TerminalHostClient, 'connected' | 'releasePort'>;
  receiver: Pick<UsageReceiver, 'start' | 'replay'>;
  port: number;
  spoolDir: string;
  retryMs: number;
  log(line: string): void;
};

export async function takeBackUsagePort(
  o: Args,
): ReturnType<UsageReceiver['start']> {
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

/**
 * After a launch whose bind failed: a reattach that timed out leaves the host serving the port. Its spool stops when
 * main connects again, so on each connect this tries again, one at a time, until the receiver listens.
 */
export function takeBackUsagePortOnConnect(
  o: Args & {
    client: Pick<
      TerminalHostClient,
      'connected' | 'releasePort' | 'onConnected'
    >;
    receiver: Pick<UsageReceiver, 'start' | 'replay' | 'status'>;
  },
  onListening: () => void = () => {},
): () => void {
  let busy = false;
  let done = false;
  const off = o.client.onConnected(() => {
    if (busy || done) return;
    // Listening meanwhile (the port was changed in Settings): nothing to take back.
    if (o.receiver.status.listening) {
      done = true;
      off();
      return;
    }
    busy = true;
    void takeBackUsagePort(o)
      .then((s) => {
        if (!s.listening) return;
        done = true;
        off();
        onListening();
      })
      .catch((e) =>
        o.log(`[usage] could not take the usage port back: ${String(e)}`),
      )
      .finally(() => (busy = false));
  });
  return off;
}
