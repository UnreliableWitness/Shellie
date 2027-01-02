// handlers tests, part 3 of 6 (split so CI can run them on several machines at once).
import { mkdtempSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { renderTaskMd } from '../../shared/naming';
import { KNOWN_TOOLS } from '../../shared/projectNeeds';
import { MANUAL_URLS } from '../setup/recipes';
import type { CreateTaskInput, Task } from '../../shared/types';
import type { SetupReport } from '../../shared/setup';
import { fakeCrypto } from '../test-helpers/fakeCrypto';
import { adoClientOf } from '../test-helpers/trackerParts';
import { type AdoServer } from '../test-helpers/adoServer';
import { OFFICIAL_RATES } from '../pricing/officialRates';
import { AdoClient } from '../services/AdoClient';
import { TrackerError } from '../trackers/TrackerError';
import { LINE_KEEP_MS } from '../line/readLine';
import { TaskStore } from '../services/TaskStore';
import { NoopTelemetry, type Telemetry } from '../telemetry/AppInsightsClient';
import { TerminalManager } from '../services/TerminalManager';
import { makeRepo } from '../test-helpers/gitRepo';
import {
  echoCmd,
  envRef,
  isWindows,
  sleepCmd,
  testPlatform,
} from '../test-helpers/shell';
import {
  createHandlers,
  pruneDanglingConnectionLinks,
  recoverInterruptedTasks,
} from './handlers';
import {
  allTerminals,
  brainServices,
  harness,
  routeHealthyOrg,
  linkedTask,
  terminalHosts,
  telemetryEvents,
} from './handlersHarness';

describe('handlers: run terminal command', () => {
  it('starts a run terminal with runCommand, not the setup wrapper', async () => {
    const base = testPlatform();
    const ran: string[] = [];
    const platform = {
      ...base,
      runCommand: (cmd: string) => {
        ran.push(cmd);
        return base.runCommand(cmd);
      },
    };
    const hx = await harness(fakeCrypto(), { platform });
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](hx.input({ openShell: false }));
    await done;
    const command = `${echoCmd('via-run')}; ${sleepCmd(5)}`;
    const def = await hx.h['terminals:open'](t.id, {
      kind: 'run',
      label: 'dev',
      command,
    });
    expect(ran).toEqual([command]);
    await vi.waitFor(
      async () =>
        expect(await hx.h['terminals:buffer'](def.id)).toContain('via-run'),
      { timeout: 10_000 },
    );
    await hx.terminals.killAllForTask(t.id);
  });
});

describe('handlers: after a relaunch', () => {
  it('restarts a persisted terminal that the new TerminalManager does not know', async () => {
    const { h, input, setupDone, terminals, store, services } = await harness();
    const done = setupDone();
    const t = await h['tasks:create'](input());
    await done;
    const shellId = store.state.tasks[0].terminals[0].id;
    terminals.killAllForTask(t.id);
    const fresh = new TerminalManager(terminalHosts.client());
    allTerminals.push(fresh);
    const h2 = createHandlers({ ...services, terminals: fresh });
    expect(fresh.runningCount(t.id)).toBe(0);
    await h2['terminals:restart'](shellId);
    expect(fresh.runningCount(t.id)).toBe(1);
    expect(typeof (await h2['terminals:buffer'](shellId))).toBe('string');
    expect(await h2['terminals:buffer']('nope')).toBeNull();
    // A tab still open for a terminal main dropped keeps sizing and typing (#269).
    const typed = vi.fn();
    const h3 = createHandlers({
      ...services,
      terminals: fresh,
      onTerminalInput: typed,
    });
    await expect(
      h3['terminals:resize']('nope', 80, 24),
    ).resolves.toBeUndefined();
    await expect(h3['terminals:write']('nope', 'x')).resolves.toBeUndefined();
    expect(typed).not.toHaveBeenCalled();
    await expect(h2['terminals:restart']('nope')).rejects.toThrow();
  });
});

describe('recoverInterruptedTasks', () => {
  it('turns setting-up into setup-failed and finishing into ready', async () => {
    const store = new TaskStore(
      path.join(
        mkdtempSync(path.join(os.tmpdir(), 'shellie-rec-')),
        'state.json',
      ),
    );
    await store.load();
    const base: Omit<Task, 'id' | 'branch' | 'status'> = {
      repoId: 'r',
      name: 'x',
      workItem: null,
      slug: 'x',
      worktreePath: '/w',
      baseRef: 'main',
      baseSha: null,
      taskFolder: null,
      repoCommits: {},
      openPeriods: [],
      time: null,
      setup: {
        copy: false,
        commands: [],
        startClaude: false,
        openShell: false,
        openCopilot: false,
        summary: null,
      },
      terminals: [],
      createdAt: 'now',
      finishedAt: null,
      usageSyncedAt: null,
      usageSyncError: null,
      usageCommentId: null,
      summary: null,
      pullRequest: null,
      closedTerminals: [],
      reopen: null,
      extraWorkspaces: [],
      detachedPaths: [],
      homeDropped: false,
      connectionId: null,
      mainCheckoutEdits: [],
      environment: 'development',
      environmentUntil: null,
      pendingCleanup: [],
    };
    await store.update((s) => {
      s.tasks.push(
        { ...base, id: 'a', branch: 'a', status: 'setting-up' },
        { ...base, id: 'b', branch: 'b', status: 'finishing' },
        { ...base, id: 'c', branch: 'c', status: 'ready' },
      );
    });
    expect(await recoverInterruptedTasks(store)).toBe(2);
    expect(store.state.tasks.map((t) => t.status)).toEqual([
      'setup-failed',
      'ready',
      'ready',
    ]);
  });
});

describe('handlers: connections', () => {
  it('saves after verifying, lists without the token, and broadcasts', async () => {
    const { h, server, broadcasts } = await harness();
    routeHealthyOrg(server);
    const c = await h['connections:save']({
      organizationUrl: `${server.url}/unreliablewitness`,
      project: 'Shellie',
      pat: 'secret-pat',
    });
    expect(c).toMatchObject({
      project: 'Shellie',
      status: 'ok',
      user: 'Dries Hoebeke',
    });
    expect(JSON.stringify(await h['connections:list']())).not.toContain(
      'secret-pat',
    );
    expect(broadcasts.some((b) => b.event === 'connections:changed')).toBe(
      true,
    );
  });
  it('keeps the unique name from verification, so a new connection can assign work items', async () => {
    const { h, server } = await harness();
    routeHealthyOrg(server);
    server.route('GET', '/unreliablewitness/_apis/connectionData', {
      body: {
        authenticatedUser: {
          providerDisplayName: 'Dries Hoebeke',
          properties: { Account: { $value: 'dries@example.com' } },
        },
      },
    });
    const c = await h['connections:save']({
      organizationUrl: `${server.url}/unreliablewitness`,
      project: 'Shellie',
      pat: 'p',
    });
    expect(c.userUniqueName).toBe('dries@example.com');
  });
  it('does not save when verification fails', async () => {
    const { h, server } = await harness();
    server.route('GET', '/unreliablewitness/_apis/connectionData', {
      status: 401,
      body: {},
    });
    await expect(
      h['connections:save']({
        organizationUrl: `${server.url}/unreliablewitness`,
        project: 'Shellie',
        pat: 'bad',
      }),
    ).rejects.toThrow(/rejected the token/);
    expect(await h['connections:list']()).toEqual([]);
  });
  it('says in words that the project is not in the organization, and saves nothing', async () => {
    const { h, server } = await harness();
    server.route('GET', '/uw/_apis/connectionData', {
      body: { authenticatedUser: { providerDisplayName: 'Dries' } },
    });
    server.route('GET', '/uw/_apis/projects/Shelie', { status: 404, body: {} });
    await expect(
      h['connections:save']({
        organizationUrl: `${server.url}/uw`,
        project: 'Shelie',
        pat: 'p',
      }),
    ).rejects.toThrow(
      'Azure DevOps has no project named "Shelie" in that organization. Check the name.',
    );
    expect(await h['connections:list']()).toEqual([]);
  });
  it('connections:update patches without a PAT and broadcasts connections:changed', async () => {
    const { h, server, broadcasts } = await harness();
    routeHealthyOrg(server);
    const c = await h['connections:save']({
      organizationUrl: `${server.url}/unreliablewitness`,
      project: 'Shellie',
      pat: 'p',
    });
    broadcasts.length = 0;
    const before = server.requests.length;
    const updated = await h['connections:update'](c.id, {
      workItemOnStart: {
        moveToInProgress: true,
        assignToMe: false,
        stateOverrides: {},
      },
    });
    expect(updated.workItemOnStart.assignToMe).toBe(false);
    expect(updated.status).toBe('ok');
    expect((await h['connections:list']())[0].workItemOnStart.assignToMe).toBe(
      false,
    );
    expect(broadcasts.map((b) => b.event)).toContain('connections:changed');
    expect(server.requests.length).toBe(before);
  });
  it('verify flips status to unauthorized on 401 and back to ok', async () => {
    const { h, server } = await harness();
    routeHealthyOrg(server);
    const c = await h['connections:save']({
      organizationUrl: `${server.url}/unreliablewitness`,
      project: 'Shellie',
      pat: 'p',
    });
    server.route('GET', '/unreliablewitness/_apis/connectionData', {
      status: 401,
      body: {},
    });
    await expect(h['connections:verify'](c.id)).rejects.toThrow();
    expect((await h['connections:list']())[0].status).toBe('unauthorized');
    routeHealthyOrg(server);
    expect((await h['connections:verify'](c.id)).status).toBe('ok');
  });
  it('setup:check reads a connection without writing it', async () => {
    const { h, server, broadcasts } = await harness(fakeCrypto(), {
      runProbe: async () => ({ code: 1, stdout: '' }),
    });
    routeHealthyOrg(server);
    const c = await h['connections:save']({
      organizationUrl: `${server.url}/unreliablewitness`,
      project: 'Shellie',
      pat: 'p',
    });
    server.route('GET', '/unreliablewitness/_apis/connectionData', {
      status: 401,
      body: {},
    });
    broadcasts.length = 0;
    const refused = await h['setup:check'](true);
    expect(refused.checks.find((x) => x.id === `ado:${c.id}`)?.state).toBe(
      'refused',
    );
    expect((await h['connections:list']())[0].status).toBe('ok');
    routeHealthyOrg(server);
    const ok = await h['setup:check'](true);
    expect(ok.checks.find((x) => x.id === `ado:${c.id}`)?.state).toBe('ok');
    expect((await h['connections:list']())[0].status).toBe('ok');
    expect(broadcasts.map((b) => b.event)).not.toContain('connections:changed');
  });
  it('a sign-in proved good again re-probes its setup line, so the project reports hear it', async () => {
    const { h, server, broadcasts } = await harness(fakeCrypto(), {
      runProbe: async () => ({ code: 1, stdout: '' }),
    });
    routeHealthyOrg(server);
    const c = await h['connections:save']({
      organizationUrl: `${server.url}/unreliablewitness`,
      project: 'Shellie',
      pat: 'p',
    });
    server.route('GET', '/unreliablewitness/_apis/connectionData', {
      status: 401,
      body: {},
    });
    await h['setup:check'](true);
    routeHealthyOrg(server);
    broadcasts.length = 0;
    await h['connections:verify'](c.id);
    await vi.waitFor(() => {
      const last = broadcasts.filter((b) => b.event === 'setup:changed').at(-1)
        ?.payload as SetupReport | undefined;
      expect(last?.checks.find((x) => x.id === `ado:${c.id}`)?.state).toBe(
        'ok',
      );
    });
  });
  it('removing a connection unlinks its repos', async () => {
    const { h, server, added } = await harness();
    routeHealthyOrg(server);
    const c = await h['connections:save']({
      organizationUrl: `${server.url}/unreliablewitness`,
      project: 'Shellie',
      pat: 'p',
    });
    expect((await h['repos:setConnection'](added.id, c.id)).connectionId).toBe(
      c.id,
    );
    await h['connections:remove'](c.id);
    expect((await h['repos:list']())[0].connectionId).toBeNull();
    await expect(h['repos:setConnection'](added.id, 'ghost')).rejects.toThrow(
      /Unknown connection/,
    );
  });
});

