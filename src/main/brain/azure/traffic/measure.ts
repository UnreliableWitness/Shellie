import { cleanLine } from '../../../bots/look/cleanLine';
import type { Answers } from './ask';
import type {
  Counted,
  Measured,
  MeasuredService,
  ServiceTraffic,
  Target,
} from './model';
import { targetKey } from './model';
import { hostOf, runsCode, systemKind, type KnownResource } from './resources';
import { cleanRoute, foldRoutes, ID } from './routes';

/** How often, and on how many days, before something is named that could be one person's or a scanner's. */
export const NAMED = { times: 20, days: 3 };

const often = (c: Pick<Counted, 'times' | 'days'>) =>
  c.times >= NAMED.times && c.days.size >= NAMED.days;

/** The words an environment goes by in names: a service has one name in all of them. */
const ENVIRONMENT_WORDS: ReadonlySet<string> = new Set(
  'dev develop development tst test testing qa acc accept acceptance uat stg stage staging preprod prod prd production productie live'.split(
    ' ',
  ),
);

/** A logged name without the environment's: `shop-api-prod` is `shop-api`. The name itself when nothing else is in it. */
export function plainName(logged: string, environment: string): string {
  const own = environment.toLowerCase();
  const parts = logged.split(/([-_. ]+)/);
  const at = parts.findIndex(
    (p, i) =>
      i % 2 === 0 &&
      (ENVIRONMENT_WORDS.has(p.toLowerCase()) || p.toLowerCase() === own),
  );
  if (at < 0 || parts.length < 3) return logged;
  // With the sign in front of it, or behind it when it comes first.
  parts.splice(at === 0 ? 0 : at - 1, 2);
  const name = parts.join('');
  return /[a-z]/i.test(name) ? name : logged;
}

function add(a: Counted | undefined, b: Counted): Counted {
  if (!a) return b;
  const lately = a.lately + b.lately;
  // Half of the times of both together cannot be told from the two: the one that is asked more weighs more.
  const ms =
    a.ms === null || b.ms === null
      ? (a.ms ?? b.ms)
      : lately > 0
        ? (a.ms * a.lately + b.ms * b.lately) / lately
        : Math.max(a.ms, b.ms);
  return {
    times: a.times + b.times,
    lately,
    failedLately: a.failedLately + b.failedLately,
    ms,
    days: new Set([...a.days, ...b.days]),
    seen: a.seen > b.seen ? a.seen : b.seen,
  };
}

const counted = (r: {
  times: number;
  lately: number;
  failed: number;
  ms: number | null;
  days: ReadonlySet<number>;
  seen: string;
}): Counted => ({
  times: r.times,
  lately: r.lately,
  failedLately: r.failed,
  ms: r.ms,
  days: r.days,
  seen: r.seen,
});

/** Where a log itself is sent, and what a computer asks itself: nothing the service uses. */
const NOT_A_SYSTEM =
  /(?:^|\.)(?:applicationinsights\.(?:azure|microsoft)\.com|livediagnostics\.monitor\.azure\.com|monitor\.azure\.com|dc\.services\.visualstudio\.com|localhost)$/;

/** An outside address that may be named; null when a part of it is somebody's or of one case. */
function outsideName(host: string): string | null {
  const parts = host.split('.');
  if (parts.length < 2 || cleanLine(host) !== host) return null;
  return cleanRoute(`/${parts.join('/')}`)?.includes(ID) ? null : host;
}

/** More addresses than this under one name are customers or places of theirs: `*.example.com` is what is named. */
const MANY_UNDER = 20;
function underOne(hosts: ReadonlySet<string>): Map<string, string> {
  const under = new Map<string, number>();
  const parent = (h: string) => h.split('.').slice(1).join('.');
  for (const h of hosts) under.set(parent(h), (under.get(parent(h)) ?? 0) + 1);
  return new Map(
    [...hosts].map((h) => [
      h,
      parent(h).includes('.') && (under.get(parent(h)) ?? 0) > MANY_UNDER
        ? `*.${parent(h)}`
        : h,
    ]),
  );
}

/** The one thing in a list, or null when there is none or more than one: a guess is not a fact. */
const only = <T>(list: readonly T[]): T | null =>
  list.length === 1 ? list[0] : null;

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * What the logs of an environment say, put together: each service with its routes and what it calls. `known` is what the
 * brain has of this environment, for the names and addresses learnt before. Pure.
 */
