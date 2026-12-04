import { rmSync } from 'node:fs';
import type { AppSettings } from '../../shared/usage';
import { TerminalHostClient } from './client';
import type { hostFiles } from './endpoint';

type HostFiles = ReturnType<typeof hostFiles>;
type TerminalsOnQuit = AppSettings['terminalsOnQuit'];

/**
 * What a quit does with the running terminals: an update restart keeps them (Shellie comes back at once), a quit with
 * none running has nothing to ask, otherwise the setting decides.
 */
export function quitAction(o: {
  setting: TerminalsOnQuit;
  running: number;
  updateRestart: boolean;
}): TerminalsOnQuit {
  if (o.updateRestart) return 'keep';
  if (o.running === 0) return 'stop';
  return o.setting;
}

/** The quit question's text for `n` running terminals. */
export function quitQuestion(n: number) {
  return {
    message: `Keep ${n} terminal${n === 1 ? '' : 's'} running in the background?`,
    detail:
      'They keep running after Shellie quits, and Shellie picks them up when it starts again.',
    buttons: ['Keep running', 'Stop them'],
    checkboxLabel: "Don't ask again",
  };
}

/**
 * Windows uninstall: tells a running host to stop its terminals and exit (waiting at most `timeoutMs` for it to
 * answer), then removes the host's folder. Never throws.
 */
export async function stopHostForUninstall(o: {
  files: HostFiles;
  timeoutMs?: number;
}): Promise<void> {
  const timeoutMs = o.timeoutMs ?? 1000;
  const client = new TerminalHostClient({
    files: o.files,
    // Never start a host to stop it.
    launch: () => Promise.reject(new Error('Not launched on uninstall')),
    connectTimeoutMs: timeoutMs,
  });
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<void>((r) => (timer = setTimeout(r, timeoutMs)));
  try {
    await Promise.race([
      client.connect().then(async (terminals) => {
        if (terminals) await client.shutdown();
      }),
      timeout,
    ]);
  } catch {
    // The folder goes either way.
  } finally {
    clearTimeout(timer);
    client.detach();
  }
  try {
    rmSync(o.files.dir, { recursive: true, force: true });
  } catch {
    // A file the host still holds stays; the uninstaller removes the rest.
  }
}
