import { app, utilityProcess, type UtilityProcess } from 'electron';
import type { GitHostStarter } from './client';
import type { FromGitHost } from './protocol';

/** Starts the git host (the bundled src/gitHost.ts) in an Electron utility process, once Electron is ready. */
export const utilityGitHost =
  (modulePath: string): GitHostStarter =>
  (on) => {
    let child: UtilityProcess | null = null;
    let killed = false;
    void app
      .whenReady()
      .then(() => {
        if (killed) return;
        child = utilityProcess.fork(modulePath, [], {
          serviceName: 'Shellie git',
        });
        child.on('message', (m: FromGitHost) => on.message(m));
        child.once('exit', (code) => {
          // 0: Shellie quits.
          if (code !== 0) console.error(`[git] the git host exited (${code})`);
          on.exit();
        });
      })
      .catch((e: unknown) => {
        console.error('[git] the git host could not start', e);
        on.exit();
      });
    return {
      post: (m) => child?.postMessage(m),
      kill: () => {
        killed = true;
        child?.kill();
      },
    };
  };
