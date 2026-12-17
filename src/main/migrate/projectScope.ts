import type { Connection, ConnectionPatch, Repo } from '../../shared/types';
import type { AppSettings } from '../../shared/usage';
import { isDeepStrictEqual } from 'node:util';

/**
 * Drops the old global "write booked time to Azure DevOps" flag; the write-back is gone. Returns null when the
 * legacy key is absent (already removed, or a fresh install); otherwise the settings without the key.
 */
export function migrateWriteTime(
  settings: AppSettings,
): { settings: AppSettings } | null {
  if (settings.writeTimeToAdo === undefined) return null;
  const { writeTimeToAdo: _, ...rest } = settings;
  return { settings: rest };
}

/** Repos whose own on-start options are only a copy of their project's default: the value can go and the repo inherits. */
export function migrateStartSettings(
  repos: Repo[],
  connections: Connection[],
): string[] {
  const byId = new Map(connections.map((c) => [c.id, c]));
  return repos
    .filter((r) => {
      const c = r.connectionId ? byId.get(r.connectionId) : undefined;
      return (
        c !== undefined &&
        r.workItemOnStart !== undefined &&
        isDeepStrictEqual(r.workItemOnStart, c.workItemOnStart)
      );
    })
    .map((r) => r.id);
}

type ApplyDeps = {
  settings: {
    get(): AppSettings;
    update(fn: (current: AppSettings) => AppSettings): Promise<unknown>;
  };
  connections: {
    list(): Connection[];
    patch(id: string, patch: ConnectionPatch): Promise<unknown>;
  };
  store: {
    state: { repos: Repo[] };
    update(mutate: (s: { repos: Repo[] }) => void): Promise<unknown>;
  };
  log: (message: string, err: unknown) => void;
};

/**
 * Applies both migrations at boot, never fatal. The start-settings step runs whatever the write-time step did.
 */
export async function applyProjectScopeMigration(
  deps: ApplyDeps,
): Promise<void> {
  const { settings, connections, store, log } = deps;
  try {
    if (migrateWriteTime(settings.get())) {
      // From the settings as they are when the write runs: only the legacy key goes.
      await settings.update((cur) => {
        const { writeTimeToAdo: _, ...rest } = cur;
        return rest;
      });
    }
  } catch (err) {
    log('Project scope migration (write time) failed', err);
  }
  try {
    const drop = new Set(
      migrateStartSettings(store.state.repos, connections.list()),
    );
    if (drop.size > 0)
      await store.update((s) => {
        for (const r of s.repos) if (drop.has(r.id)) delete r.workItemOnStart;
      });
  } catch (err) {
    log('Project scope migration (start settings) failed', err);
  }
}
