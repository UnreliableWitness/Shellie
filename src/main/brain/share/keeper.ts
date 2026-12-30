/**
 * The keeper of a shared brain (the shared-brains spec, "The keeper" and "Skills versions"): the one machine that runs
 * the brain-wide automatic work, the brain facts every machine shares in `brain/shared.json`, the stop for a Shellie
 * older than the brain's skills, and handing over or taking over the keeper role.
 */
import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import { errorMessage } from '../../../shared/errors';
import path from 'node:path';
import type { Brain, BrainKeeper, WikiChoice } from '../../../shared/brain';
import { wikiFields } from '../../../shared/brainWiki';
import {
  isKeeper,
  NEWER_SHELLIE,
  NEWER_SHELLIE_HERE,
  SHARED_FIELDS,
  type SharedFacts,
} from '../../../shared/brainShare';
import type { OneDriveState } from '../../platform/Platform';
import { GitAuthError, type GitClient } from '../../services/GitClient';
import {
  JOIN_MESSAGE,
  KEEPER_MESSAGE,
  SHARED_FACTS_MESSAGE,
} from '../brainCommits';
import type { BrainStore } from '../BrainStore';
import { withBrainGit } from '../gitMutex';
import { TEMPLATES_VERSION } from '../templates';
import {
  CONFLUENCE_FILE,
  sharedWiki,
  writeConfluenceFile,
  type ConfluenceFile,
} from './confluenceFile';
import {
  parseOrigin,
  readMembers,
  readOrigin,
  upsertMember,
  writeOrigin,
  writeShared,
} from './files';
import { headsOf, type FolderBrain } from './folder/changeFiles';
import {
  CHANGES_DIR,
  installTag,
  listChangeFiles,
  readMarker,
  type ChangeFile,
} from './folder/layout';
import { readRecord } from './folder/record';
import { isAncestor, SERVER, succeeds } from './gitUtil';

/** A member may take over once the keeper's machine has sent nothing for this long. */
const TAKE_OVER_MS = 14 * 24 * 3600 * 1000;
export const UNREACHABLE = "Can't reach the brain's server; try again.";
const NOT_UP_TO_DATE =
  "This brain doesn't have the server's latest changes yet; try again.";

type FactsPatch = Partial<Omit<SharedFacts, 'format' | 'updatedAt'>>;
/** What a sync changes in the record: the shared facts and the Confluence choice. */
type RecordPatch = FactsPatch & Partial<Pick<Brain, 'confluence'>>;

/** Which machine made a commit: the author email a shared brain's clone is set up with at share and join. */
export const installEmail = (installId: string) =>
  `${installId}@install.shellie`;

/** The install whose commit this is, from its author email (`installEmail`); null for anybody else's. */
export function installOf(email: string): string | null {
  const id = email.slice(0, -installEmail('').length);
  return id && email === installEmail(id) ? id : null;
}

/** Sets the clone's commit identity: the install's email (which machine made a commit) and the person's name. */
export async function setCommitIdentity(
  git: GitClient,
  dir: string,
  installId: string,
  person: string,
): Promise<void> {
  await git.run(dir, ['config', 'user.email', installEmail(installId)]);
  await git.run(dir, ['config', 'user.name', person]);
}

/** The commit that adds this computer to a brain it joined. The caller holds the brain's git. */
export async function commitJoin(
  git: GitClient,
  dir: string,
  installId: string,
  person: string,
  now: Date,
): Promise<void> {
  await setCommitIdentity(git, dir, installId, person);
  await upsertMember(dir, {
    installId,
    name: person,
    joinedAt: now.toISOString(),
  });
  await git.run(dir, ['add', '--', 'brain/members.json']);
  await git.run(dir, ['commit', '-q', '-m', JOIN_MESSAGE]);
}

/**
 * Whether this machine runs the brain's automatic work: always for a local brain, for a shared one only on the
 * keeper's. Read from `brain/origin.json` each time (a small file), so a hand-over pulled in counts at once; a shared
 * brain without a readable origin runs nothing on its own.
 */
