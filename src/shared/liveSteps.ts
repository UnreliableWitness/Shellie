import { asRecord } from './guards';
import { HIDDEN_CHARS } from './projectRelations';

/**
 * The steps of what a project's app does, above what runs in the live view
 * (`docs/superpowers/specs/2026-12-31-live-view-steps-design.md`). An agent says the names, the order and what belongs
 * together, once and when a person asks; never a figure. Pure.
 */

export const LIVE_STEPS_FILE = 'brain/live-view.json';
export const STEPS = {
  least: 2,
  most: 7,
  /** Characters. */
  name: 24,
  about: 120,
  plain: 32,
  wish: 300,
} as const;

/** A service by its page in the brain, which is one for all environments; `routes`: null for all of it. */
export type StepPart = { service: string; routes: string[] | null };
export type LiveStep = { name: string; about: string; parts: StepPart[] };
export type LiveRecipe = {
  version: 1;
  /** When it was made. */
  at: string;
  steps: LiveStep[];
  /** A service's name in the project's own words, by its page. */
  names: Record<string, string>;
  /** The services there were when it was made. */
  knew: string[];
};

/** What the view shows of it. */
export type LiveDesign = {
  /** The brain's skills know how: not before "Update skills". */
  ready: boolean;
  /** The agent and the model it would run on. */
  runsOn: string;
  work: null | 'waiting' | 'running';
  /** Why the last one failed, a sentence. */
  problem: string | null;
  kept: LiveRecipe | null;
  /** One that waits for a yes, on this computer only. */
  made: LiveRecipe | null;
  /** What changed since the kept one was made: services that came, and routes it names that are not there any more. */
  since: { services: number; routes: number };
};

const hidden = new RegExp(HIDDEN_CHARS.source, 'gu');
/** One plain line; '' for what is no text. */
const line = (v: unknown, most: number): string => {
  if (typeof v !== 'string') return '';
  const text = v.replace(hidden, ' ').replace(/\s+/g, ' ').trim();
  return text.length > most ? `${text.slice(0, most - 1).trimEnd()}…` : text;
};
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const texts = (v: unknown): string[] =>
  list(v).filter((x): x is string => typeof x === 'string');

/**
 * A recipe as Shellie keeps it; null when fewer than two steps hold. `known`: each service's routes, when it is an
 * agent's answer: what is not among them is dropped. A file is read without: a route can have another name by then.
 * A route is in the first step that has it, and a service that is in a step as a whole is in no later one.
 */
export function recipeOf(
  raw: unknown,
  o: { known: ReadonlyMap<string, readonly string[]>; at: string } | null,
): LiveRecipe | null {
  const top = asRecord(raw);
  if (!top || (!o && top.version !== 1)) return null;
  const whole = new Set<string>();
  const taken = new Map<string, Set<string>>();
  const steps: LiveStep[] = [];
  for (const s of list(top.steps)) {
    const e = asRecord(s);
    const name = line(e?.name, STEPS.name);
    if (!e || !name || steps.length === STEPS.most) continue;
    const parts = new Map<string, StepPart>();
    for (const p of list(e.parts)) {
      const part = asRecord(p);
      const service = part?.service;
      if (typeof service !== 'string' || !part) continue;
      const has = o?.known.get(service);
      if ((o && !has) || whole.has(service)) continue;
      const own = taken.get(service) ?? new Set<string>();
      const isAll = !Array.isArray(part.routes);
      if (isAll && own.size === 0) {
        whole.add(service);
        parts.set(service, { service, routes: null });
        continue;
      }
      // All of a service that has routes in a step already: what is left of it.
      const routes = (isAll ? [...(has ?? [])] : texts(part.routes)).filter(
        (r) => !own.has(r) && (!has || has.includes(r)),
      );
      if (routes.length === 0) continue;
      const before = parts.get(service)?.routes ?? [];
      const all = [...new Set([...before, ...routes])];
      parts.set(service, { service, routes: all });
      taken.set(service, new Set([...own, ...routes]));
    }
    if (parts.size > 0)
      steps.push({
        name,
        about: line(e.about, STEPS.about),
        parts: [...parts.values()],
      });
  }
  if (steps.length < STEPS.least) return null;
  const names = Object.fromEntries(
    Object.entries(asRecord(top.names) ?? {}).flatMap(([page, v]) => {
      const name = line(v, STEPS.plain);
      return name && (!o || o.known.has(page)) ? [[page, name] as const] : [];
    }),
  );
  return {
    version: 1,
    at: o ? o.at : typeof top.at === 'string' ? top.at : '',
    steps,
    names,
    knew: o ? [...o.known.keys()] : texts(top.knew),
  };
}

/** The services that came since a recipe was made, and the routes it names that nothing has any more. */
export function sinceRecipe(
  r: LiveRecipe,
  known: ReadonlyMap<string, readonly string[]>,
): LiveDesign['since'] {
  const knew = new Set(r.knew);
  return {
    services: [...known.keys()].filter((p) => !knew.has(p)).length,
    routes: r.steps
      .flatMap((s) => s.parts)
      .flatMap((p) => {
        const has = known.get(p.service);
        return (p.routes ?? []).filter((x) => has && !has.includes(x));
      }).length,
  };
}
