/**
 * Fetches a project's repository into its folder (`repositoryFolder`): a clone into a temporary name beside it,
 * renamed when complete, so a cancelled, failed or cut-short fetch never leaves a half folder under the final name.
 * The sign-in reaches git only through its environment (`GitAuth`), never the address or the command line.
 */
import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { isGitAuthFailure, remoteHost } from '../../shared/gitAuth';
import type { FetchStep } from '../../shared/projectFetch';
import { checkAddress, remoteParts } from '../../shared/remoteIdentity';
import { errorMessage } from '../../shared/errors';
import { escapeRegExp } from '../../shared/text';
import { NO_PROMPT } from '../brain/share/repoSignIn';
import { redact } from '../brain/scrub';
import { secretValues } from '../secrets/findSecrets';
import { pathExists, removeTree, renameWithRetry } from '../fsRetry';
import {
  GitAbortedError,
  GitError,
  type GitClient,
} from '../services/GitClient';
import type { GitAuth } from '../services/gitAuth';
import { GIT_MISSING } from '../services/gitBinary';

export type FetchDeps = {
  git: Pick<GitClient, 'run'>;
  auth: GitAuth;
  /** No progress from git for this long: the fetch gives up. Five minutes. */
  stallMs?: number;
  /** Whether a folder is a registered repository's: the leftover clean-up never removes one. */
  isRegistered?: (folder: string) => boolean;
};

export type FetchProgress = {
  step: FetchStep;
  percent: number | null;
  /** What came in so far, once git says. */
  megabytes?: number;
};

type FetchFailure =
  | 'cancelled'
  | 'unauthorized'
  | 'not-found'
  | 'unreachable'
  | 'no-room'
  | 'no-git'
  | 'empty'
  | 'failed';

export type FetchResult =
  /** `note`: what the person should know about a fetch that worked (the page's branch was not there). */
  | { ok: true; note?: string }
  | { ok: false; reason: FetchFailure; message: string };

const STALL_MS = 5 * 60_000;
/** The longest time a Node timer takes: a clone has no fixed limit, only the stall timer. */
const NO_LIMIT_MS = 2 ** 31 - 1;
/** The part of the temporary folder's name after the final folder's name. */
const FETCHING = '.fetching-';

/** Receiving the objects is most of the work: resolving the deltas after it fills the last part of `receiving`. */
const RECEIVING_SHARE = 0.8;

/** `34.26 MiB` in a progress line, in whole megabytes and at least one; undefined when the line says none. */
function megabytesOf(line: string): number | undefined {
  const m = /, (\d+(?:\.\d+)?) (bytes|KiB|MiB|GiB)\b/.exec(line);
  if (!m) return undefined;
  const mib = { bytes: 1 / 1024 ** 2, KiB: 1 / 1024, MiB: 1, GiB: 1024 };
  return Math.max(1, Math.round(Number(m[1]) * mib[m[2] as keyof typeof mib]));
}

/** What one line of git's progress says, or null for any other line. */
function progressOf(line: string): FetchProgress | null {
  const m =
    /^(Receiving objects|Resolving deltas|Updating files):\s+(\d{1,3})%/.exec(
      line.trim(),
    );
  if (!m) return null;
  const n = Math.min(100, Number(m[2]));
  if (m[1] === 'Updating files') return { step: 'checking-out', percent: n };
  const megabytes = megabytesOf(line);
  return {
    ...(megabytes !== undefined && { megabytes }),
    step: 'receiving',
    percent:
      m[1] === 'Receiving objects'
        ? Math.floor(n * RECEIVING_SHARE)
        : Math.floor(100 * RECEIVING_SHARE + n * (1 - RECEIVING_SHARE)),
  };
}

/** Git's text without anything that could be a secret: an address's user and password, and every token the secret scan knows. */
function withoutSecrets(text: string): string {
  const out = text.replace(
    /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@'"]+@/gi,
    (_m, scheme: string) => scheme,
  );
  return redact(out, secretValues(out));
}