describe('handlers: a connection a build needs', () => {
  it('is not removed, and its repositories stay linked', async () => {
    let why: string | null = 'Take the task over first.';
    const { h, server, added } = await harness(undefined, {
      builds: {
        whyNotFinish: () => null,
        reportOf: () => null,
        whyNotDisconnect: async () => why,
        discarding: async () => () => undefined,
      },
    });
    routeHealthyOrg(server);
    const c = await h['connections:save']({
      organizationUrl: `${server.url}/unreliablewitness`,
      project: 'Shellie',
      pat: 'p',
    });
    await h['repos:setConnection'](added.id, c.id);
    await expect(h['connections:remove'](c.id)).rejects.toThrow(why);
    expect((await h['repos:list']())[0].connectionId).toBe(c.id);
    why = null;
    await h['connections:remove'](c.id);
    expect((await h['repos:list']())[0].connectionId).toBeNull();
  });
});

describe('handlers: work items on start override', () => {
  it('repos:clearWorkItemOnStart removes the override', async () => {
    const { h, added, broadcasts } = await harness();
    await h['repos:setWorkItemOnStart'](added.id, {
      moveToInProgress: false,
      assignToMe: true,
      stateOverrides: {},
    });
    broadcasts.length = 0;
    const cleared = await h['repos:clearWorkItemOnStart'](added.id);
    expect(cleared.workItemOnStart).toBeUndefined();
    expect((await h['repos:list']())[0].workItemOnStart).toBeUndefined();
    expect(broadcasts.map((b) => b.event)).toContain('repos:changed');
  });
});

describe('handlers: removing a connection and its brains', () => {
  it('removing a connection archives its brains', async () => {
    const b = await brainServices();
    const { h, server, broadcasts } = await harness(fakeCrypto(), {
      brain: b.brain,
    });
    routeHealthyOrg(server);
    const c = await h['connections:save']({
      organizationUrl: `${server.url}/unreliablewitness`,
      project: 'Shellie',
      pat: 'p',
    });
    const mine = await b.add({
      connectionId: c.id,
      project: 'Shellie',
      name: 'Mine',
    });
    const second = await b.add({
      connectionId: c.id,
      project: 'Shellie',
      name: 'Second',
    });
    const other = await b.add({
      connectionId: 'other',
      project: 'Else',
      name: 'Other',
    });
    broadcasts.length = 0;
    await h['connections:remove'](c.id);
    expect(b.store.get(mine.id)?.archived).toBe(true);
    expect(b.store.get(second.id)?.archived).toBe(true);
    expect(b.store.get(other.id)?.archived).toBe(false);
    // Open brain views (nav, Brain page, Project > Brains) reload and see them archived.
    expect(
      broadcasts
        .filter((x) => x.event === 'brain:changed')
        .map((x) => x.payload),
    ).toEqual([{ brainId: mine.id }, { brainId: second.id }]);
  });
});

