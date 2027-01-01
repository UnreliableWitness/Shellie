// handlers tests, part 5 of 6 (split so CI can run them on several machines at once).
import { defaultDreaming, defaultDreamingAll } from '../../shared/dreams';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { fakeCrypto } from '../test-helpers/fakeCrypto';
import { adoClientOf, NO_WIKI_CLONES } from '../test-helpers/trackerParts';
import { fakeGithub } from '../test-helpers/fakeGithub';
import { NoopTelemetry } from '../telemetry/AppInsightsClient';
import { TimeStore } from '../time/TimeStore';
import { telemetryEnv } from '../usage/telemetryEnv';
import { echoCmd, testPlatform } from '../test-helpers/shell';
import { addOrigin, commitFile, git } from '../test-helpers/gitRepo';
import { LEAK_IN_BRANCH } from '../../shared/secrets';
import {
  noDreams,
  type DreamApi,
  type DreamToSend,
} from '../dreams/dreamHandlers';
import { TrackerRegistry } from '../trackers/TrackerRegistry';
import { loadEffectiveConfig } from '../services/effectiveConfig';
import { createHandlers } from './handlers';
import {
  telemetryEvents,
  harness,
  routeHealthyOrg,
  linkedTask,
  realGit,
} from './handlersHarness';

describe('handlers: time', () => {
  it('passes terminal input on for agent time', async () => {
    const seen: [string, string][] = [];
    const { h, input, setupDone, store, terminals } = await harness(
      fakeCrypto(),
      { onTerminalInput: (id, data) => seen.push([id, data]) },
    );
    const done = setupDone();
    const t = await h['tasks:create'](input());
    await done;
    const id = store.state.tasks[0].terminals[0].id;
    await h['terminals:write'](id, 'ls\r');
    expect(seen).toEqual([[id, 'ls\r']]);
    await terminals.killAllForTask(t.id);
  });

  it('has the time handlers', async () => {
    const { h } = await harness();
    expect(await h['time:sprint']('none')).toEqual({});
  });
});

describe('handlers: time booking', () => {
  const WI = '/unreliablewitness/_apis/wit/workitems/48231';
  const finishOpts = (bookedSeconds?: number) => ({
    closeTerminals: true,
    removeWorktree: true,
    deleteBranch: true,
    // The copied .env is untracked: confirmed, as Finish's danger button does (#244).
    confirmDiscardUnsaved: true,
    bookedSeconds,
  });

  async function timeTask(hx: Awaited<ReturnType<typeof harness>>) {
    const { t, c } = await linkedTask(hx);
    hx.server.route('GET', WI, {
      body: { fields: { 'System.WorkItemType': 'User Story' } },
    });
    return { t, c };
  }
  const workItemRequests = (hx: Awaited<ReturnType<typeof harness>>) =>
    hx.server.requests.filter((r) => r.path.includes('/_apis/wit/'));

  it('finishing a task books time and calls no tracker', async () => {
    const events: [string, unknown][] = [];
    const hx = await harness(fakeCrypto(), {
      telemetry: {
        ...NoopTelemetry,
        event: (name, props) => events.push([name, props]),
      },
    });
    const { t } = await timeTask(hx);
    const before = workItemRequests(hx).length;
    await hx.h['tasks:finish'](t.id, finishOpts(7200));
    const task = hx.store.state.tasks[0];
    expect(task.status).toBe('done');
    expect(task.time).toMatchObject({ bookedSeconds: 7200 });
    expect(typeof task.time?.measuredSeconds).toBe('number');
    expect(workItemRequests(hx).slice(before)).toEqual([]);
    expect(events).toContainEqual(['time.booked', { closest: 'custom' }]);
  });

  it('keeps no booking when Finish has no time to book', async () => {
    const hx = await harness();
    const { t } = await timeTask(hx);
    await hx.h['tasks:finish'](t.id, finishOpts());
    expect(hx.store.state.tasks[0].time).toBeNull();
  });

  it('flushes the open active interval before booking at Finish', async () => {
    let time: TimeStore | undefined;
    const flushed: number[] = [];
    const hx = await harness(fakeCrypto(), {
      tracker: {
        setTask: () => undefined,
        flush: () => {
          const now = Date.now();
          flushed.push(now);
          // Like main: the write is started, not awaited.
          void time?.addActive(hx.store.state.tasks[0].id, [
            now - 1_800_000,
            now,
          ]);
        },
      },
    });
    time = hx.services.time;
    const { t } = await timeTask(hx);
    const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
    await hx.store.update((st) => {
      st.tasks[0].createdAt = hourAgo;
      st.tasks[0].openPeriods = st.tasks[0].openPeriods.map((p, k) =>
        k === 0 ? { ...p, start: hourAgo } : p,
      );
    });
    await hx.h['tasks:finish'](t.id, finishOpts(7200));
    expect(flushed).toHaveLength(1);
    expect(hx.store.state.tasks[0].time?.measuredSeconds).toBeGreaterThan(1700);
  });
});

describe('handlers: estimate baseline at create', () => {
  async function connect(hx: Awaited<ReturnType<typeof harness>>) {
    routeHealthyOrg(hx.server);
    const c = await hx.h['connections:save']({
      organizationUrl: `${hx.server.url}/unreliablewitness`,
      project: 'Shellie',
      pat: 'secret-pat',
    });
    await hx.h['repos:setConnection'](hx.added.id, c.id);
    return c;
  }

  it('records Remaining + Completed Work when the item has no Original Estimate', async () => {
    const hx = await harness();
    const c = await connect(hx);
    hx.server.route('GET', '/unreliablewitness/_apis/wit/workitems/48231', {
      body: {
        fields: {
          'System.WorkItemType': 'User Story',
          'Microsoft.VSTS.Scheduling.RemainingWork': 5,
          'Microsoft.VSTS.Scheduling.CompletedWork': 1,
        },
      },
    });
    const done = hx.setupDone();
    await hx.h['tasks:create'](hx.input({ openShell: false }));
    await done;
    await vi.waitFor(() =>
      expect(hx.services.time.baseline(`${c.id}:48231`)).toBe(6),
    );
  });

  it('records none for a GitHub issue and never asks for its estimate', async () => {
    const hx = await harness();
    // Nothing reaches github.com: every call is answered 404 here.
    const asked: string[] = [];
    const offline: typeof fetch = async (url) => {
      asked.push(String(url));
      return new Response('{"message":"Not Found"}', { status: 404 });
    };
    hx.services.trackers = new TrackerRegistry(
      hx.connections,
      offline,
      async () => ['web'],
      NO_WIKI_CLONES,
    );
    const c = await hx.connections.save({
      provider: 'github',
      organizationUrl: 'https://github.com/acme',
      project: '',
      pat: 'gh-token',
      github: { owner: 'acme', ownerKind: 'organization', board: null },
      workItemOnStart: {
        moveToInProgress: false,
        assignToMe: false,
        stateOverrides: {},
      },
    });
    await hx.h['repos:setConnection'](hx.added.id, c.id);
    const estimate = vi.spyOn(
      hx.services.trackers.tracker(c.id).items,
      'estimate',
    );
    const done = hx.setupDone();
    await hx.h['tasks:create'](
      hx.input({
        openShell: false,
        workItem: {
          id: '4',
          type: 'Bug',
          title: 'Login fails',
          url: null,
          project: 'web',
        },
        branch: 'bug/4-login-fails',
      }),
    );
    await done;
    expect(estimate).not.toHaveBeenCalled();
    expect(hx.services.time.baseline(`${c.id}:web#4`)).toBeNull();
    expect(asked.every((u) => u.startsWith('https://api.github.com/'))).toBe(
      true,
    );
  });

  it("names a GitHub project's repositories as GitHub does, and none for Azure DevOps", async () => {
    const hx = await harness();
    const ado = await connect(hx);
    expect(await hx.h['repos:githubNames'](ado.id)).toEqual([]);
    const gh = await hx.connections.save({
      provider: 'github',
      organizationUrl: 'https://github.com/acme',
      project: '',
      pat: 'gh-token',
      github: { owner: 'acme', ownerKind: 'organization', board: null },
    });
    await hx.h['repos:setConnection'](hx.added.id, gh.id);
    vi.spyOn(hx.services.git, 'remoteUrl').mockResolvedValue(
      'git@github.com:Acme/web-app.git',
    );
    expect(await hx.h['repos:githubNames'](gh.id)).toEqual([
      { repoId: hx.added.id, name: 'web-app' },
    ]);
  });

  it('still creates the task when Azure DevOps fails', async () => {
    const hx = await harness();
    const c = await connect(hx);
    hx.server.route('GET', '/unreliablewitness/_apis/wit/workitems/48231', {
      status: 500,
      body: {},
    });
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](hx.input({ openShell: false }));
    await done;
    expect(hx.store.state.tasks.map((x) => x.id)).toEqual([t.id]);
    expect(hx.services.time.baseline(`${c.id}:48231`)).toBeNull();
  });
});

