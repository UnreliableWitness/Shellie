import { TrackerError, TrackerRateLimited } from '../TrackerError';
import type { GitHubClient } from './GitHubClient';
import type { GitHubScope } from './items';

/** The topic that tells a brain's repository apart from the code beside it. */
export const BRAIN_TOPIC = 'shellie-brain';

/** Why this person cannot have the repository made here; another name would not help. */
export type CannotCreate = 'notAllowed' | 'otherOwner' | 'privateRefused';

export class CannotCreateRepo extends Error {
  constructor(
    readonly reason: CannotCreate,
    message: string,
  ) {
    super(message);
    this.name = 'CannotCreateRepo';
  }
}

export type GitHubOwner = Pick<GitHubScope, 'owner' | 'ownerKind'>;

/**
 * Makes an empty, private repository for a brain under the project's owner. Always private: a brain holds what the
 * team knows, so a refusal is never retried with another visibility.
 */
export async function createBrainRepo(
  client: Pick<GitHubClient, 'rest'>,
  scope: GitHubOwner,
  name: string,
): Promise<{ name: string; remoteUrl: string }> {
  const { owner, ownerKind } = scope;
  let path = `/orgs/${encodeURIComponent(owner)}/repos`;
  if (ownerKind === 'user') {
    const me = await client.rest<{ login: string }>('GET', '/user');
    // GitHub makes a repository only in your own account; `/user/repos` for another's would make it in yours.
    if (me.login.toLowerCase() !== owner.toLowerCase())
      throw new CannotCreateRepo(
        'otherOwner',
        `${owner} is another person's account, so only they can create repos there. Use a repo someone made for you.`,
      );
    path = '/user/repos';
  }

  let made: { private?: boolean; clone_url?: unknown } | null | undefined;
  try {
    // Empty: the brain's own history is pushed into it.
    made = await client.rest('POST', path, {
      name,
      private: true,
      auto_init: false,
    });
  } catch (e) {
    throw whyNotMade(e, owner, name);
  }
  // An empty answer gets this far (`rest` gives undefined): it says nothing about what GitHub did.
  if (typeof made?.clone_url !== 'string') throw outcomeUnknown(owner, name);
  if (made.private !== true)
    throw new Error(
      `GitHub did not make ${owner}/${name} private. Delete it on GitHub before you share again.`,
    );

  try {
    await client.rest(
      'PUT',
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/topics`,
      { names: [BRAIN_TOPIC] },
    );
  } catch {
    // The topic only marks the repository: without it the brain is shared all the same, and failing here would
    // leave a repository whose name is then taken.
  }
  return { name, remoteUrl: made.clone_url };
}

/** What a failed create means for the person sharing; anything not named here passes on as it is. */
function whyNotMade(e: unknown, owner: string, name: string): unknown {
  if (!(e instanceof TrackerError) || e instanceof TrackerRateLimited) return e;
  if (e.kind === 'conflict') {
    if (/name already exists/i.test(e.message))
      return new Error(
        `A repo named ${name} already exists in ${owner}. Choose another name.`,
      );
    if (/private|visibility/i.test(e.message))
      return new CannotCreateRepo(
        'privateRefused',
        `${owner} does not allow you to create a private repo. Ask an owner, or use a repo someone made for you.`,
      );
    return e;
  }
  if (e.kind === 'not-found' || (e.kind === 'http' && e.status === 403))
    return new CannotCreateRepo(
      'notAllowed',
      `Your account can't create repos in ${owner}. Ask an owner, or use a repo someone made for you.`,
    );
  // Not tried again: GitHub may have made it before the answer was lost, broke off, or could not be read.
  if (e.kind === 'unreachable' || (e.kind === 'http' && mayHaveMade(e.status)))
    return outcomeUnknown(owner, name);
  return e;
}

/** For a create that may or may not have happened: only looking on GitHub tells. */
function outcomeUnknown(owner: string, name: string): Error {
  return new Error(
    `GitHub did not answer, and may have made ${owner}/${name}. Look there before you share again.`,
  );
}

/** A status after which the request may have been carried out: GitHub failed on it, or said it succeeded. */
function mayHaveMade(status = 0): boolean {
  return status >= 500 || (status >= 200 && status < 300);
}
