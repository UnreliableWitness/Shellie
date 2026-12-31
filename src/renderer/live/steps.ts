import {
  failsOf,
  isWorse,
  partKey,
  type LivePulse,
  type LiveRunning,
  type Now,
  type RunningService,
  type Usual,
} from '../../shared/liveRunning';
import type { LiveRecipe } from '../../shared/liveSteps';
import { plural } from '../../shared/text';
import { isSilent, isSlower, percent, took, type Health } from './health';

/**
 * The steps of what the app does, with the figures of the services and routes they are made of. What is a step an agent
 * said once; every figure is measured. Pure.
 */

type Route = RunningService['routes'][number];
type Part = {
  service: RunningService;
  /** Null: all of the service. */
  routes: Route[] | null;
};
export type Step = {
  key: string;
  name: string;
  about: string;
  parts: Part[];
};
type StepState = {
  tone: 'bad' | 'wait' | 'good' | 'plain' | 'dim';
  is: 'failing' | 'slower' | 'silent' | null;
  /** With which part, and how much; null when nothing is wrong. */
  why: string | null;
  /** The services that are the cause. */
  causes: string[];
  now: Now | null;
  usual: Usual | null;
};

/** The project's own words for its services. */
export function withNames(
  running: LiveRunning,
  recipe: LiveRecipe | null,
): LiveRunning {
  if (!recipe) return running;
  return {
    ...running,
    services: running.services.map((s) => {
      const name = s.page === null ? undefined : recipe.names[s.page];
      return name && name !== s.name ? { ...s, name, logName: s.name } : s;
    }),
  };
}

/** The steps as they are in this environment; one of which nothing runs here has no parts. */
export function stepsOf(running: LiveRunning, recipe: LiveRecipe): Step[] {
  return recipe.steps.map((s, i) => ({
    key: `step ${i}`,
    name: s.name,
    about: s.about,
    parts: s.parts.flatMap((p): Part[] => {
      const service = running.services.find((x) => x.page === p.service);
      if (!service) return [];
      if (p.routes === null) return [{ service, routes: null }];
      const routes = [...service.routes, ...service.moreRoutes].filter((r) =>
        p.routes!.includes(r.name),
      );
      return routes.length > 0 ? [{ service, routes }] : [];
    }),
  }));
}

/** The services that are in no step at all. */
export function outsideOf(
  running: LiveRunning,
  recipe: LiveRecipe,
): RunningService[] {
  const inside = new Set(
    recipe.steps.flatMap((s) => s.parts.map((p) => p.service)),
  );
  return running.services.filter((s) => s.page === null || !inside.has(s.page));
}

const msOf = (list: readonly { n: number; ms: number | null }[]) => {
  const timed = list.filter((x) => x.ms !== null && x.n > 0);
  const all = timed.reduce((n, x) => n + x.n, 0);
  return all > 0 ? timed.reduce((n, x) => n + x.n * x.ms!, 0) / all : null;
};
const nowOf = (list: readonly Now[]): Now => ({
  times: list.reduce((n, x) => n + x.times, 0),
  failed: list.reduce((n, x) => n + x.failed, 0),
  ms: msOf(list.map((x) => ({ n: x.times, ms: x.ms }))),
});
const usualOf = (list: readonly Usual[]): Usual | null => {
  if (list.length === 0) return null;
  const perDay = list.reduce((n, x) => n + x.perDay, 0);
  return {
    perDay,
    ms: msOf(list.map((x) => ({ n: x.perDay, ms: x.ms }))),
    fails:
      perDay > 0
        ? list.reduce((n, x) => n + x.perDay * x.fails, 0) / perDay
        : 0,
    quiet: list.every((x) => x.quiet),
  };
};

