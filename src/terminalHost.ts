import { appendFileSync, mkdirSync, statSync, truncateSync } from 'node:fs';
import path from 'node:path';
import * as pty from 'node-pty';
import { hostFiles } from './main/terminalHost/endpoint';
import { createTerminalHost } from './main/terminalHost/host';
import { TERMINAL_HOST_VERSION } from './main/terminalHost/protocol';
import { serveTerminalHost } from './main/terminalHost/server';
import { spoolPort } from './main/terminalHost/spool';

// The terminal host: a detached process that owns the terminals so they outlive the app.
// Started as: terminalHost --user-data <dir> --host-dir <dir> --version <n> [--dev]
const argv = process.argv.slice(2);
const arg = (name: string) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const userData = arg('--user-data');
if (!userData || Number(arg('--version')) !== TERMINAL_HOST_VERSION)
  process.exit(2);

const files = hostFiles(userData, {
  version: TERMINAL_HOST_VERSION,
  dev: argv.includes('--dev'),
  platform: process.platform,
  // The folder main chose (terminalHostRoot); the pipe name still comes from the user data folder.
  dir: arg('--host-dir'),
});

const LOG_CAP = 1024 * 1024;
function log(line: string) {
  try {
    mkdirSync(files.dir, { recursive: true });
    const file = path.join(files.dir, 'host.log');
    try {
      if (statSync(file).size > LOG_CAP) truncateSync(file, 0);
    } catch {
      // No log yet.
    }
    appendFileSync(file, `${new Date().toISOString()} ${line}\n`);
  } catch {
    // Nowhere to log.
  }
}
process.on('uncaughtException', (e) => log(String(e?.stack ?? e)));

const core = createTerminalHost(pty, {
  now: () => Date.now(),
  setTimer: setTimeout,
  clearTimer: clearTimeout,
  exit: () => {
    void server.then((s) => s.close()).then(() => process.exit(0));
  },
  // While main is away, agent usage sent to its port is kept here for main to replay.
  spool: spoolPort({ dir: files.spool, retryMs: 3000, log }),
});
// The folder this file runs from (a runtime copy when packaged): named in the pid file so the app keeps it.
const server = serveTerminalHost(core, files, { runtimeDir: __dirname });
server.catch((e) => {
  log(String(e?.stack ?? e));
  process.exit(1);
});
