import { cleanLine } from '../../../bots/look/cleanLine';
import type { Answers } from './ask';
import type {
  Counted,
  Measured,
  MeasuredService,
  ServiceTraffic,
  SystemKind,
  Target,
} from './model';
import { targetKey } from './model';
import { runsCode, systemKind, type KnownResource } from './resources';
import { cleanRoute, foldRoutes, ID, isOneCase } from './routes';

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

/** A part of what was counted. */
const partOf = (c: Counted, share: number): Counted => ({
  ...c,
  times: c.times * share,
  lately: c.lately * share,
  failedLately: c.failedLately * share,
});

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

/** Whether an address may be written: no part of it is somebody's or of one case. */
const isAnybodys = (host: string): boolean =>
  cleanLine(host) === host && !host.split('.').some(isOneCase);
/** An outside address that may be named, or null. */
const outsideName = (host: string): string | null =>
  host.includes('.') && isAnybodys(host) ? host : null;

/** More addresses than this under one name are customers or places of theirs: `*.example.com` is what is named. */
const MANY_UNDER = 20;
const parentOf = (h: string) => h.split('.').slice(1).join('.');
/** The names under which addresses go as one: today's, and those from before, however few came this time. */
function parentsOf(
  hosts: ReadonlySet<string>,
  known: readonly ServiceTraffic[],
): Set<string> {
  const under = new Map<string, number>();
  for (const h of hosts)
    under.set(parentOf(h), (under.get(parentOf(h)) ?? 0) + 1);
  return new Set([
    ...[...under]
      .filter(([p, n]) => p.includes('.') && n > MANY_UNDER)
      .map(([p]) => p),
    ...known
      .flatMap((k) => k.calls)
      .flatMap(({ to }) =>
        to.name.startsWith('*.') ? [to.name.slice(2)] : [],
      ),
  ]);
}

/** From this many logged calls with their request on, a service that is not among those who answered does not any more. */
const ENOUGH_PAIRS = 50;
/** With fewer, it is let go when it was not seen to answer for this long while another was. */
const LINK_DAYS = 30;
/** A day is written again only once it is this old: a file does not change every day for it. */
const LINK_AGAIN = 14;
const daysOld = (day: string, at: string) =>
  (Date.parse(at) - Date.parse(day)) / 86_400_000;

/** The one thing in a list, or null when there is none or more than one: a guess is not a fact. */
const only = <T>(list: readonly T[]): T | null =>
  list.length === 1 ? list[0] : null;

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const kindOf = (r: KnownResource) => systemKind(r, '', '');
/**
 * What a resource is called: as short as it can be while no other of its kind here has that name. `had` is what each
 * was called before, by its file.
 */
export function nameOfResource(
  r: KnownResource,
  resources: readonly KnownResource[],
  environment: string,
  had: ReadonlyMap<string, { name: string; kind: SystemKind }>,
): string {
  const before = had.get(r.file);
  if (before && before.kind === kindOf(r)) return before.name;
  const taken = new Set(
    [...had.values()]
      .filter((t) => t.kind === kindOf(r))
      .map((t) => t.name.toLowerCase()),
  );
  const alike = resources.filter((x) => kindOf(x) === kindOf(r));
  const ways: ((x: KnownResource) => string)[] = [
    (x) => plainName(x.name.split('/').at(-1) ?? x.name, environment),
    (x) => plainName(x.name, environment),
    (x) => x.name,
  ];
  const way = ways.find(
    (w) =>
      !taken.has(w(r).toLowerCase()) &&
      alike.filter((x) => same(w(x), w(r))).length === 1,
  );
  return way ? way(r) : r.file.replace(/\.md$/, '');
}

/**
 * What the logs of an environment say, put together: each service with its routes and what it calls. `known` is what the
 * brain has of this environment, for the names and addresses learnt before. Pure.
 */