describe('home', () => {
  it('builds the snapshot over the connections and broadcasts it', async () => {
    const hx = await harness();
    routeHealthyOrg(hx.server);
    hx.server.route('GET', '/unreliablewitness/_apis/connectionData', {
      body: { authenticatedUser: { id: 'me-1', providerDisplayName: 'Dries' } },
    });
    hx.server.route('GET', '/unreliablewitness/_apis/projects/Shellie/teams', {
      body: { value: [{ id: 't1', name: 'Shellie Team' }] },
    });
    hx.server.route(
      'GET',
      '/unreliablewitness/Shellie/Shellie%20Team/_apis/work/teamsettings/iterations',
      {
        body: {
          value: [{ id: 'it-1', name: 'Sprint 1', path: 'Shellie\\Sprint 1' }],
        },
      },
    );
    hx.server.route(
      'GET',
      '/unreliablewitness/Shellie/_apis/git/pullrequests',
      {
        body: { value: [] },
      },
    );
    await hx.h['connections:save']({
      organizationUrl: `${hx.server.url}/unreliablewitness`,
      project: 'Shellie',
      pat: 'secret-pat',
    });
    expect(await hx.h['home:get']()).toBeNull();
    const s = await hx.h['home:refresh']();
    expect(s.connections).toHaveLength(1);
    expect(s.connections[0].status).toBe('ok');
    expect(s.connections[0].sprints[0].items.map((i) => i.id)).toEqual(['5']);
    expect(hx.broadcasts.some((b) => b.event === 'home:updated')).toBe(true);
    expect(await hx.h['home:get']()).toEqual(s);
  });

  it('stats come from the local stores', async () => {
    const hx = await harness();
    expect(await hx.h['home:stats']('week')).toMatchObject({
      period: 'week',
      costEur: 0,
      tasksFinished: 0,
    });
  });
});

describe('handlers: secrets', () => {
  it('never sends a plaintext value to the renderer, and logs reveals without it', async () => {
    const { h, broadcasts, services } = await harness();
    const saved = await h['secrets:save']({
      scope: 'all',
      name: 'API_KEY',
      givenTo: ['run'],
      values: { development: { value: 'sk_live_plaintext0b3d' } },
    });
    expect(broadcasts.some((b) => b.event === 'secrets:changed')).toBe(true);
    const listed = await h['secrets:list']('all');
    const forRepo = await h['secrets:list']('repo-1');
    for (const payload of [saved, listed, forRepo])
      expect(JSON.stringify(payload)).not.toContain('plaintext');
    expect(forRepo).toHaveLength(1);
    expect(await h['secrets:reveal'](saved.id, 'development')).toBe(
      'sk_live_plaintext0b3d',
    );
    await h['secrets:delete'](saved.id);
    expect(services.secrets.list()).toEqual([]);
  });

  it('reports discovery and import as counts, kinds and environments only', async () => {
    const tel = telemetryEvents();
    const hx = await harness(fakeCrypto(), { telemetry: tel.telemetry });
    writeFileSync(
      path.join(hx.repo, '.env'),
      'X=1\nSTRIPE_SECRET_KEY=sk_test_plaintext91c2\n',
    );
    writeFileSync(
      path.join(hx.repo, '.env.uat'),
      'STRIPE_SECRET_KEY=sk_test_plaintextuat7\n',
    );
    const plan = await hx.h['secrets:importPlan'](hx.added.id);
    expect(tel.named('secrets.discovered')).toEqual([
      [
        'secrets.discovered',
        undefined,
        { values: 3, secretLike: 2, unassigned: 0, skipped: 0, dotenv: 3 },
      ],
    ]);
    const row = plan.rows.find((r) => r.name === 'STRIPE_SECRET_KEY')!;
    await hx.h['secrets:import']({
      repoId: hx.added.id,
      picks: (['development', 'uat'] as const).map((env) => ({
        name: 'STRIPE_SECRET_KEY',
        env,
        key: row.cells[env].candidates[0]!.key,
      })),
      rewriteWorktreeCopies: true,
      removeFromMainCheckout: [],
    });
    expect(tel.named('secrets.imported')).toEqual([
      [
        'secrets.imported',
        { environments: 'development,uat', rewriteWorktreeCopies: true },
        { values: 2, worktreesRewritten: 0, filesChanged: 0 },
      ],
    ]);
    const sent = JSON.stringify(tel.events);
    expect(sent).not.toMatch(/STRIPE|plaintext|\.env/);
  });

  it('plans and imports by key, masks only, and rewrites open worktree copies', async () => {
    const hx = await harness();
    writeFileSync(
      path.join(hx.repo, '.env'),
      'X=1\nSTRIPE_SECRET_KEY=sk_test_plaintext91c2\n',
    );
    const done = hx.setupDone();
    const task = await hx.h['tasks:create'](hx.input({ openShell: false }));
    await done;
    const plan = await hx.h['secrets:importPlan'](hx.added.id);
    expect(JSON.stringify(plan)).not.toContain('plaintext');
    const row = plan.rows.find((r) => r.name === 'STRIPE_SECRET_KEY')!;
    expect(row.cells.development.state).toBe('new');
    expect(plan.sources).toContainEqual({
      path: '.env',
      tracked: false,
      removable: true,
    });
    const result = await hx.h['secrets:import']({
      repoId: hx.added.id,
      picks: [
        {
          name: 'STRIPE_SECRET_KEY',
          env: 'development',
          key: row.cells.development.candidates[0]!.key,
        },
      ],
      rewriteWorktreeCopies: true,
      removeFromMainCheckout: [],
    });
    expect(JSON.stringify(result)).not.toContain('plaintext');
    expect(result).toEqual({
      values: 1,
      worktreesRewritten: 1,
      filesChanged: [],
    });
    expect(readFileSync(path.join(task.worktreePath, '.env'), 'utf8')).toBe(
      'X=1\n',
    );
    expect(
      hx.services.secrets.valuesFor(hx.added.id, 'development')
        .STRIPE_SECRET_KEY!.value,
    ).toBe('sk_test_plaintext91c2');
    expect(hx.broadcasts.some((b) => b.event === 'secrets:changed')).toBe(true);
    const again = await hx.h['secrets:importPlan'](hx.added.id);
    expect(
      again.rows.find((r) => r.name === 'STRIPE_SECRET_KEY')!.cells.development
        .state,
    ).toBe('same');
    // Closing the page forgets the held values: their keys no longer resolve.
    await hx.h['secrets:forget'](hx.added.id);
    const key = again.rows.find((r) => r.name === 'STRIPE_SECRET_KEY')!.cells
      .development.candidates[0]!.key;
    await expect(
      hx.h['secrets:import']({
        repoId: hx.added.id,
        picks: [{ name: 'STRIPE_SECRET_KEY', env: 'test', key }],
        rewriteWorktreeCopies: false,
        removeFromMainCheckout: [],
      }),
    ).rejects.toThrow(/look again/);
    await hx.terminals.killAllForTask(task.id);
  });
});

