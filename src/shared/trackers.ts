import { z } from 'zod';

export const TrackerProviderSchema = z.enum(['azure-devops', 'github']);
export type TrackerProvider = z.infer<typeof TrackerProviderSchema>;

/**
 * Whether a connection offers what only Azure DevOps has: the brain's wiki import and sharing a brain through the
 * project (and finding brains shared that way). False for a GitHub project.
 */
export const azureOnly = (c: { provider?: TrackerProvider }): boolean =>
  c.provider !== 'github';
