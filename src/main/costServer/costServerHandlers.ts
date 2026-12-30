import { type CostServerStatus, validServerUrl } from '../../shared/costServer';
import { errorMessage } from '../../shared/errors';
import type { Events, Handlers } from '../../shared/ipc';
import type { Telemetry } from '../telemetry/AppInsightsClient';
import { CostServerError, hello as costServerHello } from './client';
import type { CostSender } from './CostSender';
import type { CostServerStore } from './CostServerStore';

type CostServerChannels =
  | 'costServer:status'
  | 'costServer:connect'
  | 'costServer:disconnect';

export type CostServerDeps = {
  store: Pick<CostServerStore, 'get' | 'set' | 'clear' | 'setBudgets'>;
  sender: Pick<CostSender, 'onConnected' | 'onDisconnected' | 'status'>;
  /** Defaults to the real client's `hello`. */
  hello?: typeof costServerHello;
  /** A fresh ledger pass, so stored records carry the saved email before the sender starts over. */
  ledgerPass?: () => Promise<void>;
};

/** What Settings › Cost server says when `hello` fails. */
const COST_SERVER_ERRORS: Record<CostServerError['kind'], string> = {
  network: "Can't reach the server.",
  auth: 'The server refused the key.',
  rejected: "That address isn't a Shellie cost server.",
  server: 'The server had a problem. Try again later.',
};

export function createCostServerHandlers(d: {
  /** Absent in tests that don't care: nothing is connected. */
  costServer?: CostServerDeps;
  telemetry: Pick<Telemetry, 'event'>;
  broadcast: <K extends keyof Events>(event: K, payload: Events[K]) => void;
}): Pick<Handlers, CostServerChannels> {
  const costServerStatus = (): CostServerStatus =>
    d.costServer?.sender.status() ?? {
      connected: false,
      url: null,
      email: null,
      lastSentAt: null,
      waiting: 0,
      error: null,
      budgets: null,
    };

  return {
    'costServer:status': async () => costServerStatus(),
    'costServer:connect': async (c) => {
      const cs = d.costServer;
      if (!cs) throw new Error('The cost server is not available');
      const conn = {
        url: c.url.trim(),
        email: c.email.trim(),
        key: c.key.trim(),
      };
      // An empty key keeps the saved one (it never goes to the renderer), but only for the same server.
      const saved = conn.key ? null : cs.store.get();
      if (saved && saved.url === conn.url) conn.key = saved.key;
      // The error is the attempt's: the old connection (still saved) is not shown as fine next to it.
      const failed = (error: string): CostServerStatus => ({
        ...cs.sender.status(),
        connected: false,
        error,
      });
      // The client does not check the address, and the key must never go to plain http elsewhere.
      if (!validServerUrl(conn.url)) return failed('Use an https:// address.');
      if (!conn.email) return failed('Enter your email.');
      if (!conn.key) return failed('Enter the company key.');
      let answer: Awaited<ReturnType<typeof costServerHello>>;
      try {
        answer = await (cs.hello ?? costServerHello)(conn);
      } catch (err) {
        const kind = err instanceof CostServerError ? err.kind : 'network';
        d.telemetry.event('costServer.connectFailed', { kind });
        return failed(COST_SERVER_ERRORS[kind]);
      }
      try {
        await cs.store.set(conn);
      } catch (err) {
        return failed(errorMessage(err));
      }
      await cs.store.setBudgets(answer.budgets);
      await cs.ledgerPass?.();
      await cs.sender.onConnected();
      d.telemetry.event('costServer.connected');
      const st = costServerStatus();
      d.broadcast('costServer:changed', st);
      return st;
    },
    'costServer:disconnect': async () => {
      const cs = d.costServer;
      if (!cs) throw new Error('The cost server is not available');
      await cs.store.clear();
      cs.sender.onDisconnected();
      d.telemetry.event('costServer.disconnected');
      const st = costServerStatus();
      d.broadcast('costServer:changed', st);
      return st;
    },
  };
}
