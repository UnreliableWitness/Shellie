import { readFile } from 'node:fs/promises';

/**
 * The terminal host's pid file: its pid on the first line, the runtime folder it runs from on the second (empty in
 * dev), so app cleanup keeps that folder while the host lives.
 */
export type PidFile = { pid: number; runtimeDir: string };

/** Whether a process runs (one of another user still counts). */
export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export const formatPidFile = (pid: number, runtimeDir: string): string =>
  `${pid}\n${runtimeDir}`;

/** The pid file's content; null when its first line is no pid. */
export function parsePidFile(text: string): PidFile | null {
  const [first = '', runtimeDir = ''] = text.split('\n');
  const pid = Number(first.trim());
  return Number.isInteger(pid) && pid > 0
    ? { pid, runtimeDir: runtimeDir.trim() }
    : null;
}

/** The pid file at `file`; null when it is missing, unreadable or holds no pid. */
export async function readPidFile(file: string): Promise<PidFile | null> {
  try {
    return parsePidFile(await readFile(file, 'utf8'));
  } catch {
    return null;
  }
}