/** The line of git's text that says what went wrong: its last `fatal:` or `error:`, else its last line. */
function gitReason(stderr: string): string {
  const lines = stderr
    .split(/[\r\n]+/)
    .map((l) => l.trim())
    .filter((l) => l && !progressOf(l) && !/^remote: .*\d+%/.test(l));
  const said =
    lines.filter((l) => /^(fatal|error):/i.test(l)).at(-1) ??
    lines.at(-1) ??
    '';
  return withoutSecrets(said.replace(/^(fatal|error):\s*/i, '')).trim();
}

const fail = (reason: FetchFailure, message: string): FetchResult => ({
  ok: false,
  reason,
  message,
});

const emptyOf = (address: string): FetchResult => {
  const name = address
    .replace(/[\\/]+$/, '')
    .split(/[\\/:]/)
    .pop()!
    .replace(/\.git$/i, '');
  return fail(
    'empty',
    `${name} is empty. Push a first commit, then try again.`,
  );
};

/** Git said the branch asked for is not in the repository. */
const isMissingBranch = (e: unknown): boolean =>
  e instanceof GitError && /remote branch .* not found/i.test(e.stderr);

/** Whether a fresh clone got no commit at all: git calls the clone of an empty repository a success. */
async function isEmpty(
  git: Pick<GitClient, 'run'>,
  dir: string,
): Promise<boolean> {
  try {
    await git.run(dir, ['rev-parse', '--verify', '--quiet', 'HEAD']);
    return false;
  } catch {
    // Its default branch may be missing while others are there.
    return !(await git.run(dir, ['rev-list', '--all', '--max-count=1'])).trim();
  }
}

/** The branch a fresh clone has checked out; null for a repository with no commit on any branch. */
async function currentBranch(
  git: Pick<GitClient, 'run'>,
  dir: string,
): Promise<string | null> {
  try {
    await git.run(dir, ['rev-parse', '--verify', '--quiet', 'HEAD']);
    return (await git.run(dir, ['branch', '--show-current'])).trim() || null;
  } catch {
    return null;
  }
}

/** Why the clone failed, in words for the person. */
function failureOf(
  e: unknown,
  o: {
    address: string;
    defaultBranch: string;
    stalled: boolean;
    cancelled: boolean;
  },
): FetchResult {
  if (o.cancelled) return fail('cancelled', 'The fetch was cancelled.');
  if (o.stalled)
    return fail(
      'unreachable',
      'Nothing came from the repository for five minutes, so the fetch stopped. Try again.',
    );
  const stderr = e instanceof GitError ? e.stderr : '';
  const code = (e as NodeJS.ErrnoException | undefined)?.code;
  if (stderr.trim() === GIT_MISSING) return fail('no-git', GIT_MISSING);
  if (code === 'ENOSPC' || /no space left on device|disk full/i.test(stderr))
    return fail(
      'no-room',
      'There is not enough room on the disk for this repository.',
    );
  if (isMissingBranch(e))
    return fail(
      'not-found',
      `The repository has no branch named ${o.defaultBranch}.`,
    );
  const host = remoteHost(o.address) ?? 'its server';
  if (
    /permission denied \((publickey|keyboard-interactive|password)/i.test(
      stderr,
    )
  )
    return fail(
      'unauthorized',
      `This computer's ssh key was refused for ${host}.`,
    );
  if (/host key verification failed|no .* host key is known/i.test(stderr))
    return fail(
      'unauthorized',
      `This computer does not know the ssh host key of ${host} yet. Connect to ${host} once in a terminal, then try again.`,
    );
  if (
    isGitAuthFailure(stderr) ||
    /could not read (username|password)/i.test(stderr)
  )
    return fail(
      'unauthorized',
      'The sign-in was refused. Check that it can read this repository.',
    );
  if (
    /repository not found|repository '[^']*' (not found|does not exist)|does not appear to be a git repository|returned error: 404/i.test(
      stderr,
    )
  )
    return fail(
      'not-found',
      'The repository was not found, or your sign-in cannot see it.',
    );
  if (
    /could not resolve host|failed to connect|connection (timed out|refused|reset)|network is unreachable|unable to access|could not read from remote|operation timed out|early eof|ssl certificate|ssl connect|schannel|gnutls/i.test(
      stderr,
    )
  )
    return fail(
      'unreachable',
      "Could not reach the repository's server. Check the network and try again.",
    );
  const why = stderr ? gitReason(stderr) : withoutSecrets(errorMessage(e));
  return fail(
    'failed',
    why
      ? `Git could not fetch the repository: ${why}`
      : 'Git could not fetch the repository.',
  );
}

