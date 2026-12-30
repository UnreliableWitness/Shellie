import { promises as fs } from 'node:fs';
import path from 'node:path';
import { pathExists } from '../fsRetry';
import type { GitClient } from '../services/GitClient';
import { samePath } from '../paths';

export type Candidate = {
  repoPath: string;
  worktreePath: string;
  branch: string | null;
  mainCheckout: boolean;
};

/** The nearest folder at or above `p` that exists (a written file may be gone, its folder usually is not). */
async function existingDir(p: string): Promise<string | null> {
  let cur = path.resolve(p);
  for (;;) {
    try {
      if ((await fs.stat(cur)).isDirectory()) return cur;
    } catch {
      // keep walking up
    }
    const parent = path.dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
}

/** The worktree containing `p`; null when it is not in a git repo. repoPath is the main checkout. */
export async function resolveCandidate(
  git: GitClient,
  p: string,
): Promise<Candidate | null> {
  const dir = await existingDir(p);
  if (!dir) return null;
  const worktreePath = await git.toplevel(dir);
  if (!worktreePath) return null;
  try {
    const repoPath = path.dirname(await git.commonDir(dir));
    return {
      repoPath,
      worktreePath,
      branch: await git.currentBranch(dir),
      mainCheckout: samePath(worktreePath, repoPath),
    };
  } catch {
    return null;
  }
}

const SCAN_CONCURRENCY = 8;

const isGone = (e: unknown) =>
  ['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '');

const readTrimmed = async (...file: string[]) =>
  (await fs.readFile(path.join(...file), 'utf8')).trim();

/**
 * The git folder of the repository at `repoPath`, also when that is one of its linked worktrees (a scan meets those
 * beside the registered repos). Null for a submodule and anything unusual.
 */
async function sharedGitDir(repoPath: string): Promise<string | null> {
  const dotGit = path.join(repoPath, '.git');
  if ((await fs.stat(dotGit)).isDirectory()) return dotGit;
  const own = /^gitdir: (.+)$/.exec(await readTrimmed(dotGit))?.[1];
  if (!own) return null;
  const gitDir = path.resolve(repoPath, own);
  const common = path.resolve(gitDir, await readTrimmed(gitDir, 'commondir'));
  // Git names the main checkout after it; a bare repository's folder has another name.
  return path.basename(common) === '.git' ? common : null;
}

/**
 * The repo's checkouts on `branch`, the main one first, from the files git keeps: `.git/HEAD` for the main checkout,
 * `.git/worktrees/<name>/HEAD` and `gitdir` for each linked worktree. Saves a `git worktree list` for each of the
 * dozens of repos a scan looks at. Null whenever it cannot tell, so git decides.
 */
export async function checkoutsOn(
  repoPath: string,
  branch: string,
): Promise<string[] | null> {
  const want = `ref: refs/heads/${branch}`;
  try {
    const gitDir = await sharedGitDir(repoPath);
    if (gitDir === null) return null;
    const out: string[] = [];
    const head = await readTrimmed(gitDir, 'HEAD');
    // A reftable keeps the branches elsewhere and leaves this in HEAD.
    if (head === 'ref: refs/heads/.invalid') return null;
    if (head === want) {
      // Settings that make it bare or put its files elsewhere: git knows what that means.
      if (
        /^\s*(bare\s*=\s*true|worktree\s*=)/im.test(
          await readTrimmed(gitDir, 'config'),
        )
      )
        return null;
      // Git names its worktrees by their real path.
      out.push(await fs.realpath(path.dirname(gitDir)));
    }
    let names: string[];
    try {
      names = await fs.readdir(path.join(gitDir, 'worktrees'));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return out;
      throw e;
    }
    for (const name of names) {
      const at = path.join(gitDir, 'worktrees', name);
      let dotGit: string;
      try {
        if ((await readTrimmed(at, 'HEAD')) !== want) continue;
        // `<worktree>/.git`, or relative to the folder it is in.
        dotGit = await readTrimmed(at, 'gitdir');
      } catch (e) {
        // What a removal left behind (Windows keeps a folder that is in use): git does not list it either.
        if (isGone(e)) continue;
        throw e;
      }
      if (dotGit) out.push(path.dirname(path.resolve(at, dotGit)));
    }
    return out;
  } catch {
    return null;
  }
}

/** Worktrees on `branch` in each repo, in the order of `repoPaths`; repos that fail are skipped. */
export async function scanBranch(
  git: GitClient,
  repoPaths: string[],
  branch: string,
): Promise<Candidate[]> {
  const perRepo: Candidate[][] = repoPaths.map(() => []);
  let next = 0;
  const worker = async () => {
    while (next < repoPaths.length) {
      const i = next++;
      const repoPath = repoPaths[i];
      try {
        const onDisk = await checkoutsOn(repoPath, branch);
        // A registered repo whose folder is gone: git could only fail there, on every scan.
        if (!onDisk && !(await pathExists(repoPath))) continue;
        const found =
          onDisk ??
          (await git.worktreeList(repoPath))
            .filter((wt) => wt.branch === branch)
            .map((wt) => wt.path);
        for (const worktreePath of found)
          perRepo[i].push({
            repoPath,
            worktreePath,
            branch,
            mainCheckout: samePath(worktreePath, repoPath),
          });
      } catch {
        // missing or broken repo: skipped
      }
    }
  };
  await Promise.all(
    Array.from(
      { length: Math.min(SCAN_CONCURRENCY, repoPaths.length) },
      worker,
    ),
  );
  return perRepo.flat();
}

const realReaddir = async (dir: string): Promise<string[]> =>
  (await fs.readdir(dir, { withFileTypes: true }))
    .filter((e) => e.isDirectory())
    .map((e) => e.name);

const realIsRepo = (dir: string): Promise<boolean> =>
  pathExists(path.join(dir, '.git'));

/** Direct sibling folders of the given repos that contain `.git`, excluding the repos themselves and `*.worktrees` folders. */
export async function siblingRepos(
  repoPaths: string[],
  readdir: (dir: string) => Promise<string[]> = realReaddir,
  isRepo: (dir: string) => Promise<boolean> = realIsRepo,
): Promise<string[]> {
  const out: string[] = [];
  const parents = [
    ...new Set(repoPaths.map((r) => path.dirname(path.resolve(r)))),
  ];
  for (const parent of parents) {
    let names: string[];
    try {
      names = await readdir(parent);
    } catch {
      continue;
    }
    const dirs = names
      .filter((name) => !name.endsWith('.worktrees'))
      .map((name) => path.join(parent, name))
      .filter((dir) => !repoPaths.some((r) => samePath(r, dir)));
    const repos = await Promise.all(dirs.map((dir) => isRepo(dir)));
    dirs.forEach((dir, i) => {
      if (repos[i] && !out.some((o) => samePath(o, dir))) out.push(dir);
    });
  }
  return out;
}
