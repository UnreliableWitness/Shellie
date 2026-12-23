/** Joining a brain from its Teams folder: as `joinBrain`, with the folder's change files instead of a clone. */
import { readConfluenceFile, sharedWiki } from '../confluenceFile';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { BrainSchema, type Brain } from '../../../../shared/brain';
import { errorMessage } from '../../../../shared/errors';
import { removeTree } from '../../../fsRetry';
import { isInside } from '../../../paths';
import { JOIN_MESSAGE } from '../../brainCommits';
import { withBrainGit } from '../../gitMutex';
import { readShared, upsertMember } from '../files';
import {
  connectionNamed,
  haveBrain,
  joinOnce,
  NoConnectionError,
  type JoinDeps,
} from '../join';
import { setCommitIdentity } from '../keeper';
import { codeOf, DAMAGED, plainError, requireGit } from './checks';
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
  /** Whether OneDrive syncs a folder (`syncedBy`); absent in tests: it does. */
  synced?: (folder: string) => Promise<boolean>;
};

const HAVE = 'You already have a brain for this project';
const NOT_MADE =
  'The brain could not be made on this computer. Check that there is room on the disk, then try again.';

/** A join's error as the person is told it: the system's own about a file in the Teams folder means OneDrive. */
const plain = (e: unknown, folder: string): unknown => {
  const at = codeOf(e) && (e as NodeJS.ErrnoException).path;
  return typeof at === 'string' && at && isInside(folder, at)
    ? new NotHereYetError(e)
    : plainError(e, NOT_MADE);
};

/**
 * Joins the brain in `folder`: makes it from the change files in `<userData>/brains/<new id>`, adds the person to
 * members.json (`Brain: joined`, which the first sync sends) and records it on their connection. Nothing is written in
 * the folder. Any failure removes what was made, records nothing, and is in plain words.
 */
export async function joinBrainFromFolder(
  d: FolderJoinDeps,
  i: { folder: string },
): Promise<Brain> {
  const folder = path.resolve(i.folder);
  try {
    return await join(d, folder);
  } catch (e) {
    const said = plain(e, folder);
    if (said !== e)
      console.error('[brain] join from a folder failed', errorMessage(e));
    throw said;
  }
}

async function join(d: FolderJoinDeps, folder: string): Promise<Brain> {
  await requireGit(d.git, d.userData);
  const marker = await d.markers
    .read(folder, d.markerMs ?? MARKER_MS, { first: true })
    .catch((e: unknown) => {
      if (e instanceof NotHereYetError || e instanceof NewerFormatError)
        throw e;
      throw new Error(DAMAGED, { cause: e });
    });
  if (!marker) throw new Error('This folder holds no shared brain.');
  if (await hasCopy(folder))
    throw new Error(
      'This folder has two brain files. Ask the person who shared it to remove the copy.',
    );
  const connection = connectionNamed(d, marker);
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
        ...sharedWiki(shared, await readConfluenceFile(dir)),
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
            synced: await d.synced?.(folder),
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
