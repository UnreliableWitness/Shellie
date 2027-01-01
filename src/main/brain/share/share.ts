/**
 * Share and stop sharing (the shared-brains spec, "Share"): a local brain becomes a repo in the chosen home, pushed
 * as one fresh commit of its tree, so sources removed or scrubbed earlier, and old blobs, never reach the server.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import {
  SERVICE_PAGE_PREFIX,
  SYSTEM_PAGE_PREFIX,
} from '../../../shared/shelliePages';
import { errorMessage } from '../../../shared/errors';
import type { Brain, BrainSharing } from '../../../shared/brain';
import { sleep } from '../../async';
import { AZURE_DIR } from '../../../shared/brainAzure';
import { WAY_USES_DIR, WAYS_DIR } from '../../../shared/ways';
import {
  isFolderHome,
  isKeeper,
  linkOf,
  type ShareStep,
  parseRepoUrl,
  repoHomeOf,
  sharedFactsOf,
  type Origin,
  type RepoAddress,
} from '../../../shared/brainShare';
import { githubRepoName } from '../../../shared/githubRepoName';
import { azureOnly, type TrackerProvider } from '../../../shared/trackers';
import type { Connection } from '../../../shared/types';
import { AdoClient } from '../../services/AdoClient';
import { parseAzureReposRemote } from '../../services/azureRepos';
import type { GitClient } from '../../services/GitClient';
import { CannotCreateRepo } from '../../trackers/github/brainRepo';
import { failureKind } from '../../trackers/TrackerError';
import { PENDING } from '../bookPass';
import { LEAVE_MESSAGE, SCRUB_MESSAGE, SHARE_MESSAGE } from '../brainCommits';
import type { BrainStore } from '../BrainStore';
import { withBrainGit } from '../gitMutex';
import { isSyncCommit, outsideEdits, uncommittedWikiEdits } from '../health';
import type { BrainJobRunner } from '../jobs';
import { absPath } from '../paths';
import { READS_RECORD } from '../reads';
import { readState, withBrainLock, writeState } from '../state';
import type { BrainHomeStore } from './BrainHomeStore';
import { PRE_SHARE_REF, type BrainSync } from './BrainSync';
import {
  readOrigin,
  removeMember,
  upsertMember,
  writeOrigin,
  writeShared,
} from './files';
import {
  headOf,
  mapReadCommits,
  parseJsonOrNull,
  succeeds,
  withPrivateIndex,
} from './gitUtil';
import { forgetFolder } from './folder/exchange';
import { CONFLUENCE_FILE, writeConfluenceFile } from './confluenceFile';
import { setCommitIdentity } from './keeper';
import {
  findSignIn,
  type FoundSignIn,
  type RepoSignInDeps,
} from './repoSignIn';
import { treeSecretFiles } from './secretScan';

export const BUSY = 'A brain job is running; try again later';
const SHARE_FILES = [
  'brain/origin.json',
  'brain/members.json',
  'brain/shared.json',
  'brain/state.json',
];

export type ShareDeps = {
  brains: BrainStore;
  git: GitClient;
  home: Pick<BrainHomeStore, 'get' | 'token'>;
  connections: {
    get(id: string): Pick<Connection, 'organizationUrl' | 'user' | 'github'> & {
      provider?: TrackerProvider;
    };
    token(id: string): Promise<string>;
  };
  runner: Pick<BrainJobRunner, 'enqueue' | 'jobs' | 'running' | 'markByHand'>;
  installId: () => Promise<string>;
  /** The Azure DevOps client of an organization; tests pass a fake. */
  ado?: (
    organizationUrl: string,
    token: () => Promise<string>,
  ) => Pick<AdoClient, 'createRepository'>;
  /** Makes the repo in a GitHub connection's project, and its board number; absent: such a project cannot be shared to. */
  github?: (connectionId: string) => {
    create(name: string): Promise<{ name: string; remoteUrl: string }>;
    board: number | null;
  };
  /** The GitHub CLI's accounts and the typed tokens, for a repo home; absent: only git as it is on the machine. */
  signIn?: RepoSignInDeps;
  /** Reads a pasted repo address; tests pass one that takes a local folder as the server. */
  parseRepo?: (url: string) => RepoAddress | null;
  /** Tells the window which step the share is at, and how far the upload is (`brain:shareProgress`). */
  progress?: (brainId: string, step: ShareStep, percent?: number) => void;
  now?: () => Date;
};

/** A first upload may be large: it gets this long, not a push's usual two minutes. */
const SHARE_PUSH_TIMEOUT_MS = 30 * 60_000;

