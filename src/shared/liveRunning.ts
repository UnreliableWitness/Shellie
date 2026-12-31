import type { SystemKind } from './running';

/**
 * The first level of the live view (`docs/superpowers/specs/2026-12-30-live-view-from-the-app-design.md`): what runs in
 * an environment as the brain knows it, and what goes on there now. The second is never stored and never leaves the
 * computer.
 */

export const RUNNING = {
  services: 24,
  systems: 24,
  routes: 10,
  /** The minutes that "now" is made of, and how long ago they end: a log gets its data late. */
  minutes: 10,
  late: 5,
} as const;

/** What is usual, or what is so now. */
export type Usual = {
  perDay: number;
  /** Half of the times it takes less; null when that is not known. */
  ms: number | null;
  /** Of 100. */
  fails: number;
  /** It was not seen lately. */
  quiet: boolean;
};
export type Now = {
  /** In the whole window. */
  times: number;
  failed: number;
  ms: number | null;
};

export type RunningService = {
  /** One in an environment; what a call goes to is named by it too. */
  key: string;
  name: string;
  /** What the log calls it, when `name` is one of the project's own words (`liveSteps.ts`). */
  logName?: string;
  /** Its page in the brain, the same in every environment. */
  page: string | null;
  /** All its named routes together; null for one of which no request is known. */
  usual: Usual | null;
  /** It logs to Application Insights. */
  logs: boolean;
  routes: (Usual & { name: string })[];
  /** Named routes after those, which are not drawn: a step can be made of them. */
  moreRoutes: (Usual & { name: string })[];
  /** Routes that are not in `routes`. */
  otherRoutes: number;
  calls: (Usual & { to: string })[];
  /** Whose code it is, as a person said. `repoId`: null for a repository that is not on this computer. */
  code:
    | { is: 'repository'; repoId: string | null }
    | { is: 'not-ours' }
    | { is: 'unknown' };
};
export type RunningSystem = { key: string; name: string; kind: SystemKind };

export type LiveRunning = {
  brainId: string;
  environments: { slug: string; name: string }[];
  /** The one this is of. */
  slug: string;
  name: string;
  /** Its traffic may be asked: a person said yes. */
  asks: boolean;
  services: RunningService[];
  systems: RunningSystem[];
  /** What is not on it, each a sentence. */
  missing: string[];
};

export type LivePulse = {
  slug: string;
  /** Seconds since 1970. */
  from: number;
  to: number;
  /** By the service's key. */
  services: Record<string, Now>;
  /** By `partKey` of the service and the route. */
  routes: Record<string, Now>;
  /** By `partKey` of who calls and what is called. */
  calls: Record<string, Now>;
  /** Why there are no figures, a sentence; null when there are. */
  problem: string | null;
};

export const partKey = (service: string, part: string): string =>
  `${service}\n${part}`;

/** Of 100, how many fail. */
export const failsOf = (n: Now): number =>
  n.times > 0 ? (n.failed / n.times) * 100 : 0;

/** Clearly more fails than usual: one of a few calls is no reason for red. */
export const isWorse = (n: Now, usual: Usual | null): boolean =>
  n.failed >= 3 && failsOf(n) >= Math.max(5, 2 * (usual?.fails ?? 0));