describe('handlers: secrets in tabs', () => {
  const ODD = 'a=b "q" \'s\' #h\nline2 $HOME `x` %PATH%';
  const stubbed = () => {
    const base = testPlatform();
    const ran: string[] = [];
    const quick = () => base.runCommand(echoCmd('agent'));
    return {
      ran,
      platform: {
        ...base,
        claudeCommand: quick,
        copilotCommand: quick,
        opencodeCommand: quick,
        runCommand: (c: string) => {
          ran.push(c);
          return base.runCommand(echoCmd('run'));
        },
      },
    };
  };
  const NAMES = [
    'DB',
    'SETUP_ONLY',
    'MINE',
    'ODD',
    'ASPNETCORE_ENVIRONMENT',
    'DOTNET_ENVIRONMENT',
    'NODE_ENV',
  ];

  async function scenario(environment?: 'development' | 'uat' | 'test') {
    const { platform, ran } = stubbed();
    const hx = await harness(fakeCrypto(), { platform });
    const repoScope = { repoId: hx.added.id };
    await hx.services.secrets.save({
      scope: repoScope,
      name: 'DB',
      givenTo: ['setup', 'run', 'tests'],
      values: {
        development: { value: 'dev-db' },
        uat: { value: 'uat-db' },
      },
    });
    await hx.services.secrets.save({
      scope: repoScope,
      name: 'SETUP_ONLY',
      givenTo: ['setup'],
      values: { development: { value: 'setup-only' } },
    });
    await hx.services.secrets.save({
      scope: 'all',
      name: 'MINE',
      givenTo: ['shell'],
      values: { development: { value: 'mine' }, uat: { value: 'mine' } },
    });
    await hx.services.secrets.save({
      scope: repoScope,
      name: 'ODD',
      givenTo: ['run'],
      values: { development: { value: ODD } },
    });
    const spawn = vi.spyOn(hx.terminals, 'spawn');
    const done = hx.setupDone();
    const task = await hx.h['tasks:create'](
      hx.input({
        startClaude: true,
        openCopilot: true,
        openOpencode: true,
        openShell: true,
        commands: [echoCmd('setup')],
        ...(environment
          ? { environment, environmentConfirmed: environment === 'uat' }
          : {}),
      }),
    );
    await done;
    const envOf = (id: string) =>
      spawn.mock.calls.filter((c) => c[0].id === id).at(-1)![0].env ?? {};
    const tabs = () => hx.store.state.tasks[0].terminals;
    return { hx, task, envOf, tabs, ran };
  }

  it('gives agent tabs no secrets and other tabs only theirs, for the task environment', async () => {
    const { hx, task, envOf, tabs } = await scenario();
    expect(task.environment).toBe('development');
    for (const t of tabs().filter((x) =>
      ['claude', 'copilot', 'opencode'].includes(x.kind),
    ))
      for (const n of NAMES) expect(envOf(t.id)[n]).toBeUndefined();
    const shell = tabs().find((x) => x.kind === 'shell')!;
    expect(envOf(shell.id).MINE).toBe('mine');
    expect(envOf(shell.id).DB).toBeUndefined();
    const setup = tabs().find((x) => x.setupCommands)!;
    expect(envOf(setup.id)).toMatchObject({
      DB: 'dev-db',
      SETUP_ONLY: 'setup-only',
    });
    const dev = await hx.h['terminals:open'](task.id, {
      kind: 'run',
      label: 'dev',
      command: 'npm run dev',
    });
    expect(envOf(dev.id)).toMatchObject({
      DB: 'dev-db',
      ODD,
      ASPNETCORE_ENVIRONMENT: 'Development',
      NODE_ENV: 'development',
    });
    expect(envOf(dev.id).SETUP_ONLY).toBeUndefined();
    expect(envOf(dev.id).MINE).toBeUndefined();
    await hx.terminals.killAllForTask(task.id);
  });

  it('gives no NODE_ENV to the Setup tab', async () => {
    const { tabs, envOf, hx, task } = await scenario();
    const setup = tabs().find((x) => x.setupCommands)!;
    expect(envOf(setup.id).NODE_ENV).toBeUndefined();
    expect(envOf(setup.id).ASPNETCORE_ENVIRONMENT).toBe('Development');
    await hx.terminals.killAllForTask(task.id);
  });

  it('gives agent tabs no secrets when they restart', async () => {
    const { hx, task, envOf, tabs } = await scenario();
    for (const t of tabs().filter((x) =>
      ['claude', 'copilot', 'opencode'].includes(x.kind),
    )) {
      await hx.h['terminals:restart'](t.id);
      for (const n of NAMES) expect(envOf(t.id)[n]).toBeUndefined();
    }
    await hx.terminals.killAllForTask(task.id);
  });

  it('refuses an unknown environment', async () => {
    const hx = await harness();
    await expect(
      hx.h['tasks:create'](hx.input({ environment: 'staging' as 'uat' })),
    ).rejects.toThrow('Unknown environment "staging"');
    expect(hx.store.state.tasks).toEqual([]);
  });

  it('uses the values and framework names of the task environment', async () => {
    const { hx, task, envOf } = await scenario('uat');
    expect(hx.store.state.tasks[0].environment).toBe('uat');
    expect(hx.store.state.tasks[0].environmentUntil).toBeNull();
    const dev = await hx.h['terminals:open'](task.id, {
      kind: 'run',
      label: 'dev',
      command: 'npm run dev',
    });
    expect(envOf(dev.id).DB).toBe('uat-db');
    // No UAT value: left unset, not empty.
    expect('ODD' in envOf(dev.id)).toBe(false);
    expect(envOf(dev.id).ASPNETCORE_ENVIRONMENT).toBe('Uat');
    expect(envOf(dev.id).NODE_ENV).toBeUndefined();
    await hx.terminals.killAllForTask(task.id);
  });

  it('gives a run tab of the test command the tests values', async () => {
    const { hx, task, envOf } = await scenario();
    await hx.services.secrets.save({
      scope: { repoId: hx.added.id },
      name: 'TEST_ONLY',
      givenTo: ['tests'],
      values: { development: { value: 't' } },
    });
    writeFileSync(
      path.join(task.worktreePath, 'package.json'),
      JSON.stringify({ scripts: { test: 'vitest' } }),
    );
    const tests = await hx.h['terminals:open'](task.id, {
      kind: 'run',
      label: 'test',
      command: 'npm test',
    });
    const dev = await hx.h['terminals:open'](task.id, {
      kind: 'run',
      label: 'dev',
      command: 'npm run dev',
    });
    expect(envOf(tests.id).TEST_ONLY).toBe('t');
    expect(envOf(tests.id).ODD).toBeUndefined();
    expect(envOf(dev.id).TEST_ONLY).toBeUndefined();
    await hx.terminals.killAllForTask(task.id);
  });

  it('runs dotnet run with the launch profile of the task environment', async () => {
    const { hx, task, ran } = await scenario('uat');
    mkdirSync(path.join(task.worktreePath, 'Api', 'Properties'), {
      recursive: true,
    });
    writeFileSync(
      path.join(task.worktreePath, 'Api', 'Properties', 'launchSettings.json'),
      JSON.stringify({
        profiles: { Acc: { commandName: 'Project' }, http: {} },
      }),
    );
    await hx.h['terminals:open'](task.id, {
      kind: 'run',
      label: 'api',
      command: 'dotnet run',
    });
    expect(ran.at(-1)).toBe('dotnet run --launch-profile Acc');
    await hx.terminals.killAllForTask(task.id);
  });

  it('leaves every tab env, command and copied file as today with an empty store', async () => {
    const { platform, ran } = stubbed();
    const hx = await harness(fakeCrypto(), { platform });
    const spawn = vi.spyOn(hx.terminals, 'spawn');
    const done = hx.setupDone();
    const task = await hx.h['tasks:create'](
      hx.input({
        startClaude: true,
        openShell: true,
        commands: [echoCmd('setup')],
        environment: 'uat',
        environmentConfirmed: true,
      }),
    );
    await done;
    mkdirSync(path.join(task.worktreePath, 'Properties'), { recursive: true });
    writeFileSync(
      path.join(task.worktreePath, 'Properties', 'launchSettings.json'),
      JSON.stringify({ profiles: { Acc: { commandName: 'Project' } } }),
    );
    await hx.h['terminals:open'](task.id, {
      kind: 'run',
      label: 'api',
      command: 'dotnet run',
    });
    const today = telemetryEnv(
      task.id,
      hx.settings.get().receiverPort,
      hx.usageDir,
    );
    const shellEnv = platform.interactiveShell().env ?? {};
    for (const [opts] of spawn.mock.calls) {
      const def = hx.store.state.tasks[0].terminals.find(
        (t) => t.id === opts.id,
      );
      expect(opts.env).toEqual({
        ...today,
        ...(def?.kind === 'shell' ? shellEnv : {}),
      });
    }
    expect(spawn.mock.calls).toHaveLength(4);
    expect(ran).toEqual(['dotnet run']);
    expect(readFileSync(path.join(task.worktreePath, '.env'), 'utf8')).toBe(
      'X=1',
    );
    await hx.terminals.killAllForTask(task.id);
  });
});