/** The upload's percent in git's progress text (`Writing objects:  42% (…)`), its last one; null when it names none. */
export const pushPercent = (text: string): number | null => {
  const all = [...text.matchAll(/Writing objects:\s+(\d+)%/g)];
  return all.length ? Number(all[all.length - 1][1]) : null;
};

type ShareInput = {
  brainId: string;
  /** `repo`: a repo the person made themselves (GitHub or any git host), named by `repoUrl`. */
  home: 'customer' | 'company' | 'repo';
  /** The name of the repo to create (the `customer` and `company` homes). */
  repoName: string;
  /** The address of the existing, empty repo (the `repo` home). */
  repoUrl?: string;
  /** A token typed for that repo, after `needsToken`. */
  repoToken?: string;
  /** The call that follows the /sync a share asked for: another one is never queued for it (`changed`). */
  afterSync?: true;
};

export type ShareResult =
  | { status: 'shared'; joinLink: string }
  | { status: 'secrets'; files: string[] }
  | { status: 'syncing' }
  /** With `afterSync`: the brain needs a /sync again, and none was queued. */
  | { status: 'changed' }
  /** Nothing on this machine opens the repo (the `repo` home): ask again with a token for `host`. */
  | { status: 'needsToken'; host: string; tried: string[] }
  /** This person cannot have the repo made in the GitHub project (`message` says why); nothing was changed. */
  | { status: 'cannotCreate'; message: string };

const realAdo: NonNullable<ShareDeps['ado']> = (org, token) =>
  new AdoClient(org, token);

/** What /sync reads: sources/ and wiki/, not the Azure files, the pages of what runs or the records of ways (Shellie's own, never folded in). */
const SYNC_PATHS = [
  'sources/',
  'wiki/',
  `:(exclude)${AZURE_DIR}/`,
  `:(exclude)${SERVICE_PAGE_PREFIX}*`,
  `:(exclude)${SYSTEM_PAGE_PREFIX}*`,
  `:(exclude)${WAYS_DIR}`,
  `:(exclude)${WAY_USES_DIR}`,
];

/**
 * True when a /sync must run before the share: outside edits Health lists, or commits to sources/ or wiki/ since
 * `lastSyncCommit` other than a /sync's own (any capture at all when there is none). The shared history starts
 * afresh, so /sync could not see those changes later.
 *
 * `syncedAt` (when the last /sync job of this app session ended well): nothing committed to sources/ or wiki/ after
 * it, and nothing uncommitted in wiki/, means that sync saw everything, whatever it wrote or left out (a /sync that
 * did not record `lastSyncCommit` once asked for a sync before every share, for good).
 */
async function needsSync(
  git: GitClient,
  dir: string,
  syncedAt: number | null,
): Promise<boolean> {
  if (syncedAt !== null && !(await uncommittedWikiEdits(dir, git)).length) {
    const last = await git
      .run(dir, ['log', '-1', '--format=%ct', '--', ...SYNC_PATHS])
      .catch(() => '');
    const at = Number(last.trim()) * 1000;
    if (Number.isFinite(at) && at <= syncedAt) return false;
  }
  if ((await outsideEdits(dir, git)).length) return true;
  const { state } = await readState(dir);
  const last = state?.lastSyncCommit ?? null;
  if (!last) return Object.keys(state?.captured ?? {}).length > 0;
  const log = await git
    .run(dir, ['log', '--format=%s', `${last}..HEAD`, '--', ...SYNC_PATHS])
    .catch(() => null);
  // A lastSyncCommit git does not know: a /sync sets a good one.
  if (log === null) return true;
  return (
    log
      .split('\n')
      // A scrub only redacts: nothing in it for /sync to fold in (and it may be the one Share asked for).
      .some(
        (subject) =>
          subject.trim() &&
          !isSyncCommit(subject) &&
          subject.trim() !== SCRUB_MESSAGE,
      )
  );
}

/** When the brain's last /sync job that ended well ended (epoch ms), null when there was none this session. */
const lastSyncDone = (
  d: Pick<ShareDeps, 'runner'>,
  brainId: string,
): number | null => {
  let at: number | null = null;
  for (const j of d.runner.jobs(brainId)) {
    if (j.kind !== 'sync' || j.status !== 'done' || !j.endedAt) continue;
    const t = Date.parse(j.endedAt);
    if (Number.isFinite(t) && (at === null || t > at)) at = t;
  }
  return at;
};

