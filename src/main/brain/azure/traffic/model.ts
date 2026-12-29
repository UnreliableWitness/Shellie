import { z } from 'zod';

/**
 * What the brain keeps of a service that runs in an environment: the data in its file under
 * `sources/azure/<environment>/traffic/`, which a next read compares with and the live view draws from.
 */

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** What is usual, rounded; `quiet` is the day it was last seen, there only while it is not seen any more. */
const PartSchema = z.object({
  /** How often in a day. */
  perDay: z.number().nonnegative(),
  /** How long it takes, half of the times, in milliseconds. */
  ms: z.number().nonnegative().nullable(),
  /** How many of 100 fail. */
  fails: z.number().min(0).max(100),
  quiet: Day.optional(),
});
export type Part = z.infer<typeof PartSchema>;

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

const TargetSchema = z.discriminatedUnion('is', [
  z.object({ is: z.literal('service'), name: z.string().min(1) }),
  z.object({
    is: z.literal('system'),
    name: z.string().min(1),
    kind: z.enum(SYSTEM_KINDS),
    /** The file of its resource in the environment's folder; null for one that is not in Azure's list. */
    file: z.string().nullable(),
  }),
]);
export type Target = z.infer<typeof TargetSchema>;
/** One key per target: a service, a database and a cache may have one name. */
export const targetKey = (t: Target): string =>
  `${t.is}${t.is === 'system' ? ` ${t.kind}` : ''} ${t.name.toLowerCase()}`;

const RouteSchema = PartSchema.extend({ name: z.string().min(1) });
export type Route = z.infer<typeof RouteSchema>;
const CallSchema = PartSchema.extend({ to: TargetSchema });
export type Call = z.infer<typeof CallSchema>;

export const ServiceTrafficSchema = z.object({
  /** The service in every environment: its logged name without the environment's. */
  service: z.string().min(1),
  /** The name it logs under here. */
  logged: z.string().min(1),
  /** The file of the resource it runs in, in the environment's folder; null when that is not known. */
  file: z.string().nullable(),
  /**
   * Who answered on the addresses it calls, by the name they log under, as a call and its request once showed. Not every
   * read sees that again, and without it a service would read as an outside system on such a day.
   */
  answered: z
    .array(
      z.object({
        host: z.string(),
        by: z
          .array(
            z.object({
              service: z.string(),
              /** When it was last seen to answer, about: only there while more than one does. */
              on: Day.optional(),
            }),
          )
          .min(1),
      }),
    )
    .default([]),
  quiet: Day.optional(),
  routes: z.array(RouteSchema),
  /** How many routes were asked that are not named, about. */
  otherRoutes: z.number().nonnegative(),
  calls: z.array(CallSchema),
  /** How many outside systems were called that are not named, about. */
  otherSystems: z.number().nonnegative(),
});
export type ServiceTraffic = z.infer<typeof ServiceTrafficSchema>;

/** What was counted of a route or a call before anything is rounded. */
export type Counted = {
  /** In the days that were read. */
  times: number;
  /** In the last 7 days, the ones the figures are of. */
  lately: number;
  failedLately: number;
  ms: number | null;
  /** On which days it was seen, as days ago. */
  days: ReadonlySet<number>;
  /** ISO time. */
  seen: string;
};

/** A service as one read measured it: names are clean, figures are not rounded. */
export type MeasuredService = {
  service: string;
  logged: string;
  file: string | null;
  answered: ServiceTraffic['answered'];
  /** Keys of systems that are called something else now, or turned out to be a service: the same calls, not quiet ones. */
  renamed: string[];
  seen: string;
  /** Routes that are only counted: they never answered, or nothing safe can be made of their name. */
  otherRoutes: number;
  /** `named`: asked often enough to be named the first time. */
  routes: (Counted & { name: string; named: boolean })[];
  calls: (Counted & { to: Target; named: boolean })[];
};
export type Measured = {
  services: MeasuredService[];
  /** Names under which many outside addresses go as one, `*.example.com`: also what was named before goes under them. */
  folded: string[];
  /** An answer was cut: what is not in it may still be there. */
  cut: boolean;
};
