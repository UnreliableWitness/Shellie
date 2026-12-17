import { TrackerError } from '../TrackerError';

/**
 * Stands in for a part (or a function) GitHub projects do not have yet: every
 * property read gives a function that rejects, and calling it rejects too.
 */
export function notYet<T extends object>(what: string, verb = 'come'): T {
  const fail = (): Promise<never> =>
    Promise.reject(
      new TrackerError(
        'http',
        `${what} for GitHub projects ${verb} in a later release.`,
      ),
    );
  return new Proxy(fail, {
    get: (_t, prop) =>
      typeof prop === 'symbol' || prop === 'then' ? undefined : fail,
    apply: () => fail(),
  }) as unknown as T;
}
