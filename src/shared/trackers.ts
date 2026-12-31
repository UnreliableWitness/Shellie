import { z } from 'zod';

export const TrackerProviderSchema = z.enum(['azure-devops', 'github']);
export type TrackerProvider = z.infer<typeof TrackerProviderSchema>;

/** The tracker's name as people know it. */
export const trackerName = (c: { provider?: TrackerProvider }): string =>
  c.provider === 'github' ? 'GitHub' : 'Azure DevOps';

/** Where something is, in a sentence: "on GitHub", "in Azure DevOps". */
export const onTracker = (c: { provider?: TrackerProvider }): string =>
  c.provider === 'github' ? 'on GitHub' : 'in Azure DevOps';

/** What the bot screens call a project's tracker and its items. */
export type TrackerWords = {
  tracker: string;
  item: string;
  items: string;
  /** "Work item", "Issue": the item as a label starts it. */
  Item: string;
};
export const AZURE_WORDS: TrackerWords = {
  tracker: 'Azure DevOps',
  item: 'work item',
  items: 'work items',
  Item: 'Work item',
};
export const GITHUB_WORDS: TrackerWords = {
  tracker: 'GitHub',
  item: 'issue',
  items: 'issues',
  Item: 'Issue',
};
/** The words for a project: GitHub's for a GitHub project, Azure DevOps' otherwise. */
export const trackerWords = (o: { provider?: string } | null | undefined) =>
  o?.provider === 'github' ? GITHUB_WORDS : AZURE_WORDS;

/**
 * Whether a connection offers what only Azure DevOps has: the brain's wiki import, and finding brains shared through
 * the project; and whether its ids and join links are Azure DevOps's. False for a GitHub project, which can hold a
 * shared brain all the same.
 */
export const azureOnly = (c: { provider?: TrackerProvider }): boolean =>
  c.provider !== 'github';

/**
 * Whether a project has sprints: Azure DevOps always; GitHub when its board has an iteration field (main's
 * `GitHubTracker.sprints` is null otherwise, and the Sprint page lists the open issues).
 */
export const hasSprints = (c: {
  provider?: TrackerProvider;
  github?: { board: { iterationFieldId: string | null } | null };
}): boolean => c.provider !== 'github' || !!c.github?.board?.iterationFieldId;

type GithubProject = {
  owner: string;
  repository?: string;
  board: { number: number } | null;
};
/** Whether two GitHub connections are one project: the same repository, or without one the same owner and board. */
export function sameGithubProject(a: GithubProject, b: GithubProject): boolean {
  if (a.owner.toLowerCase() !== b.owner.toLowerCase()) return false;
  if (a.repository || b.repository)
    return a.repository?.toLowerCase() === b.repository?.toLowerCase();
  return (a.board?.number ?? null) === (b.board?.number ?? null);
}
