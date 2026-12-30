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
  type Target,
} from '../brain/azure/traffic/model';
import type { RunningEnvironment } from '../brain/azure/traffic/pages';

/** What runs, for the live view: its shape from the brain, and what goes on now from Application Insights. */

export type RunningDeps = {
  /** The project's brain; null when it has none. */
  brain: (connectionId: string) => { id: string; path: string } | null;
  config: (brainDir: string) => Promise<AzureConfig>;
  /** The project's repositories here, by what the tracker calls them, lower case. */
  repositories: (connectionId: string) => Promise<ReadonlyMap<string, string>>;
  run: AzRun;
  fetcher: typeof fetch;
  now: () => number;
};

/** A pass for a log is good for an hour. It stays in memory, and is asked again well before that. */
const PASS_MS = 30 * 60_000;
/** After an answer that was no answer it is left alone for a while. */
const REST_MS = 5 * 60_000;

const serviceKey = (name: string) => targetKey({ is: 'service', name });
const usualOf = (p: Part): Usual => ({
  perDay: p.perDay,
  ms: p.ms,
  fails: p.fails,
  quiet: p.quiet !== undefined,
});

/** Parts as one: a part that is asked more weighs more. */
function together(parts: readonly Usual[]): Usual | null {
  if (parts.length === 0) return null;
  const sum = (of: (p: Usual) => number) =>
    parts.reduce((n, p) => n + p.perDay * of(p), 0);
  const all = sum(() => 1);
  const timed = parts.filter((p) => p.ms !== null);
  const weight = timed.reduce((n, p) => n + p.perDay, 0);
  return {
    perDay: all,
    ms: weight
      ? timed.reduce((n, p) => n + p.perDay * p.ms!, 0) / weight
      : (timed[0]?.ms ?? null),
    fails: all > 0 ? sum((p) => p.fails) / all : 0,
    quiet: parts.every((p) => p.quiet),
  };
}

/** An address writes a space as `%20`. */
function plainText(name: string | null): string | null {
  try {
    return name && decodeURIComponent(name);
  } catch {
    return name;
  }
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
): LiveRunning {
  const codeOf = (file: string): RunningService['code'] => {
    const answer = here.codeOf(env.slug, file);
    if (answer === null) return { is: 'unknown' };
    if (answer === NOT_OURS) return { is: 'not-ours' };
    const name = plainText(here.repositoryOf(answer));
    return name === null
      ? { is: 'unknown' }
      : {
          is: 'repository',
          name,
          repoId: repositories.get(name.toLowerCase()) ?? null,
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
      usual: together(routes),
      logs: true,
      routes: routes.slice(0, RUNNING.routes),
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
        usual: null,
        logs: false,
        routes: [],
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
  const shown = services
    .toSorted((a, b) => useOf(b) - useOf(a))
    .slice(0, RUNNING.services);
  const used = [...systems.values()]
    .toSorted((a, b) => (use.get(b.key) ?? 0) - (use.get(a.key) ?? 0))
    .slice(0, RUNNING.systems);
  const keys = new Set([...shown, ...used].map((x) => x.key));
  const missing: string[] = [];
  if (shown.length < services.length)
    missing.push(
      `It shows the ${shown.length} services that are used most, of ${services.length}.`,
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
  const out = {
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
  return { stamp: JSON.stringify(out), ...out };
}

const nowOf = (c: Pick<Counted, 'lately' | 'failedLately' | 'ms'>): Now => ({
  times: c.lately,
  failed: c.failedLately,
  ms: c.ms,
});

export function createRunning(d: RunningDeps) {
  const logs = new Map<string, { until: number; readers: LogReader[] }>();
  const resting = new Map<string, { until: number; problem: string }>();
  const asking = new Map<string, Promise<LivePulse | null>>();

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
        // One that is called and logged nothing itself in these minutes is there all the same.
        answers: answers.map((a) => ({
          ...a,
          services: [
            ...a.services,
            ...known.map((k) => ({ app: k.logged, seen: '' })),
          ],
        })),
        resources: await here.resourcesOf(env.slug),
        known,
        at: new Date(to * 1000).toISOString(),
      });
      const keyOf = (t: Target) => {
        const app = t.is === 'system' && t.file ? env.apps.get(t.file) : null;
        return app ? serviceKey(app.name) : targetKey(t);
      };
      for (const s of known) {
        const key = serviceKey(s.service);
        const m = measured.services.find((x) => x.logged === s.logged);
        const sum: Now & { timed: number } = {
          times: 0,
          failed: 0,
          ms: null,
          timed: 0,
        };
        // Only what the brain has a name for, as its usual figures are.
        for (const r of s.routes) {
          const n = m?.routes.find((x) => x.name === r.name);
          const now = n ? nowOf(n) : { times: 0, failed: 0, ms: null };
          out.routes[partKey(key, r.name)] = now;
          sum.times += now.times;
          sum.failed += now.failed;
          if (now.ms !== null && now.times > 0) {
            sum.ms =
              ((sum.ms ?? 0) * sum.timed + now.ms * now.times) /
              (sum.timed + now.times);
            sum.timed += now.times;
          }
        }
        if (s.routes.length > 0)
          out.services[key] = {
            times: sum.times,
            failed: sum.failed,
            ms: sum.ms,
          };
        const calls = new Map(
          m?.calls.map((c) => [keyOf(c.to), nowOf(c)] as const),
        );
        for (const c of s.calls)
          out.calls[partKey(key, targetKey(c.to))] = calls.get(
            targetKey(c.to),
          ) ?? { times: 0, failed: 0, ms: null };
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
    const config = await d.config(brain.path);
    const here = await runningIn(brain.path, config);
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
