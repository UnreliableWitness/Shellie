import type { AdoClient } from '../services/AdoClient';
import { AzureDevOpsTracker } from '../trackers/AzureDevOpsTracker';

/** For tests only: helpers to build a tracker out of fakes, in its parts. */

const methodsOfPart = Object.fromEntries(
  Object.entries(new AzureDevOpsTracker({} as AdoClient, '')).map(
    ([part, o]) => [part, Object.keys(o as object)],
  ),
);

/**
 * Sorts a flat object of tracker methods into the tracker's parts. A name more
 * than one part has (`list`, `forBot`, `link`) is given as `part.name`.
 */
export function inParts(flat: Record<string, unknown>): Record<string, object> {
  const out: Record<string, Record<string, unknown>> = {};
  for (const [key, fn] of Object.entries(flat)) {
    const [given, name] = key.includes('.') ? key.split('.') : [null, key];
    const parts = Object.keys(methodsOfPart).filter(
      (p) => (given === null || p === given) && methodsOfPart[p].includes(name),
    );
    if (parts.length === 0) throw new Error(`Not a tracker method: ${key}`);
    if (parts.length > 1)
      throw new Error(`${name} is in ${parts.join(' and ')}: say which part`);
    (out[parts[0]] ??= {})[name] = fn;
  }
  return out;
}

/**
 * A tracker that is `base` except for the methods given, by part. Throws for
 * a part or a method that `base` does not have, so a mistyped fake cannot
 * silently miss.
 */
export function overlay<T extends object>(
  base: T,
  over: { [P in keyof T]?: Partial<T[P]> } | Record<string, object>,
): T {
  const parts = base as Record<string, object>;
  const given = over as Record<string, object>;
  for (const [part, methods] of Object.entries(given)) {
    if (!(part in parts)) throw new Error(`Not a tracker part: ${part}`);
    for (const name of Object.keys(methods)) {
      if (!(name in parts[part])) {
        throw new Error(`Not a method of the ${part} part: ${name}`);
      }
    }
  }
  const out: Record<string, unknown> = {};
  for (const part of Object.keys(parts)) {
    out[part] = Object.assign(Object.create(parts[part]), given[part]);
  }
  return out as T;
}