export function isAutomatic(
  b: Pick<Brain, 'sharing' | 'path'>,
  installId: string,
): boolean {
  if (!b.sharing) return true;
  try {
    const origin = parseOrigin(
      readFileSync(path.join(b.path, 'brain', 'origin.json'), 'utf8'),
    );
    return !!origin && isKeeper(origin, installId);
  } catch {
    return false;
  }
}

/**
 * A brain whose skills are newer than this Shellie knows: its jobs, questions, dreams and bots wait for an update of
 * Shellie, as an older Shellie does not know what the newer skills protect. A shared brain gets there by a colleague's
 * update; a brain of this machine alone when an older Shellie is installed again over a newer one.
 */
export const shellieOutdated = (b: Pick<Brain, 'templatesVersion'>): boolean =>
  b.templatesVersion > TEMPLATES_VERSION;

/** Why a brain newer than this Shellie waits, in words: a colleague's Shellie on a shared brain, a newer one here otherwise. */
export const newerShellieWords = (b: Pick<Brain, 'sharing'>): string =>
  b.sharing ? NEWER_SHELLIE : NEWER_SHELLIE_HERE;

/**
 * On a shared brain: writes the facts to `brain/shared.json` and commits them (pushed like any brain commit), with the
 * Confluence choice when it is one of them.
 */
async function saveSharedFacts(
  git: GitClient,
  b: Brain,
  { confluence, ...patch }: RecordPatch,
  now: Date,
): Promise<void> {
  if (!b.sharing) return;
  const dir = b.path;
  await withBrainGit(dir, async () => {
    const files = ['brain/shared.json'];
    await writeShared(dir, patch, now);
    if (
      confluence !== undefined &&
      (await writeConfluenceFile(dir, confluence, now))
    )
      files.push(CONFLUENCE_FILE);
    await git.run(dir, ['add', '--', ...files]);
    const unchanged = await succeeds(git, dir, [
      'diff',
      '--cached',
      '--quiet',
      '--',
      ...files,
    ]);
    if (unchanged) return;
    // Only these files: nothing else staged in the brain lands in this commit.
    await git.run(dir, [
      'commit',
      '-q',
      '-m',
      SHARED_FACTS_MESSAGE,
      '--',
      ...files,
    ]);
  });
}

/**
 * Saves brain facts: to `brain/shared.json` first on a shared brain (so a pull in between copies the new value, not
 * the old one), then to the record. A shared file that could not be written leaves the record saved.
 */
export async function patchFacts(
  d: { brains: BrainStore; git: GitClient },
  id: string,
  patch: FactsPatch,
  now: Date,
): Promise<Brain> {
  const b = d.brains.get(id);
  if (!b) throw new Error(`Unknown brain ${id}`);
  await saveSharedFacts(d.git, b, patch, now).catch((e: unknown) =>
    console.error('[brain] shared facts', errorMessage(e)),
  );
  return d.brains.patch(id, patch);
}

/**
 * Saves which wiki the brain follows (null: none), on a shared brain for everyone. The next refresh is the new wiki's
 * first. Unlike `patchFacts` this throws when the shared files could not be written: the next sync would take the
 * choice back without a word.
 */
export async function saveWikiChoice(
  d: { brains: BrainStore; git: GitClient },
  id: string,
  choice: WikiChoice | null,
  now: Date,
): Promise<Brain> {
  const b = d.brains.get(id);
  if (!b) throw new Error(`Unknown brain ${id}`);
  const patch = { ...wikiFields(choice), lastRefreshAt: null };
  await saveSharedFacts(d.git, b, patch, now);
  return d.brains.patch(id, patch);
}

/** The record fields the shared files hold that differ from the brain's; null when they are the same. */
export function factsFromShared(
  b: Brain,
  shared: SharedFacts,
  confluence: ConfluenceFile | null,
): RecordPatch | null {
  const there = { ...shared, ...sharedWiki(shared, confluence) };
  const out: RecordPatch = {};
  for (const key of [...SHARED_FIELDS, 'confluence'] as const)
    if (JSON.stringify(b[key]) !== JSON.stringify(there[key]))
      Object.assign(out, { [key]: there[key] });
  return Object.keys(out).length ? out : null;
}

/**
 * Who keeps the brain and whom they can hand over to: the members who joined and have not left, the keeper left out.
 * Null for a brain without an origin.
 */
