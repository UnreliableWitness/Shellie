import type { SystemMap } from '../../../../shared/brainSystemMap';
import { local } from '../../../localStorage';

export const SYSTEM_ENV_KEY = (brainId: string) =>
  `shellie.brain.system.env.${brainId}`;

/** The environment slug the map last showed for this brain (a convenience in localStorage), or null. */
export function lastSystemEnv(brainId: string): string | null {
  try {
    return local()?.getItem(SYSTEM_ENV_KEY(brainId)) ?? null;
  } catch {
    return null;
  }
}

/** A resource a page names, with the type that picks its icon. */
export type RunsOn = { name: string; kindKey: string };

/** The resources a page names (as Azure spells them), each with the type of the first resource of that name. */
export function runsOnOf(map: SystemMap, path: string): RunsOn[] {
  return (map.resourcesByPage[path] ?? []).map((name) => {
    for (const env of map.environments) {
      const r = env.resources.find((x) => x.name === name);
      if (r) return { name, kindKey: r.type };
    }
    return { name, kindKey: '' };
  });
}

/**
 * The key of the resource called `name` to open the map on: in the environment last shown when it has one of that
 * name, else in the first environment that has.
 */
export function resourceKeyFor(
  map: SystemMap,
  name: string,
  lastEnv: string | null,
): string | null {
  const has = (slug: string) =>
    map.environments
      .find((e) => e.slug === slug)
      ?.resources.find((r) => r.name === name);
  const hit =
    (lastEnv !== null ? has(lastEnv) : undefined) ??
    map.environments.flatMap((e) => e.resources).find((r) => r.name === name);
  return hit?.key ?? null;
}