describe('handlers: task setup summary', () => {
  it('tasks:create records the summary', async () => {
    const { h, input, setupDone, added, settings, terminals, store } =
      await harness();
    await h['repos:setWorkItemOnStart'](added.id, {
      moveToInProgress: true,
      assignToMe: false,
      stateOverrides: { 'User Story': 'Doing' },
    });
    await h['repos:setOverride'](added.id, 'run', { dev: 'npm run dev' });
    await h['repos:setOverride'](added.id, 'apm', ['claude']);
    await settings.save({
      ...settings.get(),
      editor: { default: 'vscode', repos: {} },
    });
    const done = setupDone();
    const task = await h['tasks:create'](
      input({ commands: ['npm ci'], startClaude: true }),
    );
    await done;
    expect(task.setup.summary).toEqual({
      branch: 'feature/48231-show-estimated-delivery-date',
      base: 'main',
      copy: ['.env'],
      commands: ['npm ci'],
      apm: ['claude'],
      tabs: ['Claude Code', testPlatform().shellLabel],
      run: ['npm run dev'],
      workItem: {
        move: 'Doing',
        assign: false,
        source: 'set on this repo',
      },
      editor: 'VS Code',
      brain: null,
    });
    // Recorded once: a setting changed after creation applies to the next task.
    await h['repos:setOverride'](added.id, 'copy', ['.env.local']);
    expect(
      store.state.tasks.find((t) => t.id === task.id)?.setup.summary?.copy,
    ).toEqual(['.env']);
    await terminals.killAllForTask(task.id);
  });

  it('records no copy and the default In Progress state without a choice', async () => {
    const { h, input, setupDone, terminals } = await harness();
    const done = setupDone();
    const task = await h['tasks:create'](input({ copy: false }));
    await done;
    expect(task.setup.summary).toMatchObject({
      copy: [],
      apm: null,
      tabs: [testPlatform().shellLabel],
      workItem: { move: 'In Progress', assign: true },
      editor: null,
    });
    await terminals.killAllForTask(task.id);
  });
});

