import { statSync } from 'node:fs';
import path from 'node:path';
import { GIT_MISSING_START } from '../../shared/setup';
import { which } from '../platform/which';

const isFile = (p: string): boolean => {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
};

/** Said when git cannot be started at all (`spawn git ENOENT`), in words that say what to do. */
export const GIT_MISSING =
  process.platform === 'win32'
    ? `${GIT_MISSING_START}, or Shellie can't find it. Install Git for Windows (https://git-scm.com/download/win), then quit and reopen Shellie.`
    : `${GIT_MISSING_START}, or Shellie can't find it. Install git (on a Mac: "xcode-select --install"), then quit and reopen Shellie.`;

/**
 * The git to run: from PATH, else (Windows) where Git for Windows installs itself. An installer that left PATH alone,
 * or a PATH changed after Shellie started, still finds it. Null when there is none.
 */
export function findGit(
  env: NodeJS.ProcessEnv = process.env,
  exists: (p: string) => boolean = isFile,
  platform: NodeJS.Platform = process.platform,
): string | null {
  const onPath = which('git', env, exists, platform);
  if (onPath || platform !== 'win32') return onPath;
  const roots = [
    env.ProgramW6432,
    env.ProgramFiles,
    env['ProgramFiles(x86)'],
    env.LOCALAPPDATA && path.win32.join(env.LOCALAPPDATA, 'Programs'),
  ].filter((r): r is string => !!r);
  for (const root of roots) {
    const full = path.win32.join(root, 'Git', 'cmd', 'git.exe');
    if (exists(full)) return full;
  }
  return null;
}

let found: string | null = null;

/** The git command for execFile; looked up until one is found, then kept. Bare `git` when none is found yet. */
export function gitCommand(): string {
  return (found ??= findGit()) ?? 'git';
}
