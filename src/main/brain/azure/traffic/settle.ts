import type {
  Call,
  Counted,
  Measured,
  Part,
  Route,
  ServiceTraffic,
} from './model';
import { targetKey } from './model';
import { DAYS, RECENT_DAYS } from './ask';
import { cleanRoute, foldRoutes } from './routes';

/** After how many days without being seen something goes from the brain. Git keeps what it was. */
export const GONE_DAYS = { route: 90, call: 365, service: 365 };

const DAY_MS = 86_400_000;
const dayOf = (iso: string | number) =>
  new Date(iso).toISOString().slice(0, 10);

/** One digit that says something: 63 is 60, 0.14 is 0.1. */
export function oneDigit(n: number): number {
  return n > 0 && Number.isFinite(n) ? Number(n.toPrecision(1)) : 0;
}

/** A figure as the brain keeps it: the old one until the new one differs by half of it or more. */
export function keepFigure(old: number | undefined, now: number): number {
  if (old === undefined || old === 0) return oneDigit(now);
  return Math.abs(now - old) * 2 >= old ? oneDigit(now) : old;
}
/** Of what fails, less than 1 in 100 is none. */
const keepFails = (old: number | undefined, now: number) => {
  const n = keepFigure(old, now);
  return n < 1 ? 0 : n;
};

/**
 * A route, call or service as it is now: with its figures while it is seen, and with the day it was last seen once it
 * is not. `since`: the day for what is not in the answer; none when that says nothing.
 */
function settlePart(
  old: Part | undefined,
  c: Counted | undefined,
  since: string | undefined,
): Part | null {
  if (c && c.lately > 0)
    return {
      perDay: keepFigure(old?.perDay, c.lately / RECENT_DAYS),
      ms:
        c.ms === null
          ? (old?.ms ?? null)
          : keepFigure(old?.ms ?? undefined, c.ms),
      fails: keepFails(old?.fails, (c.failedLately / c.lately) * 100),
    };
  if (!c && !old) return null;
  const quiet = quietSince(old?.quiet, c?.seen, since);
  return {
    perDay: old?.perDay ?? oneDigit((c?.times ?? 0) / DAYS),
    ms: old?.ms ?? null,
    fails: old?.fails ?? 0,
    ...(quiet && { quiet }),
  };
}

/** The day something was last seen: as logged, as known, or else `since`. */
function quietSince(
  known: string | undefined,
  seen: string | undefined,
  since: string | undefined,
): string | undefined {
  return seen ? dayOf(seen) : (known ?? since);
}
const isGone = (quiet: string | undefined, at: string, days: number) =>
  quiet !== undefined && Date.parse(at) - Date.parse(quiet) > days * DAY_MS;

const byUse = (a: Part, b: Part) => b.perDay - a.perDay;
const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function settleRoutes(
  old: readonly Route[],
  s: Measured['services'][number] | undefined,
  at: string,
  since: string | undefined,
): Route[] {
  // Known names go through today's rules again: a place that turned out to hold values, or a rule that became stricter.
  const names = [...(s?.routes.map((r) => r.name) ?? [])];
  const again = foldRoutes(
    old.map((r) => ({ name: r.name, often: true })),
    names,
  );
  const known = new Map(
    old
      .filter(
        (r) => again.get(r.name) === r.name && cleanRoute(r.name) === r.name,
      )
      .map((r) => [r.name, r]),
  );
  const seen = new Map(
    (s?.routes ?? [])
      .filter((r) => r.named || known.has(r.name))
      .map((r) => [r.name, r]),
  );
  return [...new Set([...known.keys(), ...seen.keys()])]
    .flatMap((name): Route[] => {
      const p = settlePart(known.get(name), seen.get(name), since);
      return p && !isGone(p.quiet, at, GONE_DAYS.route) ? [{ name, ...p }] : [];
    })
    .sort((a, b) => byUse(a, b) || byName(a.name, b.name));
}

