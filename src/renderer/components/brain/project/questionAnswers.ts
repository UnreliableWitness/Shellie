/**
 * The questions a person answered No on the Project screen, by brain: each as `<file's at> <identity> <question id>`.
 * Kept in the window's memory, so No holds for as long as the app runs (also when the brain is closed and opened
 * again), and is gone after a restart, when Shellie may ask again.
 */
const noes = new Map<string, ReadonlySet<string>>();

/** The questions answered No on this brain. */
export const readNoes = (brainId: string): ReadonlySet<string> =>
  noes.get(brainId) ?? new Set();

/** Adds answers No on this brain; the set as it is now. */
export function addNoes(
  brainId: string,
  keys: Iterable<string>,
): ReadonlySet<string> {
  const next = new Set(readNoes(brainId));
  for (const k of keys) next.add(k);
  noes.set(brainId, next);
  return next;
}

/** For tests: forget every answer. */
export function resetNoes(): void {
  noes.clear();
}
