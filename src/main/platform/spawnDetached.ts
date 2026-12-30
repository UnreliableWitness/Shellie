import { spawn } from 'node:child_process';
import type { Platform } from './Platform';

/**
 * `Platform.spawnDetached` for both platforms. `detached`: its own process group (on Windows outside main's console),
 * so closing the app does not take it down.
 */
export const spawnDetached: Platform['spawnDetached'] = (file, args, o) => {
  // From main, not the helper process: a Windows job on the helper could end every terminal when the app quits.
  const child = spawn(file, args, {
    cwd: o.cwd,
    env: o.env,
    detached: true,
    stdio: 'ignore',
    // No effect on macOS; every child_process call carries it (windowsHide.test.ts).
    windowsHide: true,
  });
  // A missing file fails later, as an event: unheard, it would crash the app. The caller sees no host answer.
  child.on('error', () => {});
  child.unref();
};
