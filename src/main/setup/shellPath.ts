import { spawn } from 'node:child_process';
import { killGroup } from '../platform';
import type { Command, Platform } from '../platform/Platform';

const SHELL_TIMEOUT_MS = 10_000;

/**
 * What the command printed, or null when it failed or took too long. In a session of its own: an interactive shell
 * would else take over the terminal a dev run was started from.
 */
export function readShell(
  cmd: Command,
  env: NodeJS.ProcessEnv,
  timeoutMs = SHELL_TIMEOUT_MS,
): Promise<string | null> {
  return new Promise((resolve) => {
    const child = spawn(cmd.command, cmd.args, {
      env,
      detached: true,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    let out = '';
    const settle = (answer: string | null) => {
      clearTimeout(timer);
      resolve(answer);
    };
    const timer = setTimeout(() => {
      child.stdout.destroy();
      killGroup(
        child.pid,
        () => child.kill('SIGKILL'),
        () => settle(null),
      );
    }, timeoutMs);
    child.stdout.setEncoding('utf8').on('data', (t: string) => (out += t));
    child.on('error', () => settle(null));
    child.on('close', (code) => settle(code === 0 ? out : null));
  });
}

function append(env: NodeJS.ProcessEnv, dirs: string[]): void {
  const have = (env.PATH ?? '').split(':').filter(Boolean);
  // Absolute only: a relative folder would be looked up in whatever worktree a command runs in.
  const extra = dirs.filter((d) => d.startsWith('/'));
  env.PATH = [...new Set([...have, ...extra])].join(':');
}

/**
 * macOS: an app opened from the Dock has a bare PATH, and the login shells Shellie starts do not read `.zshrc`, where
 * many installers (Claude Code's, nvm) put their folder. Adds those folders at the end of `env.PATH`; a login shell
 * keeps what it is given, so tabs, setup commands and checks all find them. The known folders are there when this
 * returns, the shell's own once the promise resolves. Never rejects.
 */
export async function addShellPath(
  platform: Pick<Platform, 'shellPath'>,
  env: NodeJS.ProcessEnv = process.env,
  read: typeof readShell = readShell,
): Promise<void> {
  const from = platform.shellPath;
  if (!from) return;
  append(env, from.known);
  const out = await read(from.probe, env).catch(() => null);
  const at = out?.lastIndexOf(from.marker) ?? -1;
  if (out === null || at < 0) return;
  const line = out
    .slice(at + from.marker.length)
    .trim()
    .split('\n')[0];
  append(env, line.split(':'));
}
