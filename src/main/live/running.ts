import { decode } from '../../shared/azureReposRemote';
import { isProduction, lookKey } from '../../shared/botLook';
import {
  environmentSlug,
  type AzureConfig,
  type AzureEnvironment,
} from '../../shared/brainAzure';
import {
  partKey,
  RUNNING,
  type LivePulse,
  type LiveRunning,
  type Now,
  type RunningService,
  type RunningSystem,
  type Usual,
} from '../../shared/liveRunning';
import { NOT_OURS, readsTraffic } from '../../shared/running';
import { plural } from '../../shared/text';
import { logsOf } from '../bots/look/azureLook';
import { AzError, type AzRun } from '../brain/azure/az';
import {
  askNow,
  LogFailed,
  openLog,
  type LogReader,
} from '../brain/azure/traffic/ask';
import { runningIn, type RunningHere } from '../brain/azure/traffic/disk';
import { TRAFFIC_DIR } from '../brain/azure/traffic/files';
import { measure } from '../brain/azure/traffic/measure';
import {
  targetKey,
  type Counted,
  type Part,
} from '../brain/azure/traffic/model';
import {
  targetIn,
  type RunningEnvironment,
} from '../brain/azure/traffic/pages';

/** What runs, for the live view: its shape from the brain, and what goes on now from Application Insights. */

export type RunningDeps = {
  /** The project's brain; null when it has none. */
  brain: (connectionId: string) => { id: string; path: string } | null;
  config: (brainDir: string) => Promise<AzureConfig>;
  /** The project's repositories here, by what the tracker calls them, lower case. */
  repositories: (connectionId: string) => Promise<ReadonlyMap<string, string>>;
  /** The services a design of the brain names, by their pages. */
  wanted?: (brain: {
    id: string;
    path: string;
  }) => Promise<ReadonlySet<string>>;
  run: AzRun;
  fetcher: typeof fetch;
  now: () => number;
  /** What runs in a brain, read once for the live view and its design; its own when not given. */
  here?: RunningReader;
};

/** A pass for a log is good for an hour. It stays in memory, and is asked again well before that. */
const PASS_MS = 30 * 60_000;
/** The figures go with what the view read just before: the brain is not read twice for one look at it. */
const READ_MS = 90_000;
/** After an answer that was no answer it is left alone for a while. */
const REST_MS = 5 * 60_000;

const serviceKey = (name: string) => targetKey({ is: 'service', name });
const usualOf = (p: Part): Usual => ({
  perDay: p.perDay,
  ms: p.ms,
  fails: p.fails,
  quiet: p.quiet !== undefined,
});

/** How long it takes over several, the one that is asked more weighing more; null when none was timed. */
function msOf(
  parts: readonly { n: number; ms: number | null }[],
): number | null {
  const timed = parts.filter((p) => p.ms !== null && p.n > 0);
  const all = timed.reduce((n, p) => n + p.n, 0);
  return all > 0 ? timed.reduce((n, p) => n + p.n * p.ms!, 0) / all : null;
}

/** Parts as one. */
function together(parts: readonly Usual[]): Usual | null {
  if (parts.length === 0) return null;
  const perDay = parts.reduce((n, p) => n + p.perDay, 0);
  return {
    perDay,
    ms:
      msOf(parts.map((p) => ({ n: p.perDay, ms: p.ms }))) ??
      parts.find((p) => p.ms !== null)?.ms ??
      null,
    fails:
      perDay > 0
        ? parts.reduce((n, p) => n + p.perDay * p.fails, 0) / perDay
        : 0,
    quiet: parts.every((p) => p.quiet),
  };
}

const hasServices = (e: RunningEnvironment) =>
  e.services.size > 0 || e.apps.size > 0;

/** The environment that was asked for, else the one people use, else the first. */
function chosen(
  all: readonly RunningEnvironment[],
  config: AzureConfig,
  slug: string | null,
): RunningEnvironment {
  const live = config.environments
    .filter(isProduction)
    .map((e) => environmentSlug(e.name));
  return (
    all.find((e) => e.slug === slug) ??
    all.find((e) => live.includes(e.slug)) ??
    all[0]!
  );
}

