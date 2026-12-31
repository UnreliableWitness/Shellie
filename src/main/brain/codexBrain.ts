import type { FolderRules } from '../agents/folderRules';
import { JOB_CLOSED, JOB_NEVER_WRITES } from './templates';

/**
 * What a job may touch in the brain at `dir`: all of it to read, and to write and remove what Shellie does not keep to
 * itself. For Shellie's own tools: all that Codex has, and `remove_file` and `git_read` on the other agents.
 */
export const brainCodexRules = (dir: string): FolderRules => ({
  base: dir,
  read: [dir],
  write: [dir],
  neverWrite: JOB_NEVER_WRITES,
  closed: [{ folder: dir, write: JOB_CLOSED }],
  canRemove: true,
});
