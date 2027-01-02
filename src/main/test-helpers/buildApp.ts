import fs from 'node:fs';
import path from 'node:path';
import { vi } from 'vitest';
import {
  botGrant,
  defaultBots,
  renderBotPage,
  type BotsAll,
} from '../../shared/bots';
import type { Build } from '../../shared/botBuild';
import type { Connection, Task } from '../../shared/types';
import { BotStore } from '../bots/BotStore';
import { BuildStore } from '../bots/implement/BuildStore';
import type { BuildTeller } from '../bots/implement/buildLive';
import type { Lane } from '../bots/implement/lane';
import { startBots, type Bots } from '../bots/startBots';
import { harness } from '../ipc/handlersHarness';
import { createPlatform } from '../platform';
import { claudeSessionExists } from '../services/claudeSessions';
import { claudeSettingsFile } from '../services/claudeTheme';
import type { ConnectionStore } from '../services/ConnectionStore';
import { GitClient } from '../services/GitClient';
import type { runWithInput } from '../agents/run';
import type { TaskServices } from '../tasks/taskServices';
import type { TrackerRegistry } from '../trackers/TrackerRegistry';
import { commitFile, makeRepo } from './gitRepo';
import { noCodex } from './codex';

/**
 * For tests only: the app's own handlers and bots on one computer, with building on. Only the tracker, the agent's
 * process and the clock's timers are the caller's. Its tests call `realGit()`: a build needs worktrees.
 */
export async function buildApp(o: {
  conn: Connection;
  trackers: (connections: ConnectionStore) => TrackerRegistry;
  token: () => Promise<string>;
  /** The project's repository on this computer. */
  repo: string;
  /** The address `origin` is taken for; its own when left out. */
  remote?: string;
  model: string;
  run: typeof runWithInput;
  shadow?: boolean;
  /** From when on the bot takes items; the last hour when left out. */
  since?: string;
  /** Where the agents send what they use. */
  receiverPort?: number;
  onLine?: (buildId: string, line: string) => void;
  live?: BuildTeller;
  onSaved?: NonNullable<BuildStore['onSaved']>;
  /** The session OpenCode has under a title. */
  sessionTitled?: (title: string) => string | null;
}) {
  const { conn } = o;
  let services: TaskServices | null = null;
  let bots: Bots | null = null;
  // As main has it: the windows ask the bots, which come later.
  const bridge = {
    whyNotDisconnect: async (project: string) =>
      (await bots?.lane?.whyNotDisconnect(project)) ?? null,
    whyNotFinish: (id: string) => bots?.lane?.whyNotFinish(id) ?? null,
    reportOf: (id: string) => bots?.lane?.reportOf(id) ?? null,
    discarding: async (id: string) =>
      (await bots?.lane?.discarding(id)) ?? (() => undefined),
  };
  const connections = {
    get: () => conn,
    find: (id: string | null) => (id === conn.id ? conn : null),
    list: () => [conn],
    token: o.token,
    setStatus: async () => conn,
    patch: async () => conn,
  } as unknown as ConnectionStore;
  const platform = createPlatform();
  const brain = makeRepo('brain');
  const trackers = o.trackers(connections);
  const app = await harness(undefined, {
    connections,
    trackers,
    platform,
    onTaskServices: (s) => {
      services = s;
    },
    builds: bridge,
    claudeThemeSettings: (x) =>
      claudeSettingsFile(path.join(brain, '..', 'claude'), x),
  });
  const { receiverPort } = o;
  if (receiverPort)
    await app.settings.update((now) => ({ ...now, receiverPort }));
  const repo = await app.h['repos:add'](o.repo);
  await app.h['repos:setConnection'](repo.id, conn.id);
  await app.h['repos:setOverride'](repo.id, 'run', { test: 'node --test' });

  fs.mkdirSync(path.join(brain, 'bots'));
  const page = (shadow: boolean) =>
    commitFile(
      brain,
      'bots/implementer.md',
      renderBotPage({
        id: 'implementer',
        name: 'Implementer',
        kind: 'implementer',
        since: o.since ?? new Date(Date.now() - 3_600_000).toISOString(),
        job: 'Keep the change small.',
        ...(shadow ? { shadow } : {}),
      }),
    );
  page(o.shadow === true);
  const settings: { bots: BotsAll } = {
    bots: {
      projects: {
        [conn.id]: {
          ...defaultBots(),
          enabled: true,
          when: 'open',
          model: o.model,
          testedModel: o.model,
          accepted: { implementer: botGrant('implementer') },
        },
      },
    },
  };
  const data = app.usageDir;
  const events: [string, Record<string, unknown>][] = [];

  /** One start of Shellie on this computer: its files and tasks are those of the one before. */
  const start = async (x: { unread?: boolean } = {}) => {
    const store = new BotStore(data);
    const builds = new BuildStore(data);
    const timers = new Set<() => Promise<void>>();
    const git = new GitClient();
    if (!services) throw new Error('The handlers gave no task services');
    bots = await startBots({
      userData: data,
      installId: 'i1',
      store,
      settings: {
        get: () => settings,
        updateBotsOf: async (id, fn) => {
          settings.bots.projects[id] = fn(settings.bots.projects[id]);
        },
      },
      git,
      platform,
      run: o.run,
      codex: noCodex,
      reader: {
        dreamTokens: () => ({ tokens: 0, requests: [] }),
        sessionModels: () => [],
        sessionFolder: () => null,
        sessionTitled: o.sessionTitled ?? (() => null),
      },
      trackers,
      connections: () => [conn],
      repos: () => app.services.repos.list().filter((r) => r.id === repo.id),
      tasks: () => app.store.state.tasks,
      verify: async () => conn,
      brainOf: () => ({ dir: brain }),
      ...(o.remote
        ? {
            remotes: {
              remoteUrl: async () => o.remote ?? '',
              pushUrls: async () => [o.remote ?? ''],
            },
          }
        : {}),
      configBase: async () => 'origin/main',
      models: { known: () => ['lab/m1'], get: async () => ['lab/m1'] },
      onBattery: () => false,
      agentWorking: () => false,
      dreamRunning: () => false,
      changed: () => undefined,
      event: (name, props) => events.push([name, props]),
      every: (_ms, fn) => {
        timers.add(fn);
        return () => timers.delete(fn);
      },
      builds: {
        store: builds,
        services,
        handlers: app.h,
        usage: app.usage,
        sessionExists: claudeSessionExists,
        probeClaude: async () => ({
          found: true,
          version: '2.1.358',
          path: '/bin/claude',
        }),
        probeOpencode: async () => ({
          found: true,
          version: '1.19.3',
          path: '/bin/opencode',
        }),
        onLine: o.onLine,
        live: o.live,
        onSaved: o.onSaved,
      },
    });
    const { lane } = bots;
    if (!lane && !x.unread) throw new Error('Nothing is built');
    return {
      bots,
      // Null only when the caller made the builds unreadable (`bots.lane`).
      lane: lane as Lane,
      store,
      builds,
      /** Everything that runs every so often, once. */
      tick: async () => {
        await Promise.all([...timers].map((fn) => fn()));
      },
    };
  };
  const taskOf = (b: Pick<Build, 'taskId'>): Task | undefined =>
    app.store.state.tasks.find((t) => t.id === b.taskId);
  return {
    ...app,
    repoId: repo.id,
    brain,
    page,
    settings,
    start,
    taskOf,
    events,
    data,
  };
}

export const waitUntil = (seen: () => unknown, timeout = 20_000) =>
  vi.waitFor(
    () => {
      if (!seen()) throw new Error('Not yet');
    },
    { timeout, interval: 20 },
  );
