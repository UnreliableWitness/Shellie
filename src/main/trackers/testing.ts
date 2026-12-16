import type { AdoClient } from '../services/AdoClient';
import { AzureDevOpsTracker } from './AzureDevOpsTracker';

/** For tests only: helpers to build a tracker out of fakes, in its parts. */

const methodsOfPart = Object.fromEntries(
  Object.entries(new AzureDevOpsTracker({} as AdoClient)).map(([part, o]) => [
    part,
    Object.keys(o as object),
  ]),
);

/** Sorts a flat object of tracker methods into the tracker's parts. */
export function inParts(flat: Record<string, unknown>): Record<string, object> {
  const out: Record<string, Record<string, unknown>> = {};
  for (const [name, fn] of Object.entries(flat)) {
    const part = Object.keys(methodsOfPart).find((p) =>
      methodsOfPart[p].includes(name),
    );
    if (!part) throw new Error(`Not a tracker method: ${name}`);
    (out[part] ??= {})[name] = fn;
  }
  return out;
}

/** A tracker that is `base` except for the methods given, by part. */
export function overlay<T extends object>(
  base: T,
  over: { [P in keyof T]?: Partial<T[P]> } | Record<string, object>,
): T {
  const out: Record<string, unknown> = {};
  for (const part of Object.keys(base)) {
    const b = (base as Record<string, object>)[part];
    out[part] = Object.assign(
      Object.create(b),
      (over as Record<string, object>)[part],
    );
  }
  return out as T;
}
