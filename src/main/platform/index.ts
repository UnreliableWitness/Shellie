import { darwinKillGroup, darwinKillTree, darwinPlatform } from './darwin';
import type { Platform } from './Platform';
export { endMarked } from './leftovers';
import { which } from './which';
import { windowsKillTree, windowsPlatform } from './windows';

/** This OS's `Platform.killTree`, for code that runs processes without a Platform at hand (git, headless agents). */
export const killTree: Platform['killTree'] = (pid, kill, done) =>
  (process.platform === 'win32' ? windowsKillTree : darwinKillTree)(
    pid,
    kill,
    done,
  );

/**
 * Whether a process can be started in a group of its own (`detached`) for `killGroup`. Not on Windows: there
 * `detached` opens a console window, and `killTree` takes the whole tree anyway.
 */
export const ownGroupSpawn = process.platform !== 'win32';

/** Kills a process started in a group of its own with everything it started; on Windows the tree, as `killTree`. */
export const killGroup: Platform['killTree'] = (pid, kill, done) =>
  (process.platform === 'win32' ? windowsKillTree : darwinKillGroup)(
    pid,
    kill,
    done,
  );

export function createPlatform(env: NodeJS.ProcessEnv = process.env): Platform {
  if (process.platform === 'win32') {
    return windowsPlatform(env, { which: (n) => which(n, env) });
  }
  return darwinPlatform(env);
}
