import type { Handlers } from '../../shared/ipc';
import { AppInsightsClient } from '../telemetry/AppInsightsClient';
import { trackHandlerFailures } from '../telemetry/helpers';
import { reportLoggedErrors } from '../telemetry/loggedErrors';

/**
 * Everything the app would send while a test runs: failed calls and what is logged go through the real client. `call`
 * makes a call as the window does, and logs its failure as Electron does.
 */
export function sentTelemetry() {
  const bodies: string[] = [];
  const client = new AppInsightsClient({
    connectionString:
      'InstrumentationKey=00000000-1111-2222-3333-444444444444;IngestionEndpoint=https://example.invalid/',
    enabled: () => true,
    flushIntervalMs: 0,
    context: {
      appVersion: '1.0.0',
      os: 'darwin',
      osVersion: '1',
      arch: 'arm64',
      electronVersion: '1',
      packaged: true,
      installId: 'i',
      sessionId: 's',
    },
    fetch: (async (_url: string, init: RequestInit) => {
      bodies.push(String(init.body));
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch,
  });
  const undo = reportLoggedErrors(() => client);
  return {
    client,
    async call(
      channel: string,
      fn: () => Promise<unknown>,
    ): Promise<string | null> {
      const wrapped = trackHandlerFailures(
        { [channel]: fn } as unknown as Handlers,
        client,
      ) as unknown as Record<string, () => Promise<unknown>>;
      try {
        await wrapped[channel]();
        return null;
      } catch (e) {
        console.error(`Error occurred in handler for '${channel}':`, e);
        return (e as Error).message;
      }
    },
    /** All of it as text, and how many exceptions there were. */
    async sent(): Promise<{ text: string; exceptions: number }> {
      await client.flush();
      const text = bodies.join('\n');
      return {
        text,
        exceptions: text.split('"baseType":"ExceptionData"').length - 1,
      };
    },
    undo,
  };
}