/** A new temporary folder's name for `folder`: `<folder>.fetching-<8 hex>`. */
const tempFor = (folder: string): string =>
  `${folder}${FETCHING}${randomBytes(4).toString('hex')}`;

/**
 * Removes the temporary folders an earlier fetch of `folder` left (the app quit during it): only names exactly as
 * `tempFor` makes them for this folder, and never a registered repository's folder.
 */
async function removeLeftovers(
  folder: string,
  isRegistered: (folder: string) => boolean,
): Promise<void> {
  const parent = path.dirname(folder);
  const own = new RegExp(
    `^${escapeRegExp(path.basename(folder))}${escapeRegExp(FETCHING)}[0-9a-f]{8}$`,
    'i',
  );
  const names = await fs.readdir(parent).catch(() => [] as string[]);
  for (const name of names) {
    const leftover = path.join(parent, name);
    if (own.test(name) && !isRegistered(leftover)) await removeTree(leftover);
  }
}

/** Whether `folder` has the shape `repositoryFolder` gives: `…/workspaces/<project>/repos/<name>`. */
const inProjectFolder = (folder: string): boolean => {
  const repos = path.dirname(path.resolve(folder));
  return (
    path.basename(repos) === 'repos' &&
    path.basename(path.dirname(path.dirname(repos))) === 'workspaces'
  );
};

/** Why an address is refused (`fetchableAddress`). */
export const NOT_FETCHABLE =
  'Shellie fetches a repository only from an https or ssh address.';

/**
 * Whether git may fetch `address`: https or ssh (also the `user@host:path` form), never a local path or another
 * transport, and never a host that starts with `-`, which ssh would read as an option.
 */
export function fetchableAddress(address: string): boolean {
  const a = address.trim();
  if (a !== address || a.startsWith('-') || !checkAddress(a).ok) return false;
  const r = remoteParts(a);
  if (!r || r.host.startsWith('-')) return false;
  // A user part with a part that starts with `-` too: ssh would read `-oX@host` as an option as well.
  if (r.user?.split('@').some((u) => u.startsWith('-'))) return false;
  return r.scheme === null
    ? !a.includes('::')
    : r.scheme === 'https' || r.scheme === 'ssh' || r.scheme === 'git+ssh';
}

/**
 * Clones `address` (the page's clean address, which becomes the remote) into `folder`, on `defaultBranch`, with
 * long paths on and no prompt. Gives up only when git says nothing for five minutes. Never leaves a temporary or a
 * half folder: on any outcome but success the temporary folder is removed, and a leftover from an earlier run is
 * removed before it starts. Never throws for a failed fetch; `message` is a plain sentence without secrets.
 */
