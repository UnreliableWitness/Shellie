/**
 * Sharing a brain through a Teams folder (the Teams-folder spec, "Two ways, each a guide"): the same checks and the same
 * fresh commit as a share to a git repo, then the first change file instead of a push. And writing a folder's lost
 * marker again.
 */
import { randomUUID } from 'node:crypto';
import { logFailed } from '../../../telemetry/logFailed';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Brain, BrainSharing } from '../../../../shared/brain';
import type {
  FolderShareResult,
  Origin,
  ShareStep,
} from '../../../../shared/brainShare';
import { SCRUB_AGAIN } from '../../../../shared/brainShare';
import { withRetry } from '../../../fsRetry';
import { samePath } from '../../../paths';
import { withBrainGit } from '../../gitMutex';
import { withBrainLock } from '../../state';
import { PRE_SHARE_REF } from '../BrainSync';
import { readOrigin } from '../files';
import { headOf, lines } from '../gitUtil';
import type { JoinDeps } from '../join';
import { sameName } from '../../../../shared/text';
import { sameOrg } from '../projectMatch';
import { treeSecretFiles } from '../secretScan';
import {
  BUSY,
  freshShareCommit,
  restoreFailed,
  syncFirst,
  type FreshShare,
  type ShareDeps,
} from '../share';
import {
  codeOf,
  DAMAGED,
  OldGitError,
  OWN_FOLDER,
  plainError,
  plainly,
  requireGit,
  whoseTrouble,
} from './checks';
import { forgetFolder, keepStartConfig, startFolderHeld } from './exchange';
import { brainFolderName } from './find';
import {
  CHANGES_DIR,
  installDirName,
  isFolder,
  listInstallDirs,
  MARKER,
  markerNames,
  NewerFormatError,
  parseChangeFileName,
  writeMarker,
  type SharedFolderInfo,
} from './layout';
import { MARKER_MS, NotHereYetError, type MarkerReads } from './markers';
import { gitDirOf, scrubUnfinished } from './scrubMarker';
import { canAddTo, teamsBrain } from './teams';

export type FolderShareDeps = Pick<
  ShareDeps,
  'brains' | 'git' | 'runner' | 'installId' | 'now'
> & {
  connections: Pick<ShareDeps['connections'], 'get'> &
    Pick<JoinDeps['connections'], 'list'>;
  /** The brain's scratch folder, outside the brain and the shared folder: the one `FolderSync` is given. */
  workDir: (brainId: string) => string;
  markers: MarkerReads;
  markerMs?: number;
  progress?: (brainId: string, step: ShareStep) => void;
  /** Whether OneDrive syncs a folder (`syncedBy`); absent in tests: it does. */
  synced?: (folder: string) => Promise<boolean>;
};

const TAKEN = 'This folder already has a shared brain.';

/** For a listing or read the system refused: the folder is not known to be taken, or free. */
const notNow = (e: unknown): never => {
  if (!(e instanceof NotHereYetError) && !codeOf(e)) throw e;
  throw new Error(
    'This folder could not be read now. Check that OneDrive is running and online, then try again.',
    { cause: e },
  );
};

const NOTHING = 'Nothing was shared.';

/** What the person pastes in the channel: there is no link, as the folder is elsewhere on each laptop. */
const channelText = (name: string, project: string): string =>
  [
    `We keep the ${name} brain in this channel now.`,
    `1. Update Shellie, and add the ${project} project if it is not there yet.`,
    // goes when the setting `teamsSharing` does
    '2. In Shellie: turn on Settings › Appearance › Try sharing a brain through Teams.',
    '3. In Teams: open this channel\'s Files and choose "Add shortcut to OneDrive".',
    `4. In Shellie: Settings › ${project} › Brains › Join a shared brain › Through Teams.`,
  ].join('\n');

/**
 * Refuses a folder that holds a marker (or a copy of one) or an install folder of somebody else: their start may still
 * be on its way. Names only.
 */
async function checkFree(
  d: FolderShareDeps,
  target: string,
  installDir: string,
): Promise<void> {
  const others = await installDirsIn(target);
  if (
    (await markerNames(target).catch(notNow)).length ||
    others.some((name) => name !== installDir)
  )
    throw new Error(TAKEN);
  // its marker is lost, and its files are no start that died
  if (
    d.brains.list().some((x) => samePath(x.sharing?.folder?.path ?? '', target))
  )
    throw new Error('Another brain on this computer is shared in this folder.');
}

