import { execFile } from 'node:child_process';
import type { RunCommand } from './Platform';

/** The default `RunCommand`: `execFile` with a time limit; no window on Windows. */
export const run: RunCommand = (command, args, o) =>
  new Promise((resolve) => {
    execFile(
      command,
      args,
      { timeout: o.timeoutMs, windowsHide: true, encoding: 'utf8' },
      (err, stdout) => {
        const code =
          err === null
            ? 0
            : typeof (err as { code?: unknown }).code === 'number'
              ? (err as { code: number }).code
              : -1;
        resolve({ code, stdout: String(stdout ?? '') });
      },
    );
  });
