import type { AzureEnvironment } from './brainAzure';
import { lookKey } from './botLook';

/** What runs in an environment, as Application Insights measured it, for the screens. */

/**
 * Whether a person said yes to reading an environment's traffic. The yes is for that place: with another subscription
 * or resource groups it is none.
 */
export const readsTraffic = (e: AzureEnvironment): boolean =>
  e.traffic !== undefined && e.traffic === lookKey(e);

/** An environment with its yes, or without. */
export const withTraffic = (
  e: AzureEnvironment,
  on: boolean,
): AzureEnvironment => {
  const { traffic: _, ...rest } = e;
  return on ? { ...rest, traffic: lookKey(e) } : rest;
};

/** What kind of thing a service uses. */
export const SYSTEM_KINDS = [
  'database',
  'cache',
  'queue',
  'storage',
  'key vault',
  'search',
  'AI model',
  'app without a log',
  'Azure resource',
  'outside system',
] as const;
export type SystemKind = (typeof SYSTEM_KINDS)[number];

/** The code of a service is in no repository of the project. */
export const NOT_OURS = 'not-ours';

/** A service, and which repository its code comes from. */
export type ServiceAsk = {
  /** Its page in the brain. */
  page: string;
  name: string;
  /** The environments it is known in. */
  environments: string[];
  /** The repository's page Shellie would say, from the names; null when none fits or more than one does. */
  suggestion: string | null;
  /** What a person said: a repository's page or `not-ours`; null while nobody did. */
  answer: string | null;
};
export type ServicesView = {
  services: ServiceAsk[];
  repositories: { page: string; name: string }[];
};

/** The services nobody said anything of yet. */
export const servicesWaiting = (v: ServicesView | null): ServiceAsk[] =>
  v && v.repositories.length > 0
    ? v.services.filter((s) => s.answer === null)
    : [];