/**
 * A GitHub connection's board number, for origin.json; null when it has none, or cannot be read: a share to another
 * home needs nothing else from the project, and must not stop on it.
 */
function boardOf(
  d: Pick<ShareDeps, 'github'>,
  connectionId: string,
): number | null {
  try {
    return d.github?.(connectionId).board ?? null;
  } catch (e) {
    console.warn(
      `[brain] the project's board could not be read; the brain is shared without it (${failureKind(e)})`,
    );
    return null;
  }
}

/**
 * Whether changes /sync has not seen must go through one before the share: then a `/sync` is queued, or waits already.
 * Null when there are none. With `afterSync` nothing is queued: a second paid /sync is the person's to ask for.
 */
export async function syncFirst(
  d: Pick<ShareDeps, 'git' | 'runner'>,
  b: Brain,
  afterSync = false,
): Promise<{ status: 'syncing' } | { status: 'changed' } | null> {
  if (!(await needsSync(d.git, b.path, lastSyncDone(d, b.id)))) return null;
  if (afterSync) return { status: 'changed' };
  const waiting = d.runner
    .jobs(b.id)
    .find((j) => j.kind === 'sync' && PENDING.has(j.status));
  // The person's Share asked for it: by hand, also a sync already waiting.
  if (waiting) d.runner.markByHand(b.id, waiting.id);
  else d.runner.enqueue(b.id, 'sync', null, { byHand: true });
  return { status: 'syncing' };
}

const localConfig = (git: GitClient, dir: string, key: string) =>
  git
    .run(dir, ['config', '--local', '--get', key])
    .then((v) => v.replace(/\n$/, ''))
    .catch(() => null);

/**
 * Shares the brain: creates the repo in the home, writes the share files, and pushes one fresh commit of the tree
 * (`Brain: shared`) as main; the old history stays in PRE_SHARE_REF until the first pull. Changes /sync has not
 * seen queue a `/sync` first (`syncing`: the caller asks again once it is done); a possible secret stops it
 * (`secrets`). A commit made during the share is checked again before anything is written. A failure once the repo
 * exists leaves the brain as it was, and says the empty repo can be deleted.
 */