describe('handlers: connections:probe and connections:saveMany', () => {
  const authFor = (pat: string) =>
    `Basic ${Buffer.from(`:${pat}`).toString('base64')}`;
  const routeOrg = (server: AdoServer, org = 'uw') => {
    server.route('GET', `/${org}/_apis/connectionData`, {
      body: {
        authenticatedUser: {
          providerDisplayName: 'Dries Hoebeke',
          properties: { Account: { $value: 'dries@example.com' } },
        },
      },
    });
    server.route('GET', `/${org}/_apis/projects`, {
      body: {
        value: [
          { id: 'p1', name: 'Shellie' },
          { id: 'p2', name: 'Webshop' },
          { id: 'p3', name: 'Infra' },
        ],
      },
    });
  };
  const onStart = {
    moveToInProgress: false,
    assignToMe: true,
    stateOverrides: {},
  };

  it('probe returns the user and the projects for a new token', async () => {
    const { h, server } = await harness();
    routeOrg(server);
    expect(
      await h['connections:probe']({
        organizationUrl: `${server.url}/uw/`,
        pat: ' secret-pat ',
      }),
    ).toEqual({
      user: 'Dries Hoebeke',
      uniqueName: 'dries@example.com',
      projects: [
        { id: 'p1', name: 'Shellie' },
        { id: 'p2', name: 'Webshop' },
        { id: 'p3', name: 'Infra' },
      ],
      canListProjects: true,
    });
    expect(server.requests.every((r) => r.auth === authFor('secret-pat'))).toBe(
      true,
    );
    expect(await h['connections:list']()).toEqual([]);
  });

  it('probe says in words that the organization does not exist', async () => {
    const { h, server } = await harness();
    server.route('GET', '/nope/_apis/connectionData', {
      status: 404,
      body: {},
    });
    await expect(
      h['connections:probe']({
        organizationUrl: `${server.url}/nope`,
        pat: 'p',
      }),
    ).rejects.toThrow(
      'Azure DevOps has no organization with that name. Check the organization URL.',
    );
  });

  it('probe signs in but cannot list projects on a 403 for projects alone', async () => {
    const { h, server } = await harness();
    routeOrg(server);
    server.route('GET', '/uw/_apis/projects', { status: 403, body: {} });
    expect(
      await h['connections:probe']({
        organizationUrl: `${server.url}/uw`,
        pat: 'p',
      }),
    ).toMatchObject({
      user: 'Dries Hoebeke',
      projects: [],
      canListProjects: false,
    });
  });

  it('probe reports a refused token with its status only, never the URL or token', async () => {
    const events: [string, unknown][] = [];
    const { h, server } = await harness(fakeCrypto(), {
      telemetry: {
        ...NoopTelemetry,
        event: (name, props) => events.push([name, props]),
      },
    });
    server.route('GET', '/uw/_apis/connectionData', { status: 401, body: {} });
    await expect(
      h['connections:probe']({
        organizationUrl: `${server.url}/uw`,
        pat: 'bad',
      }),
    ).rejects.toThrow(/rejected the token/);
    expect(events).toContainEqual(['connection.probeFailed', { status: 401 }]);
  });

  it("probe reuses a connection's stored token and organization when given its id", async () => {
    const { h, server } = await harness();
    routeHealthyOrg(server, 'uw');
    routeOrg(server);
    const c = await h['connections:save']({
      organizationUrl: `${server.url}/uw`,
      project: 'Shellie',
      pat: 'stored-pat',
    });
    server.requests.length = 0;
    const result = await h['connections:probe']({
      organizationUrl: 'https://dev.azure.com/elsewhere',
      connectionId: c.id,
    });
    expect(result.projects).toHaveLength(3);
    expect(server.requests.length).toBeGreaterThan(0);
    expect(server.requests.every((r) => r.auth === authFor('stored-pat'))).toBe(
      true,
    );
  });

  it('saveMany saves one connection per new project with the on-start options and skips existing ones', async () => {
    const { h, server } = await harness();
    routeOrg(server);
    for (const p of ['Shellie', 'Webshop', 'Infra'])
      server.route('GET', `/uw/_apis/projects/${p}`, { body: { name: p } });
    const first = await h['connections:saveMany']({
      organizationUrl: `${server.url}/uw`,
      pat: 'secret-pat',
      projects: ['Shellie', 'Webshop'],
      workItemOnStart: onStart,
      provider: 'azure-devops',
    });
    // The name is the organization; every screen shows the project next to it.
    expect(first.map((c) => [c.name, c.project])).toEqual([
      ['uw', 'Shellie'],
      ['uw', 'Webshop'],
    ]);
    expect(first[0]).toMatchObject({
      project: 'Shellie',
      status: 'ok',
      user: 'Dries Hoebeke',
      userUniqueName: 'dries@example.com',
      provider: 'azure-devops',
      workItemOnStart: onStart,
    });
    server.requests.length = 0;
    const again = await h['connections:saveMany']({
      organizationUrl: `${server.url}/uw`,
      connectionId: first[0].id,
      projects: ['Shellie', 'Infra'],
      workItemOnStart: onStart,
      provider: 'azure-devops',
    });
    expect(again.map((c) => [c.name, c.project])).toEqual([['uw', 'Infra']]);
    expect(server.requests.every((r) => r.auth === authFor('secret-pat'))).toBe(
      true,
    );
    expect((await h['connections:list']()).map((c) => c.project)).toEqual([
      'Shellie',
      'Webshop',
      'Infra',
    ]);
  });

  it('clears a No-tracker choice once a connection is saved, and keeps it when nothing was saved', async () => {
    const { h, server, settings } = await harness();
    routeOrg(server);
    server.route('GET', '/uw/_apis/projects/Shellie', {
      body: { name: 'Shellie' },
    });
    const none = {
      ...settings.get(),
      onboarding: { ...settings.get().onboarding, tracker: 'none' as const },
    };
    await settings.save(none);
    expect(
      await h['connections:saveMany']({
        organizationUrl: `${server.url}/uw`,
        pat: 'p',
        projects: [],
        workItemOnStart: onStart,
        provider: 'azure-devops',
      }),
    ).toEqual([]);
    expect(settings.get().onboarding.tracker).toBe('none');
    await h['connections:saveMany']({
      organizationUrl: `${server.url}/uw`,
      pat: 'p',
      projects: ['Shellie'],
      workItemOnStart: onStart,
      provider: 'azure-devops',
    });
    expect(settings.get().onboarding.tracker).toBeNull();
    expect(settings.get().onboarding.agentsCheckedAt).toBe(
      none.onboarding.agentsCheckedAt,
    );
    await settings.save(none);
    await h['connections:save']({
      organizationUrl: `${server.url}/uw`,
      project: 'Shellie',
      pat: 'p',
    });
    expect(settings.get().onboarding.tracker).toBeNull();
  });

  it('repos:add leaves the on-start options to the project: the repo stores none', async () => {
    const { h, server } = await harness();
    routeOrg(server);
    server.route('GET', '/uw/_apis/projects/Shellie', {
      body: { name: 'Shellie' },
    });
    const [c] = await h['connections:saveMany']({
      organizationUrl: `${server.url}/uw`,
      pat: 'p',
      projects: ['Shellie'],
      workItemOnStart: onStart,
      provider: 'azure-devops',
    });
    const repo = await h['repos:add'](makeRepo('onstart'), {
      connectionId: c.id,
    });
    expect(repo.workItemOnStart).toBeUndefined();
    const unlinked = await h['repos:add'](makeRepo('onstart-none'));
    expect(unlinked.workItemOnStart).toBeUndefined();
  });
});

describe('handlers: connection robustness', () => {
  it('validates before any network call', async () => {
    const { h, server } = await harness();
    await expect(
      h['connections:save']({
        organizationUrl: `${server.url}/unreliablewitness`,
        project: ' ',
        pat: 'secret',
      }),
    ).rejects.toThrow(/project/);
    expect(server.requests).toHaveLength(0);
  });
  it('keeps the original error when the connection disappears mid-call', async () => {
    const { h, server, connections } = await harness();
    routeHealthyOrg(server);
    const c = await h['connections:save']({
      organizationUrl: `${server.url}/unreliablewitness`,
      project: 'Shellie',
      pat: 'p',
    });
    server.route('POST', '/unreliablewitness/Shellie/_apis/wit/wiql', () => {
      void connections.remove(c.id);
      return { status: 401, body: {} };
    });
    await expect(
      h['workItems:search'](c.id, {
        scope: 'mine',
        text: '',
        screen: 'picker',
      }),
    ).rejects.toThrow(/rejected the token/);
  });
  it('an undecryptable stored token flips the status without a network call', async () => {
    let broken = false;
    const base = fakeCrypto();
    const { h, server, connections } = await harness({
      ...base,
      decrypt: async (b) => {
        if (broken) throw new Error('decrypt failed');
        return base.decrypt(b);
      },
    });
    const c = await connections.save({
      organizationUrl: `${server.url}/unreliablewitness`,
      project: 'Shellie',
      pat: 'p',
    });
    broken = true;
    await expect(
      h['workItems:search'](c.id, {
        scope: 'mine',
        text: '',
        screen: 'picker',
      }),
    ).rejects.toThrow(/could not be decrypted/);
    expect((await h['connections:list']())[0].status).toBe('unauthorized');
    expect(server.requests).toHaveLength(0);
  });
});

describe('handlers: work items', () => {
  it('returns the current iteration and search results through the connection', async () => {
    const { h, server } = await harness();
    routeHealthyOrg(server);
    const c = await h['connections:save']({
      organizationUrl: `${server.url}/unreliablewitness`,
      project: 'Shellie',
      pat: 'p',
    });
    expect(await h['workItems:currentIteration'](c.id)).toEqual({
      id: 'it-1',
      path: 'Shellie\\Sprint 1',
      name: 'Sprint 1',
      startDate: null,
      finishDate: null,
      timeframe: 'current',
    });
    const items = await h['workItems:search'](c.id, {
      scope: 'sprint',
      text: '',
      screen: 'picker',
    });
    expect(items.map((i) => i.id)).toEqual(['5']);
    const wiql = server.requests.find((r) => r.method === 'POST');
    expect(JSON.parse(wiql!.body).query).toContain(
      "[System.IterationPath] = 'Shellie\\Sprint 1'",
    );
  });
  it('names the screen a search came from in its event, never the text', async () => {
    const tel = telemetryEvents();
    const { h, server } = await harness(fakeCrypto(), {
      telemetry: tel.telemetry,
    });
    routeHealthyOrg(server);
    const c = await h['connections:save']({
      organizationUrl: `${server.url}/unreliablewitness`,
      project: 'Shellie',
      pat: 'p',
    });
    await h['workItems:search'](c.id, {
      scope: 'mine',
      text: 'login bug',
      screen: 'issues',
    });
    expect(tel.named('workItems.search')).toEqual([
      [
        'workItems.search',
        { scope: 'mine', hasText: true, screen: 'issues' },
        undefined,
      ],
    ]);
  });
  describe('with a tracker that has no sprints', () => {
    async function withoutSprints() {
      const hx = await harness();
      routeHealthyOrg(hx.server);
      const c = await hx.h['connections:save']({
        organizationUrl: `${hx.server.url}/unreliablewitness`,
        project: 'Shellie',
        pat: 'p',
      });
      const real = hx.services.trackers.tracker(c.id);
      const bare = Object.create(real, { sprints: { value: null } });
      vi.spyOn(hx.services.trackers, 'tracker').mockReturnValue(bare);
      return { hx, id: c.id };
    }
    it('has no current iteration', async () => {
      const { hx, id } = await withoutSprints();
      expect(await hx.h['workItems:currentIteration'](id)).toBeNull();
    });
    it('finds nothing in a sprint scope', async () => {
      const { hx, id } = await withoutSprints();
      expect(
        await hx.h['workItems:search'](id, {
          scope: 'sprint',
          text: '',
          screen: 'picker',
        }),
      ).toEqual([]);
    });
    it('shows an empty sprint', async () => {
      const { hx, id } = await withoutSprints();
      expect(await hx.h['workItems:sprint'](id)).toEqual({
        iteration: null,
        rows: [],
      });
    });
    it('lists no iterations', async () => {
      const { hx, id } = await withoutSprints();
      expect(await hx.h['workItems:iterations'](id)).toEqual([]);
    });
  });
  it('a 401 during search marks the connection unauthorized and broadcasts', async () => {
    const { h, server, broadcasts } = await harness();
    routeHealthyOrg(server);
    const c = await h['connections:save']({
      organizationUrl: `${server.url}/unreliablewitness`,
      project: 'Shellie',
      pat: 'p',
    });
    broadcasts.length = 0;
    server.route('POST', '/unreliablewitness/Shellie/_apis/wit/wiql', {
      status: 401,
      body: {},
    });
    await expect(
      h['workItems:search'](c.id, {
        scope: 'mine',
        text: '',
        screen: 'picker',
      }),
    ).rejects.toThrow(/rejected the token/);
    expect((await h['connections:list']())[0].status).toBe('unauthorized');
    expect(broadcasts.some((b) => b.event === 'connections:changed')).toBe(
      true,
    );
  });
});

