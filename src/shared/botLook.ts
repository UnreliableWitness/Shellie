import { z } from 'zod';
import { environmentSlug, type AzureEnvironment } from './brainAzure';

/**
 * The Implementer looks at the log of the running app before it builds: another agent does, which has no command line and
 * one tool of Shellie that reads (`src/main/bots/look/`).
 */

/** How long it may look. */
export const LOOK_MS = 10 * 60_000;
/** Its findings, as lines the builder gets. */
export const FOUND_LIMITS = { lines: 12, line: 400 };

const LookedAskSchema = z.object({
  /** `dev/shop-logs`: the environment and the log. */
  log: z.string(),
  question: z.string(),
  hours: z.number(),
  word: z.string().nullable().default(null),
  at: z.string(),
});
export type LookedAsk = z.infer<typeof LookedAskSchema>;

export const LookedSchema = z.object({
  /** `nothing`: it looked, and saw nothing that helps. `time`, `failed`: the build went on without. */
  came: z.enum(['found', 'nothing', 'time', 'failed']),
  /** What it found, without what the log itself says of people. */
  found: z.string().nullable(),
  /** Why it could not look. */
  why: z.string().nullable(),
  asks: z.array(LookedAskSchema),
  at: z.string(),
});
export type Looked = z.infer<typeof LookedSchema>;

/**
 * What a person said yes to: an environment as it was then. A colleague can change what "dev" is in a shared brain, and a
 * yes to one place is none to another.
 */
export const lookKey = (e: AzureEnvironment): string =>
  [
    environmentSlug(e.name),
    e.subscriptionId.toLowerCase(),
    ...e.resourceGroups.map((g) => g.toLowerCase()).toSorted(),
  ].join('|');

/** By its name, or that of its subscription or a group. Too often is no harm: it only asks once more. */
export const isProduction = (e: AzureEnvironment): boolean =>
  [e.name, e.subscriptionName, ...e.resourceGroups].some((n) =>
    /(?<![a-z])(prod|prd|production|productie|live)(?![a-z])/i.test(n),
  );

/** An environment on the bot's page. */
export type LookEnvironment = {
  key: string;
  name: string;
  isProduction: boolean;
  on: boolean;
};

export const lookEnvironments = (
  all: AzureEnvironment[],
  on: readonly string[],
): LookEnvironment[] =>
  all.map((e) => ({
    key: lookKey(e),
    name: e.name,
    isProduction: isProduction(e),
    on: on.includes(lookKey(e)),
  }));

/** What was asked of a log, for a person. */
export const LOOK_SAID: Record<string, string> = {
  errors: 'Errors',
  'failed-requests': 'Failed requests',
  slow: 'Slow calls',
};
