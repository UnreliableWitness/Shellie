import type { Platform } from '../platform/Platform';
import type { ProbeRunner } from '../services/agentDetector';

const PROBE_TIMEOUT_MS = 10_000;

/** `%VAR%` from `env` (names compare without case); an unknown variable stays as written. */
function expand(entry: string, env: NodeJS.ProcessEnv): string {
  const byName = new Map(
    Object.entries(env).map(([k, v]) => [k.toLowerCase(), v]),
  );
  return entry.replace(
    /%([^%]+)%/g,
    (all, name: string) => byName.get(name.toLowerCase()) ?? all,
  );
}

const split = (path: string, env: NodeJS.ProcessEnv): string[] =>
  path
    .split(';')
    .map((e) => expand(e.trim(), env))
    .filter((e) => e !== '');

/** Entries are the same folder when they differ only in case or a trailing backslash. */
const keyOf = (entry: string): string =>
  entry.replace(/[\\/]+$/, '').toLowerCase();

/**
 * The PATH a new terminal would get: the machine entries, then the user's (with `%VAR%` expanded from `env`), then
 * entries only in `current` (what Shellie or the app added to its own PATH). The first spelling of a folder wins.
 */
export function mergedPath(
  machine: string,
  user: string,
  current: string,
  env: NodeJS.ProcessEnv,
): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of [
    ...split(machine, env),
    ...split(user, env),
    ...split(current, env),
  ]) {
    const key = keyOf(entry);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
  }
  return out.join(';');
}

/**
 * Windows: after an install, re-reads the PATH from the registry into `env`, so what was just installed is found
 * without restarting Shellie. False (and `env` untouched) where there is nothing to read or the read failed.
 */
export async function refreshPath(
  platform: Platform,
  run: ProbeRunner,
  env: NodeJS.ProcessEnv = process.env,
): Promise<boolean> {
  const probe = platform.pathProbe?.();
  if (!probe) return false;
  let result: { code: number; stdout: string };
  try {
    result = await run(probe, PROBE_TIMEOUT_MS);
  } catch {
    return false;
  }
  if (result.code !== 0) return false;
  const lines = result.stdout.split(/\r?\n/);
  const at = lines.indexOf('---');
  if (at < 0) return false;
  const machine = lines.slice(0, at).join('');
  const user = lines.slice(at + 1).join('');
  if (machine.trim() === '' && user.trim() === '') return false;
  const keys = ['Path', 'PATH'].filter((k) => env[k] !== undefined);
  const current = env[keys[0] ?? 'Path'] ?? '';
  const merged = mergedPath(machine, user, current, env);
  for (const k of keys.length > 0 ? keys : ['Path']) env[k] = merged;
  return true;
}