describe('handlers: sprint, types and live work items', () => {
  const save = async (hx: Awaited<ReturnType<typeof harness>>) => {
    routeHealthyOrg(hx.server);
    return hx.h['connections:save']({
      organizationUrl: `${hx.server.url}/unreliablewitness`,
      project: 'Shellie',
      pat: 'p',
    });
  };
  it('returns the sprint rows through the connection', async () => {
    const hx = await harness();
    const c = await save(hx);
    const sprint = await hx.h['workItems:sprint'](c.id);
    expect(sprint.iteration?.name).toBe('Sprint 1');
    expect(sprint.rows.map((r) => [r.item.id, r.item.title, r.depth])).toEqual([
      ['5', 'Five', 0],
    ]);
  });
  it('lists the iterations and returns the rows of a chosen one', async () => {
    const hx = await harness();
    const c = await save(hx);
    hx.server.route(
      'GET',
      '/unreliablewitness/Shellie/_apis/work/teamsettings/iterations',
      {
        body: {
          value: [
            {
              id: 'it-1',
              name: 'Sprint 1',
              path: 'Shellie\\Sprint 1',
              attributes: { timeFrame: 'current' },
            },
            {
              id: 'it-2',
              name: 'Sprint 2',
              path: 'Shellie\\Sprint 2',
              attributes: { timeFrame: 'future' },
            },
          ],
        },
      },
    );
    hx.server.route(
      'GET',
      '/unreliablewitness/Shellie/_apis/work/teamsettings/iterations/it-2/workitems',
      {
        body: {
          workItemRelations: [{ rel: null, source: null, target: { id: 5 } }],
        },
      },
    );
    const list = await hx.h['workItems:iterations'](c.id);
    expect(list.map((i) => [i.id, i.timeframe])).toEqual([
      ['it-1', 'current'],
      ['it-2', 'future'],
    ]);
    expect(hx.server.requests.at(-1)?.path).not.toContain('$timeframe');
    const sprint = await hx.h['workItems:sprint'](c.id, 'it-2');
    expect(sprint.iteration?.name).toBe('Sprint 2');
    expect(sprint.rows.map((r) => r.item.id)).toEqual(['5']);
  });
  it("lists the sprints of all my teams and loads one from that team's scope", async () => {
    const hx = await harness();
    const c = await save(hx);
    const team = (name: string) =>
      `/unreliablewitness/Shellie/${name}/_apis/work/teamsettings/iterations`;
    hx.server.route('GET', '/unreliablewitness/_apis/projects/Shellie/teams', {
      body: {
        value: [
          { id: 'ta', name: 'Team A' },
          { id: 'tb', name: 'Team B' },
        ],
      },
    });
    hx.server.route('GET', team('Team%20A'), {
      body: { value: [{ id: 'it-1', name: 'A 1', path: 'Shellie\\A 1' }] },
    });
    hx.server.route('GET', team('Team%20B'), {
      body: { value: [{ id: 'it-2', name: 'B 2', path: 'Shellie\\B 2' }] },
    });
    hx.server.route('GET', `${team('Team%20B')}/it-2/workitems`, {
      body: {
        workItemRelations: [{ rel: null, source: null, target: { id: 5 } }],
      },
    });
    const list = await hx.h['workItems:iterations'](c.id);
    expect(list.map((i) => [i.team?.name, i.id])).toEqual([
      ['Team A', 'it-1'],
      ['Team B', 'it-2'],
    ]);
    const sprint = await hx.h['workItems:sprint'](c.id, 'it-2', 'Team B');
    expect(sprint.iteration?.name).toBe('B 2');
    expect(sprint.rows.map((r) => r.item.id)).toEqual(['5']);
  });
  it('a 401 on the sprint marks the connection unauthorized', async () => {
    const hx = await harness();
    const c = await save(hx);
    hx.server.route(
      'GET',
      '/unreliablewitness/Shellie/_apis/work/teamsettings/iterations',
      { status: 401, body: {} },
    );
    await expect(hx.h['workItems:sprint'](c.id)).rejects.toThrow(
      /rejected the token/,
    );
    expect((await hx.h['connections:list']())[0].status).toBe('unauthorized');
  });
  it('loads the types with icons as data URLs once per connection, and retries after a failure', async () => {
    const hx = await harness();
    const c = await save(hx);
    hx.server.route(
      'GET',
      '/unreliablewitness/Shellie/_apis/wit/workitemtypes',
      {
        status: 500,
        body: {},
      },
    );
    await expect(hx.h['workItems:types'](c.id)).rejects.toThrow();
    hx.server.route(
      'GET',
      '/unreliablewitness/Shellie/_apis/wit/workitemtypes',
      {
        body: {
          value: [
            {
              name: 'Task',
              color: 'A4880A',
              icon: {
                url: `${hx.server.url}/unreliablewitness/_apis/wit/workItemIcons/icon_check_box`,
              },
              states: [
                { name: 'Done', color: '339933', category: 'Completed' },
              ],
            },
          ],
        },
      },
    );
    hx.server.route('GET', '/unreliablewitness/_apis/wit/workItemIcons/', {
      raw: '<svg/>',
      headers: { 'content-type': 'image/svg+xml' },
    });
    const types = await hx.h['workItems:types'](c.id);
    expect(types).toEqual([
      {
        name: 'Task',
        color: '#a4880a',
        icon: `data:image/svg+xml;base64,${Buffer.from('<svg/>').toString('base64')}`,
        states: [{ name: 'Done', color: '#339933', category: 'done' }],
      },
    ]);
    // The icon came from under the organization itself, so it carried the PAT.
    const icon = hx.server.requests.find((r) =>
      r.path.startsWith('/unreliablewitness/_apis/wit/workItemIcons/'),
    );
    expect(icon!.auth).toBe(`Basic ${Buffer.from(':p').toString('base64')}`);
    const before = hx.server.requests.length;
    expect(await hx.h['workItems:types'](c.id)).toEqual(types);
    expect(hx.server.requests.length).toBe(before);
  });
  it('stops decrypting a token that failed to decrypt until it is saved again', async () => {
    const plain = fakeCrypto();
    let broken = false;
    let decrypts = 0;
    const hx = await harness({
      ...plain,
      decrypt: async (b) => {
        decrypts++;
        if (broken) throw new Error('keychain changed');
        return plain.decrypt(b);
      },
    });
    const c = await save(hx);
    broken = true;
    decrypts = 0;
    const before = hx.server.requests.length;
    await expect(hx.h['workItems:types'](c.id)).rejects.toThrow(
      /could not be decrypted/,
    );
    await expect(hx.h['workItems:types'](c.id)).rejects.toThrow(
      /could not be decrypted/,
    );
    expect(decrypts).toBe(1);
    expect(hx.server.requests.length).toBe(before);
    expect((await hx.h['connections:list']())[0].status).toBe('unauthorized');
    broken = false;
    await hx.h['connections:save']({
      id: c.id,
      organizationUrl: `${hx.server.url}/unreliablewitness`,
      project: 'Shellie',
      pat: 'p',
    });
    hx.server.route(
      'GET',
      '/unreliablewitness/Shellie/_apis/wit/workitemtypes',
      { body: { value: [] } },
    );
    expect(await hx.h['workItems:types'](c.id)).toEqual([]);
    expect(decrypts).toBe(2);
  });
  it('gets one work item live, or null when it is gone', async () => {
    const hx = await harness();
    const c = await save(hx);
    expect(await hx.h['workItems:get'](c.id, '5')).toMatchObject({
      id: '5',
      state: 'To Do',
    });
    expect(await hx.h['workItems:get'](c.id, '5')).toHaveProperty(
      'remainingWork',
    );
    hx.server.route('GET', '/unreliablewitness/_apis/wit/workitems', {
      body: { value: [null] },
    });
    expect(await hx.h['workItems:get'](c.id, '5')).toBeNull();
    expect(await hx.h['workItems:get'](c.id, 'x')).toBeNull();
  });
  it("asks for the item in the place the caller gives, else the connection's project", async () => {
    const hx = await harness();
    const c = await save(hx);
    const list = vi.fn().mockResolvedValue([]);
    const real = hx.services.trackers.tracker(c.id);
    const fake = Object.create(real, {
      items: { value: { ...real.items, list } },
    });
    vi.spyOn(hx.services.trackers, 'tracker').mockReturnValue(fake);
    await hx.h['workItems:get'](c.id, '5', 'web');
    expect(list).toHaveBeenLastCalledWith('web', [5]);
    await hx.h['workItems:get'](c.id, '5', null);
    expect(list).toHaveBeenLastCalledWith('Shellie', [5]);
    await hx.h['workItems:get'](c.id, '5');
    expect(list).toHaveBeenLastCalledWith('Shellie', [5]);
  });
});