const installDirsIn = (folder: string): Promise<string[]> =>
  listInstallDirs(folder)
    .catch((e: unknown) => {
      if (['ENOENT', 'ENOTDIR'].includes(codeOf(e))) return [];
      throw e;
    })
    .catch(notNow);

/** Whether a folder is a brain's own: it has a marker, or install folders (`anna-3f2a9c`) in its `Shellie` folder. */
const isBrainsOwn = async (folder: string): Promise<boolean> =>
  (await markerNames(folder).catch(notNow)).length > 0 ||
  (await installDirsIn(folder)).some((n) => /-[0-9a-f]{6}$/.test(n));

/** Removes one file or empty folder, riding out a lock OneDrive has on it; one that is gone, or not empty, is fine. */
const drop = (p: string, how: 'unlink' | 'rmdir'): Promise<void> =>
  withRetry(
    () => fs[how](p),
    (e) => ['EPERM', 'EBUSY', 'EACCES'].includes(codeOf(e)),
  ).catch((e: unknown) => {
    if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(codeOf(e))) throw e;
  });

/** Removes the change files in this install's own folder that `mine` picks; any other name stays. */
async function dropChangeFiles(
  own: string,
  mine: (f: { tip: string }) => boolean = () => true,
): Promise<void> {
  const entries = await fs
    .readdir(own, { withFileTypes: true })
    .catch((e: unknown) => {
      if (codeOf(e) === 'ENOENT') return [];
      throw e;
    });
  for (const e of entries) {
    const f = e.isDirectory() ? null : parseChangeFileName(e.name);
    if (f && mine(f)) await drop(path.join(own, e.name), 'unlink');
  }
}

/** What a share made in the channel, so a failure takes back that and nothing else. */
type Made = { id: string; root: string | null; folders: string[] };

/** Makes the folder unless it is there; notes the ones made, the innermost first. */
async function makeFolder(p: string, made: Made): Promise<void> {
  try {
    await fs.mkdir(p);
    made.folders.unshift(p);
  } catch (e) {
    if (codeOf(e) !== 'EEXIST' || !(await isFolder(p))) throw e;
  }
}

/** Takes back what a failed share put in the channel. What anybody else put there stays, and then its folder too. */
async function takeBack(
  d: FolderShareDeps,
  target: string,
  own: string,
  made: Made,
): Promise<void> {
  // the marker first: when a file stays locked, no folder is left that looks shared
  const marker = await d.markers
    .read(target, d.markerMs ?? MARKER_MS, { first: true })
    .catch(() => null);
  const file = path.join(target, CHANGES_DIR, MARKER);
  if (marker?.id === made.id) await drop(file, 'unlink');
  // a marker cut off while it was written
  await drop(`${file}.${process.pid}.tmp`, 'unlink');
  const root = made.root?.slice(0, 12);
  if (root) await dropChangeFiles(own, (f) => f.tip === root);
  for (const folder of made.folders) await drop(folder, 'rmdir');
}

/** Brains being shared now: the folder's checks and its clean-up run outside the brain's lock. */
const sharing = new Set<string>();

/**
 * Shares the brain through a folder of its own in `parent`, the channel's folder: the checks of a share to a git repo,
 * one fresh commit, and that commit as the folder's first change file. A start of this install that died there is
 * started again. Nothing is written in the channel before every check passed; a failure leaves the brain as it was and
 * takes back what this call put there.
 */
export async function shareBrainToFolder(
  d: FolderShareDeps,
  i: { brainId: string; parent: string; afterSync?: true },
): Promise<FolderShareResult> {
  const b = d.brains.get(i.brainId);
  if (!b) throw new Error(`Unknown brain ${i.brainId}`);
  if (sharing.has(b.id)) throw new Error('This brain is being shared already');
  sharing.add(b.id);
  try {
    return await share(d, b, path.resolve(i.parent), i.afterSync);
  } catch (e) {
    // the checks said trouble with the Teams folder themselves: what is left is the brain's own
    if (plainError(e, OWN_FOLDER) === e) throw e;
    logFailed('[brain] share to a folder failed', e);
    throw new Error(plainly(e, OWN_FOLDER, NOTHING), { cause: e });
  } finally {
    sharing.delete(b.id);
  }
}

