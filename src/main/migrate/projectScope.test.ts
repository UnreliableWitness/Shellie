import { describe, expect, it, vi } from 'vitest';
import {
  ConnectionSchema,
  type Connection,
  type Repo,
} from '../../shared/types';
import { defaultSettings, type AppSettings } from '../../shared/usage';
import {
  applyProjectScopeMigration,
  migrateStartSettings,
  migrateWriteTime,
} from './projectScope';

const conn = (id: string, over: Partial<Connection> = {}): Connection =>
  ConnectionSchema.parse({
    id,
    name: id,
    organizationUrl: 'https://dev.azure.com/o',
    project: 'p',
    user: null,
    status: 'ok',
    checkedAt: null,
    ...over,
  });

const repo = (
  id: string,
  connectionId: string | null,
  workItemOnStart?: Repo['workItemOnStart'],
): Repo =>
  ({
    id,
    name: id,
    path: `/r/${id}`,
    baseBranch: 'main',
    connectionId,
    configFound: false,
    discovered: false,
    workItemOnStart,
    overrides: {},
  }) as Repo;

describe('migrateWriteTime', () => {
  it('removes the legacy flag from the settings', () => {
    const settings = { ...defaultSettings(), writeTimeToAdo: true };
    const out = migrateWriteTime(settings);
    expect('writeTimeToAdo' in (out?.settings ?? {})).toBe(false);
  });
  it('returns null when the legacy key is absent', () => {
    expect(migrateWriteTime(defaultSettings())).toBeNull();
  });
});

describe('migrateStartSettings', () => {
  const c = conn('a');
  it("drops a repo value equal to its project's and keeps a different one", () => {
    const same = structuredClone(c.workItemOnStart);
    const other = { ...same, assignToMe: !same.assignToMe };
    const repos = [
      repo('r1', 'a', same),
      repo('r2', 'a', other),
      repo('r3', null, same),
    ];
    expect(migrateStartSettings(repos, [c])).toEqual(['r1']);
  });
  it('is idempotent', () => {
    const repos = [repo('r1', 'a', structuredClone(c.workItemOnStart))];
    const ids = migrateStartSettings(repos, [c]);
    const after = repos.map((r) =>
      ids.includes(r.id) ? { ...r, workItemOnStart: undefined } : r,
    );
    expect(migrateStartSettings(after, [c])).toEqual([]);
  });
});

describe('applyProjectScopeMigration', () => {
  it('removes the legacy writeTimeToAdo setting and patches no connection', async () => {
    let saved: AppSettings | null = null;
    const settings = {
      get: () => ({ ...defaultSettings(), writeTimeToAdo: true }),
      update: vi.fn(async (fn: (cur: AppSettings) => AppSettings) => {
        saved = fn({
          ...defaultSettings(),
          writeTimeToAdo: true,
          showSplash: false,
        });
      }),
    };
    const connectionPatches: string[] = [];
    await applyProjectScopeMigration({
      settings,
      connections: {
        list: () => [conn('a')],
        patch: async (id) => {
          connectionPatches.push(id);
        },
      },
      store: { state: { repos: [] }, update: async () => {} },
      log: vi.fn(),
    });
    expect(settings.update).toHaveBeenCalledTimes(1);
    // From the settings as they are when the write runs, without the legacy key.
    expect(saved).toMatchObject({ showSplash: false });
    expect(saved!).not.toHaveProperty('writeTimeToAdo');
    expect(connectionPatches).toEqual([]);
  });
  it('strips repo copies of the project start settings whatever the settings step did', async () => {
    const b = conn('b');
    const settings = {
      get: () => defaultSettings(),
      update: vi.fn(async () => {}),
    };
    const state = {
      repos: [repo('r1', 'b', structuredClone(b.workItemOnStart))],
    };
    await applyProjectScopeMigration({
      settings,
      connections: { list: () => [b], patch: async () => {} },
      store: {
        state,
        update: async (m) => {
          m(state);
        },
      },
      log: vi.fn(),
    });
    expect(settings.update).not.toHaveBeenCalled();
    expect(state.repos[0].workItemOnStart).toBeUndefined();
  });
});