function settleCalls(
  old: readonly Call[],
  s: Measured['services'][number] | undefined,
  at: string,
  since: string | undefined,
  folded: ReadonlySet<string>,
): Call[] {
  const renamed = new Set(s?.renamed);
  // Addresses that go as one now: what was named of them goes, also when it was named first.
  const known = new Map(
    old
      .filter(
        ({ to }) =>
          !renamed.has(targetKey(to)) &&
          (to.is === 'service' ||
            to.file !== null ||
            to.name.startsWith('*.') ||
            !folded.has(to.name.split('.').slice(1).join('.'))),
      )
      .map((c) => [targetKey(c.to), c]),
  );
  const seen = new Map(
    (s?.calls ?? [])
      .filter((c) => c.named || known.has(targetKey(c.to)))
      .map((c) => [targetKey(c.to), c]),
  );
  return [...new Set([...known.keys(), ...seen.keys()])]
    .flatMap((key): Call[] => {
      const p = settlePart(known.get(key), seen.get(key), since);
      const to = seen.get(key)?.to ?? known.get(key)!.to;
      return p && !isGone(p.quiet, at, GONE_DAYS.call) ? [{ to, ...p }] : [];
    })
    .sort((a, b) => byUse(a, b) || byName(targetKey(a.to), targetKey(b.to)));
}

/**
 * What the brain keeps of an environment after a read: what was known, brought up to date with what was measured.
 * `files` are the resource files the environment has now, `before` the day of the read before this one. Pure: the same again gives the same.
 */
export function settle(o: {
  known: readonly ServiceTraffic[];
  measured: Measured;
  files: ReadonlySet<string>;
  at: string;
  before?: string | null;
}): ServiceTraffic[] {
  const { at, measured } = o;
  const known = new Map(o.known.map((k) => [k.logged, k]));
  const seen = new Map(measured.services.map((s) => [s.logged, s]));
  // What was seen at the read before and is in no answer now went quiet after it; an older day would not be true.
  const first = dayOf(Date.parse(at) - DAYS * DAY_MS);
  const since = measured.cut
    ? undefined
    : o.before && o.before > first
      ? o.before
      : first;
  const folded = new Set(measured.folded);
  const recently = dayOf(Date.parse(at) - RECENT_DAYS * DAY_MS);
  return [...new Set([...known.keys(), ...seen.keys()])]
    .flatMap((logged): ServiceTraffic[] => {
      const k = known.get(logged);
      const s = seen.get(logged);
      const last = quietSince(k?.quiet, s?.seen, since);
      const quiet = s && dayOf(s.seen) >= recently ? undefined : last;
      const kept = k?.file && o.files.has(k.file) ? k.file : null;
      if (isGone(quiet, at, GONE_DAYS.service)) return [];
      // It is quiet, and what it ran in is not in Azure any more.
      if (quiet && k?.file && !kept && !s?.file) return [];
      const routes = settleRoutes(k?.routes ?? [], s, at, since);
      const calls = settleCalls(k?.calls ?? [], s, at, since, folded);
      const named = new Set(routes.map((r) => r.name));
      const called = new Set(calls.map((c) => targetKey(c.to)));
      return [
        {
          service: s?.service ?? k!.service,
          logged,
          file: s?.file ?? kept,
          answered: s?.answered ?? k?.answered ?? [],
          ...(quiet && { quiet }),
          routes,
          otherRoutes: s
            ? keepFigure(
                k?.otherRoutes,
                s.otherRoutes +
                  s.routes.filter((r) => !named.has(r.name)).length,
              )
            : (k?.otherRoutes ?? 0),
          calls,
          otherSystems: s
            ? keepFigure(
                k?.otherSystems,
                s.calls.filter((c) => !called.has(targetKey(c.to))).length,
              )
            : (k?.otherSystems ?? 0),
        },
      ];
    })
    .sort((a, b) => byName(a.logged, b.logged));
}
