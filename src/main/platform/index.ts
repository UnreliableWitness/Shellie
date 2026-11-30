import { darwinKillTree, darwinPlatform } from './darwin';
import type { Platform } from './Platform';
import { which } from './which';
import { windowsKillTree, windowsPlatform } from './windows';

/** This OS's `Platform.killTree`, for code that runs processes without a Platform at hand (git, headless agents). */
export const killTree: Platform['killTree'] = (pid, kill, done) =>
  (process.platform === 'win32' ? windowsKillTree : darwinKillTree)(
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
