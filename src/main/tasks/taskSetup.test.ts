import { EventEmitter } from 'node:events';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type Connection,
  ConnectionSchema,
  type CreateTaskInput,
  type Repo,
  type Task,
} from '../../shared/types';
import { noDreams } from '../dreams/dreamHandlers';
import type { GatedConfig } from '../services/commandsFor';
import type { GitClient } from '../services/GitClient';
import { SetupRunner } from '../services/SetupRunner';
import { TaskStore } from '../services/TaskStore';
import { NoopTelemetry } from '../telemetry/AppInsightsClient';
import { testPlatform } from '../test-helpers/shell';
import { createTaskOps } from './taskOps';
import { createTaskSetup, type TaskSetupDeps } from './taskSetup';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const ME = 'me@example.com';

/** Tabs that run until the test ends them. */
class Tabs extends EventEmitter<{ exit: [id: string, code: number] }> {
  readonly codes = new Map<string, number | null>();
  has = (id: string) => this.codes.has(id);
  exitCode = (id: string) => this.codes.get(id) ?? null;
  finish(id: string, code: number) {
    this.codes.set(id, code);
    this.emit('exit', id, code);
  }
}

/** The service on a real store and setup runner; git, the tabs and the tracker are stand-ins. */
async function make(
  o: {
    setup?: string[];
    gate?: GatedConfig['gate'];
    connection?: Partial<Connection>;
    git?: Partial<Record<'fetch' | 'worktreeAdd', () => Promise<never>>>;
  } = {},
) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'shellie-task-setup-'));
  dirs.push(root);
  const store = new TaskStore(path.join(root, 'state.json'));
  await store.load();
  const ops = createTaskOps({ store, broadcast: () => {} });
  const repo = {
    id: 'r1',
    name: 'web',
    path: path.join(root, 'web'),
    baseBranch: 'main',
    connectionId: 'c1',
    configFound: true,
  } as Repo;
  const connection = ConnectionSchema.parse({
    id: 'c1',
    name: 'Shop',
    organizationUrl: 'https://dev.azure.com/contoso',
    project: 'Shop',
    user: 'Me',
    userUniqueName: ME,
    status: 'ok',
    checkedAt: null,
    ...o.connection,
  });
  const item = {
    type: 'Bug',
    state: 'To Do',
    assignedTo: null as string | null,
  };
  const items = {
    forStart: vi.fn(async () => ({ ...item })),
    typeStates: vi.fn(async () => [
      { name: 'To Do', category: 'todo' },
      { name: 'Doing', category: 'doing' },
    ]),
    details: vi.fn(async () => ({
      title: 'Coupon is refused',
      place: 'Shop',
      headline: [
        { label: 'Title', value: 'Coupon is refused' },
        { label: 'State', value: item.state },
      ],
      texts: [{ label: 'Description', text: 'A space at the end.' }],
      other: [],
      url: null,
      links: [],
      comments: [],
    })),
    update: vi.fn(async (_key: unknown, _change: unknown) => {}),
  };
  const git = {
    fetch: async () => true,
    branchExists: async () => false,
    validBranchName: async () => true,
    commonDir: async () => path.join(root, 'web', '.git'),
    run: async () => '',
    worktreeAdd: async (_repo: string, w: { path: string }) => {
      mkdirSync(w.path, { recursive: true });
      return 'sha';
    },
    ...o.git,
  } as unknown as GitClient;
  const tabs = new Tabs();
  const verifyConnection = vi.fn(async () => connection);
  const platform = testPlatform();
  const config = {
    base: 'main',
    branch: '{type}/{id}-{slug}',
    copy: [],
    copyAgentConfig: false,
    setup: o.setup ?? [],
    run: {},
    found: true,
    fileError: null as string | null,
    fromPage: o.gate !== undefined,
  };
  const deps: TaskSetupDeps = {
    ops,
    store,
    git,
    platform,
    repos: {
      find: (id) => (id === repo.id ? repo : null),
      get: () => repo,
      list: () => [repo],
      refresh: async () => repo,
    } as TaskSetupDeps['repos'],
    connections: {
      find: (id) => (id === 'c1' ? connection : null),
      get: () => connection,
    } as TaskSetupDeps['connections'],
    tracker: () =>
      ({ items }) as unknown as ReturnType<TaskSetupDeps['tracker']>,
    remoteUrl: async () => null,
    runner: new SetupRunner(git, platform),
    terminals: tabs as unknown as TaskSetupDeps['terminals'],
    telemetry: NoopTelemetry,
    broadcast: () => {},
    commandsFor: async () =>
      ({
        config,
        gate: o.gate ?? { state: 'file' },
        commands: null,
      }) as unknown as GatedConfig,
    brainFor: () => null,
    brainOf: () => null,
    hasWiki: () => false,
    refreshBrain: async () => ({ ok: false, message: '' }),
    hasSessionsIn: () => false,
    verifyConnection,
    spawnTerminal: async (_task, def) => {
      tabs.codes.set(def.id, null);
    },
    startRestored: async () => {},
    productionOver: () => false,
    endProduction: async () => {},
    productionUntil: () => '',
    repoDefaultOf: () => 'development',
    recordBaseline: async () => {},
    typesKnown: () => null,
    editor: () => undefined as never,
    dreams: noDreams().taskLink,
    projectFolder: async () => null,
    projectFolderPath: async () => null,
    userData: root,
  };
  const setup = createTaskSetup(deps);
  const input = (over: Partial<CreateTaskInput> = {}): CreateTaskInput => ({
    repoId: 'r1',
    baseRef: 'origin/main',
    name: '',
    workItem: {
      id: '7',
      type: 'Bug',
      title: 'Coupon is refused',
      url: null,
      project: 'Shop',
    },
    branch: 'bugfix/7-coupon',
    copy: false,
    commands: o.setup ?? [],
    startClaude: false,
    openShell: false,
    ...over,
  });
  const never = new AbortController().signal;
  const task = (id: string): Task =>
    store.state.tasks.find((t) => t.id === id)!;
  /** The task once it is ready, its Setup tab still running. */
  const ready = (id: string) =>
    vi.waitFor(() => {
      expect(ops.tryClaim(id)).toBe(true);
      ops.release(id);
      expect(task(id).status).toBe('ready');
      return task(id);
    });
  const taskMd = (id: string) =>
    readFileSync(path.join(task(id).worktreePath, '.shellie/task.md'), 'utf8');
  const remove = async (id: string) => {
    await store.update((s) => {
      s.tasks = s.tasks.filter((t) => t.id !== id);
    });
    await ops.tasksChanged();
  };
  return {
    setup,
    deps,
    ops,
    store,
    config,
    item,
    items,
    tabs,
    verifyConnection,
    input,
    never,
    task,
    ready,
    taskMd,
    remove,
  };
}