function shapeOf(
  brainId: string,
  here: RunningHere,
  all: readonly RunningEnvironment[],
  env: RunningEnvironment,
  asks: boolean,
  repositories: ReadonlyMap<string, string>,
  /** The pages of the services a design names: they are there, however little they are used. */
  wanted: ReadonlySet<string>,
): LiveRunning {
  const codeOf = (file: string): RunningService['code'] => {
    const answer = here.codeOf(env.slug, file);
    if (answer === null) return { is: 'unknown' };
    if (answer === NOT_OURS) return { is: 'not-ours' };
    const name = here.repositoryOf(answer);
    return name === null
      ? { is: 'unknown' }
      : {
          is: 'repository',
          repoId: repositories.get(decode(name).toLowerCase()) ?? null,
        };
  };
  const systems = new Map<string, RunningSystem>();
  const use = new Map<string, number>();
  const services: RunningService[] = [...env.services].map(([file, s]) => {
    const routes = s.routes
      .map((r) => ({ name: r.name, ...usualOf(r) }))
      .toSorted((a, b) => b.perDay - a.perDay);
    return {
      key: serviceKey(s.service),
      name: s.service,
      page: here.pageOf(env.slug, `${TRAFFIC_DIR}/${file}`),
      usual: together(routes),
      logs: true,
      routes: routes.slice(0, RUNNING.routes),
      moreRoutes: routes.slice(RUNNING.routes),
      otherRoutes: s.otherRoutes + Math.max(0, routes.length - RUNNING.routes),
      calls: s.calls.map((c) => {
        const to = targetKey(c.to);
        use.set(to, (use.get(to) ?? 0) + 1 + c.perDay);
        if (c.to.is === 'system')
          systems.set(to, { key: to, name: c.to.name, kind: c.to.kind });
        return { to, ...usualOf(c) };
      }),
      code: codeOf(`${TRAFFIC_DIR}/${file}`),
    };
  });
  for (const [file, a] of env.apps)
    if (!services.some((s) => s.key === serviceKey(a.name)))
      services.push({
        key: serviceKey(a.name),
        name: a.name,
        page: here.pageOf(env.slug, file),
        usual: null,
        logs: false,
        routes: [],
        moreRoutes: [],
        otherRoutes: 0,
        calls: [],
        code: codeOf(file),
      });
  for (const s of env.systems.values()) {
    const key = targetKey({ is: 'system', ...s, file: null });
    if (!systems.has(key))
      systems.set(key, { key, name: s.name, kind: s.kind });
  }
  const useOf = (s: RunningService) =>
    (s.usual?.perDay ?? 0) +
    s.calls.reduce((n, c) => n + c.perDay, 0) +
    (use.get(s.key) ?? 0) +
    (s.logs ? 1 : 0);
  const isWanted = (s: RunningService) => s.page !== null && wanted.has(s.page);
  const shown = services
    .toSorted((a, b) => useOf(b) - useOf(a))
    .filter((s, i) => i < RUNNING.services || isWanted(s));
  const used = [...systems.values()]
    .toSorted((a, b) => (use.get(b.key) ?? 0) - (use.get(a.key) ?? 0))
    .slice(0, RUNNING.systems);
  const keys = new Set([...shown, ...used].map((x) => x.key));
  const missing: string[] = [];
  if (shown.length < services.length)
    missing.push(
      `It shows ${shown.length} of ${services.length} services: those that are used most${wanted.size > 0 ? ', and those of a step' : ''}.`,
    );
  if (used.length < systems.size)
    missing.push(
      `It shows the ${used.length} systems that are used most, of ${systems.size}.`,
    );
  const unnamed = [...env.services.values()].reduce(
    (n, s) => n + s.otherSystems,
    0,
  );
  if (unnamed > 0)
    missing.push(
      `About ${plural(unnamed, 'outside system')} ${unnamed === 1 ? 'is' : 'are'} not named: too little used, or an address that can be somebody’s.`,
    );
  if (!env.read)
    missing.push(
      `Azure is not read for ${env.name} any more: this is how it was.`,
    );
  return {
    brainId,
    environments: all.map(({ slug, name }) => ({ slug, name })),
    slug: env.slug,
    name: env.name,
    asks,
    services: shown.map((s) => ({
      ...s,
      calls: s.calls.filter((c) => keys.has(c.to) && c.to !== s.key),
    })),
    systems: used,
    missing,
  };
}

const NOTHING: Now = { times: 0, failed: 0, ms: null };
const nowOf = (c: Pick<Counted, 'lately' | 'failedLately' | 'ms'>): Now => ({
  times: c.lately,
  failed: c.failedLately,
  ms: c.ms,
});

export type RunningReader = {
  read: (brainDir: string, config: AzureConfig) => Promise<RunningHere>;
  /** The brain changed: it is read again. */
  clear: () => void;
};

/** What runs in each brain, kept for a short while; asked twice at once it is one read. */
export function createRunningHere(
  now: () => number,
  readIn: typeof runningIn = runningIn,
): RunningReader {
  const kept = new Map<string, { at: number; here: Promise<RunningHere> }>();
  return {
    read: (brainDir, config) => {
      const k = kept.get(brainDir);
      if (k && now() - k.at < READ_MS) return k.here;
      const entry = { at: now(), here: readIn(brainDir, config) };
      kept.set(brainDir, entry);
      // A read that failed is not kept: the next look reads again.
      entry.here.catch(() => {
        if (kept.get(brainDir) === entry) kept.delete(brainDir);
      });
      return entry.here;
    },
    clear: () => kept.clear(),
  };
}

