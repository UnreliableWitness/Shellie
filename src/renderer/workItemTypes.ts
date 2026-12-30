import { useEffect } from 'react';
import { create } from 'zustand';
import type { WorkItemStateMeta, WorkItemTypeMeta } from '../shared/types';
import { api } from './api';
import { local } from './localStorage';
import { useStore } from './store';

/** After a failed load, wait this long before asking main again (while the token is rejected: until `forget`). */
const RETRY_MS = 60_000;

type Entry =
  | { status: 'loading' }
  | {
      status: 'ok';
      types: Map<string, WorkItemTypeMeta>;
      /** These are the types of an earlier launch: still being read again, or when that failed. */
      old?: 'loading' | { failedAt: number };
    }
  | { status: 'failed'; at: number };

/** When the last load of an entry failed; null when it did not. */
const failedAt = (e: Entry | undefined): number | null =>
  e?.status === 'failed'
    ? e.at
    : e?.status === 'ok' && typeof e.old === 'object'
      ? e.old.failedAt
      : null;

/** The last types of a connection, so icons and colors are there at once at the next launch. */
const KEPT = 'shellie.workItemTypes.';
/** Types with larger icons than this are not kept: the window's storage is small and shared. */
const MAX_KEPT_CHARS = 300_000;

/** What the types belong to: a connection that points at another project or board now has other ones. */
const placeOf = (connectionId: string): string | null => {
  const c = useStore.getState().connections.find((x) => x.id === connectionId);
  return c
    ? JSON.stringify([c.provider, c.organizationUrl, c.project, c.github])
    : null;
};

const byName = (types: WorkItemTypeMeta[]) =>
  new Map(types.map((t) => [t.name.toLowerCase(), t]));

function readKept(
  connectionId: string,
  place: string | null,
): Map<string, WorkItemTypeMeta> | null {
  try {
    const text = local()?.getItem(KEPT + connectionId);
    if (!text || place === null) return null;
    const kept = JSON.parse(text) as {
      place: string;
      types: WorkItemTypeMeta[];
    };
    if (kept.place !== place) return null;
    // Anything but the form it is written in is asked again.
    return kept.types.every((t) => t.name && Array.isArray(t.states))
      ? byName(kept.types)
      : null;
  } catch {
    return null;
  }
}

/** Forgets what is kept of connections that are gone. */
function dropKept(connectionIds: ReadonlySet<string>): void {
  try {
    for (const key of Object.keys(local() ?? {}))
      if (key.startsWith(KEPT) && !connectionIds.has(key.slice(KEPT.length)))
        local()?.removeItem(key);
  } catch {
    // Blocked storage keeps nothing.
  }
}

function keep(
  connectionId: string,
  place: string | null,
  types: WorkItemTypeMeta[],
): void {
  try {
    const text = JSON.stringify({ place, types });
    if (place === null || text.length > MAX_KEPT_CHARS)
      local()?.removeItem(KEPT + connectionId);
    else local()?.setItem(KEPT + connectionId, text);
  } catch {
    // Storage that is full or blocked: the next launch waits for the types, as the first one did.
  }
}

type TypesStore = {
  byConnection: Record<string, Entry>;
  load(connectionId: string): void;
  /** Forgets connections that are gone. Keeps failed loads: main sends the list after every failed call. */
  prune(connectionIds: string[]): void;
  /** Forgets one connection's failed load, so a fixed connection loads again at once. */
  forget(connectionId: string): void;
  reset(): void;
};

const rejected = (connectionId: string) =>
  useStore.getState().connections.find((c) => c.id === connectionId)?.status ===
  'unauthorized';

/**
 * The project's work item types (real icons, type and state colors) per connection, loaded once per session; until
 * then the ones of the last launch show.
 */
export const useWorkItemTypes = create<TypesStore>((set, get) => ({
  byConnection: {},
  load: (connectionId) => {
    const entry = get().byConnection[connectionId];
    const failed = failedAt(entry);
    if (
      entry &&
      (failed === null ||
        Date.now() - failed < RETRY_MS ||
        rejected(connectionId))
    )
      return;
    const place = placeOf(connectionId);
    const old =
      entry?.status === 'ok' ? entry.types : readKept(connectionId, place);
    const put = (e: Entry) =>
      set({ byConnection: { ...get().byConnection, [connectionId]: e } });
    const fail = () => {
      const at = Date.now();
      put(
        old
          ? { status: 'ok', types: old, old: { failedAt: at } }
          : { status: 'failed', at },
      );
    };
    put(
      old
        ? { status: 'ok', types: old, old: 'loading' }
        : { status: 'loading' },
    );
    let pending: Promise<WorkItemTypeMeta[]>;
    try {
      pending = api().invoke('workItems:types', connectionId);
    } catch {
      fail();
      return;
    }
    pending.then((types) => {
      put({ status: 'ok', types: byName(types) });
      keep(connectionId, place, types);
    }, fail);
  },
  prune: (connectionIds) => {
    const there = new Set(connectionIds);
    dropKept(there);
    const next = Object.fromEntries(
      Object.entries(get().byConnection).filter(([id]) => there.has(id)),
    );
    if (Object.keys(next).length !== Object.keys(get().byConnection).length)
      set({ byConnection: next });
  },
  forget: (connectionId) => {
    const { [connectionId]: entry, ...rest } = get().byConnection;
    if (failedAt(entry) === null) return;
    // Old types stay in sight until the new ones are there.
    set({
      byConnection:
        entry.status === 'ok'
          ? { ...rest, [connectionId]: { ...entry, old: { failedAt: 0 } } }
          : rest,
    });
  },
  reset: () => set({ byConnection: {} }),
}));

/** The metadata of one type, or undefined until it is loaded (or when it cannot be). Starts the load. */
export function useTypeMeta(
  connectionId: string | null | undefined,
  type: string | null | undefined,
): WorkItemTypeMeta | undefined {
  const load = useWorkItemTypes((s) => s.load);
  useEffect(() => {
    if (connectionId) load(connectionId);
  }, [connectionId, load]);
  return useWorkItemTypes((s) => {
    if (!connectionId || !type) return undefined;
    const e = s.byConnection[connectionId];
    return e?.status === 'ok' ? e.types.get(type.toLowerCase()) : undefined;
  });
}

export const stateMeta = (
  meta: WorkItemTypeMeta | undefined,
  state: string,
): WorkItemStateMeta | undefined =>
  meta?.states.find((s) => s.name.toLowerCase() === state.toLowerCase());

/** The category of a state, by one connection's types; undefined until those are read. */
export const categoryIn = (
  entry: Entry | undefined,
  type: string,
  state: string,
) =>
  entry?.status === 'ok'
    ? stateMeta(entry.types.get(type.toLowerCase()), state)?.category
    : undefined;