async function share(
  d: FolderShareDeps,
  b: Brain,
  parent: string,
  afterSync?: true,
): Promise<FolderShareResult> {
  const now = (d.now ?? (() => new Date()))();
  const dir = b.path;
  try {
    await requireGit(d.git, dir);
  } catch (e) {
    if (e instanceof OldGitError)
      return { status: 'oldGit', version: e.version };
    throw e;
  }
  if (b.sharing) throw new Error('Already shared');
  if (d.runner.running(b.id)) throw new Error(BUSY);
  if (!(await isFolder(parent).catch(notNow)))
    throw new Error("Can't find that folder any more. Choose it again.");
  if (!(await canAddTo(parent)))
    throw new Error(
      "You can't add files to that folder. Ask an owner of the channel for access, or choose another folder.",
    );
  if (await isBrainsOwn(parent))
    throw new Error(
      "This is a brain's own folder. Choose the channel's folder it is in.",
    );

  // the brain's first file is sent whole, with whatever the scrub did not get to
  if (await scrubUnfinished(await gitDirOf(d.git, b.path)))
    throw new Error(`${SCRUB_AGAIN}.`);

  const step = (s: ShareStep) => d.progress?.(b.id, s);
  step('checking');
  const connection = d.connections.get(b.connectionId);
  const installId = await d.installId();
  const person = connection.user ?? 'Shellie';
  const installDir = installDirName(person, installId);
  const target = path.join(parent, brainFolderName(b.name));
  const marker = await d.markers
    .read(target, d.markerMs ?? MARKER_MS, { first: true })
    .catch((e: unknown) => {
      if (e instanceof NotHereYetError) return notNow(e);
      // there, and not one this Shellie can read
      throw new Error(TAKEN, { cause: e });
    });
  if (
    marker &&
    sameOrg(marker.organizationUrl, connection.organizationUrl) &&
    sameName(marker.project, b.project)
  )
    return {
      status: 'hasBrain',
      brain: teamsBrain(d, { path: target, name: b.name }, marker),
    };
  await checkFree(d, target, installDir);

  const first = await syncFirst(d, b, afterSync);
  if (first) return first;
  const scanned = await headOf(d.git, dir);
  const files = await treeSecretFiles(dir, scanned);
  if (files.length) return { status: 'secrets', files };

  const synced = (await d.synced?.(parent)) ?? true;
  const origin: Origin = {
    format: 1,
    organizationUrl: connection.organizationUrl,
    project: b.project,
    name: b.name,
    keeper: { installId, name: person },
    sharedAt: now.toISOString(),
    ...(connection.github?.repository && {
      repository: connection.github.repository,
    }),
    projectId: b.projectId ?? randomUUID(),
  };
  const changes = path.join(target, CHANGES_DIR);
  const own = path.join(changes, installDir);
  const made: Made = { id: randomUUID(), root: null, folders: [] };
  /** Whether the Teams folder is being written: only then can trouble be its own. */
  let writing = false;

  /** In the brain's git queue: the commit, the folder and the record are one. */
  const start = async () => {
    // the checks took their time, and a share to a git repo is another way in
    if (d.brains.get(b.id)?.sharing)
      throw new Error('The brain was shared another way meanwhile');
    let fresh: FreshShare | null = null;
    let started = false;
    const configBack = await keepStartConfig(d.git, dir);
    try {
      fresh = await freshShareCommit(d, b, origin, { scanned, now });
      step('creating');
      writing = true;
      // again: OneDrive may have brought a colleague's start meanwhile
      await checkFree(d, target, installDir);
      made.root = fresh.commit;
      for (const p of [target, changes, own]) await makeFolder(p, made);
      await dropChangeFiles(own);
      step('uploading');
      await startFolderHeld(
        {
          git: d.git,
          dir,
          folder: target,
          work: d.workDir(b.id),
          installDir,
        },
        {
          id: made.id,
          name: b.name,
          organizationUrl: origin.organizationUrl,
          project: b.project,
          sharedBy: person,
          sharedAt: origin.sharedAt,
          ...(origin.repository && { repository: origin.repository }),
        },
      );
      started = true;
      const record: BrainSharing = {
        home: 'folder',
        remoteUrl: '',
        repositoryId: '',
        homeOrganizationUrl: '',
        homeProject: '',
        joinedAt: now.toISOString(),
        lastPullAt: null,
        lastPushAt: now.toISOString(),
        // the first sync, right after this, says how it is
        status: 'pending',
        heldFile: null,
        folder: {
          path: target,
          id: made.id,
          installDir,
          waiting: [],
          dirtySince: null,
          dirtyFile: null,
          missing: 0,
          wholeError: null,
          failedSince: null,
          left: 0,
          synced,
        },
      };
      writing = false;
      await d.brains.patch(b.id, {
        sharing: record,
        projectId: origin.projectId,
      });
    } catch (e) {
      // the store keeps in memory what it could not save
      if (d.brains.get(b.id)?.sharing)
        await d.brains.patch(b.id, { sharing: null }).catch(restoreFailed);
      if (started) {
        await forgetFolder(d.git, dir).catch(restoreFailed);
        await configBack().catch(restoreFailed);
      }
      await fresh?.undo().catch(restoreFailed);
      throw e;
    }
    // the old history is no longer needed, as after a git home's first pull
    await d.git
      .run(dir, ['update-ref', '-d', PRE_SHARE_REF])
      .catch(() => undefined);
  };

  try {
    await withBrainLock(dir, () => withBrainGit(dir, start), {
      now: () => now,
      busy: () => {
        throw new Error(BUSY);
      },
    });
  } catch (e) {
    if (made.root) await takeBack(d, target, own, made).catch(restoreFailed);
    logFailed('[brain] share to a folder failed', e);
    const said = writing ? whoseTrouble(e, dir) : OWN_FOLDER;
    throw new Error(plainly(e, said, NOTHING), { cause: e });
  }
  return {
    status: 'shared',
    folder: target,
    text: channelText(b.name, b.project),
    synced,
  };
}