/** `p`'s value when it has settled by now, else 'waiting'. */
const now = async <T>(p: Promise<T>): Promise<T | 'waiting'> => {
  await new Promise((r) => setTimeout(r, 5));
  return Promise.race([p, Promise.resolve('waiting' as const)]);
};

describe('starting the work item', () => {
  it('starts it during the setup when nothing is asked', async () => {
    const x = await make();
    const t = await x.setup.create(x.input());
    expect(await x.setup.setupDone(t.id, x.never)).toEqual({ ok: true });
    expect(x.setup.stateOf(t.id)?.steps.map((s) => s.def.kind)).toEqual([
      'fetch',
      'worktree',
      'work-item',
      'task-file',
    ]);
    expect(x.items.update.mock.calls.map((c) => c[1])).toEqual([
      { state: 'Doing', assignedTo: ME },
    ]);
    expect(x.taskMd(t.id)).toContain('- State: Doing');
    expect(x.task(t.id).setup).not.toHaveProperty('itemLater');
  });

  it('leaves it alone until startItem when asked to start it after', async () => {
    const x = await make();
    const t = await x.setup.create(x.input(), { startItem: 'after' });
    expect(await x.setup.setupDone(t.id, x.never)).toEqual({ ok: true });
    expect(x.items.forStart).not.toHaveBeenCalled();
    expect(x.items.update).not.toHaveBeenCalled();
    expect(x.taskMd(t.id)).toContain('- State: To Do');
    // What a person wrote in the brief since stays.
    const file = path.join(x.task(t.id).worktreePath, '.shellie/task.md');
    writeFileSync(file, `${x.taskMd(t.id)}\nA note.\n`);
    const before = x.taskMd(t.id);
    expect(await x.setup.startItem(t.id)).toEqual({ ok: true });
    expect(x.items.update.mock.calls.map((c) => c[1])).toEqual([
      { state: 'Doing', assignedTo: ME },
    ]);
    expect(x.taskMd(t.id)).toBe(
      before.replace('- State: To Do', '- State: Doing'),
    );
  });

  it('leaves it alone on a retry too', async () => {
    let fail = true;
    const x = await make({
      git: {
        fetch: (async () => {
          if (fail) throw new Error('offline');
          return true;
        }) as () => Promise<never>,
      },
    });
    const t = await x.setup.create(x.input(), { startItem: 'after' });
    expect(await x.setup.setupDone(t.id, x.never)).toEqual({
      ok: false,
      reason: 'The setup failed at "Fetch base": offline',
    });
    fail = false;
    await x.setup.retry(t.id);
    expect(await x.setup.setupDone(t.id, x.never)).toEqual({ ok: true });
    expect(x.items.update).not.toHaveBeenCalled();
  });

  it('never touches an item somebody else has by now', async () => {
    const x = await make();
    const t = await x.setup.create(x.input(), { startItem: 'after' });
    await x.setup.setupDone(t.id, x.never);
    x.item.assignedTo = 'other@example.com';
    expect(await x.setup.startItem(t.id)).toEqual({
      ok: false,
      reason:
        'The work item is assigned to somebody else now, so it was left as it is.',
    });
    expect(x.items.update).not.toHaveBeenCalled();
    // Mine already, in other letters: only the state is left to set.
    x.item.assignedTo = 'Me@Example.com';
    expect(await x.setup.startItem(t.id)).toEqual({ ok: true });
    expect(x.items.update.mock.calls.map((c) => c[1])).toEqual([
      { state: 'Doing' },
    ]);
  });

  it('says why when the tracker refuses, or nobody can be looked up', async () => {
    const x = await make({ connection: { userUniqueName: null } });
    const t = await x.setup.create(x.input(), { startItem: 'after' });
    await x.setup.setupDone(t.id, x.never);
    x.verifyConnection.mockRejectedValueOnce(new Error('Sign in again'));
    expect(await x.setup.startItem(t.id)).toEqual({
      ok: false,
      reason: 'Sign in again',
    });
    expect(x.items.update).not.toHaveBeenCalled();
    x.items.update.mockRejectedValueOnce(new Error('Not allowed'));
    expect(await x.setup.startItem(t.id)).toEqual({
      ok: false,
      reason: 'Not allowed',
    });
    expect(x.taskMd(t.id)).toContain('- State: To Do');
  });

  it('has nothing to start without an item, a repository or start settings', async () => {
    const x = await make({
      connection: {
        workItemOnStart: {
          moveToInProgress: false,
          assignToMe: false,
          stateOverrides: {},
        },
      },
    });
    const none = [
      x.input(),
      x.input({ workItem: null, name: 'Spike', branch: 'spike' }),
      x.input({ repoId: null }),
    ];
    for (const i of none) {
      const t = await x.setup.create(i, { startItem: 'after' });
      expect(await x.setup.setupDone(t.id, x.never)).toEqual({ ok: true });
      expect(await x.setup.startItem(t.id)).toEqual({ ok: true });
    }
    expect(x.items.forStart).not.toHaveBeenCalled();
    expect(await x.setup.startItem('gone')).toMatchObject({ ok: false });
  });
});

