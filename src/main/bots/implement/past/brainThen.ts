import fs from 'node:fs/promises';
import path from 'node:path';
import { isWayPath, WAY_USES_DIR, WAYS_DIR } from '../../../../shared/ways';
import { readWays } from '../../../brain/ways/store';
import type { GitClient } from '../../../services/GitClient';
import { noteCopy } from '../../../agents/closedPlaces';
import { cfg } from '../../prepare';

type Git = Pick<GitClient, 'run'>;

const wayNames = async (dir: string): Promise<string[]> =>
  (await fs.readdir(path.join(dir, 'wiki')).catch(() => [])).filter((n) =>
    isWayPath(`wiki/${n}`),
  );

/**
 * A copy of the brain for a test on work of the past, in `dest`. Its pages are as they were when the item was made, for
 * a page written since may hold the answer. Its ways of working are today's, as they are what the test is to tell
 * something of; without those that were seen in this very work alone, and without what that work showed.
 */
export async function brainThen(
  git: Git,
  o: {
    brainDir: string;
    dest: string;
    /** ISO. */
    at: string;
    /** `workKey` of the item. */
    work: string;
    config: string[];
  },
): Promise<void> {
  noteCopy(o.dest, o.brainDir);
  await fs.rm(o.dest, { recursive: true, force: true, maxRetries: 5 });
  await fs.mkdir(path.dirname(o.dest), { recursive: true });
  const commit = (
    await git.run(o.brainDir, ['rev-list', '-1', `--before=${o.at}`, 'HEAD'])
  ).trim();
  if (commit) {
    // A clone of its own: a worktree would leave its name in the brain, which colleagues and jobs use.
    await git.run(path.dirname(o.dest), [
      ...cfg(o.config),
      'clone',
      '-q',
      '--shared',
      '--no-checkout',
      o.brainDir,
      o.dest,
    ]);
    await git.run(o.dest, [
      ...cfg(o.config),
      'checkout',
      '-q',
      '--detach',
      commit,
    ]);
  }
  await fs.mkdir(path.join(o.dest, 'wiki'), { recursive: true });
  for (const name of await wayNames(o.dest))
    await fs.rm(path.join(o.dest, 'wiki', name), { force: true });
  const own = new Set(
    (await readWays(o.brainDir))
      .filter(
        (w) => w.seenIn.length > 0 && w.seenIn.every((s) => s.work === o.work),
      )
      .map((w) => w.page),
  );
  for (const name of await wayNames(o.brainDir))
    if (!own.has(`wiki/${name}`))
      await fs.copyFile(
        path.join(o.brainDir, 'wiki', name),
        path.join(o.dest, 'wiki', name),
      );
  for (const folder of [WAYS_DIR, WAY_USES_DIR]) {
    const to = path.join(o.dest, folder);
    await fs.rm(to, { recursive: true, force: true });
    await fs.mkdir(to, { recursive: true });
    const from = path.join(o.brainDir, folder);
    for (const name of await fs.readdir(from).catch(() => [])) {
      const text = await fs
        .readFile(path.join(from, name), 'utf8')
        .catch(() => null);
      if (text === null || isOf(text, o.work)) continue;
      await fs.writeFile(path.join(to, name), text);
    }
  }
}

/** Whether a record is about this work; one that cannot be read may be. */
function isOf(text: string, work: string): boolean {
  try {
    return (JSON.parse(text) as { work?: unknown }).work === work;
  } catch {
    return true;
  }
}
