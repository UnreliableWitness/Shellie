/** The syncing of shared brains as the app holds it: both ways behind one router, and what the job queue tells them. */
import type { BrainJob } from '../../../shared/brain';
import { onBrainGitIdle } from '../gitMutex';
import { BrainSync, type BrainSyncDeps } from './BrainSync';
import { FolderSync, type FolderSyncDeps } from './folder/FolderSync';
import { createSyncRouter, type SyncRouter } from './SyncRouter';

export type BrainSyncing = {
  sync: SyncRouter;
  /** The runner's `beforeJob`, once the outside edits are committed: the job runs on the latest. */
  beforeJob(brainId: string): Promise<void>;
  /**
   * For every job that ended: call it first in the runner's `afterJob`, so that no other hook's error keeps a job that
   * made up for lost work from being written down (it would be run, and paid, again).
   */
  jobEnded(job: BrainJob): void;
  start(): void;
  /** Stops both ways at once, also git reading a file; nothing is waited for. */
  stop(): void;
};

export function createBrainSyncing(
  d: BrainSyncDeps & FolderSyncDeps,
): BrainSyncing {
  const folder = new FolderSync(d);
  const sync = createSyncRouter({
    brains: d.brains,
    git: new BrainSync(d),
    folder,
  });
  const stopListening = onBrainGitIdle((dir) => sync.afterGit(dir));
  let stopSync = () => {};
  return {
    sync,
    beforeJob: (id) => sync.pull(id, { lockHeld: true }),
    jobEnded: (job) => void folder.jobEnded(job),
    start: () => {
      stopSync = sync.start();
    },
    stop: () => {
      stopSync();
      stopListening();
    },
  };
}
