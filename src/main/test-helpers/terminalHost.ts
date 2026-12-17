import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as pty from 'node-pty';
import { TerminalHostClient } from '../terminalHost/client';
import { hostFiles } from '../terminalHost/endpoint';
import {
  createTerminalHost,
  type TerminalHostCore,
} from '../terminalHost/host';
import { TERMINAL_HOST_VERSION } from '../terminalHost/protocol';
import { serveTerminalHost } from '../terminalHost/server';

/**
 * The terminal host in this process, with real node-pty, serving on a socket in `dir`. The client's `launch` starts
 * it; `stop` closes the server and ends its terminals, as when the host goes away. `newClient` makes another client
 * for the same host, as after a restart of main.
 */
export function inProcessTerminalHost(
  dir: string,
  o: {
    launch?: () => Promise<void>;
    connectTimeoutMs?: number;
    onStartTimeout?: () => void;
  } = {},
) {
  const files = hostFiles(dir, {
    version: TERMINAL_HOST_VERSION,
    dev: false,
    platform: process.platform,
  });
  let server: { close(): Promise<void> } | null = null;
  let core: TerminalHostCore | null = null;
  let launches = 0;
  const launch = async () => {
    launches++;
    core = createTerminalHost(pty, {
      now: () => Date.now(),
      setTimer: setTimeout,
      clearTimer: clearTimeout,
      exit: () => {},
    });
    server = await serveTerminalHost(core, files);
  };
  const newClient = () =>
    new TerminalHostClient({
      files,
      launch: o.launch ?? launch,
      connectTimeoutMs: o.connectTimeoutMs,
      onStartTimeout: o.onStartTimeout,
    });
  return {
    files,
    /** Starts the host as the default launch does (for a custom `launch` that starts it itself). */
    start: launch,
    client: newClient(),
    newClient,
    launches: () => launches,
    async stop() {
      const s = server;
      const c = core;
      server = null;
      core = null;
      await s?.close();
      // The core's timers and ptys would outlive the test: shut it down.
      c?.connect(() => {}).receive({ t: 'shutdown' });
    },
  };
}

/**
 * In-process terminal hosts, each in its own temp dir, for tests that only need a working host: `client()` gives a
 * new host's client, `stopAll()` stops them all (ending their terminals) and removes the dirs.
 */
export function tempTerminalHosts() {
  const hosts: {
    host: ReturnType<typeof inProcessTerminalHost>;
    dir: string;
  }[] = [];
  return {
    client(): TerminalHostClient {
      const dir = mkdtempSync(path.join(os.tmpdir(), 'shellie-th-'));
      const host = inProcessTerminalHost(dir);
      hosts.push({ host, dir });
      return host.client;
    },
    async stopAll(): Promise<void> {
      for (const { host, dir } of hosts.splice(0)) {
        await host.stop();
        rmSync(dir, { recursive: true, force: true });
      }
    },
  };
}