describe('handlers: dreams', () => {
  it('the generic settings save never writes dreaming, from a patch or a stale whole object', async () => {
    const hx = await harness();
    const s = await hx.h['settings:get']();
    const on = { ...defaultDreaming(), enabled: true };
    await hx.h['settings:save']({
      ...s,
      dreaming: { projects: { p1: on }, legacy: on },
    });
    expect(hx.settings.get().dreaming).toEqual(defaultDreamingAll());
    // Dreaming on, as `dream:switchOn` leaves it; then a renderer that read the settings before a switch-off.
    await hx.settings.updateDreamingOf('p1', (d) => ({ ...d, enabled: true }));
    const stale = await hx.h['settings:get']();
    await hx.settings.updateDreamingOf('p1', (d) => ({ ...d, enabled: false }));
    await hx.h['settings:save']({ ...stale, showSplash: !stale.showSplash });
    expect(hx.settings.get().dreaming.projects.p1.enabled).toBe(false);
    expect(hx.settings.get().showSplash).toBe(!stale.showSplash);
  });

  it('a switch-off and other settings writes queued together end with dreaming off', async () => {
    const hx = await harness();
    await hx.settings.updateDreamingOf('p1', (d) => ({ ...d, enabled: true }));
    const stale = hx.settings.get();
    // As `dream:switchOff`, then the editor prefs save (`savePrefs`) and the renderer's save, all in flight at once.
    const writes = [
      hx.settings.updateDreamingOf('p1', (d) => ({ ...d, enabled: false })),
      hx.settings.update((cur) => ({
        ...cur,
        editor: { ...cur.editor, default: 'vscode' },
      })),
      hx.h['settings:save']({ ...stale, showSplash: !stale.showSplash }),
      hx.settings.save({ ...stale, notifyOnDone: !stale.notifyOnDone }),
    ];
    await Promise.all(writes);
    expect(hx.settings.get().dreaming.projects.p1.enabled).toBe(false);
  });

  const dreamBranch = 'dream/2026-11-20-1';
  /** A dream branch with one commit, and a link that knows only `d1` → that branch. */
  const withDream = async (o: { failing?: boolean } = {}) => {
    const taskCreated = vi.fn(async () => undefined);
    const hx = await harness(fakeCrypto(), {
      dreams: {
        ...noDreams(),
        taskLink: {
          opened: (id, repoId, branch) =>
            id === 'd1' && branch === dreamBranch && repoId !== '',
          taskCreated,
          briefing: (id) =>
            id === 'd1' ? '## Dream\n\nWhat the dream proposed.\n' : null,
        },
      },
    });
    // Before the branch, so its apm.yml is on it and the setup's apm step fails.
    if (o.failing) hx.failSetup();
    const base = git(hx.repo, 'rev-parse', 'main').trim();
    git(hx.repo, 'checkout', '-q', '-b', dreamBranch);
    commitFile(hx.repo, 'RULE.md', 'a rule\n', 'dream: A rule');
    git(hx.repo, 'checkout', '-q', 'main');
    return { hx, base, taskCreated };
  };

  it('tasks:create with a wrong fromDream still refuses an existing branch', async () => {
    const { hx } = await withDream();
    await expect(
      hx.h['tasks:create'](hx.input({ branch: dreamBranch, fromDream: 'd2' })),
    ).rejects.toThrow(`Branch ${dreamBranch} already exists`);
    await expect(
      hx.h['tasks:create'](hx.input({ branch: dreamBranch })),
    ).rejects.toThrow(`Branch ${dreamBranch} already exists`);
    expect(hx.store.state.tasks).toEqual([]);
  });

  // A shell tab gives the setup an apm step, which `failSetup` makes fail.
  const dreamTask = (hx: Awaited<ReturnType<typeof harness>>) =>
    hx.h['tasks:create'](
      hx.input({
        branch: dreamBranch,
        fromDream: 'd1',
        workItem: null,
        name: 'Rules from a dream',
      }),
    );

  it('a failed and then cancelled setup of a dream task keeps the dream branch and its commits', async () => {
    const { hx } = await withDream({ failing: true });
    const tip = git(hx.repo, 'rev-parse', dreamBranch).trim();
    const done = hx.setupDone();
    const t = await dreamTask(hx);
    expect((await done).ok).toBe(false);
    expect(hx.store.state.tasks[0].existingBranch).toBe(true);
    await hx.h['tasks:cancelSetup'](t.id);
    expect(hx.store.state.tasks).toEqual([]);
    expect(git(hx.repo, 'rev-parse', dreamBranch).trim()).toBe(tip);
    expect(git(hx.repo, 'log', '--format=%s', '-1', dreamBranch).trim()).toBe(
      'dream: A rule',
    );
  });

  it('the setup of a dream task checks its branch out again after a restart', async () => {
    const { hx } = await withDream({ failing: true });
    const done = hx.setupDone();
    const t = await dreamTask(hx);
    expect((await done).ok).toBe(false);
    // As after a crash during the worktree step: no worktree, and a fresh Shellie that knows nothing in memory.
    git(hx.repo, 'worktree', 'remove', '--force', t.worktreePath);
    hx.fixSetup();
    const restarted = createHandlers(hx.services);
    const retry = hx.setupDone();
    await restarted['tasks:retrySetup'](t.id);
    expect((await retry).ok).toBe(true);
    expect(git(t.worktreePath, 'branch', '--show-current').trim()).toBe(
      dreamBranch,
    );
    expect(git(t.worktreePath, 'log', '--format=%s', '-1').trim()).toBe(
      'dream: A rule',
    );
    await hx.terminals.killAllForTask(t.id);
  });

  it('tasks:create from a dream makes the task on the dream branch; Changes shows its commits', async () => {
    const { hx, taskCreated } = await withDream();
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](
      hx.input({
        branch: dreamBranch,
        fromDream: 'd1',
        workItem: null,
        name: 'Rules from a dream',
        openShell: false,
      }),
    );
    expect((await done).ok).toBe(true);
    expect(taskCreated).toHaveBeenCalledWith(
      'd1',
      hx.added.id,
      'Rules from a dream',
    );
    expect(git(t.worktreePath, 'branch', '--show-current').trim()).toBe(
      dreamBranch,
    );
    const files = await hx.h['review:files'](t.id, { kind: 'all' });
    expect(files.repos[0].files.map((f) => f.path)).toContain('RULE.md');
  });

  it('a task made from a dream carries the briefing, in its task.md too', async () => {
    const { hx } = await withDream();
    const done = hx.setupDone();
    const t = await dreamTask(hx);
    await done;
    expect(hx.store.state.tasks[0].dreamBriefing).toBe(
      '## Dream\n\nWhat the dream proposed.\n',
    );
    expect(
      readFileSync(path.join(t.worktreePath, '.shellie', 'task.md'), 'utf8'),
    ).toContain('## Dream\n\nWhat the dream proposed.');
  });

  describe('dream:pr', () => {
    const AZURE = 'https://dev.azure.com/contoso/P/_git/R';
    /** A dream branch in a worktree of its own, a bare origin, and a `publish` that hands it to `send`. */
    const withPublish = async (remote: string | null = AZURE) => {
      const sent: unknown[] = [];
      let ready!: DreamToSend;
      const publish: DreamApi['publish'] = async (_repoId, send) => {
        const out = await send(ready);
        sent.push(out);
        return { ...out, branch: ready.branch };
      };
      const hx = await harness(fakeCrypto(), {
        dreams: { ...noDreams(), publish },
      });
      const bare = addOrigin(hx.repo);
      const baseSha = git(hx.repo, 'rev-parse', 'main').trim();
      const wt = path.join(path.dirname(hx.repo), 'dream-wt');
      git(hx.repo, 'worktree', 'add', '-q', '-b', dreamBranch, wt, 'main');
      commitFile(wt, 'RULE.md', 'token=hunter2-value-77\n', 'dream: A rule');
      ready = {
        repoPath: hx.repo,
        worktreePath: wt,
        branch: dreamBranch,
        baseSha,
        kept: [{ title: 'A rule', why: 'Asked twice', files: ['RULE.md'] }],
      };
      const c = await hx.connections.save({
        organizationUrl: 'https://dev.azure.com/contoso',
        project: 'P',
        pat: 'p',
      });
      await hx.h['repos:setConnection'](hx.added.id, c.id);
      if (remote)
        vi.spyOn(hx.services.git, 'remoteUrl').mockResolvedValue(remote);
      const client = adoClientOf(hx.services.trackers, c.id);
      vi.spyOn(client, 'repositoryId').mockResolvedValue('repo-1');
      const findActive = vi
        .spyOn(client, 'findActivePullRequest')
        .mockResolvedValue(null);
      const create = vi.spyOn(client, 'createPullRequest').mockResolvedValue({
        pullRequestId: 7,
        status: 'active',
        isDraft: false,
      });
      const onOrigin = () =>
        git(bare, 'branch', '--list', dreamBranch).trim() !== '';
      return { hx, bare, create, findActive, onOrigin, sent };
    };

    it('pushes the branch and opens a published pull request to the repo\u2019s target', async () => {
      const { hx, create, onOrigin } = await withPublish();
      expect(await hx.h['dream:prTarget'](hx.added.id)).toEqual({
        available: true,
        reason: null,
      });
      expect(await hx.h['dream:pr'](hx.added.id)).toEqual({
        kind: 'pr',
        id: 7,
        url: 'https://dev.azure.com/contoso/P/_git/R/pullrequest/7',
      });
      expect(onOrigin()).toBe(true);
      expect(create).toHaveBeenCalledWith('P', 'repo-1', {
        source: dreamBranch,
        target: 'main',
        title: 'Dream: A rule',
        description: expect.stringContaining('Asked twice'),
        workItemId: null,
        isDraft: false,
      });
    });

    it('makes none when the settings in the project cannot be read, and says why', async () => {
      const { hx, create } = await withPublish();
      const why =
        "Shellie could not read webshop's settings in the project. X.";
      hx.services.loadConfig = (p, opts) =>
        loadEffectiveConfig(
          p,
          {
            repos: () => hx.services.repos.list(),
            tasks: () => [],
            pageSettings: () => ({ unreadable: why }),
          },
          opts,
        );
      await expect(hx.h['dream:pr'](hx.added.id)).rejects.toThrow(why);
      expect(create).not.toHaveBeenCalled();
    });

    it('links the pull request that is already there instead of making a second one', async () => {
      const { hx, create, findActive } = await withPublish();
      findActive.mockResolvedValue({
        pullRequestId: 9,
        status: 'active',
        isDraft: false,
      });
      expect(await hx.h['dream:pr'](hx.added.id)).toMatchObject({
        kind: 'pr',
        id: 9,
      });
      expect(create).not.toHaveBeenCalled();
    });

    it('only pushes where Shellie can make no pull request, and says why', async () => {
      const { hx, create, onOrigin } = await withPublish(
        'https://github.com/contoso/R.git',
      );
      expect(await hx.h['dream:prTarget'](hx.added.id)).toEqual({
        available: false,
        reason: 'origin is not an Azure Repos URL',
      });
      expect(await hx.h['dream:pr'](hx.added.id)).toEqual({
        kind: 'pushed',
        branch: dreamBranch,
      });
      expect(onOrigin()).toBe(true);
      expect(create).not.toHaveBeenCalled();
    });

    it("opens a GitHub project's pull request through pulls.create, with no item", async () => {
      const { hx, create: adoCreate } = await withPublish(
        'git@github.com:acme/web.git',
      );
      const gh = await hx.connections.save({
        provider: 'github',
        organizationUrl: 'https://github.com/acme',
        project: '',
        pat: 'gh-token',
        github: { owner: 'acme', ownerKind: 'organization', board: null },
      });
      await hx.h['repos:setConnection'](hx.added.id, gh.id);
      const pulls = hx.services.trackers.tracker(gh.id).pulls;
      const findOpen = vi.spyOn(pulls, 'findOpen').mockResolvedValue(null);
      const create = vi.spyOn(pulls, 'create').mockResolvedValue({
        id: 5,
        url: 'https://github.com/acme/web/pull/5',
        repositoryId: 'web',
        status: 'active',
        isDraft: false,
      });
      expect(await hx.h['dream:prTarget'](hx.added.id)).toEqual({
        available: true,
        reason: null,
      });
      expect(await hx.h['dream:pr'](hx.added.id)).toEqual({
        kind: 'pr',
        id: 5,
        url: 'https://github.com/acme/web/pull/5',
      });
      const repo = { place: 'web', name: 'web' };
      expect(findOpen).toHaveBeenCalledWith(repo, dreamBranch);
      expect(create).toHaveBeenCalledWith(repo, {
        source: dreamBranch,
        target: 'main',
        title: 'Dream: A rule',
        description: expect.stringContaining('Asked twice'),
        item: null,
        isDraft: false,
      });
      expect(adoCreate).not.toHaveBeenCalled();
    });

    it('refuses to push a stored secret, without naming it, until Push anyway', async () => {
      // real git: the leak scan streams a diff from a git process of its own (secrets/leakScan.ts)
      realGit();
      const { hx, onOrigin, create } = await withPublish();
      await hx.h['secrets:save']({
        scope: 'all',
        name: 'API_TOKEN',
        givenTo: ['run'],
        values: { production: { value: 'hunter2-value-77' } },
      });
      const error = await hx.h['dream:pr'](hx.added.id).then(
        () => null,
        (e: Error) => e.message,
      );
      expect(error).toContain(LEAK_IN_BRANCH);
      expect(error).not.toMatch(/hunter2|API_TOKEN/);
      expect(onOrigin()).toBe(false);
      expect(create).not.toHaveBeenCalled();
      expect(await hx.h['dream:pr'](hx.added.id, true)).toMatchObject({
        kind: 'pr',
      });
      expect(onOrigin()).toBe(true);
    });

    it('replaces the branch an earlier try pushed when the kept proposals changed since', async () => {
      const { hx, create, bare } = await withPublish();
      create.mockRejectedValueOnce(new Error('TF401398'));
      await expect(hx.h['dream:pr'](hx.added.id)).rejects.toThrow(
        'Could not create the pull request',
      );
      // As a Drop and a rebuild: the same branch with other commits.
      const wt = path.join(path.dirname(hx.repo), 'dream-wt');
      git(wt, 'reset', '-q', '--hard', 'main');
      commitFile(wt, 'OTHER.md', 'another rule\n', 'dream: Another rule');
      expect(await hx.h['dream:pr'](hx.added.id)).toMatchObject({ kind: 'pr' });
      expect(git(bare, 'log', '--format=%s', '-1', dreamBranch).trim()).toBe(
        'dream: Another rule',
      );
    });

    it('says in a fixed phrase that the push or the pull request failed, and the next try goes through', async () => {
      const { hx, create, onOrigin } = await withPublish();
      const push = vi
        .spyOn(hx.services.git, 'push')
        .mockRejectedValueOnce(new Error('fatal: /secret/path refused'))
        // Its second attempt, replacing the branch, is refused too.
        .mockRejectedValueOnce(new Error('fatal: /secret/path refused'));
      await expect(hx.h['dream:pr'](hx.added.id)).rejects.toThrow(
        /^Could not push the branch$/,
      );
      create.mockRejectedValueOnce(new Error('TF401398: customer-x'));
      await expect(hx.h['dream:pr'](hx.added.id)).rejects.toThrow(
        /^Could not create the pull request$/,
      );
      expect(onOrigin()).toBe(true);
      expect(await hx.h['dream:pr'](hx.added.id)).toMatchObject({ kind: 'pr' });
      expect(push.mock.calls[1][3]).toEqual({ forceWithLease: true });
    });
  });
});

