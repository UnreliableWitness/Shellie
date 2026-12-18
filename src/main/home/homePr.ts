import type { HomePr } from '../../shared/home';
import type { HomePrRow, PrVote } from '../trackers/Tracker';

/** A vote as Home keeps it: Azure DevOps' numbers (`HomePr.myVote`). */
const VOTE: Record<PrVote, number> = {
  approved: 10,
  'approved-with-suggestions': 5,
  waiting: 0,
  'changes-asked': -5,
  rejected: -10,
};

/** An open pull request as Home shows it to `me`: my vote, and a summary of everyone's. */
export function toHomePr(row: HomePrRow, me: string): HomePr {
  const mine = row.reviewers.find((r) => r.id === me);
  const count = (...votes: PrVote[]) =>
    row.reviewers.filter((r) => votes.includes(r.vote)).length;
  return {
    id: row.id,
    repo: row.repo,
    title: row.title,
    author: row.author.name,
    authorId: row.author.id,
    createdAt: row.createdAt,
    isDraft: row.isDraft,
    conflicts: row.conflicts,
    myVote: mine ? VOTE[mine.vote] : null,
    votes: {
      approved: count('approved', 'approved-with-suggestions'),
      waiting: count('changes-asked'),
      rejected: count('rejected'),
    },
    url: row.url,
  };
}