export async function keeperOf(
  dir: string,
  installId: string,
): Promise<BrainKeeper | null> {
  const [origin, read] = await Promise.all([
    readOrigin(dir).catch(() => null),
    readMembers(dir).catch(() => null),
  ]);
  if (!origin) return null;
  const members = read?.members ?? [];
  return {
    ...origin.keeper,
    me: isKeeper(origin, installId),
    members: members
      .filter((m) => m.installId !== origin.keeper.installId)
      .map((m) => ({ installId: m.installId, name: m.name })),
  };
}

async function commitKeeper(
  git: GitClient,
  dir: string,
  keeper: { installId: string; name: string },
): Promise<void> {
  const origin = await readOrigin(dir);
  if (!origin) throw new Error('This brain is not shared');
  await writeOrigin(dir, { ...origin, keeper });
  await git.run(dir, ['add', '--', 'brain/origin.json']);
  await git.run(dir, [
    'commit',
    '-q',
    '-m',
    KEEPER_MESSAGE,
    '--',
    'brain/origin.json',
  ]);
}

/** The keeper names a colleague who has joined as the new keeper. */
export async function handOver(
  git: GitClient,
  dir: string,
  installId: string,
  target: string,
): Promise<void> {
  await withBrainGit(dir, async () => {
    const origin = await readOrigin(dir);
    if (!origin) throw new Error('This brain is not shared');
    if (!isKeeper(origin, installId))
      throw new Error('Only the keeper can hand over');
    const member = (await readMembers(dir))?.members.find(
      (m) => m.installId === target,
    );
    if (!member || target === installId)
      throw new Error('Pick a colleague who has joined this brain');
    await commitKeeper(git, dir, {
      installId: member.installId,
      name: member.name,
    });
  });
}

/**
 * The time of the keeper's newest commit on the server (told by its author email), or of the share commit (the
 * root) when it made none; null before the server has a main.
 */
async function keeperLastSent(
  git: GitClient,
  dir: string,
  keeperId: string,
): Promise<number | null> {
  if (!(await git.commitExists(dir, SERVER))) return null;
  const own = (
    await git.run(dir, [
      'log',
      '-1',
      '--format=%ct',
      '--fixed-strings',
      `--author=<${installEmail(keeperId)}>`,
      SERVER,
    ])
  ).trim();
  if (own) return Number(own) * 1000;
  const roots = (
    await git.run(dir, ['log', '--max-parents=0', '--format=%ct', SERVER])
  )
    .split('\n')
    .filter(Boolean)
    .map(Number);
  return roots.length ? Math.min(...roots) * 1000 : null;
}

/** A member becomes the keeper, once the keeper's machine has sent nothing to the server for over 14 days. */
export async function takeOver(
  git: GitClient,
  dir: string,
  installId: string,
  now: Date,
): Promise<void> {
  // The server as it is now, never a stale copy: offline, a keeper who still pushes would look gone.
  const fetched = await git
    .fetch(dir, SERVER, { unattended: true })
    .catch((e: unknown) => {
      // A refused sign-in says so; anything else is a server out of reach.
      if (e instanceof GitAuthError) throw e;
      return false;
    });
  if (!fetched) throw new Error(UNREACHABLE);
  await withBrainGit(dir, async () => {
    // The brain holds everything the server has (a pull merged it), so origin.json is the current one.
    if (!(await isAncestor(git, dir, SERVER, 'HEAD')))
      throw new Error(NOT_UP_TO_DATE);
    const origin = await readOrigin(dir);
    if (!origin) throw new Error('This brain is not shared');
    if (isKeeper(origin, installId)) return;
    const last = await keeperLastSent(git, dir, origin.keeper.installId);
    if (last === null)
      throw new Error(
        "Can't tell when the keeper last sent changes; try again",
      );
    if (now.getTime() - last <= TAKE_OVER_MS) throw new Error(STILL_ACTIVE);
    await becomeKeeper(git, dir, installId);
  });
}

const STILL_ACTIVE = "The keeper's Shellie sent changes in the last 14 days";

