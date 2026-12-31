import fs from 'node:fs/promises';
import path from 'node:path';

/** Whether a folder is the top of a repository or a worktree. An empty `.git` folder makes none, for git and the agents. */
export async function isCheckoutTop(folder: string): Promise<boolean> {
  const isFile = (...at: string[]) =>
    fs.stat(path.join(folder, ...at)).then(
      (s) => s.isFile(),
      () => false,
    );
  return (await isFile('.git')) || (await isFile('.git', 'HEAD'));
}

/** The top of the repository or worktree that `folder` is in; null when it is in none. */
export async function checkoutTop(folder: string): Promise<string | null> {
  for (let at = path.resolve(folder); ; at = path.dirname(at)) {
    if (await isCheckoutTop(at)) return at;
    if (path.dirname(at) === at) return null;
  }
}

/** The main checkout of a worktree; null when `folder` is no worktree of one. */
export async function mainCheckout(folder: string): Promise<string | null> {
  try {
    const file = await fs.readFile(path.join(folder, '.git'), 'utf8');
    const named = /^gitdir:\s*(.+?)\s*$/m.exec(file)?.[1];
    if (!named) return null;
    const gitDir = path.resolve(folder, named);
    const common = path.resolve(
      gitDir,
      (await fs.readFile(path.join(gitDir, 'commondir'), 'utf8')).trim(),
    );
    return path.basename(common) === '.git' ? path.dirname(common) : null;
  } catch {
    return null;
  }
}