export function measure(o: {
  environment: string;
  answers: readonly Answers[];
  resources: readonly KnownResource[];
  known: readonly ServiceTraffic[];
  /** When this read is, ISO. */
  at: string;
  /**
   * The answers are of some minutes: only for figures of what the brain has a name for. Its services are there also when
   * they logged nothing, how often says nothing of what may be named, and what was learnt of addresses stays.
   */
  onlyKnown?: boolean;
}): Measured {
  const mayName = (c: Counted) => o.onlyKnown === true || often(c);
  const rows = <K extends 'services' | 'routes' | 'calls' | 'pairs'>(k: K) =>
    o.answers.flatMap((a) => a[k] as Answers[K][number][]);
  const nameOf = (app: string) => cleanLine(app, 80);

  // The services, by the name they log under.
  const logging = o.onlyKnown
    ? o.known.map((k) => ({ app: k.logged, seen: '' }))
    : rows('services');
  const services = new Map<string, MeasuredService>();
  const plain = new Map<string, Set<string>>();
  for (const { app } of logging) {
    const p = plainName(nameOf(app), o.environment).toLowerCase();
    plain.set(p, (plain.get(p) ?? new Set()).add(nameOf(app)));
  }
  const all = new Set(logging.map((r) => nameOf(r.app).toLowerCase()));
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
  for (const { app, seen } of logging) {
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
      answered: [],
      renamed: [],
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
  /** Who answers on an address: how many calls that is, how many were logged of it, and since when it was not seen. */
  type Who = Map<
    MeasuredService,
    { times: number; logged: number; on: string | undefined }
  >;
  const sumOf = (who: Who, k: 'times' | 'logged') =>
    [...who.values()].reduce((n, w) => n + w[k], 0);
  const links = new Map<MeasuredService, Map<string, Who>>();
  const cutShort = o.onlyKnown === true || o.answers.some((a) => a.cut);
  for (const s of services.values()) links.set(s, new Map());
  for (const p of rows('pairs')) {
    const from = services.get(nameOf(p.app));
    const to = services.get(nameOf(p.other));
    if (!from || !to || from === to || !p.host) continue;
    const mine = links.get(from)!;
    const who: Who = mine.get(p.host) ?? new Map();
    const w = who.get(to);
    who.set(to, {
      times: (w?.times ?? 0) + p.times,
      logged: (w?.logged ?? 0) + p.logged,
      on: undefined,
    });
    mine.set(p.host, who);
  }
  // What was learnt before stays, for as long as the address is called: only two days are looked at, and a log keeps a
  // part. Unless so many answers were seen that this one would be among them.
  const called = new Map<string, Set<string>>();
  for (const c of rows('calls'))
    called.set(
      nameOf(c.app),
      (called.get(nameOf(c.app)) ?? new Set()).add(c.host),
    );
  for (const k of o.known) {
    const from = services.get(k.logged);
    if (!from) continue;
    const mine = links.get(from)!;
    for (const { host, by } of k.answered) {
      if (!called.get(k.logged)?.has(host)) continue;
      const who: Who = mine.get(host) ?? new Map();
      const logged = sumOf(who, 'logged');
      for (const { service: name, on } of by) {
        const to = services.get(name);
        if (!to) continue;
        const now = who.get(to);
        if (now) {
          // Seen again: the day it has does, until it is old.
          if (on && daysOld(on, o.at) < LINK_AGAIN) now.on = on;
          continue;
        }
        if (logged >= ENOUGH_PAIRS && !cutShort) continue;
        if (logged > 0 && on && daysOld(on, o.at) > LINK_DAYS) continue;
        who.set(to, { times: 0, logged: 0, on: on ?? o.at.slice(0, 10) });
      }
      if (who.size) mine.set(host, who);
    }
  }
  /** An address that may be written: a resource's own, which is in its file too, or one that is nobody's. */
  const mayKeep = (host: string) =>
    resourceAt(host) !== null || byHost.has(host) || isAnybodys(host);
  for (const [s, mine] of links)
    s.answered = [...mine]
      .filter(([host]) => mayKeep(host))
      .map(([host, who]) => ({
        host,
        by: [...who]
          .map(([w, { on }]) => ({
            service: w.logged,
            ...(who.size > 1 && { on: on ?? o.at.slice(0, 10) }),
          }))
          .sort((a, b) => (a.service < b.service ? -1 : 1)),
      }))
      .sort((a, b) => (a.host < b.host ? -1 : 1));
  const queues = new Set(
    rows('calls').flatMap((c) => (isQueue(c.host, c.what) ? [c.host] : [])),
  );
  /** Who answers on an address, whoever calls it: null when that is not one service. */
  const answerer = (host: string) =>
    queues.has(host)
      ? null
      : only([
          ...new Set(
            [...links.values()].flatMap((m) => [
              ...(m.get(host)?.keys() ?? []),
            ]),
          ),
        ]);

  // Where each runs: the resource with its name, else the one whose address it answers on, else what was known.
  const code = o.resources.filter((r) => runsCode(r.type));
  for (const s of services.values()) {
    const was = o.known.find((k) => k.logged === s.logged)?.file;
    s.file =
      only(code.filter((r) => same(r.name, s.logged)))?.file ??
      only(
        code.filter((r) =>
          r.hosts.some((h) => byHost.get(h) && answerer(h) === s),
        ),
      )?.file ??
      code.find((r) => r.file === was)?.file ??
      null;
  }
  const runsIn = (file: string) =>
    only([...services.values()].filter((s) => s.file === file));

  /** What each was called before, by its file: a page and what points at it hang on that name. */
  const had = new Map(
    o.known
      .flatMap((k) => k.calls)
      .flatMap(({ to }) =>
        to.is === 'system' && to.file ? [[to.file, to] as const] : [],
      ),
  );
  const resourceName = (r: KnownResource) =>
    nameOfResource(r, o.resources, o.environment, had);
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
      name: r ? resourceName(r) : host,
      kind: systemKind(r, host, what),
      file: r?.file ?? null,
    };
  };

  // The calls.
  const folded = parentsOf(
    new Set(
      rows('calls')
        .map((c) => c.host)
        .filter((h) => h.includes('.') && !resourceAt(h)),
    ),
    o.known,
  );
  /** Which system each address of a queue is, by who sends to it. */
  const sentTo = new Map<MeasuredService, Map<string, Target>>();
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
  /**
   * Services behind one address share its calls: as the answers say when enough were seen, else as they did before, else
   * evenly.
   */
  const shares = (from: MeasuredService, who: Who) => {
    const was = new Map(
      o.known
        .find((k) => k.logged === from.logged)
        ?.calls.flatMap((c) =>
          c.to.is === 'service' ? [[c.to.name, c.perDay] as const] : [],
        ),
    );
    const before = [...who.keys()].map((s) => was.get(s.service) ?? 0);
    const weight = (s: MeasuredService): number =>
      sumOf(who, 'logged') < ENOUGH_PAIRS && before.every((n) => n > 0)
        ? was.get(s.service)!
        : [...who.values()].every((w) => w.times > 0)
          ? who.get(s)!.times
          : 1;
    const all = [...who.keys()].reduce((n, s) => n + weight(s), 0);
    return (s: MeasuredService) => weight(s) / all;
  };
  /** What these calls are called while nobody knows a service behind them. */
  const wasSystem = (from: MeasuredService, c: Answers['calls'][number]) => {
    const t = systemOf(c.host, c.what, c.database);
    if (t) from.renamed.push(targetKey(t));
  };
  for (const c of rows('calls')) {
    const from = services.get(nameOf(c.app));
    if (!from || !c.host || NOT_A_SYSTEM.test(c.host)) continue;
    if (/^[\d.]+$|^\[/.test(c.host)) continue;
    const resource = resourceAt(c.host);
    const queue = isQueue(c.host, c.what);
    const who = queue ? undefined : links.get(from)!.get(c.host);
    if (who?.size) {
      wasSystem(from, c);
      const share = shares(from, who);
      for (const [s] of who)
        addCall(
          from,
          { is: 'service', name: s.service },
          partOf(counted(c), share(s)),
          true,
        );
      continue;
    }
    const other =
      (queue ? null : answerer(c.host)) ??
      (resource && runsCode(resource.type) ? runsIn(resource.file) : null);
    if (other) {
      wasSystem(from, c);
      if (other !== from)
        addCall(from, { is: 'service', name: other.service }, counted(c), true);
      continue;
    }
    const to = systemOf(c.host, c.what, c.database);
    if (!to) continue;
    const add = (t: Target, sure: boolean) => {
      addCall(from, t, counted(c), sure);
      if (queue)
        sentTo.set(from, (sentTo.get(from) ?? new Map()).set(c.host, t));
    };
    if (resource) {
      // Before Azure's list had it, it was called by its address.
      from.renamed.push(
        targetKey({
          ...to,
          name: c.host,
          kind: systemKind(null, c.host, c.what),
        } as Target),
      );
      // Nor was a database that its list did not have yet: that was its server.
      const server = c.database ? systemOf(c.host, c.what, '') : null;
      if (server) from.renamed.push(targetKey(server));
      add(to, true);
      continue;
    }
    // An address nobody here owns: only by a name that is nobody's.
    const name = folded.has(parentOf(c.host))
      ? `*.${parentOf(c.host)}`
      : c.host;
    const safe = name.startsWith('*.')
      ? outsideName(name.slice(2)) && name
      : outsideName(name);
    // Counted under a name that is not written.
    add({ ...to, name: safe || `${ID} ${c.host}` }, false);
  }
  // Who takes messages from a queue uses the queue too. Its own calls to it say more, when there are any.
  const own = new Map([...calls].map(([s, m]) => [s, new Set(m.keys())]));
  for (const [from, sent] of sentTo)
    for (const [host, target] of sent) {
      const c = calls.get(from)!.get(targetKey(target))!;
      for (const s of links.get(from)!.get(host)?.keys() ?? [])
        if (!own.get(s)?.has(targetKey(target)))
          addCall(s, target, { ...c, ms: null, failedLately: 0 }, c.sure);
    }
  for (const s of services.values()) {
    const now = calls.get(s);
    s.renamed = [...new Set(s.renamed)].filter((k) => !now?.has(k));
  }
  for (const [s, mine] of calls)
    s.calls = [...mine.values()].map(({ sure, ...c }) => ({
      ...c,
      named:
        sure ||
        (mayName(c) && c.to.is === 'system' && !c.to.name.startsWith(ID)),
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
      [...cleaned].map(([name, c]) => ({ name, often: mayName(c) })),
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
      named: mayName(c),
    }));
  }
  return {
    services: [...services.values()],
    folded: [...folded],
    cut: cutShort,
  };
}
