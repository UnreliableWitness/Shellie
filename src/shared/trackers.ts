import { z } from 'zod';

export const TrackerProviderSchema = z.enum(['azure-devops', 'github']);
export type TrackerProvider = z.infer<typeof TrackerProviderSchema>;

/** The tracker's name as people know it. */
export const trackerName = (c: { provider?: TrackerProvider }): string =>
  c.provider === 'github' ? 'GitHub' : 'Azure DevOps';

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