async function becomeKeeper(
  git: GitClient,
  dir: string,
  installId: string,
): Promise<void> {
  const me = (await readMembers(dir).catch(() => null))?.members.find(
    (m) => m.installId === installId,
  );
  const name =
    me?.name ??
    ((await git
      .run(dir, ['config', 'user.name'])
      .then((o) => o.trim())
      .catch(() => '')) ||
      'Shellie');
  await commitKeeper(git, dir, { installId, name });
}

/** A time further ahead than this comes from a clock that was wrong, and says nothing. */
const AHEAD_MS = 24 * 3600 * 1000;

/**
 * When the keeper's Shellie last gave a sign of life: the latest of its change files' times (without one, the commit
 * its last file reaches) and its own commits here. With neither (somebody emptied the folder, and it made no commit)
 * the share commit counts. Null when nothing can be told.
 */
async function keeperLastInFolder(
  git: GitClient,
  b: FolderBrain,
  files: ChangeFile[],
  keeperId: string,
  now: Date,
): Promise<number | null> {
  const own = files.filter((f) => f.installDir.endsWith(installTag(keeperId)));
  const known = (ms: number) => ms > 0 && ms <= now.getTime() + AHEAD_MS;
  const latest = (times: number[]) =>
    times.filter(known).reduce((a, t) => Math.max(a, t), 0);
  const commits = async (args: string[]) =>
    latest(
      (await git.run(b.dir, ['log', '--format=%ct', ...args, '--']))
        .split('\n')
        .map((l) => Number(l) * 1000),
    );
  const times: number[] = [];
  for (const f of own)
    times.push(
      await fs.stat(path.join(b.folder, CHANGES_DIR, f.rel)).then(
        (s) => s.mtimeMs,
        () => 0,
      ),
    );
  const last = own.reduce<ChangeFile | null>(
    (a, f) => (a && a.seq > f.seq ? a : f),
    null,
  );
  const file = latest(times) || (last ? await commits(['-1', last.tip]) : 0);
  const by = ['--fixed-strings', `--author=<${installEmail(keeperId)}>`];
  return (
    Math.max(file, await commits([...by, 'HEAD'])) ||
    (await commits(['--max-parents=0', 'HEAD'])) ||
    null
  );
}

/**
 * `takeOver` for a brain in a Teams folder: there is no server to ask, so it is refused whenever this machine may not
 * have all that was sent (OneDrive is off or that is not known, the folder is gone or empty, a file was not read). The
 * caller has synced. `read`: how the folder's marker is read.
 */
export async function takeOverFolder(
  git: GitClient,
  b: FolderBrain,
  installId: string,
  now: Date,
  oneDrive: Pick<OneDriveState, 'running'>,
  read: typeof readMarker = readMarker,
): Promise<void> {
  if (!oneDrive.running)
    throw new Error(
      oneDrive.running === false
        ? "OneDrive isn't running, so Shellie can't tell whether the keeper is still active."
        : "Shellie can't tell whether OneDrive is running, so not whether the keeper is still active either; try again.",
    );
  const { dir } = b;
  const noFolder = "Can't find the Teams folder of this brain.";
  const marker = await read(b.folder);
  const files = marker ? await listChangeFiles(b.folder) : [];
  // an emptied folder looks the same as one that was left or signed out of
  if (!marker || !files.length) throw new Error(noFolder);
  await withBrainGit(dir, async () => {
    if (!(await isAncestor(git, dir, marker.root, 'HEAD')))
      throw new Error(noFolder);
    const read = new Set((await readRecord(git, dir)).read);
    if (files.some((f) => !read.has(f.rel)))
      throw new Error(
        "Some of your colleagues' changes have not arrived yet; try again later.",
      );
    // read, but the brain is not on them yet (a file in the way, or held): origin.json may be an old one
    for (const h of await headsOf(b))
      if (!(await isAncestor(git, dir, h, 'HEAD')))
        throw new Error(
          "This brain doesn't have the folder's latest changes yet; try again.",
        );
    const origin = await readOrigin(dir);
    if (!origin) throw new Error('This brain is not shared');
    if (isKeeper(origin, installId)) return;
    const last = await keeperLastInFolder(
      git,
      b,
      files,
      origin.keeper.installId,
      now,
    );
    if (last === null || now.getTime() - last <= TAKE_OVER_MS)
      throw new Error(STILL_ACTIVE);
    await becomeKeeper(git, dir, installId);
  });
}
