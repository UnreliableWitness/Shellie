import { z } from 'zod';

/** Where a brain keeps what Shellie read from Azure: its own facts, never captured, never in `/sync`'s diff. */
export const AZURE_DIR = 'sources/azure';
/** Microsoft's page on installing Azure CLI (read 2026-12-12). */
export const AZ_INSTALL_URL =
  'https://learn.microsoft.com/en-us/cli/azure/install-azure-cli';
/** Whether a brain-relative path is one of Shellie's Azure files. */
export const isAzureFile = (rel: string): boolean =>
  rel.startsWith(`${AZURE_DIR}/`);
/** An environment's overview: `sources/azure/<environment>/overview.md`. */
export const AZURE_OVERVIEW = 'overview.md';

/** Folder name of an environment under sources/azure/: lowercase, [a-z0-9-], never empty. */
export function environmentSlug(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'environment';
}

/** An Azure subscription id: a GUID. Anything else never reaches a command line. */
const GUID = /^[0-9a-fA-F]{8}-([0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$/;
export const isSubscriptionId = (v: string): boolean => GUID.test(v);
/**
 * A resource group name as Azure allows it: letters, digits, `_ - . ( )`, at most 90, not ending in `.`; and, for the
 * command line, not starting with `-`. On Windows `az` runs through cmd.exe, which would read `& | % ^` as its own.
 */
const GROUP = /^[-\w.()]{1,90}$/;
export const isResourceGroup = (v: string): boolean =>
  GROUP.test(v) && !v.endsWith('.') && !v.startsWith('-');

export const AzureEnvironmentSchema = z.object({
  /** 'dev', 'QA', 'production', free text. */
  name: z.string().min(1),
  subscriptionId: z.string().refine(isSubscriptionId),
  subscriptionName: z.string().default(''),
  resourceGroups: z.array(z.string().refine(isResourceGroup)).min(1),
  /**
   * A person said yes to reading its traffic: the place that yes was for (`readsTraffic` compares it). A Shellie from
   * before 2026-12-29 leaves it out when it saves, which turns it off.
   */
  traffic: z.string().optional(),
});
export type AzureEnvironment = z.infer<typeof AzureEnvironmentSchema>;

export const TWO_IN_ONE_FOLDER =
  'Two environments would share one folder; give them different names.';

export const AzureConfigSchema = z
  .object({ environments: z.array(AzureEnvironmentSchema).default([]) })
  .superRefine((config, ctx) => {
    const seen = new Set<string>();
    config.environments.forEach((env, i) => {
      const slug = environmentSlug(env.name);
      if (seen.has(slug)) {
        ctx.addIssue({
          code: 'custom',
          path: ['environments', i, 'name'],
          // No name in the words: an error's message may reach telemetry.
          message: TWO_IN_ONE_FOLDER,
        });
      }
      seen.add(slug);
    });
  });
export type AzureConfig = z.infer<typeof AzureConfigSchema>;

const AzureProblemSchema = z.enum([
  'missing',
  'signed-out',
  'forbidden',
  'not-found',
  'failed',
]);
export type AzureProblem = z.infer<typeof AzureProblemSchema>;

/** The reason an environment was not refreshed, in plain words. */
export function problemWords(problem: AzureProblem): string {
  switch (problem) {
    case 'missing':
      return 'Azure CLI is not installed on this computer';
    case 'signed-out':
      return 'not signed in to Azure';
    case 'forbidden':
      return 'no access with this sign-in';
    case 'not-found':
      return 'a resource group was not found';
    case 'failed':
      return 'the read failed';
  }
}

export const AzureEnvironmentResultSchema = z.object({
  name: z.string(),
  resources: z.number(),
  changed: z.number(),
  added: z.number(),
  removed: z.number(),
  /** The whole environment could not be listed. */
  notRefreshed: AzureProblemSchema.nullable(),
  /** Resource names whose read failed (previous file kept). */
  failed: z.array(z.string()),
  /** 'ca-orders-api: sign-in' facts this reader may not read. */
  notReadable: z.array(z.string()),
  /** Resource types that only got the generic read. */
  genericOnly: z.array(z.string()),
  /** Its traffic, when it is read: how many logs and services, and why it was not refreshed. */
  traffic: z
    .object({
      logs: z.number(),
      services: z.number(),
      notRefreshed: AzureProblemSchema.nullable(),
    })
    .optional(),
});
export type AzureEnvironmentResult = z.infer<
  typeof AzureEnvironmentResultSchema
>;

export const AzureReadResultSchema = z.object({
  ok: z.boolean(),
  problem: AzureProblemSchema.nullable(),
  at: z.string(),
  environments: z.array(AzureEnvironmentResultSchema),
  committed: z.boolean(),
});
export type AzureReadResult = z.infer<typeof AzureReadResultSchema>;

export type AzureProgress = {
  environment: string;
  done: number;
  total: number;
};

export type AzureStatus = {
  /** `unknown`: not asked, because the brain has no environments and the section did not ask for it. */
  az: 'ok' | 'missing' | 'signed-out' | 'unknown';
  account: string | null;
  config: AzureConfig;
  /** Folder names (environment slugs) under sources/azure/ that hold an overview: environments read before. */
  overviews: string[];
  last: AzureReadResult | null;
  reading: AzureProgress | null;
};
