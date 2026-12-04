import { createHash } from 'node:crypto';
import path from 'node:path';
import { TERMINAL_HOST_VERSION } from './protocol';

/**
 * The terminal host's folder: its runtime copies, token, pid, spool and log. A packaged Windows app keeps it in
 * `%LOCALAPPDATA%\Shellie`, out of the roaming profile (a runtime copy is some 90 MB, and the files are this machine's
 * only); everywhere else (macOS, a dev app) it is `<userData>/terminal-host`.
 */
export function terminalHostRoot(o: {
  userData: string;
  platform: NodeJS.Platform;
  packaged: boolean;
  env: NodeJS.ProcessEnv;
}): string {
  const local = o.env.LOCALAPPDATA;
  if (o.packaged && o.platform === 'win32' && local)
    return path.win32.join(local, 'Shellie', 'terminal-host');
  return path.join(o.userData, 'terminal-host');
}

/**
 * Where the terminal host listens and keeps its files. One host per protocol version and flavour, so a dev app never
 * takes over the installed app's host. `dir` is the host's folder (`terminalHostRoot`); the pipe name always comes
 * from `userData`.
 */
export function hostFiles(
  userData: string,
  o: {
    version: number;
    dev: boolean;
    platform: NodeJS.Platform;
    dir?: string;
  },
) {
  const dir = o.dir ?? path.join(userData, 'terminal-host');
  const name = `v${o.version}${o.dev ? '-dev' : ''}`;
  // A pipe lives in a machine-wide namespace: hash the user data folder so the name does not reveal it.
  const hash = createHash('sha256').update(userData).digest('hex').slice(0, 12);
  return {
    dir,
    address:
      o.platform === 'win32'
        ? `\\\\.\\pipe\\shellie-terminal-host-${hash}-${name}`
        : path.join(dir, `${name}.sock`),
    token: path.join(dir, `${name}.token`),
    pid: path.join(dir, `${name}.pid`),
    spool: path.join(dir, 'otlp-spool'),
  };
}

/**
 * This app's terminal host: its folder (`terminalHostRoot`) and the files of the host for this protocol version (a
 * dev app has its own host, apart from the installed app's).
 */
export function terminalHostLocation(o: {
  userData: string;
  packaged: boolean;
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
}): { root: string; files: ReturnType<typeof hostFiles> } {
  const root = terminalHostRoot(o);
  return {
    root,
    files: hostFiles(o.userData, {
      version: TERMINAL_HOST_VERSION,
      dev: !o.packaged,
      platform: o.platform,
      dir: root,
    }),
  };
}