describe('handlers: Finish with a pull request on GitHub', () => {
  it('makes the pull request without a Closes line for an issue typed by hand', async () => {
    const hx = await harness();
    const bare = addOrigin(hx.repo);
    const c = await hx.connections.save({
      provider: 'github',
      organizationUrl: 'https://github.com/acme',
      project: '',
      pat: 'gh-token',
      github: { owner: 'acme', ownerKind: 'organization', board: null },
      workItemOnStart: {
        moveToInProgress: false,
        assignToMe: false,
        stateOverrides: {},
      },
    });
    await hx.h['repos:setConnection'](hx.added.id, c.id);
    vi.spyOn(hx.services.git, 'remoteUrl').mockResolvedValue(
      'git@github.com:acme/web.git',
    );
    const pulls = hx.services.trackers.tracker(c.id).pulls;
    vi.spyOn(pulls, 'findOpen').mockResolvedValue(null);
    const create = vi.spyOn(pulls, 'create').mockResolvedValue({
      id: 5,
      url: 'https://github.com/acme/web/pull/5',
      repositoryId: 'web',
      status: 'active',
      isDraft: true,
    });
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](
      hx.input({
        baseRef: 'origin/main',
        openShell: false,
        workItem: {
          id: '4',
          type: 'Bug',
          title: 'Login fails',
          url: null,
          project: null,
        },
        branch: 'bug/4-login-fails',
      }),
    );
    await done;
    commitFile(t.worktreePath, 'feature.txt', 'a\n', 'Add the feature');
    await hx.h['tasks:finish'](t.id, {
      closeTerminals: true,
      removeWorktree: true,
      deleteBranch: true,
      createPullRequest: true,
      confirmDiscardUnsaved: true,
    });
    expect(git(bare, 'branch', '--list', t.branch).trim()).toContain(t.branch);
    expect(create).toHaveBeenCalledWith(
      { place: 'web', name: 'web' },
      expect.objectContaining({ source: t.branch, item: null }),
    );
  });
});

