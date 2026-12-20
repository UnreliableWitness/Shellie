/** One syncer for the app to hold: each call goes to the way the brain is shared, git or a Teams folder. */
import { isFolderHome } from '../../../shared/brainShare';
import type { BrainStore } from '../BrainStore';
import type { BrainSync } from './BrainSync';
import type { FolderSync } from './folder/FolderSync';

export type SyncRouter = Pick<
  BrainSync,
  'pull' | 'push' | 'afterGit' | 'squashUnsent'
> & {
  start(): () => void;
  /** Fills an emptied Teams folder again; rejects for a brain that is not in one. */
  fillAgain(id: string): Promise<void>;
  /** Takes the Teams folder the person chose for the brain; rejects like `fillAgain`. */
  relink(id: string, folder: string): Promise<void>;
  /** Forgets the lost jobs that were not run again; rejects like `fillAgain`. */
  dismissLeft(id: string): Promise<void>;
};

export function createSyncRouter(d: {
  brains: Pick<BrainStore, 'get'>;
  git: BrainSync;
  folder: FolderSync;
}): SyncRouter {
  const inFolder = (id: string) =>
    isFolderHome(d.brains.get(id)?.sharing ?? null);
  const teams = (id: string) => {
    if (!inFolder(id))
      throw new Error('This brain is not shared through a Teams folder');
    return d.folder;
  };
  const of = (id: string) => (inFolder(id) ? d.folder : d.git);
  return {
    pull: (id, o) => of(id).pull(id, o),
    push: (id, o) => of(id).push(id, o),
    // each knows its own brains by their folder
    afterGit: (dir) => {
      d.git.afterGit(dir);
      d.folder.afterGit(dir);
    },
    squashUnsent: (id) => of(id).squashUnsent(id),
    fillAgain: async (id) => teams(id).fillAgain(id),
    relink: async (id, folder) => teams(id).relink(id, folder),
    dismissLeft: async (id) => teams(id).dismissLeft(id),
    start: () => {
      const stops = [d.git.start(), d.folder.start()];
      return () => stops.forEach((stop) => stop());
    },
  };
}
