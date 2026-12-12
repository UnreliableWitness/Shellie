import { z } from 'zod';

/** Where a brain keeps what Shellie read from Azure: its own facts, never captured, never in `/sync`'s diff. */
export const AZURE_DIR = 'sources/azure';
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

export const AzureEnvironmentSchema = z.object({
  /** 'dev', 'QA', 'production', free text. */
  name: z.string().min(1),
  subscriptionId: z.string().min(1),
  subscriptionName: z.string().default(''),
  resourceGroups: z.array(z.string().min(1)).min(1),
});
export type AzureEnvironment = z.infer<typeof AzureEnvironmentSchema>;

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
          message: `Two environments would share the folder "${slug}".`,
        });
      }
      seen.add(slug);
    });
  });
export type AzureConfig = z.infer<typeof AzureConfigSchema>;

export type AzureProblem =
  | 'missing'
  | 'signed-out'
  | 'forbidden'
  | 'not-found'
  | 'failed';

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

export type AzureEnvironmentResult = {
  name: string;
  resources: number;
  changed: number;
  added: number;
  removed: number;
  /** The whole environment could not be listed. */
  notRefreshed: AzureProblem | null;
  /** Resource names whose read failed (previous file kept). */
  failed: string[];
  /** 'ca-orders-api: sign-in' facts this reader may not read. */
  notReadable: string[];
  /** Resource types that only got the generic read. */
  genericOnly: string[];
};

export type AzureReadResult = {
  ok: boolean;
  problem: AzureProblem | null;
  at: string;
  environments: AzureEnvironmentResult[];
  committed: boolean;
};

export type AzureProgress = {
  environment: string;
  done: number;
  total: number;
};

export type AzureStatus = {
  az: 'ok' | 'missing' | 'signed-out';
  account: string | null;
  config: AzureConfig;
  last: AzureReadResult | null;
  reading: AzureProgress | null;
};
