import { errorMessage } from '../../../shared/errors';
import { remoteIdentity, unusualPort } from '../../../shared/remoteIdentity';
import type { GitClient } from '../../services/GitClient';

/** Every address git would push a folder's `origin` to, as its settings are at this moment. */
export type PushUrls = (folder: string) => Promise<string[]>;

/**
 * `PushUrls` on git. Asked in the worktree, where the push runs: a worktree can have settings of its own, and a push
 * can have other addresses than a fetch (`pushurl`, `pushInsteadOf`). Never kept: an agent can change them.
 */
export const gitPushUrls =
  (git: Pick<GitClient, 'run'>): PushUrls =>
  async (folder) => {
    const out = await git.run(
      folder,
      ['remote', 'get-url', '--push', '--all', 'origin'],
      { timeoutMs: 15_000 },
    );
    return out.split(/\r?\n/).filter((line) => line !== '');
  };

/**
 * Why a worktree may not be pushed; null when every address the push would go to is the repository that was asked
 * about (`identity`, a `remoteIdentity`, at `port`): who sees another one is not known. The address is never in the words, since
 * it can hold a password.
 */
export async function pushBlocked(
  pushUrls: PushUrls,
  folder: string,
  asked: { name: string; identity: string | null; port?: string | null },
): Promise<string | null> {
  const unknown = `Shellie cannot tell where git would push ${asked.name}, so nothing of it is pushed.`;
  if (asked.identity === null) return unknown;
  let urls: string[];
  try {
    urls = await pushUrls(folder);
  } catch (e) {
    console.error('[implementer] push address not read:', errorMessage(e));
    return unknown;
  }
  if (urls.length === 0) return unknown;
  // Programs do not agree on which host an address with a backslash names.
  const isAsked = (url: string) =>
    !url.includes('\\') &&
    remoteIdentity(url) === asked.identity &&
    unusualPort(url) === (asked.port ?? null);
  return urls.every(isAsked)
    ? null
    : `Git would push ${asked.name} to another address than its own. Shellie does not know who can see that one, so nothing of it is pushed. Look at the push address of origin in the git settings of ${asked.name}.`;
}
