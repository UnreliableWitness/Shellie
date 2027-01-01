/**
 * "Make the first commit": one commit with a README that holds the project's name, pushed to a repository that has no
 * commit at all, so that it can be downloaded. The person asked for it, and the server is looked at right before: what
 * somebody else pushed is never touched, and nothing is ever forced. As with a fetch, the sign-in reaches git only
 * through its environment.
 */
import { promises as fs } from 'node:fs';
import { isGitAuthFailure } from '../../shared/gitAuth';
import { parseGithubRemote } from '../../shared/githubRemote';
import { errorMessage } from '../../shared/errors';
import { NO_PROMPT } from '../brain/share/repoSignIn';
import { removeTree } from '../fsRetry';
import { parseAzureReposRemote } from '../services/azureRepos';
import {
  GitAbortedError,
  GitError,
  GitTimeoutError,
} from '../services/GitClient';
import {
  failureOf,
  fetchableAddress,
  inProjectFolder,
  NOT_FETCHABLE,
  tempFor,
  withoutSecrets,
  type FetchDeps,
  type FetchFailure,
} from './fetchRepository';

export type FirstCommitDeps = Pick<FetchDeps, 'git' | 'auth'>;

export type FirstCommitResult =
  /** `branch`: where the commit is; null when the repository was no longer empty and nothing was made. */
  | { ok: true; branch: string | null }
  | {
      ok: false;
      /** `no-first-commit`: the server did not take it. The others are as for a fetch. */
      reason: FetchFailure | 'no-first-commit';
      message: string;
    };

/** The branch when the project's page names none. */
const MAIN = 'main';
/** A look at the server and a push of one small commit: more than this is a connection that hangs. */
const NETWORK_MS = 120_000;
/** Who the commit is by when git has no name or email on this computer; as in a new brain. */
const SHELLIE = { name: 'Shellie', email: 'shellie@localhost' };

/** The repository's own name in its address. */
function nameOf(address: string): string {
  const last = address
    .replace(/[\\/]+$/, '')
    .split(/[\\/:]/)
    .pop()!
    .replace(/\.git$/i, '');
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

/** How the person makes the first commit without Shellie. */
function byHand(address: string): string {
  const name = nameOf(address);
  if (parseAzureReposRemote(address))
    return `Make it in the browser: in Azure DevOps open Repos > Files, choose ${name} and initialize it with a README. Then try again.`;
  if (parseGithubRemote(address))
    return `Make it in the browser: open ${name} on GitHub and choose the README link. Then try again.`;
  return 'Push one yourself, then try again.';
}

const MAY_NOT_WRITE =
  /\bdenied\b|GenericContribute|TF401027|write access|read[- ]only|not allowed to push/i;

/** Why the push failed. The repository could be read a moment before. */
function pushFailure(
  e: unknown,
  address: string,
  asFetch: FirstCommitResult,
): FirstCommitResult {
  const stderr = e instanceof GitError ? e.stderr : '';
  const no = (why: string): FirstCommitResult => ({
    ok: false,
    reason: 'no-first-commit',
    message: `${why} ${byHand(address)}`,
  });
  // Before the connection: a refused sign-in says "unable to access" too.
  if (isGitAuthFailure(stderr) || MAY_NOT_WRITE.test(stderr))
    return no(`Your sign-in may not write to ${nameOf(address)}.`);
  if (!asFetch.ok && asFetch.reason === 'unreachable') return asFetch;
  return no('The server did not take the first commit.');
}

/**
 * Makes the first commit of `address` on `branch` (the one the project's page names; empty: `main`), unless something
 * is there by now. Works in a temporary repository beside `folder`, always removed. Never throws; `message` is a plain
 * sentence without secrets.
 */
export async function makeFirstCommit(
  d: FirstCommitDeps,
  o: {
    address: string;
    /** Where the repository will be downloaded to. */
    folder: string;
    /** The project's name, for the README. */
    project: string;
    branch: string;
    signal: AbortSignal;
    /** Tests only: a local path as the remote. */
    allowLocal?: boolean;
  },
): Promise<FirstCommitResult> {
  const branch = o.branch || MAIN;
  if (
    (!o.allowLocal && !fetchableAddress(o.address)) ||
    !inProjectFolder(o.folder)
  )
    return { ok: false, reason: 'failed', message: NOT_FETCHABLE };
  const temp = tempFor(o.folder);
  const failed = (e: unknown): FirstCommitResult =>
    e instanceof GitTimeoutError && !o.signal.aborted
      ? {
          ok: false,
          reason: 'unreachable',
          message:
            'Nothing came from the repository’s server for two minutes. Try again.',
        }
      : (failureOf(e, {
          address: o.address,
          defaultBranch: branch,
          stalled: false,
          cancelled: o.signal.aborted,
        }) as FirstCommitResult);
  const goOn = () => {
    if (o.signal.aborted) throw new GitAbortedError('cancelled');
  };
  try {
    goOn();
    await fs.mkdir(temp, { recursive: true });
    const { env: signIn } = await d.auth({
      cwd: temp,
      remote: 'origin',
      url: o.address,
    });
    const env = { ...NO_PROMPT, ...signIn };
    const local = (args: string[], input?: string) =>
      d.git.run(temp, args, { env, ...(input !== undefined && { input }) });
    const server = (args: string[]) =>
      d.git.run(temp, args, {
        env,
        timeoutMs: NETWORK_MS,
        ownGroup: true,
        signal: o.signal,
      });
    const isEmpty = async () =>
      (await server(['ls-remote', '--', o.address])).trim() === '';
    if (!(await isEmpty())) return { ok: true, branch: null };

    // No template: a person's own hooks are not copied in.
    await local(['init', '-q', '--bare', '--template=']);
    // Before the name is read: git can have another one per remote.
    await local(['remote', 'add', 'origin', o.address]);
    const own = (key: string) =>
      local(['config', '--get', key]).then(
        (v) => v.trim(),
        () => '',
      );
    const by =
      (await own('user.name')) && (await own('user.email')) ? null : SHELLIE;
    // Git's own small steps, not `git commit`: no hook, signature or line-ending setting has a say.
    const title = o.project.replace(/\s+/g, ' ').trim();
    const readme = (
      await local(['hash-object', '-w', '--stdin'], `# ${title}\n`)
    ).trim();
    const tree = (
      await local(['mktree'], `100644 blob ${readme}\tREADME.md\n`)
    ).trim();
    const commit = (
      await d.git.run(temp, ['commit-tree', tree, '-m', 'Add a README'], {
        env: {
          ...env,
          ...(by && {
            GIT_AUTHOR_NAME: by.name,
            GIT_AUTHOR_EMAIL: by.email,
            GIT_COMMITTER_NAME: by.name,
            GIT_COMMITTER_EMAIL: by.email,
          }),
        },
      })
    ).trim();
    goOn();
    try {
      // Without force, git refuses this when the branch is there by now.
      await server([
        'push',
        '--no-verify',
        'origin',
        `${commit}:refs/heads/${branch}`,
      ]);
    } catch (e) {
      goOn();
      if (!(await isEmpty().catch(() => true)))
        return { ok: true, branch: null };
      return pushFailure(e, o.address, failed(e));
    }
    return { ok: true, branch };
  } catch (e) {
    return failed(e);
  } finally {
    await removeTree(temp).catch((e: unknown) =>
      console.error(
        '[projects] first commit cleanup failed',
        withoutSecrets(errorMessage(e)),
      ),
    );
  }
}