export async function fetchRepository(
  d: FetchDeps,
  o: {
    address: string;
    folder: string;
    defaultBranch: string;
    signal: AbortSignal;
    onProgress: (p: FetchProgress) => void;
    /** Tests only: a local path or a `file://` address as the remote. */
    allowLocal?: boolean;
  },
): Promise<FetchResult> {
  if (o.signal.aborted) return fail('cancelled', 'The fetch was cancelled.');
  if (!o.allowLocal && !fetchableAddress(o.address))
    return fail('failed', NOT_FETCHABLE);
  if (!inProjectFolder(o.folder))
    return fail(
      'failed',
      "The repository's folder is not in a project folder of Shellie's.",
    );
  const parent = path.dirname(o.folder);
  let temp: string | null = null;
  const stop = new AbortController();
  let stalled = false;
  let stallTimer: NodeJS.Timeout | undefined;
  const armStall = () => {
    clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      stalled = true;
      stop.abort();
    }, d.stallMs ?? STALL_MS);
  };
  const onCancel = () => stop.abort();
  o.signal.addEventListener('abort', onCancel, { once: true });
  try {
    await fs.mkdir(parent, { recursive: true });
    await removeLeftovers(o.folder, d.isRegistered ?? (() => false));
    if (await pathExists(o.folder))
      return fail(
        'failed',
        // The queue gives such a folder another name, or adopts it when it is this repository's clone, before it
        // asks; this is only a folder that came meanwhile, and the next ask chooses again.
        'Another folder took the name Shellie chose for this repository. Try again.',
      );
    temp = tempFor(o.folder);
    let last: FetchProgress = { step: 'connecting', percent: null };
    o.onProgress(last);
    // The stall timer and a cancel cover the sign-in too.
    armStall();
    const { env } = await d.auth({
      cwd: parent,
      remote: 'origin',
      url: o.address,
    });
    if (stop.signal.aborted) throw new GitAbortedError('stopped');
    let pending = '';
    const clone = (branch: string, into: string) =>
      d.git.run(
        parent,
        [
          'clone',
          '--progress',
          '-c',
          'core.longpaths=true',
          ...(branch ? ['--branch', branch] : []),
          '--',
          o.address,
          into,
        ],
        {
          env: { ...NO_PROMPT, ...env },
          timeoutMs: NO_LIMIT_MS,
          ownGroup: true,
          signal: stop.signal,
          onStderr: (text) => {
            armStall();
            // Git rewrites a progress line with `\r`; a chunk can end half way through a line.
            const lines = (pending + text).split(/[\r\n]/);
            pending = lines.pop() ?? '';
            for (const line of lines) {
              const p = progressOf(line);
              // Never the same again, and never back within a step.
              if (
                !p ||
                (p.step === last.step &&
                  (p.percent ?? 0) <= (last.percent ?? 0))
              )
                continue;
              last = {
                ...(last.megabytes !== undefined && {
                  megabytes: last.megabytes,
                }),
                ...p,
              };
              o.onProgress(last);
            }
          },
        },
      );
    let note: string | undefined;
    try {
      await clone(o.defaultBranch, temp);
    } catch (e) {
      if (!o.defaultBranch || !isMissingBranch(e)) throw e;
      // The page's branch is not there: the remote's own default branch, unless the repository has no branch at all.
      await removeTree(temp);
      temp = tempFor(o.folder);
      await clone('', temp);
      if (await isEmpty(d.git, temp)) return emptyOf(o.address);
      const used = await currentBranch(d.git, temp);
      if (!used) throw e;
      note = `The page names the branch ${o.defaultBranch}, which this repository does not have. Shellie used ${used}.`;
    }
    clearTimeout(stallTimer);
    if (await isEmpty(d.git, temp)) return emptyOf(o.address);
    if (o.signal.aborted) throw new GitAbortedError('cancelled');
    await renameWithRetry(temp, o.folder);
    temp = null;
    // Git may not print its last line (a small checkout, a loaded machine): a fetch that worked ends at 100.
    if (last.step !== 'checking-out' || last.percent !== 100)
      o.onProgress({ ...last, step: 'checking-out', percent: 100 });
    return note ? { ok: true, note } : { ok: true };
  } catch (e) {
    return failureOf(e, {
      address: o.address,
      defaultBranch: o.defaultBranch,
      stalled,
      cancelled: o.signal.aborted,
    });
  } finally {
    clearTimeout(stallTimer);
    o.signal.removeEventListener('abort', onCancel);
    if (temp)
      await removeTree(temp).catch((e: unknown) =>
        console.error(
          '[projects] fetch cleanup failed',
          withoutSecrets(errorMessage(e)),
        ),
      );
  }
}
