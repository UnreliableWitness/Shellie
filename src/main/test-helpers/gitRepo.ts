import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  fakeAt,
  fakeGitMode,
  fakeGitSync,
  fakeInit,
  fakeRepo,
} from './fakeGit';
import { copyTemplateSync } from './gitTemplate';

const env = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
  GIT_TERMINAL_PROMPT: '0',
};

/** Temp folders created by makeRepo, removed by cleanupTempRepos. */
export const tempRoots: string[] = [];

/** Git in `cwd`; in a fake repository (fakeGit.ts), the fake's. */
export function git(cwd: string, ...args: string[]): string {
  if (fakeAt(cwd) || (fakeGitMode.on && args[0] === 'init'))
    return fakeGitSync(cwd, args);
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/**
 * A fresh repo with one commit on `main`, inside its own temp folder. Returns the real path (no /var symlink).
 * A copy of one built once per test file (see gitTemplate): every repo of a file starts at the same commit.
 */
export function makeRepo(name = 'repo'): string {
  if (fakeGitMode.on) {
    const dir = fakeRepo(name);
    tempRoots.push(path.dirname(dir));
    return dir;
  }
  const root = realpathSync.native(
    mkdtempSync(path.join(os.tmpdir(), 'shellie-git-')),
  );
  tempRoots.push(root);
  copyTemplateSync(`makeRepo:${name}`, root, (tpl) => {
    const repo = path.join(tpl, name);
    git(tpl, 'init', '-q', '-b', 'main', name);
    git(repo, 'config', 'core.autocrlf', 'false');
    git(repo, 'config', 'user.email', 'tests@shellie.local');
    git(repo, 'config', 'user.name', 'Shellie tests');
    commitFile(repo, 'README.md', '# test\n');
  });
  return path.join(root, name);
}

export function commitFile(
  repo: string,
  name: string,
  content: string,
  message = `add ${name}`,
): void {
  writeFileSync(path.join(repo, name), content);
  git(repo, 'add', name);
  git(repo, 'commit', '-q', '-m', message);
}

/** Commits a link at `at` that leads to `to`, as git keeps one: making one here would need a right on Windows. */
export function commitLink(repo: string, at: string, to: string): void {
  const file = path.join(path.dirname(repo), 'link-text');
  writeFileSync(file, to);
  const id = git(repo, 'hash-object', '-w', '--no-filters', file).trim();
  rmSync(file);
  git(repo, 'update-index', '--add', '--cacheinfo', `120000,${id},${at}`);
  git(repo, 'commit', '-q', '-m', `link ${at}`);
  git(repo, 'checkout', '-q', '--', at);
}

/** Adds a bare `origin` next to the repo and pushes main to it. Returns the bare path. */
export function addOrigin(repo: string): string {
  const root = path.dirname(repo);
  if (fakeAt(repo)) fakeInit(path.join(root, 'origin.git'), { bare: true });
  // Named, so the bare repository's HEAD is not this computer's `init.defaultBranch` (CI's is `master`).
  else git(root, 'init', '-q', '--bare', '-b', 'main', 'origin.git');
  const bare = path.join(root, 'origin.git');
  git(repo, 'remote', 'add', 'origin', bare);
  git(repo, 'push', '-q', '-u', 'origin', 'main');
  return bare;
}

/** Removes every temp folder created by makeRepo. */
export function cleanupTempRepos(): void {
  for (const root of tempRoots.splice(0))
    // Windows: a git or terminal process that just exited can hold the folder for a moment.
    rmSync(root, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 200,
    });
}