export async function shareBrain(
  d: ShareDeps,
  i: ShareInput,
): Promise<ShareResult> {
  const now = (d.now ?? (() => new Date()))();
  const b = d.brains.get(i.brainId);
  if (!b) throw new Error(`Unknown brain ${i.brainId}`);
  if (b.sharing) throw new Error('Already shared');
  const connection = d.connections.get(b.connectionId);
  const onGithub = i.home === 'customer' && !azureOnly(connection);
  const github = onGithub ? d.github?.(b.connectionId) : undefined;
  if (onGithub && !github)
    throw new Error(
      'A GitHub project cannot hold a shared brain. Share it through a repo you made instead.',
    );
  const own =
    i.home === 'repo' ? (d.parseRepo ?? parseRepoUrl)(i.repoUrl ?? '') : null;
  if (i.home === 'repo' && !own)
    throw new Error(
      "Enter the repo's address, like https://github.com/acme/project-brain",
    );
  if (own && parseAzureReposRemote(own.remoteUrl))
    throw new Error(
      'For a repo in Azure DevOps, choose "With the project" or "Company brain home" instead',
    );
  // As GitHub will name it: the name said back to the person must be the repo's.
  const repoName = own
    ? own.name
    : github
      ? githubRepoName(i.repoName)
      : i.repoName.trim();
  if (!repoName) throw new Error('Enter a repo name');
  const dir = b.path;
  if (d.runner.running(b.id)) throw new Error(BUSY);

  // Before any paid /sync: the repo must open (as this machine's git, a GitHub CLI account, or a typed token) and be empty.
  const step = (s: ShareStep, percent?: number) =>
    d.progress?.(b.id, s, percent);
  let opened: FoundSignIn | null = null;
  if (own) {
    step('opening');
    // One that may write: git opens for a reader too, and only the sign-in recorded here sends the brain.
    const found = await findSignIn(d.signIn, d.git, dir, own, i.repoToken, {
      write: true,
    });
    if (found.needsToken)
      return { status: 'needsToken', host: own.host, tried: found.tried };
    if (found.heads.trim())
      throw new Error(
        `${own.owner}/${own.name} already has commits. Share needs an empty repo (made without a README); a repo that already holds a brain is joined, not shared to.`,
      );
    opened = found;
  }

  step('checking');
  const first = await syncFirst(d, b, i.afterSync);
  if (first) return first;
  const scanned = await headOf(d.git, dir);
  const files = await treeSecretFiles(dir, scanned);
  if (files.length) return { status: 'secrets', files };
  if ((await d.git.remotes(dir)).includes('origin'))
    throw new Error(
      'This brain folder already has a git remote named origin; remove it first',
    );

  const company = i.home === 'company' ? d.home.get() : null;
  if (i.home === 'company' && !company)
    throw new Error('Set up the company brain home first');
  const home = own
    ? { ...repoHomeOf(own), token: async () => '' }
    : company
      ? {
          organizationUrl: company.organizationUrl,
          project: company.project,
          token: () => d.home.token(),
        }
      : {
          organizationUrl: connection.organizationUrl,
          project: b.project,
          token: () => d.connections.token(b.connectionId),
        };
  const installId = await d.installId();
  const person = connection.user ?? 'Shellie';
  // The project's board, whichever home the brain gets: it says which project the brain is of.
  const board = azureOnly(connection) ? null : boardOf(d, b.connectionId);

  if (!own) step('creating');
  let repo: { id: string; remoteUrl: string };
  /** Where the brain lives, as recorded: the repo's name for a GitHub project, which has no project to hold repos. */
  let homeProject = home.project;
  if (own) repo = { id: '', remoteUrl: own.remoteUrl };
  else if (github) {
    try {
      const made = await github.create(repoName);
      repo = { id: '', remoteUrl: made.remoteUrl };
      homeProject = made.name;
    } catch (e) {
      // Nothing was made or changed, and the person can still share another way: an answer, not a failure.
      if (e instanceof CannotCreateRepo)
        return { status: 'cannotCreate', message: e.message };
      throw e;
    }
  } else
    repo = await (d.ado ?? realAdo)(
      home.organizationUrl,
      home.token,
    ).createRepository(home.project, repoName);

  const nothingShared = own
    ? 'Nothing was shared.'
    : `Nothing was shared; the empty repo ${repoName} can be deleted ${github ? 'on GitHub' : 'in Azure DevOps'}.`;
  const projectId = b.projectId ?? randomUUID();
  const sharing: BrainSharing = {
    home: i.home,
    remoteUrl: repo.remoteUrl,
    repositoryId: repo.id,
    homeOrganizationUrl: home.organizationUrl,
    homeProject,
    // Null too: git as it is on the machine opened it, and a project's token must not take its place.
    ...(opened ? { signIn: opened.signIn } : {}),
    joinedAt: now.toISOString(),
    lastPullAt: null,
    lastPushAt: null,
    status: 'pending',
    heldFile: null,
  };
  await withBrainLock(
    dir,
    () =>
      withBrainGit(dir, async () => {
        const git = d.git;
        let fresh: FreshShare | null = null;
        let remoteAdded = false;
        let recorded = false;
        try {
          fresh = await freshShareCommit(
            d,
            b,
            {
              format: 1,
              organizationUrl: connection.organizationUrl,
              project: b.project,
              name: b.name,
              keeper: { installId, name: person },
              sharedAt: now.toISOString(),
              ...(board === null ? {} : { board }),
              ...(connection.github?.repository && {
                repository: connection.github.repository,
              }),
              projectId,
            },
            { scanned, now },
          );
          await git.run(dir, ['remote', 'add', 'origin', repo.remoteUrl]);
          remoteAdded = true;
          // Recorded before the push: git signs in by the brain's home (connectionIdForBrain), the brain home's token
          // for the company home. The brain lock keeps BrainSync's pulls out meanwhile.
          if (opened?.signIn?.kind === 'token' && i.repoToken)
            await d.signIn?.tokens.set(b.id, i.repoToken.trim());
          await d.brains.patch(b.id, { sharing, projectId });
          recorded = true;
          step('uploading');
          let sent = -1;
          await git.push(dir, 'origin', 'HEAD:main', {
            timeoutMs: SHARE_PUSH_TIMEOUT_MS,
            onProgress: (text) => {
              const percent = pushPercent(text);
              if (percent === null || percent <= sent) return;
              sent = percent;
              step('uploading', percent);
            },
          });
          await d.brains.patch(b.id, {
            sharing: {
              ...sharing,
              status: 'ok',
              lastPushAt: now.toISOString(),
            },
          });
        } catch (e) {
          await d.signIn?.tokens.delete(b.id).catch(() => undefined);
          if (recorded)
            await d.brains.patch(b.id, { sharing: null }).catch(restoreFailed);
          await (async () => {
            if (remoteAdded) await git.run(dir, ['remote', 'remove', 'origin']);
            await fresh?.undo();
          })().catch(restoreFailed);
          throw e;
        }
      }).catch((e: unknown) => {
        throw new Error(
          `${errorMessage(e).replace(/\.?\s*$/, '')}. ${nothingShared}`,
        );
      }),
    {
      now: () => now,
      busy: () => {
        throw new Error(`${BUSY}. ${nothingShared}`);
      },
    },
  );
  // Never null: only a Teams folder has no link, and that is shared elsewhere.
  return { status: 'shared', joinLink: linkOf(sharing) as string };
}