describe('handlers: work item robustness', () => {
  it('a successful call heals a stale unreachable status and broadcasts', async () => {
    const { h, server, broadcasts, connections } = await harness();
    routeHealthyOrg(server);
    const c = await h['connections:save']({
      organizationUrl: `${server.url}/unreliablewitness`,
      project: 'Shellie',
      pat: 'p',
    });
    await connections.setStatus(c.id, 'unreachable');
    broadcasts.length = 0;
    await h['workItems:search'](c.id, {
      scope: 'mine',
      text: '',
      screen: 'picker',
    });
    expect(connections.get(c.id)).toMatchObject({
      status: 'ok',
      user: 'Dries Hoebeke',
    });
    expect(broadcasts.some((b) => b.event === 'connections:changed')).toBe(
      true,
    );
  });
  it('a neutral TrackerError sets the connection status as an AdoError does', async () => {
    const { h, server, connections } = await harness();
    routeHealthyOrg(server);
    const c = await h['connections:save']({
      organizationUrl: `${server.url}/unreliablewitness`,
      project: 'Shellie',
      pat: 'p',
    });
    const spy = vi.spyOn(AdoClient.prototype, 'searchWorkItems');
    spy.mockRejectedValueOnce(new TrackerError('unauthorized', 'no', 401));
    await expect(
      h['workItems:search'](c.id, {
        scope: 'mine',
        text: '',
        screen: 'picker',
      }),
    ).rejects.toThrow('no');
    expect(connections.get(c.id).status).toBe('unauthorized');
    spy.mockRejectedValueOnce(new TrackerError('unreachable', 'down'));
    await expect(
      h['workItems:search'](c.id, {
        scope: 'mine',
        text: '',
        screen: 'picker',
      }),
    ).rejects.toThrow('down');
    expect(connections.get(c.id).status).toBe('unreachable');
    spy.mockRestore();
  });
  it('sprint scope without a current iteration returns nothing and skips wiql', async () => {
    const { h, server } = await harness();
    routeHealthyOrg(server);
    const c = await h['connections:save']({
      organizationUrl: `${server.url}/unreliablewitness`,
      project: 'Shellie',
      pat: 'p',
    });
    server.route(
      'GET',
      '/unreliablewitness/Shellie/_apis/work/teamsettings/iterations',
      { body: { value: [] } },
    );
    server.requests.length = 0;
    expect(
      await h['workItems:search'](c.id, {
        scope: 'sprint',
        text: '',
        screen: 'picker',
      }),
    ).toEqual([]);
    expect(server.requests.some((r) => r.path.includes('/wiql'))).toBe(false);
  });
  it('prunes repo links to connections that no longer exist', async () => {
    const { h, services, added, connections } = await harness();
    await services.repos.setConnection(added.id, 'gone');
    expect(
      await pruneDanglingConnectionLinks(services.repos, connections),
    ).toBe(1);
    expect(services.repos.get(added.id).connectionId).toBeNull();
    expect(
      await pruneDanglingConnectionLinks(services.repos, connections),
    ).toBe(0);
    expect(await h['repos:list']()).toHaveLength(1);
  });
});

describe('handlers: shell', () => {
  it('opens Confluence pages and where its tokens are made', async () => {
    const { h, opened } = await harness();
    const urls = [
      'https://acme.atlassian.net/wiki/spaces/HB/pages/10',
      'https://id.atlassian.com/manage-profile/security/api-tokens',
    ];
    for (const url of urls) await h['shell:openExternal'](url);
    expect(opened).toEqual(urls);
    for (const bad of [
      'https://atlassian.net.evil.example/x',
      'https://evilatlassian.net/x',
      'https://api.atlassian.com/x',
    ])
      await expect(h['shell:openExternal'](bad)).rejects.toThrow(/not allowed/);
  });

  it('opens only Azure DevOps urls', async () => {
    const { h, opened } = await harness();
    await h['shell:openExternal'](
      'https://dev.azure.com/unreliablewitness/Shellie/_workitems/edit/5',
    );
    await h['shell:openExternal'](
      'https://contoso.visualstudio.com/P/_workitems/edit/1',
    );
    await expect(
      h['shell:openExternal']('https://evil.example/x'),
    ).rejects.toThrow(/not allowed/);
    await expect(
      h['shell:openExternal']('javascript:alert(1)'),
    ).rejects.toThrow(/not allowed/);
    for (const bad of [
      'http://dev.azure.com/o/x',
      'https://dev.azure.com.evil.com/x',
      'https://evil@dev.azure.com/x',
      'https://dev.azure.com:8443/x',
    ])
      await expect(h['shell:openExternal'](bad)).rejects.toThrow(/not allowed/);
    expect(opened).toHaveLength(2);
  });

  it('opens any github.com page over https: issues, pull requests, sign-in, tokens, releases (#132)', async () => {
    const { h, opened } = await harness();
    const good = [
      'https://github.com/acme/web/issues/4',
      'https://github.com/acme/web/pull/12',
      'https://github.com/login/device',
      'https://github.com/settings/tokens/new?scopes=repo,project,workflow&description=Shellie',
      'https://github.com/UnreliableWitness/Shellie/releases/tag/v1.2.3',
    ];
    for (const url of good) await h['shell:openExternal'](url);
    for (const bad of [
      'http://github.com/acme/web/issues/4',
      'https://github.com.evil.example/acme/web',
      'https://evilgithub.com/acme/web',
      'https://evil@github.com/acme/web',
      'https://user:pass@github.com/acme/web',
      'https://github.com:8443/acme/web',
      'https://gist.github.com/x',
      'https://api.github.com/user',
    ])
      await expect(h['shell:openExternal'](bad)).rejects.toThrow(/not allowed/);
    expect(opened).toEqual(good);
  });
});

describe('handlers: shell, install pages', () => {
  it('opens exactly the install pages Shellie names: every tool a repository can need, every setup vendor', async () => {
    const { h, opened } = await harness();
    const good = [
      ...KNOWN_TOOLS.map((t) => t.installUrl),
      ...Object.values(MANUAL_URLS),
    ];
    for (const url of good) await h['shell:openExternal'](url);
    for (const bad of [
      'https://nodejs.org/en/download?evil=1',
      'https://go.dev/dl/x',
      'https://adoptium.net.evil.example/',
    ])
      await expect(h['shell:openExternal'](bad)).rejects.toThrow(/not allowed/);
    expect(opened).toEqual(good);
  });
});

