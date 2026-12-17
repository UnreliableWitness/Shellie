import type { PrPulse } from './pulse';
import type { PullRequestRef } from './types';

/** Where a state sits in an item's life. `review` is work that is done but not accepted (Azure DevOps "Resolved"): it counts as in progress, and is never a target for "move to In Progress". */
export type StateCategory = 'todo' | 'doing' | 'review' | 'done' | 'removed';

/** Everything a tracker knows about an item, as text an agent can read. */
export type ItemDetails = {
  title: string;
  /** Where the item lives: the Azure DevOps project, later a GitHub repository. Null when the tracker did not say. */
  place: string | null;
  /** Shown as "- Label: value", in this order; empty values left out by the provider. */
  headline: { label: string; value: string }[];
  /** Long texts, each under its own heading; plain text. */
  texts: { label: string; text: string }[];
  /** Whatever else the tracker holds, in the provider's order; one line each. */
  other: { name: string; value: string }[];
  url: string | null;
  /** Linked items: the link's name (Parent, Child, Related) and the item's id. */
  links: { name: string; id: string }[];
  /** Oldest first; `html` when the comment is HTML rather than markdown. */
  comments: {
    author: string;
    createdDate: string;
    text: string;
    html: boolean;
  }[];
};

/** One item of a connection: the place it lives in (Azure DevOps project, GitHub repository) and its number. */
export type ItemKey = { place: string; id: number };

/** A repository of a connection: the place it lives in (Azure DevOps project; for GitHub the repository itself) and its name. */
export type RepoRef = { place: string; name: string };
/** A pull request as the tracker reports it; `repositoryId` is the provider's own id for the repository. */
export type PullInfo = {
  id: number;
  url: string;
  repositoryId: string;
  status: PullRequestRef['status'];
  isDraft: boolean;
};
/** What the task list shows of a branch's pull request. */
export type PullPulse = {
  pull: PullInfo | null;
  pulse: Omit<PrPulse, 'workspaceId'>;
};