describe('what was agreed', () => {
  const agreed =
    '- The space is ignored.\n\n## Work item\n\n- State: as it was';

  it('is a section of task.md that stays when the file is made again', async () => {
    const x = await make();
    const t = await x.setup.create(x.input(), {
      startItem: 'after',
      agreed: `${agreed}\n`,
    });
    await x.setup.setupDone(t.id, x.never);
    const md = x.taskMd(t.id);
    expect(md).toContain(`\n## What was agreed\n\n${agreed}\n`);
    expect(md.indexOf('## What was agreed')).toBeLessThan(
      md.indexOf('### Description'),
    );
    const stored = new TaskStore(path.join(x.deps.userData, 'state.json'));
    await stored.load();
    expect(stored.state.tasks[0]).toMatchObject({
      agreed,
      setup: { itemLater: true },
    });
    // Its own headings are not taken for the work item's.
    await x.setup.startItem(t.id);
    expect(x.taskMd(t.id)).toContain(agreed);
    expect(x.taskMd(t.id)).toContain('- State: Doing');
    // Reopen and `shellie use` write the brief again, from the stored task when the file is gone.
    await x.ops.patchTask(t.id, { taskFolder: x.task(t.id).worktreePath });
    await x.setup.writeBrief(t.id);
    expect(x.taskMd(t.id).split(agreed)).toHaveLength(2);
    rmSync(path.join(x.task(t.id).worktreePath, '.shellie/task.md'));
    await x.setup.writeBrief(t.id);
    expect(x.taskMd(t.id).split(agreed)).toHaveLength(2);
  });

  it('is left out when there is nothing in it', async () => {
    const x = await make();
    const t = await x.setup.create(x.input(), { agreed: ' \n' });
    await x.setup.setupDone(t.id, x.never);
    expect(x.taskMd(t.id)).not.toContain('What was agreed');
    expect(x.task(t.id)).not.toHaveProperty('agreed');
  });
});

