/** Joining a brain from its Teams folder: as `joinBrain`, with the folder's change files instead of a clone. */
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { BrainSchema, type Brain } from '../../../../shared/brain';
import { removeTree } from '../../../fsRetry';
import { JOIN_MESSAGE } from '../../brainCommits';
import { withBrainGit } from '../../gitMutex';
import { readShared, upsertMember } from '../files';
import {
  connectionFor,
  haveBrain,
  joinOnce,
  NoConnectionError,
  type JoinDeps,
} from '../join';
import { setCommitIdentity } from '../keeper';
import { requireGit } from './checks';
import { joinFolder } from './exchange';
import { installDirName, NewerFormatError } from './layout';
import { MARKER_MS, NotHereYetError, type MarkerReads } from './markers';
import { hasCopy } from './teams';

export type FolderJoinDeps = Pick<
  JoinDeps,
  'brains' | 'git' | 'userData' | 'installId' | 'now'
> & {
  connections: Pick<JoinDeps['connections'], 'list'>;
  /** The brain's scratch folder, outside the brain and the shared folder: the one `FolderSync` is given. */
  workDir: (brainId: string) => string;
  markers: MarkerReads;
  markerMs?: number;
  joinProgress?: (p: { folder: string; read: number; of: number }) => void;
};

const HAVE = 'You already have a brain for this project';

/**
 * Joins the brain in `folder`: makes it from the change files in `<userData>/brains/<new id>`, adds the person to
 * members.json (`Brain: joined`, which the first sync sends) and records it on their connection. Nothing is written in
 * the folder. Any failure removes what was made and records nothing.
 */
export async function joinBrainFromFolder(
  d: FolderJoinDeps,
  i: { folder: string },
): Promise<Brain> {
  await requireGit(d.git, d.userData);
  const folder = path.resolve(i.folder);
  const marker = await d.markers
    .read(folder, d.markerMs ?? MARKER_MS)
    .catch((e: unknown) => {
      if (e instanceof NotHereYetError || e instanceof NewerFormatError)
        throw e;
      throw new Error(
        "This folder's brain file is damaged. Ask the person who shared it.",
        { cause: e },
      );
    });
  if (!marker) throw new Error('This folder holds no shared brain.');
  if (await hasCopy(folder))
    throw new Error(
      'This folder has two brain files. Ask the person who shared it to remove the copy.',
    );
  const connection = connectionFor(d, marker);
  if (!connection) throw new NoConnectionError(marker.project);
  if (haveBrain(d, connection.id, marker.project)) throw new Error(HAVE);

  return joinOnce(connection.id, marker.project, async () => {
    const now = (d.now ?? (() => new Date()))();
    const id = randomUUID();
    const dir = path.join(d.userData, 'brains', id);
    const work = d.workDir(id);
    try {
      await joinFolder(d.git, {
        folder,
        dir,
        work,
        now,
        marker,
        onRead: (read, of) => d.joinProgress?.({ folder, read, of }),
      });
      const shared = await readShared(dir);
      const installId = await d.installId();
      const person = connection.user ?? 'Shellie';
      const brain = BrainSchema.parse({
        id,
        name: marker.name,
        connectionId: connection.id,
        project: marker.project,
        path: dir,
        wiki: shared?.wiki ?? null,
        templatesVersion: shared?.templatesVersion ?? 0,
        lastRefreshAt: shared?.lastRefreshAt ?? null,
        lastDigestAt: shared?.lastDigestAt ?? null,
        createdAt: now.toISOString(),
        sharing: {
          home: 'folder',
          remoteUrl: '',
          repositoryId: '',
          homeOrganizationUrl: '',
          homeProject: '',
          joinedAt: now.toISOString(),
          lastPullAt: now.toISOString(),
          lastPushAt: null,
          status: 'pending',
          heldFile: null,
          folder: {
            path: folder,
            id: marker.id,
            installDir: installDirName(person, installId),
          },
        },
      });
      await withBrainGit(dir, async () => {
        await setCommitIdentity(d.git, dir, installId, person);
        await upsertMember(dir, {
          installId,
          name: person,
          joinedAt: now.toISOString(),
        });
        await d.git.run(dir, ['add', '--', 'brain/members.json']);
        await d.git.run(dir, ['commit', '-q', '-m', JOIN_MESSAGE]);
        if (haveBrain(d, connection.id, marker.project)) throw new Error(HAVE);
        // Recorded last, inside the git queue: the sync after it finds a shared brain.
        await d.brains.add(brain);
      });
      return brain;
    } catch (e) {
      for (const made of [dir, work])
        await removeTree(made).catch((r: unknown) =>
          console.error('[brain] join cleanup failed', (r as Error).message),
        );
      throw e;
    }
  });
}