export function stateOf(step: Step, p: LivePulse | null): StepState {
  const minutes = p ? Math.max(1, (p.to - p.from) / 60) : 1;
  const units = step.parts.map(({ service, routes }) => {
    const key = (r: Route) => partKey(service.key, r.name);
    const at = (r: Route) => p?.routes[key(r)];
    return {
      service,
      usual: routes ? usualOf(routes) : service.usual,
      now: !p
        ? undefined
        : routes
          ? nowOf(routes.flatMap((r) => at(r) ?? []))
          : p.services[service.key],
      routes: (routes ?? [...service.routes, ...service.moreRoutes]).map(
        (r) => ({ name: r.name, usual: r as Usual, now: at(r) }),
      ),
    };
  });
  const usual = usualOf(units.flatMap((u) => u.usual ?? []));
  const nows = units.flatMap((u) => (u.usual && u.now ? [u.now] : []));
  const now = p && nows.length > 0 ? nowOf(nows) : null;
  const base = { now, usual };
  // The route says more than its service: it comes first.
  const bad = units.flatMap((u) => [
    ...u.routes.flatMap((r) =>
      r.now && isWorse(r.now, r.usual)
        ? [{ key: u.service.key, name: r.name, now: r.now, usual: r.usual }]
        : [],
    ),
    ...(u.now && isWorse(u.now, u.usual)
      ? [
          {
            key: u.service.key,
            name: u.service.name,
            now: u.now,
            usual: u.usual,
          },
        ]
      : []),
  ]);
  if (bad.length > 0) {
    const worst = bad.toSorted((a, b) => failsOf(b.now) - failsOf(a.now))[0]!;
    return {
      ...base,
      tone: 'bad',
      is: 'failing',
      why: `${worst.name}: ${percent(failsOf(worst.now))} fail, usually ${percent(worst.usual?.fails ?? 0)}`,
      causes: [...new Set(bad.map((b) => b.key))],
    };
  }
  const slow = units.filter((u) => u.now && isSlower(u.now, u.usual));
  const silent = units.filter((u) => isSilent(u.now, u.usual, minutes));
  if (slow.length + silent.length > 0) {
    const [first] = slow;
    return {
      ...base,
      tone: 'wait',
      is: first ? 'slower' : 'silent',
      why: first
        ? `${first.service.name}: ${took(first.now!.ms!)}, usually ${took(first.usual!.ms!)}`
        : `${silent[0]!.service.name} is silent`,
      causes: [...slow, ...silent].map((u) => u.service.key),
    };
  }
  return {
    ...base,
    tone:
      step.parts.length === 0 || !usual || usual.quiet || now?.times === 0
        ? 'dim'
        : now
          ? 'good'
          : 'plain',
    is: null,
    why: null,
    causes: [],
  };
}

/** What stands out, told of the steps first: what a step says is not said again of its service. */
export function withSteps(
  health: Health,
  steps: readonly Step[],
  p: LivePulse | null,
): Health {
  if (!p) return health;
  const states = steps.map((s) => ({ s, is: stateOf(s, p) }));
  const said = states.filter(({ is }) => is.why !== null);
  if (said.length === 0) return health;
  const of = (tone: 'bad' | 'wait') => said.filter((x) => x.is.tone === tone);
  const told = new Set(said.flatMap((x) => x.is.causes));
  const findings = [...of('bad'), ...of('wait')].map(({ s, is }) => ({
    key: s.key,
    ends: is.causes,
    tone: is.tone as 'bad' | 'wait',
    title: is.tone === 'bad' ? `${s.name} fails more` : `${s.name} is ${is.is}`,
    text: is.why!,
    tag: null,
  }));
  const rest = health.findings.filter((f) => !told.has(f.key));
  const isBad = (f: { tone: string }) => f.tone === 'bad';
  const all = [
    ...findings.filter(isBad),
    ...rest.filter(isBad),
    ...findings.filter((f) => !isBad(f)),
    ...rest.filter((f) => !isBad(f)),
  ];
  const [fail, wait] = [of('bad').length, of('wait').length];
  // A service outside the steps that fails keeps its own words.
  const others = rest.some((f) => isBad(f) && f.tag === null);
  return {
    ...health,
    findings: all.slice(0, Math.max(health.findings.length, 6)),
    says:
      fail === 0 && others
        ? health.says
        : {
            text: `Of ${plural(steps.length, 'step')} ${[
              fail > 0 &&
                `${fail} ${fail === 1 ? 'fails' : 'fail'} more than usual`,
              wait > 0 &&
                `${wait} ${wait === 1 ? 'is' : 'are'} slower or silent`,
            ]
              .filter((x) => x !== false)
              .join(', ')}.`,
            tone: fail > 0 ? 'bad' : 'wait',
          },
  };
}