describe('handlers: usage', () => {
  it('starts every task terminal with the telemetry env', async () => {
    const hx = await harness();
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](hx.input({ openShell: false }));
    await done;
    const def = await hx.h['terminals:open'](t.id, {
      kind: 'run',
      label: 'env',
      command: `${isWindows ? 'Write-Output' : 'echo'} "T=${envRef('OTEL_RESOURCE_ATTRIBUTES')} E=${envRef('OTEL_EXPORTER_OTLP_LOGS_ENDPOINT')} C=${envRef('CLAUDE_CODE_ENABLE_TELEMETRY')}"; ${sleepCmd(5)}`,
    });
    await vi.waitFor(
      async () =>
        expect(await hx.h['terminals:buffer'](def.id)).toContain(
          `T=shellie.task.id=${t.id} E=http://127.0.0.1:4319/v1/logs C=1`,
        ),
      { timeout: 10_000 },
    );
    hx.terminals.killAllForTask(t.id);
  });

  it('opens a Copilot CLI terminal with the platform command', async () => {
    const base = testPlatform();
    const platform = {
      ...base,
      copilotCommand: () =>
        base.shellCommand(`${echoCmd('copilot-started')}; ${sleepCmd(5)}`),
    };
    const hx = await harness(fakeCrypto(), { platform });
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](
      hx.input({ openShell: false, openCopilot: true }),
    );
    await done;
    const def = hx.store.state.tasks[0].terminals.find(
      (x) => x.kind === 'copilot',
    );
    expect(def?.label).toBe('Copilot CLI');
    await vi.waitFor(
      async () =>
        expect(await hx.h['terminals:buffer'](def!.id)).toContain(
          'copilot-started',
        ),
      { timeout: 10_000 },
    );
    hx.terminals.killAllForTask(t.id);
  });

  it('opens an OpenCode tab at setup when asked', async () => {
    const base = testPlatform();
    const platform = {
      ...base,
      opencodeCommand: () =>
        base.shellCommand(`${echoCmd('opencode-started')}; ${sleepCmd(5)}`),
    };
    const hx = await harness(fakeCrypto(), { platform });
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](
      hx.input({ openShell: false, openOpencode: true }),
    );
    await done;
    const def = hx.store.state.tasks[0].terminals.find(
      (x) => x.kind === 'opencode',
    );
    expect(def?.label).toBe('OpenCode');
    await vi.waitFor(
      async () =>
        expect(await hx.h['terminals:buffer'](def!.id)).toContain(
          'opencode-started',
        ),
      { timeout: 10_000 },
    );
    hx.terminals.killAllForTask(t.id);
  });

  it('keeps why a task is on another agent, only while it opens that agent', async () => {
    const hx = await harness();
    const agentMoved = {
      from: 'claude',
      to: 'opencode',
      vendor: 'claude',
      why: 'used',
    } as const;
    const make = async (id: string, o: object) => {
      const done = hx.setupDone();
      const base = hx.input({ openShell: false, agentMoved, ...o });
      const t = await hx.h['tasks:create']({
        ...base,
        branch: `${base.branch}-${id}`,
        workItem: { ...base.workItem!, id },
      });
      await done;
      hx.terminals.killAllForTask(t.id);
      return t.setup;
    };
    expect(await make('901', { openOpencode: true })).toMatchObject({
      agentMoved,
    });
    expect(await make('902', { openOpencode: false })).not.toHaveProperty(
      'agentMoved',
    );
    // From a window that sends something else: the task starts, without it.
    expect(
      await make('903', { openOpencode: true, agentMoved: { to: 'x' } }),
    ).not.toHaveProperty('agentMoved');
  });

  it('opens each agent’s tab with its model, and keeps none for an agent that opens no tab', async () => {
    const hx = await harness();
    const done = hx.setupDone();
    const t = await hx.h['tasks:create']({
      ...hx.input({ openShell: false, startClaude: true }),
      agentModels: { claude: 'opus', codex: 'gpt-6.3-astra' },
    });
    await done;
    const now = (await hx.h['tasks:list']()).find((x) => x.id === t.id)!;
    expect(now.setup.agentModels).toEqual({ claude: 'opus' });
    expect(now.terminals.find((x) => x.kind === 'claude')?.model).toBe('opus');
    hx.terminals.killAllForTask(t.id);
  });

  it('summarises, toggles billable, exports CSV and broadcasts changes', async () => {
    const hx = await harness();
    await hx.usage.add({
      id: 'a',
      taskId: 'tx',
      tool: 'claude-code',
      sessionId: 's1',
      model: 'claude-opus-5-5',
      at: '2026-10-14T10:00:00.000Z',
      inputTokens: 1_000_000,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      fast: false,
    });
    expect(hx.broadcasts).toContainEqual({
      event: 'usage:changed',
      payload: { taskId: 'tx' },
    });
    expect((await hx.h['usage:task']('tx')).billable.costUsd).toBe(4);
    const after = await hx.h['usage:setBillable']('tx', 's1', false);
    expect(after.billable.costUsd).toBe(0);
    expect(await hx.h['usage:exportCsv']('tx')).toContain(
      ',s1,claude-opus-5-5,1000000,0,0,0,false,4,3.68,false,',
    );
  });

  it('task costs and Home’s figures come from the ledger when there is one', async () => {
    const rec = {
      id: 'l1',
      tool: 'claude-code',
      at: new Date().toISOString(),
      costEur: 4.5,
      billable: true,
      attribution: {
        level: 'task',
        taskId: 'tx',
        organization: 'https://dev.azure.com/x',
        project: 'P',
        workItemId: null,
        workItemTitle: null,
        workItemType: null,
        repo: 'r',
      },
    } as never;
    const hx = await harness(undefined, { ledgerRecords: () => [rec] });
    expect(await hx.h['usage:costs'](['tx'])).toEqual({ tx: 4.5 });
    expect((await hx.h['home:stats']('month')).costEur).toBe(4.5);
  });

  it('a task’s cost per tool comes from the ledger and adds up to its total; null for a task the ledger does not know', async () => {
    const of = (id: string, tool: string, costEur: number, billable = true) =>
      ({
        id,
        tool,
        at: new Date().toISOString(),
        costEur,
        billable,
        attribution: {
          level: 'task',
          taskId: 'tx',
          organization: 'https://dev.azure.com/x',
          project: 'P',
          workItemId: null,
          workItemTitle: null,
          workItemType: null,
          repo: 'r',
        },
      }) as never;
    const hx = await harness(undefined, {
      ledgerRecords: () => [
        of('l1', 'claude-code', 4.5),
        of('l2', 'opencode', 1.25),
        of('l3', 'claude-code', 0.5),
        of('l4', 'copilot-cli', 9, false),
      ],
    });
    expect(await hx.h['usage:costByTool']('tx')).toEqual({
      'claude-code': 5,
      'copilot-cli': 0,
      opencode: 1.25,
      codex: 0,
    });
    expect(await hx.h['usage:costs'](['tx'])).toEqual({ tx: 6.25 });
    expect(await hx.h['usage:costByTool']('nope')).toBeNull();
  });

  it('Week’s AI cost waits for the ledger to load', async () => {
    let records: unknown[] = [];
    let loaded!: () => void;
    const ready = new Promise<void>((resolve) => (loaded = resolve));
    const hx = await harness(undefined, {
      ledgerRecords: () => records as never,
      ledgerReady: () => ready,
    });
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](hx.input());
    await done;
    const monday = new Date();
    monday.setHours(0, 0, 0, 0);
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
    const weekStart = `${monday.getFullYear()}-${String(monday.getMonth() + 1).padStart(2, '0')}-${String(monday.getDate()).padStart(2, '0')}`;
    const week = hx.h['time:week'](weekStart);
    records = [
      {
        id: 'l1',
        tool: 'claude-code',
        at: new Date(monday.getTime() + 3_600_000).toISOString(),
        costEur: 2.5,
        billable: true,
        attribution: { level: 'task', taskId: t.id },
      },
    ];
    loaded();
    const row = (await week).rows.find((r) => r.taskId === t.id);
    expect(row?.aiPerDay).toEqual([2.5, 0, 0, 0, 0, 0, 0]);
  });

  it('saves the cost report as a CSV through a save dialog, with a byte order mark for Excel', async () => {
    const saved: { name: string; text: string }[] = [];
    const hx = await harness(undefined, {
      saveFile: async (name: string, text: string) => {
        saved.push({ name, text });
        return `/Users/me/Downloads/${name}`;
      },
    });
    const q = {
      from: '2026-11-01T00:00:00.000Z',
      to: '2026-12-01T00:00:00.000Z',
      groupBy: 'customer' as const,
      billableOnly: true,
    };
    expect(await hx.h['cost:saveCsv'](q, 'summary')).toEqual({
      path: '/Users/me/Downloads/shellie-cost-2026-11-01-summary.csv',
    });
    expect(saved[0].text.startsWith('\ufeffcustomer,project,')).toBe(true);
    expect(await hx.h['cost:saveCsv'](q, 'workItems')).toEqual({
      path: '/Users/me/Downloads/shellie-cost-2026-11-01-work-items.csv',
    });
    expect(
      saved[1].text.startsWith(
        '\ufeffcustomer,project,work item,title,type,person hours,',
      ),
    ).toBe(true);
    expect(saved[1].text.trimEnd().split('\n').at(-1)).toMatch(/^Total,/);
  });

  it('the cost report carries the time of a task that still exists, also with no AI request', async () => {
    const hx = await harness(fakeCrypto());
    const c = await hx.connections.save({
      organizationUrl: 'https://dev.azure.com/contoso',
      project: 'P',
      pat: 'p',
    });
    await hx.h['repos:setConnection'](hx.added.id, c.id);
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](hx.input({ openShell: false }));
    await done;
    const now = Date.now();
    await hx.services.time.addAgent(t.id, 'claude-code', [[now - 60_000, now]]);
    const rep = await hx.h['cost:report']({
      from: new Date(now - 3_600_000).toISOString(),
      to: new Date(now + 3_600_000).toISOString(),
      groupBy: 'task',
      billableOnly: true,
    });
    expect(rep.totals.time?.agentSeconds['claude-code']).toBe(60);
    expect(rep.rows).toHaveLength(1);
    expect(rep.rows[0]).toMatchObject({ requests: 0, costEur: 0, tasks: 1 });
    expect(rep.rows[0].time?.agentSeconds['claude-code']).toBe(60);
  });

  it('the cost report says how many Codex sessions of its period could not be counted', async () => {
    const hx = await harness(fakeCrypto(), {
      ledgerRecords: () => [],
      codexUncounted: () => [
        '2026-11-30T23:59:59.000Z',
        '2026-12-01T00:00:00.000Z',
        '2026-12-20T10:00:00.000Z',
        '2027-01-01T00:00:00.000Z',
      ],
    });
    const of = (from: string, to: string) =>
      hx.h['cost:report']({ from, to, groupBy: 'task', billableOnly: true });
    expect(
      (await of('2026-12-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z'))
        .codexUncounted,
    ).toBe(2);
    expect(
      await of('2026-10-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z'),
    ).not.toHaveProperty('codexUncounted');
  });

  it('the line shows a task with its hours, also while the tracker cannot be read', async () => {
    const hx = await harness(fakeCrypto(), {
      lineBots: async () => ({ builds: [], runs: [], triage: true }),
    });
    const c = await hx.connections.save({
      organizationUrl: 'https://dev.azure.com/contoso',
      project: 'P',
      pat: 'p',
    });
    await hx.h['repos:setConnection'](hx.added.id, c.id);
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](
      hx.input({
        openShell: false,
        workItem: {
          id: '412',
          type: 'Bug',
          title: 'Wrong VAT',
          url: null,
          project: 'P',
        },
      }),
    );
    await done;
    const now = Date.now();
    await hx.services.time.addAgent(t.id, 'claude-code', [
      [now - 3_600_000, now],
    ]);
    const line = await hx.h['line:get'](c.id);
    expect(line.items).toHaveLength(1);
    expect(line.items[0]).toMatchObject({
      number: '#412',
      stage: 'building',
      by: 'person',
      taskId: t.id,
      took: { agentSeconds: 3600, costEur: 0 },
    });
    expect(line.stages).toHaveLength(5);
    await expect(hx.h['line:get']('gone')).rejects.toThrow(
      'no longer connected',
    );
  });

  it('the line keeps its cost figures with the tracker read, and works them out again when fresh or old', async () => {
    const clock = { now: Date.now() };
    const records = vi.fn(() => []);
    const hx = await harness(fakeCrypto(), {
      now: () => clock.now,
      ledgerRecords: records,
      lineBots: async () => ({ builds: [], runs: [], triage: true }),
    });
    const c = await hx.connections.save({
      organizationUrl: 'https://dev.azure.com/contoso',
      project: 'P',
      pat: 'p',
    });
    await hx.h['repos:setConnection'](hx.added.id, c.id);
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](
      hx.input({
        openShell: false,
        workItem: {
          id: '412',
          type: 'Bug',
          title: 'Wrong VAT',
          url: null,
          project: 'P',
        },
      }),
    );
    await done;
    const now = Date.now();
    await hx.services.time.addAgent(t.id, 'claude-code', [
      [now - 3_600_000, now],
    ]);
    // Home and the Overview may ask at once: that is one read.
    const [first, same] = await Promise.all([
      hx.h['line:get'](c.id),
      hx.h['line:get'](c.id),
    ]);
    expect(same).toBe(first);
    expect(first.items[0].took).toMatchObject({ agentSeconds: 3600 });
    await hx.services.time.addAgent(t.id, 'claude-code', [
      [now - 7_200_000, now - 3_600_000],
    ]);
    records.mockClear();
    expect(await hx.h['line:get'](c.id)).toEqual(first);
    expect(records).not.toHaveBeenCalled();
    const fresh = await hx.h['line:get'](c.id, true);
    expect(records).toHaveBeenCalled();
    expect(fresh.items[0].took).toMatchObject({ agentSeconds: 7200 });
    records.mockClear();
    await hx.h['line:get'](c.id);
    expect(records).not.toHaveBeenCalled();
    clock.now += LINE_KEEP_MS;
    await hx.h['line:get'](c.id);
    expect(records).toHaveBeenCalled();
  });

  it('gets the budget view for the asked vendor and month', async () => {
    const view = vi.fn((vendor: string, offset: number) => ({
      vendor,
      offset,
    }));
    const hx = await harness(undefined, { budget: { view } as never });
    expect(await hx.h['budget:get']('copilot', -1)).toEqual({
      vendor: 'copilot',
      offset: -1,
    });
    expect(view).toHaveBeenCalledWith('copilot', -1);
  });

  it('gets today’s share of the budgets', async () => {
    const today = [{ vendor: 'openai', leftEur: 3 }];
    const hx = await harness(undefined, {
      budget: { today: () => today } as never,
    });
    expect(await hx.h['budget:today']()).toEqual(today);
  });

  it('reports the app version', async () => {
    const hx = await harness();
    expect(await hx.h['app:info']()).toEqual({
      version: '9.9.9',
      windowsBuild: null,
    });
  });

  it('saves settings, moves the receiver and reports a busy port', async () => {
    const hx = await harness();
    const s = await hx.h['settings:get']();
    await hx.h['settings:save']({ ...s, showSplash: !s.showSplash });
    expect(hx.broadcasts).toContainEqual({
      event: 'budget:changed',
      payload: {},
    });
    expect(hx.receiverStarts).toEqual([]);
    await hx.h['settings:save']({ ...s, receiverPort: 1999 });
    expect(hx.receiverStarts).toEqual([1999]);
    expect(await hx.h['usage:receiverStatus']()).toEqual({
      listening: false,
      port: 1999,
      error: 'Port 1999 is in use by another program',
      copilot: { records: 0, unreadable: 0 },
    });
    expect(
      hx.broadcasts.some(
        (b) =>
          b.event === 'notice' &&
          String((b.payload as { message: string }).message).includes('in use'),
      ),
    ).toBe(true);
    expect(hx.broadcasts).toContainEqual({
      event: 'usage:changed',
      payload: { taskId: '*' },
    });
    await expect(
      hx.h['settings:save']({ ...s, receiverPort: 80 }),
    ).rejects.toThrow();
  });

  it('lists the official rates read-only', async () => {
    const hx = await harness();
    const { rates, officialAsOf } = await hx.h['rates:list']();
    expect(officialAsOf).toBe('2026-10-14');
    expect(rates).toEqual(OFFICIAL_RATES);
  });

  it('Finish writes no AI cost fields and posts no usage comment', async () => {
    const hx = await harness();
    const { t } = await linkedTask(hx);
    await hx.h['tasks:finish'](t.id, {
      closeTerminals: true,
      removeWorktree: true,
      deleteBranch: true,
      confirmDiscardUnsaved: true,
    });
    await new Promise((r) => setTimeout(r, 200));
    expect(
      hx.server.requests.filter(
        (r) => r.method === 'PATCH' || r.path.includes('/comments'),
      ),
    ).toEqual([]);
    expect(hx.store.state.tasks[0]).toMatchObject({
      status: 'done',
      usageSyncedAt: null,
      usageCommentId: null,
    });
  });
});

