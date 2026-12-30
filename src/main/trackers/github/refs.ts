import { TrackerError } from '../TrackerError';
import type { GitHubClient } from './GitHubClient';

/**
 * Git refs the bots keep in a GitHub repository (claims, marks), each pointing at an annotated tag object: the tag's
 * tagger says who made the ref and when (GitHub sets the date), which a ref alone cannot. Names are full
 * (`refs/shellie/bots/...`). Made for the pull request lock and reused by the ref marks.
 */

/** Where the bots' tags say they come from: no real address. */
export const BOT_TAGGER_EMAIL = 'bot@shellie.invalid';

/** A ref and the object it points at: `type` is `tag` for a tag object, `commit` for a commit. */
export type GitRef = { ref: string; sha: string; type: string };

/** Where GitHub's API keeps a repository. */
export const repoPath = (owner: string, repo: string) =>
  `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

/** `refs/a/b` as a path after `/git/ref/`: without `refs/`, each part encoded, the slashes kept. */
const refPath = (ref: string) =>
  ref
    .replace(/^refs\//, '')
    .split('/')
    .map(encodeURIComponent)
    .join('/');

/**
 * Makes `ref` once, at a new tag object on `commit` whose tagger is `who`. The tag's sha when this call made the
 * ref; null when the ref was there already (GitHub's create is atomic: of two at once, one gets 422).
 */
export async function createTaggedRef(
  client: GitHubClient,
  owner: string,
  repo: string,
  o: { ref: string; commit: string; who: string; message: string },
): Promise<string | null> {
  const path = repoPath(owner, repo);
  const tag = await client.rest<{ sha: string }>('POST', `${path}/git/tags`, {
    tag: o.ref.split('/').at(-1),
    message: o.message,
    object: o.commit,
    type: 'commit',
    tagger: { name: o.who, email: BOT_TAGGER_EMAIL },
  });
  try {
    await client.rest('POST', `${path}/git/refs`, { ref: o.ref, sha: tag.sha });
  } catch (e) {
    if (
      e instanceof TrackerError &&
      e.kind === 'conflict' &&
      /already exists/i.test(e.message)
    )
      return null;
    throw e;
  }
  return tag.sha;
}

/** The refs whose names start with `prefix` (with or without `refs/`), with the object each points at. */
export async function refsStartingWith(
  client: GitHubClient,
  owner: string,
  repo: string,
  prefix: string,
): Promise<GitRef[]> {
  const found = await client.restAll<{
    ref: string;
    object: { sha: string; type: string };
  }>(`${repoPath(owner, repo)}/git/matching-refs/${refPath(prefix)}`);
  return found.map((r) => ({
    ref: r.ref,
    sha: r.object.sha,
    type: r.object.type,
  }));
}

/** Who made a tag object and when; null when GitHub has no such tag. */
export async function taggerOf(
  client: GitHubClient,
  owner: string,
  repo: string,
  sha: string,
): Promise<{ name: string | null; date: string | null } | null> {
  try {
    const t = await client.rest<{
      tagger?: { name?: string; date?: string } | null;
    }>('GET', `${repoPath(owner, repo)}/git/tags/${encodeURIComponent(sha)}`);
    return { name: t.tagger?.name ?? null, date: t.tagger?.date ?? null };
  } catch (e) {
    if (e instanceof TrackerError && e.kind === 'not-found') return null;
    throw e;
  }
}

/**
 * Deletes `ref` while it still points at `sha`, so a ref made again by someone else after this one is left alone.
 * False when it was gone or pointed elsewhere. GitHub's delete is unconditional: the window is one read.
 */
export async function deleteRefAt(
  client: GitHubClient,
  owner: string,
  repo: string,
  ref: string,
  sha: string,
): Promise<boolean> {
  const path = `${repoPath(owner, repo)}/git`;
  let now: string;
  try {
    now = (
      await client.rest<{ object: { sha: string } }>(
        'GET',
        `${path}/ref/${refPath(ref)}`,
      )
    ).object.sha;
  } catch (e) {
    if (e instanceof TrackerError && e.kind === 'not-found') return false;
    throw e;
  }
  if (now !== sha) return false;
  try {
    await client.rest('DELETE', `${path}/refs/${refPath(ref)}`);
  } catch (e) {
    // Deleted meanwhile.
    if (
      e instanceof TrackerError &&
      (e.kind === 'not-found' || e.kind === 'conflict')
    )
      return false;
    throw e;
  }
  return true;
}