describe('handlers: connecting a GitHub project', () => {
  const BOARD = {
    number: 3,
    id: 'PVT_3',
    title: 'Shellie Test',
    statusFieldId: 'F_status',
    iterationFieldId: 'F_sprint',
  };
  const START = {
    moveToInProgress: true,
    assignToMe: true,
    stateOverrides: {},
  };
  /** A GitHub that knows anna-x, the organization acme and its board 3. */
  const github = () =>
    fakeGithub(
      {
        'GET /user': { body: { login: 'anna-x', name: 'Anna' } },
        'GET /users/acme': { body: { login: 'acme' } },
        'GET /user/orgs': { body: [{ login: 'acme' }] },
      },
      () => ({
        body: { data: { organization: { projectV2: { id: 'PVT_3' } } } },
      }),
    );
  async function setup(signInToken: string | null = null) {
    const gh = github();
    const tel = telemetryEvents();
    const forget = vi.fn();
    const hx = await harness(fakeCrypto(), {
      githubFetch: gh.fetch,
      telemetry: tel.telemetry,
      githubConnect: {
        start: vi.fn(),
        cancel: vi.fn(),
        openPage: vi.fn(),
        login: () => null,
        token: () => signInToken,
        forget,
      },
    });
    // Calls through a saved connection's tracker go to the same stand-in GitHub.
    const h = createHandlers({
      ...hx.services,
      trackers: new TrackerRegistry(
        hx.connections,
        gh.fetch,
        async () => [],
        NO_WIKI_CLONES,
      ),
    });
    return { hx, h, gh, tel, forget };
  }

  it('saves the owner and board with the sign-in token, sets the status and lets the token go', async () => {
    const t = await setup('gho_signed');
    await t.hx.settings.update((cur) => ({
      ...cur,
      onboarding: { ...cur.onboarding, tracker: 'none' },
    }));
    const c = await t.h['github:connect:save']({
      auth: { signIn: true },
      owner: 'acme',
      ownerKind: 'organization',
      board: BOARD,
      workItemOnStart: START,
    });
    expect(c).toMatchObject({
      provider: 'github',
      name: 'acme',
      organizationUrl: 'https://github.com/acme',
      project: 'Shellie Test',
      status: 'ok',
      user: 'Anna',
      userUniqueName: 'anna-x',
      github: { owner: 'acme', ownerKind: 'organization', board: BOARD },
    });
    expect(await t.hx.connections.token(c.id)).toBe('gho_signed');
    expect(t.gh.calls.every((x) => x.auth === 'Bearer gho_signed')).toBe(true);
    expect(t.forget).toHaveBeenCalled();
    expect(t.hx.broadcasts.some((b) => b.event === 'connections:changed')).toBe(
      true,
    );
    expect(t.tel.named('connection.saved')).toEqual([
      [
        'connection.saved',
        { connections: 1, provider: 'github', way: 'sign-in' },
        undefined,
      ],
    ]);
    expect(t.hx.settings.get().onboarding.tracker).toBeNull();
    expect(JSON.stringify(t.hx.broadcasts)).not.toContain('gho_signed');
  });

  it('refuses without a sign-in and saves nothing', async () => {
    const t = await setup(null);
    await expect(
      t.h['github:connect:save']({
        auth: { signIn: true },
        owner: 'acme',
        ownerKind: 'organization',
        board: null,
        workItemOnStart: START,
      }),
    ).rejects.toThrow('Sign in with GitHub first.');
    expect(t.hx.connections.list()).toEqual([]);
  });

  it('does not save a token GitHub rejects', async () => {
    const t = await setup();
    const bad = fakeGithub({ 'GET /user': { status: 401, body: {} } });
    const h = createHandlers({ ...t.hx.services, githubFetch: bad.fetch });
    await expect(
      h['github:connect:save']({
        auth: { pat: 'ghp_bad' },
        owner: 'acme',
        ownerKind: 'organization',
        board: null,
        workItemOnStart: START,
      }),
    ).rejects.toThrow(/rejected the token/);
    expect(t.hx.connections.list()).toEqual([]);
  });

  it('keeps the stored token when the board changes, and replaces it on Update token', async () => {
    const t = await setup();
    const first = await t.h['github:connect:save']({
      auth: { pat: ' ghp_first ' },
      owner: 'acme',
      ownerKind: 'organization',
      board: null,
      workItemOnStart: START,
    });
    expect(first.project).toBe('acme');
    expect(t.tel.named('connection.saved').at(-1)?.[1]).toMatchObject({
      way: 'token',
    });
    const moved = await t.h['github:connect:save']({
      auth: { connectionId: first.id },
      owner: 'acme',
      ownerKind: 'organization',
      board: BOARD,
      workItemOnStart: START,
    });
    expect(moved.id).toBe(first.id);
    expect(moved.github?.board).toEqual(BOARD);
    expect(await t.hx.connections.token(first.id)).toBe('ghp_first');
    expect(t.tel.named('connection.saved').at(-1)?.[1]).not.toHaveProperty(
      'way',
    );
    const updated = await t.h['github:connect:save']({
      auth: { pat: 'ghp_second' },
      tokenFor: first.id,
      owner: 'acme',
      ownerKind: 'organization',
      board: BOARD,
      workItemOnStart: START,
    });
    expect(updated.id).toBe(first.id);
    // Any save lets go of a sign-in token, whatever the auth.
    expect(t.forget).toHaveBeenCalledTimes(3);
    expect(t.hx.connections.list()).toHaveLength(1);
    expect(await t.hx.connections.token(first.id)).toBe('ghp_second');
    await expect(
      t.h['github:connect:save']({
        auth: { connectionId: first.id },
        owner: 'globex',
        ownerKind: 'organization',
        board: null,
        workItemOnStart: START,
      }),
    ).rejects.toThrow('A project keeps its owner.');
  });

  it('refuses a second Connect, or a Change board, to a board another project has', async () => {
    const t = await setup();
    const save = (
      auth: { pat: string } | { connectionId: string },
      board: typeof BOARD | null,
      workItemOnStart = START,
    ) =>
      t.h['github:connect:save']({
        auth,
        owner: 'acme',
        ownerKind: 'organization',
        board,
        workItemOnStart,
      });
    const onBoard = await save({ pat: 'ghp_a' }, BOARD);
    const bare = await save({ pat: 'ghp_b' }, null);
    const other = { ...START, moveToInProgress: false };
    await expect(save({ pat: 'ghp_c' }, BOARD, other)).rejects.toThrow(
      'This board is already connected.',
    );
    await expect(save({ pat: 'ghp_c' }, null)).rejects.toThrow(
      'This board is already connected.',
    );
    await expect(save({ connectionId: bare.id }, BOARD)).rejects.toThrow(
      'This board is already connected.',
    );
    expect(t.hx.connections.list()).toHaveLength(2);
    expect(await t.hx.connections.token(onBoard.id)).toBe('ghp_a');
    expect(t.hx.connections.get(onBoard.id).workItemOnStart).toEqual(START);
    expect(t.hx.connections.get(bare.id).github?.board).toBeNull();
    // Saving a project's own board again is not a clash.
    expect((await save({ connectionId: onBoard.id }, BOARD)).id).toBe(
      onBoard.id,
    );
  });

  it('probes owners and boards with a typed token, and refuses a fine-grained one', async () => {
    const t = await setup();
    expect(await t.h['github:connect:probe']({ pat: 'ghp_x' })).toEqual({
      login: 'anna-x',
      owners: [
        { login: 'anna-x', kind: 'user' },
        { login: 'acme', kind: 'organization' },
      ],
      missingScopes: [],
    });
    await expect(
      t.h['github:connect:probe']({ pat: 'github_pat_11X' }),
    ).rejects.toMatchObject({
      name: 'TrackerError',
      kind: 'http',
      message: expect.stringMatching(/fine-grained token/),
    });
    await expect(
      t.h['github:connect:probe']({ signIn: true }),
    ).rejects.toMatchObject({ name: 'TrackerError', kind: 'unauthorized' });
    const ado = await t.hx.connections.save({
      organizationUrl: 'https://dev.azure.com/uw',
      project: 'P',
      pat: 'p',
    });
    await expect(
      t.h['github:connect:probe']({ connectionId: ado.id }),
    ).rejects.toMatchObject({
      name: 'TrackerError',
      kind: 'http',
      message: 'This is not a GitHub project.',
    });
  });

  it('marks a saved GitHub project unauthorized when its probe is refused', async () => {
    const t = await setup();
    const c = await t.h['github:connect:save']({
      auth: { pat: 'ghp_x' },
      owner: 'acme',
      ownerKind: 'organization',
      board: null,
      workItemOnStart: START,
    });
    const revoked = fakeGithub({ 'GET /user': { status: 401, body: {} } });
    const h = createHandlers({
      ...t.hx.services,
      trackers: new TrackerRegistry(
        t.hx.connections,
        revoked.fetch,
        async () => [],
        NO_WIKI_CLONES,
      ),
    });
    await expect(
      h['connections:probe']({ organizationUrl: '', connectionId: c.id }),
    ).rejects.toThrow(/rejected the token/);
    expect(t.hx.connections.get(c.id).status).toBe('unauthorized');
  });

  it('Update token refuses a token that cannot reach the project owner', async () => {
    const t = await setup('gho_other');
    const kept = await t.hx.connections.save({
      organizationUrl: 'https://github.com/globex',
      project: 'globex',
      pat: 'ghp_kept',
      provider: 'github',
      github: { owner: 'globex', ownerKind: 'organization', board: null },
    });
    for (const auth of [{ pat: 'ghp_x' }, { signIn: true as const }])
      await expect(
        t.h['github:connect:save']({
          auth,
          tokenFor: kept.id,
          owner: 'globex',
          ownerKind: 'organization',
          board: null,
          workItemOnStart: START,
        }),
      ).rejects.toMatchObject({
        name: 'TrackerError',
        kind: 'unauthorized',
        message:
          'This token cannot reach globex. Sign in as an account that can.',
      });
    expect(await t.hx.connections.token(kept.id)).toBe('ghp_kept');
    // An owner the token reaches is updated as before.
    const acme = await t.h['github:connect:save']({
      auth: { pat: 'ghp_x' },
      owner: 'acme',
      ownerKind: 'organization',
      board: null,
      workItemOnStart: START,
    });
    const again = await t.h['github:connect:save']({
      auth: { pat: 'ghp_y' },
      tokenFor: acme.id,
      owner: 'acme',
      ownerKind: 'organization',
      board: null,
      workItemOnStart: START,
    });
    expect(again.id).toBe(acme.id);
  });

  it('asks to authorise the token for single sign-on, without marking it rejected', async () => {
    const t = await setup();
    const c = await t.h['github:connect:save']({
      auth: { pat: 'ghp_x' },
      owner: 'acme',
      ownerKind: 'organization',
      board: null,
      workItemOnStart: START,
    });
    const sso = fakeGithub({
      'GET /user': {
        status: 403,
        body: {},
        headers: {
          'x-github-sso':
            'required; url=https://github.com/orgs/acme/sso?authorization_request=abc',
        },
      },
    });
    const h = createHandlers({
      ...t.hx.services,
      trackers: new TrackerRegistry(
        t.hx.connections,
        sso.fetch,
        async () => [],
        NO_WIKI_CLONES,
      ),
    });
    await expect(h['connections:verify'](c.id)).rejects.toMatchObject({
      hint: 'sso',
      message:
        'Authorise this token for acme: https://github.com/orgs/acme/sso?authorization_request=abc',
    });
    expect(t.hx.connections.get(c.id).status).toBe('ok');
  });

  it('verifies and probes a saved GitHub project through GitHub, not Azure DevOps', async () => {
    const t = await setup();
    const c = await t.h['github:connect:save']({
      auth: { pat: 'ghp_x' },
      owner: 'acme',
      ownerKind: 'organization',
      board: BOARD,
      workItemOnStart: START,
    });
    await t.hx.connections.setStatus(c.id, 'unauthorized');
    expect(await t.h['connections:verify'](c.id)).toMatchObject({
      status: 'ok',
      user: 'Anna',
    });
    expect(
      await t.h['connections:probe']({
        organizationUrl: 'ignored',
        connectionId: c.id,
      }),
    ).toEqual({
      user: 'Anna',
      uniqueName: 'anna-x',
      projects: [],
      canListProjects: false,
    });
    await expect(
      t.h['connections:saveMany']({
        organizationUrl: 'https://github.com/acme',
        pat: 'ghp_x',
        projects: ['web'],
        workItemOnStart: START,
        provider: 'github',
      }),
    ).rejects.toThrow('Choose the GitHub owner');
  });
});