export function measure(o: {
  environment: string;
  answers: readonly Answers[];
  resources: readonly KnownResource[];
  known: readonly ServiceTraffic[];
}): Measured {
  const rows = <K extends 'services' | 'routes' | 'calls' | 'pairs'>(k: K) =>
    o.answers.flatMap((a) => a[k] as Answers[K][number][]);
  const nameOf = (app: string) => cleanLine(app, 80);

  // The services, by the name they log under.
  const services = new Map<string, MeasuredService>();
  const plain = new Map<string, Set<string>>();
  for (const { app } of rows('services')) {
    const p = plainName(nameOf(app), o.environment).toLowerCase();
    plain.set(p, (plain.get(p) ?? new Set()).add(nameOf(app)));
  }
  const all = new Set(rows('services').map((r) => nameOf(r.app).toLowerCase()));
  /**
   * The name of a service in every environment. One once given stays, for a person's answer hangs on it; but two
   * services of one environment never have one name.
   */
  const named = (logged: string): string => {
    const free = (name: string) =>
      same(name, logged) ||
      (!all.has(name.toLowerCase()) &&
        !o.known.some((k) => k.logged !== logged && same(k.service, name)));
    const known = o.known.find((k) => k.logged === logged)?.service;
    if (known && free(known)) return known;
    const short = plainName(logged, o.environment);
    return free(short) && plain.get(short.toLowerCase())?.size === 1
      ? short
      : logged;
  };
  for (const { app, seen } of rows('services')) {
    const logged = nameOf(app);
    if (logged === '') continue;
    const s = services.get(logged);
    if (s) {
      if (seen > s.seen) s.seen = seen;
      continue;
    }
    services.set(logged, {
      service: named(logged),
      logged,
      file: null,
      hosts: [...(o.known.find((k) => k.logged === logged)?.hosts ?? [])],
      seen,
      routes: [],
      otherRoutes: 0,
      calls: [],
    });
  }

  // Which computer names are whose: a resource's own, when it is exactly one resource's.
  const byHost = new Map<string, KnownResource | null>();
  for (const r of o.resources)
    for (const h of r.hosts)
      byHost.set(h, byHost.has(h) && byHost.get(h) !== r ? null : r);
  const byShortName = (host: string) =>
    only(o.resources.filter((r) => runsCode(r.type) && same(r.name, host)));
  const resourceAt = (host: string) =>
    host.includes('.') ? (byHost.get(host) ?? null) : byShortName(host);

  // A logged call and the request that answered it belong together: that address is that service's.
  const isQueue = (host: string, what: string) =>
    systemKind(resourceAt(host), host, what) === 'queue' ||
    /service ?bus|event ?hub|queue|kafka|rabbit/i.test(what);
  const pairs = rows('pairs').flatMap((p) => {
    const from = services.get(nameOf(p.app));
    const to = services.get(nameOf(p.other));
    return from && to && from !== to
      ? [{ from, to, host: p.host, queue: isQueue(p.host, p.what) }]
      : [];
  });
  const answersOn = new Map<string, Set<MeasuredService>>();
  for (const p of pairs)
    if (!p.queue && p.host)
      answersOn.set(p.host, (answersOn.get(p.host) ?? new Set()).add(p.to));
  for (const [host, who] of answersOn) {
    const s = only([...who]);
    if (s && hostOf(host) && !s.hosts.includes(host) && outsideName(host))
      s.hosts.push(host);
  }

  // Where each runs: the resource with its name, else the one whose address it answered on.
  for (const s of services.values()) {
    const code = o.resources.filter((r) => runsCode(r.type));
    s.file =
      only(code.filter((r) => same(r.name, s.logged)))?.file ??
      only([
        ...new Set(
          s.hosts.flatMap((h) => {
            const r = byHost.get(h);
            return r && runsCode(r.type) ? [r.file] : [];
          }),
        ),
      ]) ??
      null;
    s.hosts = s.hosts.filter((h) => !byHost.has(h)).sort();
  }
  const runsIn = (file: string) =>
    only([...services.values()].filter((s) => s.file === file));
  const byLearnt = (host: string) =>
    only([...services.values()].filter((s) => s.hosts.includes(host)));

  const systemOf = (
    host: string,
    what: string,
    database: string,
  ): Target | null => {
    const server = resourceAt(host);
    const r =
      (server && database
        ? only(
            o.resources.filter((x) =>
              same(x.name, `${server.name}/${database}`),
            ),
          )
        : null) ?? server;
    if (!r && !host.includes('.')) return null;
    return {
      is: 'system',
      name: r
        ? plainName(r.name.split('/').at(-1) ?? r.name, o.environment)
        : host,
      kind: systemKind(r, host, what),
      file: r?.file ?? null,
    };
  };

  // The calls.
  const outside = underOne(
    new Set(
      rows('calls')
        .map((c) => c.host)
        .filter((h) => h.includes('.') && !resourceAt(h)),
    ),
  );
  const calls = new Map<
    MeasuredService,
    Map<string, Counted & { to: Target; sure: boolean }>
  >();
  const addCall = (
    from: MeasuredService,
    to: Target,
    c: Counted,
    sure: boolean,
  ) => {
    const mine = calls.get(from) ?? new Map();
    calls.set(from, mine);
    const key = targetKey(to);
    mine.set(key, { ...add(mine.get(key), c), to, sure });
  };
  for (const c of rows('calls')) {
    const from = services.get(nameOf(c.app));
    if (!from || !c.host || NOT_A_SYSTEM.test(c.host)) continue;
    if (/^[\d.]+$|^\[/.test(c.host)) continue;
    const answered = [
      ...new Set(
        pairs
          .filter((p) => p.from === from && p.host === c.host && !p.queue)
          .map((p) => p.to),
      ),
    ];
    const resource = resourceAt(c.host);
    const other =
      answered.length > 0
        ? answered
        : [
            byLearnt(c.host) ??
              (resource && runsCode(resource.type)
                ? runsIn(resource.file)
                : null),
          ].filter((s) => s !== null);
    if (other.length > 0) {
      for (const s of other)
        if (s !== from)
          addCall(from, { is: 'service', name: s.service }, counted(c), true);
      continue;
    }
    const to = systemOf(c.host, c.what, c.database);
    if (!to) continue;
    if (resource) {
      addCall(from, to, counted(c), true);
      continue;
    }
    // An address nobody here owns: only by a name that is nobody's.
    const name = outside.get(c.host) ?? c.host;
    const safe = name.startsWith('*.')
      ? outsideName(name.slice(2)) && name
      : outsideName(name);
    // Counted under a name that is not written.
    addCall(
      from,
      { ...to, name: safe || `${ID} ${c.host}` },
      counted(c),
      false,
    );
  }
  // Who took a message from a queue uses the queue too.
  for (const p of pairs) {
    if (!p.queue) continue;
    const sent = [...(calls.get(p.from)?.values() ?? [])].find(
      (c) =>
        c.to.is === 'system' && c.to.name === systemOf(p.host, '', '')?.name,
    );
    if (
      sent &&
      ![...(calls.get(p.to)?.keys() ?? [])].includes(targetKey(sent.to))
    )
      addCall(p.to, sent.to, { ...sent, ms: null, failedLately: 0 }, sent.sure);
  }
  for (const [s, mine] of calls)
    s.calls = [...mine.values()].map(({ sure, ...c }) => ({
      ...c,
      named:
        sure || (often(c) && c.to.is === 'system' && !c.to.name.startsWith(ID)),
    }));

  // The routes.
  for (const s of services.values()) {
    const cleaned = new Map<string, Counted>();
    for (const r of rows('routes')) {
      if (nameOf(r.app) !== s.logged) continue;
      const name = cleanRoute(r.name);
      // What never answered is mostly a scanner's: counted, and never looked at as values of a place.
      if (name === null || (r.absent > 0 && r.absent >= r.times)) {
        s.otherRoutes++;
        continue;
      }
      cleaned.set(name, add(cleaned.get(name), counted(r)));
    }
    const folded = foldRoutes(
      [...cleaned].map(([name, c]) => ({ name, often: often(c) })),
      o.known.find((k) => k.logged === s.logged)?.routes.map((r) => r.name) ??
        [],
    );
    const routes = new Map<string, Counted>();
    for (const [name, c] of cleaned) {
      const as = folded.get(name) ?? name;
      routes.set(as, add(routes.get(as), c));
    }
    s.routes = [...routes].map(([name, c]) => ({
      ...c,
      name,
      named: often(c),
    }));
  }
  return {
    services: [...services.values()],
    cut: o.answers.some((a) => a.cut),
  };
}
