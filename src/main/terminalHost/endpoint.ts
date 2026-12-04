import { createHash } from 'node:crypto';
import path from 'node:path';

/**
 * Where the terminal host listens and keeps its files. One host per protocol version and flavour, so a dev app never
 * takes over the installed app's host.
 */
export function hostFiles(
  userData: string,
  o: { version: number; dev: boolean; platform: NodeJS.Platform },
) {
  const dir = path.join(userData, 'terminal-host');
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