export const restoreFailed = (e: unknown) =>
  console.error('[brain] share restore failed', errorMessage(e));

/** The share's commit, which the brain is on now; `undo` puts the brain back as it was before it. */
export type FreshShare = { commit: string; undo: () => Promise<void> };

/**
 * The brain's tree and the share files as one commit without history (`Brain: shared`), by the person who shares
 * (`origin.keeper`), with the brain moved onto it; the old history stays in PRE_SHARE_REF. The caller holds the brain's
 * lock and git queue. `scanned` is the commit the checks looked at: one made since is checked too, before anything is
 * written. A failure here leaves the brain as it was.
 */
export async function freshShareCommit(
  d: Pick<ShareDeps, 'git' | 'runner'>,
  b: Brain,
  origin: Origin,
  o: { scanned: string; now: Date },
): Promise<FreshShare> {
  const { git } = d;
  const dir = b.path;
  const { installId, name: person } = origin.keeper;
  const before = await headOf(git, dir);
  // A commit made since the checks (a source added meanwhile) is checked too, before anything is written.
  if (
    before !== o.scanned &&
    ((await needsSync(git, dir, lastSyncDone(d, b.id))) ||
      (await treeSecretFiles(dir, before)).length)
  )
    throw new Error('The brain changed while it was being shared; share again');
  const identity = {
    email: await localConfig(git, dir, 'user.email'),
    name: await localConfig(git, dir, 'user.name'),
  };
  const kept = await Promise.all(
    [...SHARE_FILES, READS_RECORD, CONFLUENCE_FILE].map(async (rel) => ({
      rel,
      text: await fs.readFile(absPath(dir, rel), 'utf8').catch(() => null),
    })),
  );
  const undo = () => restore(git, dir, { before, identity, kept });
  try {
    await git.run(dir, ['update-ref', PRE_SHARE_REF, before]);
    await setCommitIdentity(git, dir, installId, person);
    await writeOrigin(dir, origin);
    // A fresh members list: an earlier share's members are not in this one.
    await fs.rm(absPath(dir, 'brain/members.json'), { force: true });
    await upsertMember(dir, {
      installId,
      name: person,
      joinedAt: o.now.toISOString(),
    });
    await writeShared(dir, sharedFactsOf(b), o.now);
    // Also over one an earlier share left: its choice may be another.
    const confluence = await writeConfluenceFile(dir, b.confluence, o.now);
    // The old history's commits are not in the shared one; null makes /sync start from its first commit, the share.
    await writeState(dir, (s) => ({ ...s, lastSyncCommit: null }));
    // Likewise a long read's commit: null makes /write update compare with the share commit (the file's last).
    const reads = await movedReads(dir);
    const toAdd = [
      ...SHARE_FILES,
      ...(reads ? [READS_RECORD] : []),
      ...(confluence ? [CONFLUENCE_FILE] : []),
    ];
    // HEAD's tree plus the share files, built in an index of its own: the person's staged work stays out.
    const tree = await withPrivateIndex(
      git,
      dir,
      'shellie-share-index',
      before,
      async (env) => {
        await git.run(dir, ['add', '--', ...toAdd], { env });
      },
    );
    const commit = (
      await git.run(dir, ['commit-tree', tree, '-m', SHARE_MESSAGE])
    ).trim();
    await git.run(dir, ['reset', '-q', commit]);
    return { commit, undo };
  } catch (e) {
    await undo().catch(restoreFailed);
    throw e;
  }
}

/**
 * `brain/reads.json` with every long read's `commit` set to null (unknown keys kept); false when there is no record
 * or it cannot be read, and then it is left as it is.
 */