describe('setupDone', () => {
  /** A task whose Setup tab runs, with who listens before anybody waits for it. */
  const running = async (o: Parameters<typeof make>[0] = {}) => {
    const x = await make({ setup: ['npm ci'], ...o });
    const t = await x.setup.create(x.input());
    const tab = (await x.ready(t.id)).terminals[0].id;
    return { ...x, id: t.id, tab };
  };

  it.each([
    [0, { ok: true }],
    [3, { ok: false, reason: 'The setup commands failed with exit code 3.' }],
    [
      -1,
      {
        ok: false,
        reason:
          'The setup commands ended, but it is not known whether they worked.',
      },
    ],
  ])('waits for the Setup tab, which ends with %i', async (code, outcome) => {
    const x = await running();
    const done = x.setup.setupDone(x.id, x.never);
    expect(x.task(x.id).status).toBe('ready');
    x.tabs.finish('another-tab', 1);
    expect(await now(done)).toBe('waiting');
    x.tabs.finish(x.tab, code);
    expect(await done).toEqual(outcome);
    expect(x.tabs.listenerCount('exit')).toBe(0);
    // Asked again, when it has long ended.
    expect(await x.setup.setupDone(x.id, x.never)).toEqual(outcome);
    expect(x.tabs.listenerCount('exit')).toBe(0);
  });

  it('waits from before the setup has ended', async () => {
    const x = await make({ setup: ['npm ci'] });
    const t = await x.setup.create(x.input());
    const done = x.setup.setupDone(t.id, x.never);
    const { terminals } = await x.ready(t.id);
    expect(await now(done)).toBe('waiting');
    x.tabs.finish(terminals[0].id, 0);
    expect(await done).toEqual({ ok: true });
  });

  it('gives the task free when the setup failed before its commands', async () => {
    const x = await make({
      setup: ['npm ci'],
      git: { worktreeAdd: () => Promise.reject(new Error('disk is full')) },
    });
    const t = await x.setup.create(x.input());
    expect(await x.setup.setupDone(t.id, x.never)).toEqual({
      ok: false,
      reason: 'The setup failed at "Create branch and worktree": disk is full',
    });
    expect(x.ops.tryClaim(t.id)).toBe(true);
  });

  it('says why when the setup could not be planned', async () => {
    const x = await make();
    x.deps.repos.get = () => {
      throw new Error('Unknown repository');
    };
    const { create } = createTaskSetup(x.deps);
    await expect(create(x.input())).rejects.toThrow('Unknown repository');
    const y = await make();
    let reads = 0;
    const get = y.deps.repos.get;
    y.deps.repos.get = (id) => {
      if (++reads > 1) throw new Error('Unknown repository');
      return get(id);
    };
    const setup = createTaskSetup(y.deps);
    const t = await setup.create(y.input());
    expect(await setup.setupDone(t.id, y.never)).toEqual({
      ok: false,
      reason: 'The setup failed: Unknown repository',
    });
  });

  it('is not ok while the commands wait for a yes on this computer', async () => {
    const x = await make({
      gate: {
        state: 'never',
        next: { setup: ['npm ci'], run: null, apm: null },
      } as unknown as GatedConfig['gate'],
    });
    const t = await x.setup.create(x.input());
    expect(await x.setup.setupDone(t.id, x.never)).toEqual({
      ok: false,
      reason: "web's commands wait for someone to accept them in Shellie.",
    });
  });

  it.each<
    [string, (x: Awaited<ReturnType<typeof running>>) => unknown, string]
  >([
    ['the task is removed', (x) => x.remove(x.id), 'The task was removed.'],
    [
      'the tab is closed',
      (x) => x.ops.patchTask(x.id, { terminals: [] }),
      'The Setup tab was closed, so it is not known whether its commands worked.',
    ],
    [
      'the tab is stopped',
      (x) => x.setup.tabStopped(x.tab),
      'The Setup tab was stopped before its commands ended.',
    ],
  ])('ends when %s', async (_name, act, reason) => {
    const x = await running();
    const done = x.setup.setupDone(x.id, x.never);
    x.setup.tabStopped('another-tab');
    await x.ops.tasksChanged();
    expect(await now(done)).toBe('waiting');
    await act(x);
    expect(await done).toEqual({ ok: false, reason });
    expect(x.tabs.listenerCount('exit')).toBe(0);
  });

  it('ends when it is told to stop, also before it began', async () => {
    const x = await running();
    const stop = new AbortController();
    const done = x.setup.setupDone(x.id, stop.signal);
    stop.abort();
    const stopped = { ok: false, reason: 'Waiting for the setup was stopped.' };
    expect(await done).toEqual(stopped);
    expect(await x.setup.setupDone(x.id, stop.signal)).toEqual(stopped);
    expect(x.tabs.listenerCount('exit')).toBe(0);
  });

  it('finds the tab again after a restart of Shellie, and says when it is gone', async () => {
    const x = await running();
    const restarted = createTaskSetup(x.deps);
    const done = restarted.setupDone(x.id, x.never);
    expect(await now(done)).toBe('waiting');
    x.tabs.finish(x.tab, 0);
    expect(await done).toEqual({ ok: true });
    x.tabs.codes.clear();
    expect(await createTaskSetup(x.deps).setupDone(x.id, x.never)).toEqual({
      ok: false,
      reason: 'The Setup tab was stopped before its commands ended.',
    });
  });
});

describe('defaultInput', () => {
  it('is what Start sends, on Development and without tabs', async () => {
    const x = await make({ setup: ['npm ci'] });
    const { workItem } = x.input();
    expect(await x.setup.defaultInput('r1', workItem!)).toEqual({
      repoId: 'r1',
      baseRef: 'origin/main',
      name: '',
      workItem,
      branch: 'bugfix/7-coupon-is-refused',
      copy: true,
      commands: ['npm ci'],
      startClaude: false,
      openShell: false,
      openCopilot: false,
      openOpencode: false,
      environment: 'development',
    });
    x.config.fileError = '.shellie.yml: not valid YAML';
    await expect(x.setup.defaultInput('r1', workItem!)).rejects.toThrow(
      'not valid YAML',
    );
  });
});
