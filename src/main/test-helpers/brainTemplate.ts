/**
 * A brain scaffold copied from one built once per test file (five git processes each, see gitTemplate). For tests
 * where making a brain is setup, not the subject: wrap the real `scaffoldBrain` in `vi.mock('…/scaffold')`.
 */
import fs from 'node:fs/promises';
import type { GitClient } from '../services/GitClient';
import { withBrainGit } from '../brain/gitMutex';
import { fakeGitMode } from './fakeGit';
import { copyTemplate } from './gitTemplate';

type Scaffold = (git: GitClient, dir: string, name: string) => Promise<void>;

/**
 * `real`, except that a brain made in a missing or empty folder is a copy of the one `real` made the first time for
 * that name. A folder with files in it gets the real scaffold (its files go into the first commit).
 */
export function copiedScaffold(real: Scaffold): Scaffold {
  return async (git, dir, name) => {
    const there = await fs.readdir(dir).catch(() => [] as string[]);
    // a fake repository (fakeGit.ts) costs no git process: nothing to copy
    if (there.length || fakeGitMode.on) return real(git, dir, name);
    await fs.mkdir(dir, { recursive: true });
    await withBrainGit(dir, () =>
      copyTemplate(`brain ${name}`, dir, (root) => real(git, root, name)),
    );
  };
}

/** `scaffoldBrain`, copied from a template where it can be (see copiedScaffold). */
export const scaffoldCopy: Scaffold = async (git, dir, name) => {
  // imported here: a test file that mocks the scaffold module with copiedScaffold imports this one from its mock
  const { scaffoldBrain } = await import('../brain/scaffold');
  return copiedScaffold(scaffoldBrain)(git, dir, name);
};
