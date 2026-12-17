import { isTriageComment } from '../../../shared/botComment';
import { keeperPrKey } from '../../../shared/botKeeper';
import type { ItemPullRequest } from '../../../shared/botTracker';

/** A real discussion: this many comments, from this many people. */
export const DISCUSSION_COMMENTS = 4;
export const DISCUSSION_PEOPLE = 2;

/** How much a closed item's comments are a discussion. A comment a bot wrote in someone's name is nobody's word. */
export function discussionOf(comments: { author: string; text: string }[]): {
  comments: number;
  people: number;
} {
  const said = comments.filter((c) => !isTriageComment(c.text));
  return {
    comments: said.length,
    people: new Set(said.map((c) => c.author.trim().toLowerCase())).size,
  };
}

/**
 * Whether a closed item has something the brain could learn from, decided without a model: a merged pull request no
 * run has read yet, or a real discussion. Null when it has neither; the item is then marked checked and left.
 */
export function qualifies(
  prs: ItemPullRequest[],
  discussion: { comments: number; people: number },
  /** The pull requests the keeper's record in the brain already has, by `keeperPrKey`. */
  recorded: ReadonlySet<string>,
  /** The tracker numbers pull requests per repository (GitHub). */
  perRepo = false,
): { prs: ItemPullRequest[]; discussion: boolean } | null {
  const fresh = prs.filter(
    (p) => p.merged && !recorded.has(keeperPrKey(p, perRepo)),
  );
  const talked =
    discussion.comments >= DISCUSSION_COMMENTS &&
    discussion.people >= DISCUSSION_PEOPLE;
  return fresh.length > 0 || talked ? { prs: fresh, discussion: talked } : null;
}