describe('handlers: telemetry', () => {
  function recorder() {
    const items: {
      kind: string;
      name: string;
      props?: unknown;
      m?: unknown;
    }[] = [];
    const telemetry: Telemetry = {
      event: (name, props, m) => items.push({ kind: 'event', name, props, m }),
      pageView: (name) => items.push({ kind: 'pageView', name }),
      metric: (name, value, props) =>
        items.push({ kind: 'metric', name, props, m: value }),
      exception: (e, props) =>
        items.push({ kind: 'exception', name: String(e), props }),
      exceptionParts: (p) => items.push({ kind: 'exception', name: p.message }),
      dependency: (d) => items.push({ kind: 'dependency', name: d.name }),
      flush: async () => {},
    };
    return { items, telemetry };
  }

  it('reports task creation, setup timing and terminals without names', async () => {
    const { items, telemetry } = recorder();
    const hx = await harness(fakeCrypto(), { telemetry });
    const done = hx.setupDone();
    const task = await hx.h['tasks:create'](hx.input());
    await done;
    const names = items.map((i) => `${i.kind}:${i.name}`);
    expect(names).toContain('event:repo.added');
    expect(names).toContain('event:task.created');
    expect(names).toContain('metric:setup.step.worktree');
    expect(names).toContain('event:terminal.opened');
    const finished = items.find((i) => i.name === 'setup.finished');
    expect(finished?.props).toMatchObject({ ok: true, failedStep: 'none' });
    expect(finished?.m).toMatchObject({ durationMs: expect.any(Number) });
    // No title, branch or repo name in any property.
    const all = JSON.stringify(items);
    expect(all).not.toContain('delivery');
    expect(all).not.toContain('webshop');
    hx.terminals.killAllForTask(task.id);
  });

  it('applies the theme when it changes, and only then', async () => {
    const applied: string[] = [];
    const hx = await harness(fakeCrypto(), {
      applyTheme: (t: string) => applied.push(t),
    });
    const s = await hx.h['settings:get']();
    await hx.h['settings:save']({ ...s, theme: 'light' });
    await hx.h['settings:save']({ ...s, theme: 'light', showSplash: false });
    await hx.h['settings:save']({ ...s, theme: 'dark', showSplash: false });
    expect(applied).toEqual(['light', 'dark']);
  });

  it('reports which settings changed, but not turning telemetry off', async () => {
    const { items, telemetry } = recorder();
    const hx = await harness(fakeCrypto(), { telemetry });
    const s = await hx.h['settings:get']();
    await hx.h['settings:save']({ ...s, showSplash: false });
    await hx.h['settings:save']({
      ...s,
      showSplash: false,
      sendTelemetry: false,
    });
    expect(items.filter((i) => i.name === 'settings.changed')).toEqual([
      {
        kind: 'event',
        name: 'settings.changed',
        props: { keys: 'showSplash' },
        m: undefined,
      },
    ]);
  });
});

