import { plural } from '../../../../shared/text';
import type { ReviewRow } from '../../../../shared/waysReview';

/** "A", "A" and "B", "A", "B" and "C": the titles of work, as names. */
const named = (works: { title: string }[]): string => {
  const all = works.map((w) => `"${w.title}"`);
  const last = all.pop() ?? '';
  return all.length ? `${all.join(', ')} and ${last}` : last;
};

const OWN = {
  bot: [
    "A bot's own route",
    'Nobody asked for it; its pull request was merged without a change asked. Read each step.',
  ],
  person: [
    "The agent's own route",
    'You did not ask for it; its pull request was merged without a change asked. Read each step.',
  ],
} as const;

const KINDS: Record<ReviewRow['kind'], string> = {
  new: 'A new way',
  change: 'A change to a way you have',
  merge: 'Ways that say the same',
  moments: 'When agents get your ways',
  again: 'A way you have, seen again',
  clash: 'A way you have that goes against a rule',
};

/** What a proposal is, in a few words. */
export const kindOf = (r: ReviewRow): string =>
  r.against.length && r.kind !== 'clash'
    ? r.kind === 'change'
      ? 'A change that goes against a rule'
      : 'A way that goes against a rule'
    : r.own
      ? OWN[r.own][0]
      : r.kind === 'new' && r.reviews.length && !r.tasks.length
        ? r.byReviewer
          ? "From Shellie's own reviews"
          : 'From a review'
        : KINDS[r.kind];

/** Where a proposal comes from; what its number of tasks counts stands behind a `?` after it. Empty when not known. */
export function fromLine(r: ReviewRow): string {
  const { kind, own, tasks, reviews, weekly } = r;
  const said: string[] = [];
  if (kind === 'merge') {
    const ways = `${weekly ? 'these' : 'These'} ${r.drop.length + 1} ways describe one situation.`;
    return weekly ? `The weekly look at the ways found that ${ways}` : ways;
  }
  if (kind === 'moments')
    return `The weekly look at the ways found the moment of the work that ${plural(r.moments.length, 'way is', 'ways are')} for.`;
  if (kind === 'clash')
    return 'The weekly look at the ways put them beside the rules of the repositories.';
  if (own) said.push(OWN[own][1]);
  if (own === 'bot' && r.steps.some((s) => s.outside))
    said.push(
      'It reads from another system: check that agents may do that, and that no real customer or record is in it.',
    );
  if (tasks.length) {
    const where = `in ${plural(tasks.length, 'task')}, ${named(tasks)}.`;
    said.push(
      own
        ? `It was taken ${where}`
        : kind === 'new'
          ? `Shellie saw you work like this ${where}`
          : kind === 'again'
            ? `Shellie saw you work like this again ${where}`
            : `Shellie saw you do this differently ${where}`,
    );
  }
  if (r.byReviewer)
    said.push(
      `Shellie's reviewer sent the Implementer back for the same thing in ${plural(reviews.length, 'work item')}, ${named(reviews)}.`,
    );
  else if (reviews.length)
    said.push(
      `A colleague asked for it in the review of ${named(reviews)}. The words come from what they wrote on the pull request.`,
    );
  if (weekly)
    said.push('The weekly look at the ways proposes other words for it.');
  return said.join(' ');
}

/** What keeping it does, and what leaving it out does. */
export const keepLine = (r: ReviewRow): string => {
  if (r.against.length)
    return `${r.against.length === 1 ? 'A rule of the repository says' : 'Rules of the repositories say'} the opposite. Say which of them is right.`;
  switch (r.kind) {
    case 'new':
      return 'Keep it and agents get it as an idea for similar work. Leave it out and Shellie does not propose it for this situation again.';
    case 'change':
      return 'Keep it and the proposed words replace those the brain has. Leave it out and the way stays as it is.';
    case 'clash':
      return '';
    case 'again':
      return `Keep it and this counts for the way; its words stay as they are. Leave it out and ${
        r.tasks.length + r.reviews.length > 1
          ? 'these times do'
          : 'this time does'
      } not count.`;
    case 'moments':
      return 'Keep it and every task gets them at that moment, whatever its work item is about. Leave it out and they are given as before. You can change the moment of each way later.';
    case 'merge':
      return `Keep it and ${
        r.drop.length === 1
          ? 'the other one is'
          : `the other ${r.drop.length} are`
      } folded into the first. Leave it out and the ways stay apart.`;
  }
};
