import path from 'node:path';
import {
  AzureConfigSchema,
  type AzureConfig,
} from '../../../shared/brainAzure';
import { readJson, writeJsonAtomic } from '../../fsRetry';

/** `brain/azure.json` in the brain folder. */
const fileOf = (brainDir: string) => path.join(brainDir, 'brain', 'azure.json');

/** The brain's choice of environments; a missing or unparsable file means none chosen yet. */
export async function readAzureConfig(brainDir: string): Promise<AzureConfig> {
  try {
    const raw = await readJson(fileOf(brainDir));
    const parsed = AzureConfigSchema.safeParse(raw);
    if (parsed.success) return parsed.data;
  } catch {
    // missing or not JSON
  }
  return { environments: [] };
}

export async function writeAzureConfig(
  brainDir: string,
  config: AzureConfig,
): Promise<void> {
  await writeJsonAtomic(fileOf(brainDir), AzureConfigSchema.parse(config));
}

/** Whether any live brain has an Azure environment chosen (the setup list's Azure CLI line). */
export async function anyAzureEnvironments(
  brains: { path: string; archived: boolean }[],
): Promise<boolean> {
  for (const b of brains) {
    if (b.archived) continue;
    if ((await readAzureConfig(b.path)).environments.length > 0) return true;
  }
  return false;
}