describe('handlers: work item on start', () => {
  async function connected(hx: Awaited<ReturnType<typeof harness>>) {
    routeHealthyOrg(hx.server);
    const c = await hx.h['connections:save']({
      organizationUrl: `${hx.server.url}/unreliablewitness`,
      project: 'Shellie',
      pat: 'p',
    });
    await hx.connections.setStatus(c.id, 'ok', 'Dries Hoebeke', 'me@x.com');
    await hx.h['repos:setConnection'](hx.added.id, c.id);
    const client = adoClientOf(hx.services.trackers, c.id);
    vi.spyOn(client, 'workItemForStart').mockResolvedValue({
      type: 'Task',
      state: 'To Do',
      assignedTo: null,
    });
    vi.spyOn(client, 'typeStates').mockResolvedValue([
      { name: 'To Do', category: 'Proposed' },
      { name: 'Doing', category: 'InProgress' },
      { name: 'Done', category: 'Completed' },
    ]);
    const update = vi.spyOn(client, 'updateWorkItem').mockResolvedValue();
    return { c, client, update };
  }

  async function createAndWait(
    hx: Awaited<ReturnType<typeof harness>>,
    over: Partial<CreateTaskInput> = {},
  ) {
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](
      hx.input({ openShell: false, ...over }),
    );
    const finished = await done;
    const state = await hx.h['tasks:setupState'](t.id);
    return { t, finished, state };
  }

  it('moves the work item to In Progress and assigns it to the user', async () => {
    const hx = await harness();
    const { update } = await connected(hx);
    const { finished, state } = await createAndWait(hx);
    expect(finished.ok).toBe(true);
    expect(update).toHaveBeenCalledWith(48231, {
      state: 'Doing',
      assignedTo: 'me@x.com',
    });
    const step = state?.steps.find((s) => s.def.kind === 'work-item');
    expect(state?.steps.map((s) => s.def.kind).slice(0, 3)).toEqual([
      'fetch',
      'worktree',
      'work-item',
    ]);
    expect(step?.status).toBe('done');
  });

  it('keeps the old step wording and still starts when the states never arrive', async () => {
    const hx = await harness();
    const { client, update } = await connected(hx);
    const states = await client.typeStates('Shellie', 'Task');
    // The first read (the label) hangs; the run's own read answers.
    vi.spyOn(client, 'typeStates').mockImplementationOnce(
      () => new Promise(() => undefined),
    );
    vi.spyOn(client, 'typeStates').mockResolvedValue(states);
    const { finished, state } = await createAndWait(hx);
    expect(finished.ok).toBe(true);
    expect(update).toHaveBeenCalled();
    expect(
      state?.steps.find((s) => s.def.kind === 'work-item')?.def.detail,
    ).toBe('Move to In Progress');
  }, 20_000);

  it('reads the work item and its states once for the label and the update', async () => {
    const hx = await harness();
    const { client, update } = await connected(hx);
    const forStart = vi.mocked(client.workItemForStart);
    const typeStates = vi.mocked(client.typeStates);
    const { finished, state } = await createAndWait(hx);
    expect(finished.ok).toBe(true);
    expect(forStart).toHaveBeenCalledTimes(1);
    expect(typeStates).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith(48231, {
      state: 'Doing',
      assignedTo: 'me@x.com',
    });
    expect(
      state?.steps.find((s) => s.def.kind === 'work-item')?.def.detail,
    ).toBe(`To Do ${String.fromCharCode(0x2192)} Doing, assigned to you`);
  });

  it('starts the label read while the item details are still being read', async () => {
    const hx = await harness();
    const { client } = await connected(hx);
    const forStart = vi.mocked(client.workItemForStart);
    let startedBefore: boolean | undefined;
    vi.spyOn(client, 'workItemDetails').mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 50));
      startedBefore = forStart.mock.calls.length > 0;
      throw new Error('offline');
    });
    await createAndWait(hx);
    expect(startedBefore).toBe(true);
  });

  it('reads again in the update step when the label read failed', async () => {
    const hx = await harness();
    const { client, update } = await connected(hx);
    const forStart = vi.mocked(client.workItemForStart);
    forStart.mockRejectedValueOnce(new Error('offline'));
    const { finished } = await createAndWait(hx);
    expect(finished.ok).toBe(true);
    expect(forStart).toHaveBeenCalledTimes(2);
    expect(update).toHaveBeenCalledWith(48231, {
      state: 'Doing',
      assignedTo: 'me@x.com',
    });
  });

  it('reads the work item again on a retry', async () => {
    const hx = await harness();
    const { client, update } = await connected(hx);
    hx.failSetup();
    const { t, finished } = await createAndWait(hx);
    expect(finished.ok).toBe(false);
    const forStart = vi.mocked(client.workItemForStart);
    forStart.mockClear();
    update.mockClear();
    hx.fixSetup();
    // The retry resumes past the work item step; run that step alone to see what it reads.
    vi.spyOn(hx.services.runner, 'run').mockImplementationOnce(
      async (plan, hooks) => {
        await hooks.updateWorkItem!();
        hooks.onEvent({ taskId: plan.taskId, type: 'finished', ok: true });
        return { ok: true };
      },
    );
    const retried = hx.setupDone();
    await hx.h['tasks:retrySetup'](t.id);
    await retried;
    // Once for the label, once for the update.
    expect(forStart).toHaveBeenCalledTimes(2);
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('looks up the unique name for a connection saved before it was stored', async () => {
    const hx = await harness();
    const { c, update } = await connected(hx);
    await hx.connections.setStatus(c.id, 'ok', 'Dries Hoebeke', null);
    hx.server.route('GET', '/unreliablewitness/_apis/connectionData', {
      body: {
        authenticatedUser: {
          providerDisplayName: 'Dries Hoebeke',
          properties: { Account: { $value: 'me@x.com' } },
        },
      },
    });
    await createAndWait(hx);
    expect(update).toHaveBeenCalledWith(48231, {
      state: 'Doing',
      assignedTo: 'me@x.com',
    });
    expect(hx.connections.get(c.id).userUniqueName).toBe('me@x.com');
  });

  it('warns but finishes the setup when the update fails', async () => {
    const hx = await harness();
    const { update } = await connected(hx);
    update.mockRejectedValue(new Error('Azure DevOps is unreachable'));
    const { finished, state } = await createAndWait(hx);
    expect(finished.ok).toBe(true);
    expect(state?.steps.find((s) => s.def.kind === 'work-item')).toMatchObject({
      status: 'warn',
      detail: 'Azure DevOps is unreachable',
    });
    expect((await hx.h['tasks:list']())[0].status).toBe('ready');
  });

  it('has no work item step for a blank task', async () => {
    const hx = await harness();
    const { update } = await connected(hx);
    const { state } = await createAndWait(hx, {
      workItem: null,
      name: 'Spike',
      branch: 'spike',
    });
    expect(state?.steps.map((s) => s.def.kind)).not.toContain('work-item');
    expect(update).not.toHaveBeenCalled();
  });

  it('has no work item step on a repo without a connection', async () => {
    const hx = await harness();
    const { state } = await createAndWait(hx);
    expect(state?.steps.map((s) => s.def.kind)).not.toContain('work-item');
  });

  it('has no work item step when both start options are off', async () => {
    const hx = await harness();
    const { update } = await connected(hx);
    await hx.services.repos.setWorkItemOnStart(hx.added.id, {
      moveToInProgress: false,
      assignToMe: false,
      stateOverrides: {},
    });
    const { state } = await createAndWait(hx);
    expect(state?.steps.map((s) => s.def.kind)).not.toContain('work-item');
    expect(update).not.toHaveBeenCalled();
  });

  const taskMdOf = (t: Task) =>
    readFileSync(path.join(t.worktreePath, '.shellie', 'task.md'), 'utf8');

  it('writes the whole work item and its comments into task.md', async () => {
    const hx = await harness();
    const { client } = await connected(hx);
    const details = vi.spyOn(client, 'workItemDetails').mockResolvedValue({
      fields: {
        'System.Title': 'Show estimated delivery date',
        'System.Description': '<p>Customers want a <b>date</b>.</p>',
      },
      url: null,
      links: [],
      comments: [
        {
          author: 'Ann',
          createdDate: '2026-10-01T10:00:00Z',
          text: 'Use the carrier API',
          html: false,
        },
      ],
    });
    const { t, finished } = await createAndWait(hx);
    expect(finished.ok).toBe(true);
    expect(details).toHaveBeenCalledWith(48231);
    const md = taskMdOf(t);
    expect(md).toContain('### Description\n\nCustomers want a date.');
    expect(md).toContain(
      '### Ann, 2026-10-01T10:00:00Z\n\nUse the carrier API',
    );
  });

  it('keeps the old task.md when the work item cannot be read', async () => {
    const hx = await harness();
    const { client } = await connected(hx);
    vi.spyOn(client, 'workItemDetails').mockRejectedValue(new Error('offline'));
    const { t, finished } = await createAndWait(hx);
    expect(finished.ok).toBe(true);
    const task = hx.store.state.tasks.find((x) => x.id === t.id)!;
    expect(taskMdOf(t)).toBe(
      renderTaskMd(task, { [hx.added.id]: hx.added.path }),
    );
  });
});