/**
 * Writes the marker of a brain's Teams folder again when somebody deleted it, from what the brain knows of itself.
 * Leaves one of this brain alone, and refuses when another brain's is there, or when the place of the folder is gone
 * (a OneDrive that was signed out: making it again would reach nobody). A failure is in plain words.
 */
export async function restoreMarker(
  d: Pick<FolderShareDeps, 'git' | 'markers' | 'markerMs'>,
  b: Brain,
): Promise<void> {
  try {
    await writeLostMarker(d, b);
  } catch (e) {
    throw plainError(e, whoseTrouble(e, b.path));
  }
}

async function writeLostMarker(
  d: Pick<FolderShareDeps, 'git' | 'markers' | 'markerMs'>,
  b: Brain,
): Promise<void> {
  const folder = b.sharing?.folder;
  if (!folder)
    throw new Error('This brain is not shared through a Teams folder');
  if (!(await isFolder(path.dirname(folder.path))))
    throw new Error("Can't find the Teams folder of this brain.");
  const there = await d.markers
    .read(folder.path, d.markerMs ?? MARKER_MS, { first: true })
    .catch((e: unknown) => {
      if (e instanceof NotHereYetError || e instanceof NewerFormatError)
        throw e;
      throw new Error(DAMAGED, { cause: e });
    });
  if (there?.id === folder.id) return;
  if (there) throw new Error('This folder has another shared brain now.');
  const origin = await readOrigin(b.path);
  const roots = lines(
    await d.git.run(b.path, ['rev-list', '--max-parents=0', 'HEAD', '--']),
  );
  if (!origin || roots.length !== 1)
    throw new Error(
      "This brain no longer says how it was shared, so its Teams folder can't be filled again.",
    );
  const marker: SharedFolderInfo = {
    format: 1,
    id: folder.id,
    name: origin.name,
    organizationUrl: origin.organizationUrl,
    project: origin.project,
    root: roots[0],
    sharedBy: origin.keeper.name,
    sharedAt: origin.sharedAt,
    ...(origin.repository && { repository: origin.repository }),
  };
  await writeMarker(folder.path, marker);
}