export function createRunning(d: RunningDeps) {
  const logs = new Map<string, { until: number; readers: LogReader[] }>();
  const resting = new Map<string, { until: number; problem: string }>();
  const asking = new Map<string, Promise<LivePulse | null>>();
  const reader = d.here ?? createRunningHere(d.now);

  const open = async (env: AzureEnvironment): Promise<LogReader[]> => {
    const key = lookKey(env);
    const kept = logs.get(key);
    if (kept && kept.until > d.now()) return kept.readers;
    logs.delete(key);
    // As Azure lists them now: what a file of the brain says is another's word.
    const readers = await Promise.all(
      (await logsOf(d.run, env)).map((l) =>
        openLog(d, env.subscriptionId, l.id),
      ),
    );
    const opened = { until: d.now() + PASS_MS, readers };
    logs.set(key, opened);
    // Also when nobody asks any more: a pass is not kept longer than it is used.
    setTimeout(() => {
      if (logs.get(key) === opened) logs.delete(key);
    }, PASS_MS).unref();
    return readers;
  };

  const ask = async (
    here: RunningHere,
    env: RunningEnvironment,
    place: AzureEnvironment,
  ): Promise<LivePulse> => {
    const to = Math.floor(d.now() / 60_000) * 60 - RUNNING.late * 60;
    const out: LivePulse = {
      slug: env.slug,
      from: to - RUNNING.minutes * 60,
      to,
      services: {},
      routes: {},
      calls: {},
      problem: null,
    };
    const rest = resting.get(lookKey(place));
    if (rest && rest.until > d.now()) return { ...out, problem: rest.problem };
    try {
      const readers = await open(place);
      if (readers.length === 0)
        throw new LogFailed(
          'not-found',
          'This environment has no Application Insights.',
        );
      const answers = await Promise.all(
        readers.map((r) =>
          askNow(r, new Date(out.from * 1000), new Date(to * 1000)),
        ),
      );
      const known = [...env.services.values()];
      const measured = measure({
        environment: env.name,
        answers,
        onlyKnown: true,
        resources: await here.resourcesOf(env.slug),
        known,
        at: new Date(to * 1000).toISOString(),
      });
      for (const s of known) {
        const key = serviceKey(s.service);
        const m = measured.services.find((x) => x.logged === s.logged);
        // Only what the brain has a name for, as its usual figures are.
        const routes = s.routes.map((r) => {
          const n = m?.routes.find((x) => x.name === r.name);
          const now = n ? nowOf(n) : NOTHING;
          out.routes[partKey(key, r.name)] = now;
          return now;
        });
        if (routes.length > 0)
          out.services[key] = {
            times: routes.reduce((n, r) => n + r.times, 0),
            failed: routes.reduce((n, r) => n + r.failed, 0),
            ms: msOf(routes.map((r) => ({ n: r.times, ms: r.ms }))),
          };
        const calls = new Map(
          m?.calls.map((c) => [targetKey(targetIn(env.apps, c.to)), nowOf(c)]),
        );
        for (const c of s.calls) {
          const to = targetKey(c.to);
          out.calls[partKey(key, to)] = calls.get(to) ?? NOTHING;
        }
      }
      return out;
    } catch (e) {
      logs.delete(lookKey(place));
      // Its own words only: those of another error may hold what a log answered.
      const problem =
        e instanceof LogFailed
          ? e.message
          : new LogFailed(e instanceof AzError ? e.problem : 'failed').message;
      resting.set(lookKey(place), { until: d.now() + REST_MS, problem });
      return { ...out, services: {}, routes: {}, calls: {}, problem };
    }
  };

  /** The brain's folder, and the environments that have something running. */
  const read = async (connectionId: string, slug: string | null) => {
    const brain = d.brain(connectionId);
    if (!brain) return null;
    // What a person said yes to is in the settings, and those are read each time.
    const config = await d.config(brain.path);
    const here = await reader.read(brain.path, config);
    const all = here.environments.filter(hasServices);
    if (all.length === 0) return null;
    const env = chosen(all, config, slug);
    const place = config.environments.find(
      (e) => environmentSlug(e.name) === env.slug,
    );
    return {
      brain,
      here,
      all,
      env,
      place: place && readsTraffic(place) ? place : null,
    };
  };

  return {
    /** Null when the brain knows nothing that runs. */
    running: async (
      connectionId: string,
      slug: string | null,
    ): Promise<LiveRunning | null> => {
      const r = await read(connectionId, slug);
      return (
        r &&
        shapeOf(
          r.brain.id,
          r.here,
          r.all,
          r.env,
          r.place !== null,
          await d.repositories(connectionId),
          (await d.wanted?.(r.brain)) ?? new Set(),
        )
      );
    },

    /** Null for an environment nobody said yes to: nothing is asked then. */
    pulse: (connectionId: string, slug: string): Promise<LivePulse | null> => {
      // Asked twice at once it is one question, from the reading of the brain on.
      const key = `${connectionId}/${slug}`;
      const going = asking.get(key);
      if (going) return going;
      const answer = (async () => {
        const r = await read(connectionId, slug);
        return r?.place && r.env.slug === slug
          ? ask(r.here, r.env, r.place)
          : null;
      })().finally(() => asking.delete(key));
      asking.set(key, answer);
      return answer;
    },
  };
}
export type Running = ReturnType<typeof createRunning>;