async function movedReads(dir: string): Promise<boolean> {
  const file = absPath(dir, READS_RECORD);
  const text = await fs.readFile(file, 'utf8').catch(() => null);
  if (text === null) return false;
  const value = parseJsonOrNull(text);
  if (mapReadCommits(value, () => null) === null) return false;
  await fs.writeFile(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  return true;
}

/** Puts the brain back as it was before a share that failed: its branch, files, identity, no remote. */
async function restore(
  git: GitClient,
  dir: string,
  was: {
    before: string;
    identity: { email: string | null; name: string | null };
    kept: { rel: string; text: string | null }[];
  },
): Promise<void> {
  const now = await headOf(git, dir);
  if (now !== was.before) await git.run(dir, ['reset', '-q', was.before]);
  for (const f of was.kept) {
    const file = absPath(dir, f.rel);
    if (f.text === null) await fs.rm(file, { force: true });
    else await fs.writeFile(file, f.text, 'utf8');
  }
  for (const [key, value] of [
    ['user.email', was.identity.email],
    ['user.name', was.identity.name],
  ] as const) {
    if (value !== null) await git.run(dir, ['config', key, value]);
    else await git.run(dir, ['config', '--unset', key]).catch(() => undefined);
  }
  await git.run(dir, ['update-ref', '-d', PRE_SHARE_REF]);
}

const STOP_WAIT_MS = 30_000;

/** Runs `fn` with the brain's lock, waiting for a sync that has it: one under way may take a while. */
export async function whenFree(
  dir: string,
  fn: () => Promise<void>,
): Promise<void> {
  const until = Date.now() + STOP_WAIT_MS;
  for (;;) {
    const ran = await withBrainLock(dir, () => fn().then(() => true), {
      busy: () => false,
    });
    if (ran) return;
    if (Date.now() >= until) throw new Error(BUSY);
    await sleep(100);
  }
}

/**
 * Stops sharing: the brain keeps its folder and history (origin.json too) and becomes local again. Nothing in a Teams
 * folder is touched: its files are the colleagues' too.
 */
export async function stopSharing(
  d: Pick<ShareDeps, 'brains' | 'git' | 'signIn'>,
  brainId: string,
): Promise<void> {
  const b = d.brains.get(brainId);
  if (!b) throw new Error(`Unknown brain ${brainId}`);
  if (!b.sharing) return;
  if (isFolderHome(b.sharing)) {
    await whenFree(b.path, () =>
      withBrainGit(b.path, async () => {
        await forgetFolder(d.git, b.path);
        await d.brains.patch(brainId, { sharing: null });
      }),
    );
    return;
  }
  await withBrainGit(b.path, async () => {
    if ((await d.git.remotes(b.path)).includes('origin'))
      await d.git.run(b.path, ['remote', 'remove', 'origin']);
  });
  await d.brains.patch(brainId, { sharing: null });
  await d.signIn?.tokens.delete(brainId).catch(() => undefined);
}

/**
 * A member leaves a shared brain (the spec, "Leaving and stopping"): their line in `brain/members.json` is taken out
 * by a last commit, sent when the server is reachable (a push that fails or is held leaves it there), and the brain
 * becomes local on this machine, so an archived copy never syncs again. The caller then archives or deletes it. The
 * keeper is refused: they hand over first, or stop sharing.
 */
export async function leaveBrain(
  d: Pick<ShareDeps, 'brains' | 'git' | 'installId' | 'signIn'> & {
    sync?: Pick<BrainSync, 'push'>;
  },
  brainId: string,
): Promise<void> {
  const b = d.brains.get(brainId);
  if (!b) throw new Error(`Unknown brain ${brainId}`);
  if (!b.sharing) return;
  const dir = b.path;
  const installId = await d.installId();
  const origin = await readOrigin(dir).catch(() => null);
  if (origin && isKeeper(origin, installId))
    throw new Error('You keep this brain: hand over first, or stop sharing');
  const committed = await withBrainGit(dir, async () => {
    await removeMember(dir, installId);
    const rel = 'brain/members.json';
    const tracked = await succeeds(d.git, dir, [
      'ls-files',
      '--error-unmatch',
      '--',
      rel,
    ]);
    if (!tracked) return false;
    if (await succeeds(d.git, dir, ['diff', '--quiet', '--', rel]))
      return false;
    await d.git.run(dir, ['add', '--', rel]);
    await d.git.run(dir, ['commit', '-q', '-m', LEAVE_MESSAGE, '--', rel]);
    return true;
  });
  // Never throws: offline, the line stays on the server and the person still leaves. A Teams folder syncs also when an
  // earlier try had made the commit: nothing else would send it.
  if (committed || isFolderHome(b.sharing)) await d.sync?.push(brainId);
  await stopSharing(d, brainId);
}
