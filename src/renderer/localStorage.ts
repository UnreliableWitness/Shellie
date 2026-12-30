/** The window's localStorage, or undefined where there is none (tests, a worker). */
export const local = (): Storage | undefined =>
  typeof localStorage === 'undefined' ? undefined : localStorage;

/** What is kept under `key`, as it was written; null when there is nothing or it cannot be read. */
export function readText(
  key: string,
  storage: Storage | undefined = local(),
): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

/** The JSON kept under `key`, for the caller to check; null when there is none, or it is not JSON. */
export function readJson(key: string, storage?: Storage): unknown {
  const text = readText(key, storage);
  if (text === null) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/** Keeps `value` under `key` as it is, or removes the key for null. A write the browser refuses is lost. */
export function writeStored(
  key: string,
  value: string | null,
  storage: Storage | undefined = local(),
): void {
  try {
    if (value === null) storage?.removeItem(key);
    else storage?.setItem(key, value);
  } catch {
    // Best effort.
  }
}
