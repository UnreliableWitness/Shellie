import { apimReader } from './apim';
import { containerAppReader } from './containerApp';
import { keyVaultReader } from './keyVault';
import { serviceBusReader } from './serviceBus';
import { siteReader } from './site';
import { sqlReader } from './sql';
import { storageReader } from './storage';
import type { DeepReader } from './types';

export type { DeepRead, DeepReader, SummaryLine } from './types';

const READERS: readonly DeepReader[] = [
  containerAppReader,
  siteReader,
  serviceBusReader,
  sqlReader,
  storageReader,
  keyVaultReader,
  apimReader,
];

/** The deep reader for an ARM type (any casing), or null when the type only gets the generic read. */
export function readerFor(type: string): DeepReader | null {
  const lower = type.toLowerCase();
  return READERS.find((r) => r.type === lower) ?? null;
}
