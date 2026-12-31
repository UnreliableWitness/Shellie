import { GitError } from '../services/GitClient';

/** The code of a failure or of its cause (`EACCES`, `git 128`); null when it has none. */
export function failureCode(e: unknown): string | null {
  if (e instanceof GitError && e.code !== null) return `git ${e.code}`;
  const codeOf = (x: unknown) => (x as NodeJS.ErrnoException | null)?.code;
  // Git that did not start at all, and a file that cannot be read, can have the code in their cause.
  return codeOf(e) ?? codeOf((e as Error | null)?.cause) ?? null;
}

/**
 * Logs a failure the app goes on after. Of a git or a disk error only the code: its message names files, and what the
 * app logs as an error is reported.
 */
export function logFailed(what: string, e: unknown): void {
  const code = failureCode(e);
  if (code !== null || e instanceof GitError)
    console.error(`${what}: ${code ?? 'git'}`);
  else console.error(what, e);
}
