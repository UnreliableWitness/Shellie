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
import {
  createTaskSetup,
  type SetupWatch,
  type TaskSetupDeps,
} from './taskSetup';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const ME = 'me@example.com';

/** Tabs that run until the test ends them. */
class Tabs extends EventEmitter<{
  exit: [id: string, code: number];
  data: [id: string, text: string];
}> {
  readonly codes = new Map<string, number | null>();
  readonly printed = new Map<string, string>();
  readonly killed: string[] = [];
  /** Whether one that is killed is seen to end. */
  ends = true;
  buffer = (id: string) => this.printed.get(id) ?? null;
  print(id: string, text: string) {
    this.printed.set(id, (this.printed.get(id) ?? '') + text);
    this.emit('data', id, text);
  }
  end = async (id: string) => {
    if (!this.codes.has(id)) return false;
    this.killed.push(id);
    this.codes.delete(id);
    return this.ends;
  };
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
    /** What happens while a tab is opened. */
    opening?: (label: string) => Promise<void>;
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
  const item: {
    type: string;
    state: string;
    assignedTo: string | null;
    closed?: boolean;
  } = { type: 'Bug', state: 'To Do', assignedTo: null };
  /** Azure DevOps' states, or the options of a GitHub board. */
  const states: { name: string; category: string }[] = [
    { name: 'To Do', category: 'todo' },
    { name: 'Doing', category: 'doing' },
    { name: 'Resolved', category: 'review' },
    { name: 'Done', category: 'done' },
  ];
  const items = {
    forStart: vi.fn(async () => ({ ...item })),
    typeStates: vi.fn(async () => states),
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
    worktreeAddExisting: async (_repo: string, w: { path: string }) => {
      mkdirSync(w.path, { recursive: true });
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
      await o.opening?.(def.label);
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
    states,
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
      taken: true,
    });
    expect(x.items.update).not.toHaveBeenCalled();
    // Mine already, in other letters: only the state is left to set.
    x.item.assignedTo = 'Me@Example.com';
    expect(await x.setup.startItem(t.id)).toEqual({ ok: true });
    expect(x.items.update.mock.calls.map((c) => c[1])).toEqual([
      { state: 'Doing' },
    ]);
  });

  const LEFT = 'so it was left as it is.';
  const GITHUB = {
    provider: 'github' as const,
    organizationUrl: 'https://github.com/contoso',
    userUniqueName: 'me',
  };
  const board = {
    id: 'p1',
    number: 1,
    title: 'Shop',
    statusFieldId: 'f1',
    iterationFieldId: null,
  };
  type Now = { state: string; assignedTo?: string; closed?: boolean };
  describe.each([
    {
      tracker: 'Azure DevOps',
      connection: {},
      me: ME,
      todo: 'To Do',
      closed: { state: 'Done' } as Now,
    },
    {
      tracker: 'a GitHub board',
      connection: {
        ...GITHUB,
        github: { owner: 'contoso', ownerKind: 'organization' as const, board },
      },
      me: 'me',
      todo: 'Open',
      // A closed issue is in no column: its state reads as that of one that is not on the board.
      closed: { state: 'Open', closed: true } as Now,
    },
  ])('on $tracker', ({ connection, me, todo, closed }) => {
    const at = async (state: Now) => {
      const x = await make({ connection });
      const t = await x.setup.create(x.input(), { startItem: 'after' });
      await x.setup.setupDone(t.id, x.never);
      Object.assign(x.item, state);
      const outcome = await x.setup.startItem(t.id);
      return { outcome, changes: x.items.update.mock.calls.map((c) => c[1]) };
    };

    it.each<[string, Now, string]>([
      ['closed', closed, `The work item is closed now, ${LEFT}`],
      [
        'closed while it is mine',
        { ...closed, assignedTo: me },
        `The work item is closed now, ${LEFT}`,
      ],
      [
        'started without an assignee',
        { state: 'Doing' },
        `The work item was started meanwhile, ${LEFT}`,
      ],
      [
        'waiting for review',
        { state: 'Resolved', assignedTo: me },
        `The work item is in the state "Resolved" now, ${LEFT}`,
      ],
      [
        'in a state nobody knows',
        { state: 'Parked', assignedTo: me },
        `The work item is in the state "Parked" now, ${LEFT}`,
      ],
    ])('writes nothing to an item that is %s', async (_name, state, reason) => {
      expect(await at(state)).toEqual({
        outcome: { ok: false, reason, taken: true },
        changes: [],
      });
    });

    it('is ok again for an item that is started and mine', async () => {
      expect(await at({ state: 'Doing', assignedTo: me })).toEqual({
        outcome: { ok: true },
        changes: [],
      });
    });

    it('starts one that is to do', async () => {
      expect(await at({ state: todo })).toEqual({
        outcome: { ok: true },
        changes: [{ state: 'Doing', assignedTo: me }],
      });
    });
  });

  it('knows a closed GitHub issue without a board too', async () => {
    const x = await make({
      connection: {
        ...GITHUB,
        github: { owner: 'contoso', ownerKind: 'organization', board: null },
      },
    });
    x.states.length = 0;
    x.item.state = 'Open';
    const t = await x.setup.create(x.input(), { startItem: 'after' });
    await x.setup.setupDone(t.id, x.never);
    x.item.closed = true;
    expect(await x.setup.startItem(t.id)).toMatchObject({ ok: false });
    expect(x.items.update).not.toHaveBeenCalled();
    x.item.closed = false;
    expect(await x.setup.startItem(t.id)).toEqual({ ok: true });
    expect(x.items.update.mock.calls.map((c) => c[1])).toEqual([
      { assignedTo: 'me' },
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

describe('who follows a setup', () => {
  const watching = () => {
    const seen: string[] = [];
    return {
      seen,
      watch: {
        step: (s) => seen.push(`${s.def.kind} ${s.status}`),
        line: (l) => seen.push(`line ${l}`),
        tab: (_id, commands) => seen.push(`tab ${commands.join(';')}`),
        print: (t) => seen.push(`print ${t}`),
      } satisfies SetupWatch,
    };
  };

  it('hears its steps, its tab and what that prints, until it lets go', async () => {
    const x = await make({ setup: ['npm ci', 'npm run build'] });
    const t = await x.setup.create(x.input());
    const { seen, watch } = watching();
    const off = x.setup.watchSetup(t.id, watch);
    const tab = (await x.ready(t.id)).terminals[0].id;
    x.tabs.print(tab, 'added 3');
    x.tabs.print('another', 'no');
    expect(seen).toContain('worktree done');
    expect(seen.indexOf('worktree running')).toBeLessThan(
      seen.indexOf('worktree done'),
    );
    expect(seen).toContain('tab npm ci;npm run build');
    expect(seen.at(-1)).toBe('print added 3');
    off();
    x.tabs.print(tab, 'more');
    expect(seen.at(-1)).toBe('print added 3');
    expect(x.tabs.listenerCount('data')).toBe(0);
    // One that comes later gets what was printed before.
    const late = watching();
    x.setup.watchSetup(t.id, late.watch);
    expect(late.seen).toEqual([
      'tab npm ci;npm run build',
      'print added 3more',
    ]);
  });

  it('can end it in its commands, and touches no other tab', async () => {
    const x = await make({ setup: ['npm ci'] });
    const t = await x.setup.create(x.input());
    const tab = (await x.ready(t.id)).terminals[0].id;
    const done = x.setup.setupDone(t.id, x.never);
    x.tabs.codes.set('mine', null);
    await x.setup.stopSetup(t.id);
    expect(x.tabs.killed).toEqual([tab]);
    expect(await done).toMatchObject({ ok: false });
    // Known to be over, so what it left can be told from a person's work.
    expect(x.setup.isStopped(tab)).toBe(true);
    expect(x.setup.endedAt(t.id)).toBeGreaterThan(0);
  });

  it.each([
    // The person's shell is there when the setup is stopped, and stays theirs.
    ['before', 'Setup', []],
    ['while', null, ['Setup']],
  ])(
    'has no Setup tab when it is stopped %s that opens',
    async (_when, not, ended) => {
      let go = () => undefined as void;
      const opened: string[] = [];
      const x = await make({
        setup: ['npm ci'],
        opening: async (label) => {
          opened.push(label);
          if (not !== null || label === 'Setup')
            await new Promise<void>((resolve) => (go = resolve));
        },
      });
      const t = await x.setup.create(x.input({ openShell: true }));
      await vi.waitFor(() => expect(opened).toHaveLength(not === null ? 2 : 1));
      const shell = x.tabs.codes;
      await x.setup.stopSetup(t.id);
      go();
      await vi.waitFor(() => expect(x.task(t.id).terminals).toHaveLength(1));
      expect(x.task(t.id).terminals[0].label).not.toBe('Setup');
      if (not !== null) expect(opened).not.toContain(not);
      expect(x.tabs.killed).toHaveLength(ended.length);
      expect([...shell.keys()]).toEqual([x.task(t.id).terminals[0].id]);
    },
  );

  it('does not call a tab ended that was not seen to end', async () => {
    const x = await make({ setup: ['npm ci'] });
    const t = await x.setup.create(x.input());
    const tab = (await x.ready(t.id)).terminals[0].id;
    x.tabs.ends = false;
    await x.setup.stopSetup(t.id);
    expect(x.setup.isStopped(tab)).toBe(false);
  });

  it('can end it in a step that does not end by itself', async () => {
    const x = await make({
      git: { worktreeAdd: () => new Promise<never>(() => undefined) },
    });
    const t = await x.setup.create(x.input());
    const { seen, watch } = watching();
    x.setup.watchSetup(t.id, watch);
    await vi.waitFor(() => expect(seen).toContain('worktree running'));
    await x.setup.stopSetup(t.id);
    expect(x.task(t.id).status).toBe('setup-failed');
    expect(x.ops.tryClaim(t.id)).toBe(true);
    expect(x.tabs.killed).toEqual([]);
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

  it('is ok once the commands were accepted and a retry ran them', async () => {
    let offline = true;
    const o = {
      gate: {
        state: 'never',
        next: { setup: ['npm ci'], run: null, apm: null },
      } as unknown as GatedConfig['gate'],
      git: {
        fetch: (async () => {
          if (offline) throw new Error('offline');
          return true;
        }) as () => Promise<never>,
      },
    };
    const x = await make(o);
    const t = await x.setup.create(x.input());
    expect(await x.setup.setupDone(t.id, x.never)).toMatchObject({ ok: false });
    offline = false;
    o.gate = { state: 'accepted' } as unknown as GatedConfig['gate'];
    x.config.setup = ['npm ci'];
    await x.setup.retry(t.id);
    const done = x.setup.setupDone(t.id, x.never);
    const { terminals } = await x.ready(t.id);
    expect(await now(done)).toBe('waiting');
    x.tabs.finish(terminals[0].id, 0);
    expect(await done).toEqual({ ok: true });
  });

  it('answers when the end of the setup cannot be stored', async () => {
    const x = await make();
    x.deps.ops = {
      ...x.ops,
      patchTask: async (id, patch) => {
        if (patch.status) throw new Error('the disk is full');
        await x.ops.patchTask(id, patch);
      },
    };
    const setup = createTaskSetup(x.deps);
    const t = await setup.create(x.input());
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 1000);
    expect(await setup.setupDone(t.id, stop.signal)).toEqual({
      ok: false,
      reason: 'The setup failed: the disk is full',
    });
  });

  it('forgets the Setup tab of an earlier setup when the task is reopened', async () => {
    const x = await running();
    await x.ops.mutateTask(x.id, (t) => {
      t.status = 'setting-up';
      t.terminals = [];
      // The home was kept; only another repository is made again, and nothing is run in it.
      t.extraWorkspaces = [
        {
          id: 'w2',
          repoId: 'r1',
          branch: t.branch,
          worktreePath: `${t.worktreePath}-api`,
          baseRef: 'origin/main',
          baseSha: null,
          source: 'use',
          summary: null,
          pullRequest: null,
          reopen: { from: null },
          dropped: false,
        },
      ];
    });
    x.config.setup = [];
    x.ops.tryClaim(x.id);
    x.setup.start(x.id);
    expect(await x.setup.setupDone(x.id, x.never)).toEqual({ ok: true });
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
      cutOff: true,
    });
  });

  it('tells a setup that a quit cut off from one that failed', async () => {
    const x = await make({ setup: ['npm ci'] });
    const t = await x.setup.create(x.input());
    await x.setup.setupDone(t.id, AbortSignal.abort());
    await x.ready(t.id);
    // What a start makes of a task that was still setting up.
    await x.ops.mutateTask(t.id, (task) => {
      task.status = 'setup-failed';
    });
    expect(await createTaskSetup(x.deps).setupDone(t.id, x.never)).toEqual({
      ok: false,
      reason: 'The setup was cut off before it was done.',
      cutOff: true,
    });
  });

  it('is not ok when commands that waited for a yes were passed over by a retry', async () => {
    const o = {
      gate: {
        state: 'never',
        next: { setup: ['npm ci'], run: null, apm: null },
      } as unknown as GatedConfig['gate'],
    };
    const x = await make(o);
    let isFull = true;
    x.deps.ops = {
      ...x.ops,
      patchTask: async (id, patch) => {
        // Its tabs are open by then, so a retry does not come back to that step.
        if (isFull && patch.status === 'ready')
          throw new Error('the disk is full');
        await x.ops.patchTask(id, patch);
      },
    };
    const setup = createTaskSetup(x.deps);
    const t = await setup.create(x.input({ openShell: true }));
    expect(await setup.setupDone(t.id, x.never)).toMatchObject({ ok: false });
    isFull = false;
    o.gate = { state: 'accepted' } as unknown as GatedConfig['gate'];
    x.config.setup = ['npm ci'];
    await setup.retry(t.id);
    expect(await setup.setupDone(t.id, x.never)).toEqual({
      ok: false,
      reason: "web's commands wait for someone to accept them in Shellie.",
    });
  });
});

describe('the task of a build', () => {
  it('is found by the build, also after a restart, and is no other task', async () => {
    const x = await make();
    const t = await x.setup.create(x.input(), {
      startItem: 'after',
      build: 'b1',
    });
    await x.setup.setupDone(t.id, x.never);
    const other = await x.setup.create(
      x.input({ workItem: null, name: 'Other', branch: 'other' }),
    );
    expect(x.task(other.id)).not.toHaveProperty('botBuild');
    expect(createTaskSetup(x.deps).taskOfBuild('b1')?.id).toBe(t.id);
    expect(x.setup.taskOfBuild('b2')).toBeNull();
  });

  it('has the agent packages of the agent that builds, which has no tab', async () => {
    const x = await make();
    const { path: web } = x.deps.repos.get('r1');
    mkdirSync(web, { recursive: true });
    writeFileSync(path.join(web, 'apm.yml'), 'name: web\n');
    const t = await x.setup.create(x.input(), {
      build: 'b1',
      buildAgent: 'opencode',
    });
    await x.setup.setupDone(t.id, x.never);
    const apm = x.setup.stateOf(t.id)?.steps.find((s) => s.def.kind === 'apm');
    expect(apm?.def.detail).toMatch(/^apm install --target .*opencode$/);
  });

  it("gets the ways whole, as a person's task does", async () => {
    const x = await make();
    const brain = path.join(x.deps.userData, 'brain');
    mkdirSync(path.join(brain, 'wiki'), { recursive: true });
    writeFileSync(path.join(brain, 'index.md'), '- index\n');
    writeFileSync(
      path.join(brain, 'wiki', 'way-coupon.md'),
      '---\ntitle: Ask\nwhen: a coupon is refused\ntype: shellieWay\n---\n\n1. Ask the shop API. *(reaches another system)*\n',
    );
    x.deps.brainFor = () =>
      ({
        id: 'b1',
        name: 'Shop',
        path: brain,
        options: { contextInTaskMd: true },
      }) as ReturnType<TaskSetupDeps['brainFor']>;
    const setup = createTaskSetup(x.deps);
    const built = await setup.create(x.input(), {
      startItem: 'after',
      build: 'b1',
    });
    await setup.setupDone(built.id, x.never);
    const own = await setup.create(
      x.input({ workItem: null, name: 'Coupon refused', branch: 'coupon' }),
    );
    await setup.setupDone(own.id, x.never);
    expect(x.taskMd(built.id)).toContain('1. Ask the shop API.');
    expect(x.taskMd(own.id)).toContain('1. Ask the shop API.');
  });

  /** A brain for the project, with a way of working per entry: its page's name and its steps. */
  const withWays = (
    x: Awaited<ReturnType<typeof make>>,
    ways: Record<string, string>,
    templatesVersion = 25,
  ) => {
    const brain = path.join(x.deps.userData, 'brain');
    mkdirSync(path.join(brain, 'wiki'), { recursive: true });
    writeFileSync(path.join(brain, 'index.md'), '- index\n');
    for (const [name, steps] of Object.entries(ways))
      writeFileSync(
        path.join(brain, 'wiki', `way-${name}.md`),
        `---\ntitle: Ask\nwhen: a coupon is refused\ntype: shellieWay\n---\n\n${steps}`,
      );
    x.deps.brainFor = () =>
      ({
        id: 'b1',
        name: 'Shop',
        path: brain,
        templatesVersion,
        options: { contextInTaskMd: true },
      }) as ReturnType<TaskSetupDeps['brainFor']>;
    return createTaskSetup(x.deps);
  };

  it("remembers the ways it was given, a person's task and a bot's", async () => {
    const x = await make();
    const setup = withWays(x, {
      coupon: '1. Ask the shop.\n2. Try the coupon.\n',
      refund: '1. Read the receipt.\n',
    });
    const own = await setup.create(x.input());
    await setup.setupDone(own.id, x.never);
    const built = await setup.create(
      x.input({ workItem: null, name: 'Coupon refused', branch: 'coupon' }),
      { build: 'b1' },
    );
    await setup.setupDone(built.id, x.never);
    const both = [
      { page: 'wiki/way-coupon.md', steps: 2, full: true },
      { page: 'wiki/way-refund.md', steps: 1, full: true },
    ];
    expect(x.task(own.id).ways).toHaveLength(2);
    expect(x.task(own.id).ways).toEqual(expect.arrayContaining(both));
    // Nobody knows yet how these do: a bot tries one at a time.
    expect(x.task(built.id).ways).toHaveLength(1);
    expect(both).toContainEqual(x.task(built.id).ways?.[0]);
  });

  /** The only task has these ways from an earlier setup by the time its brief is written. */
  const givenBefore = (
    x: Awaited<ReturnType<typeof make>>,
    ways: NonNullable<Task['ways']>,
  ) => {
    x.deps.hasWiki = () => true;
    x.deps.refreshBrain = async () => {
      await x.ops.patchTask(x.deps.store.state.tasks[0].id, { ways });
      return { ok: true } as Awaited<ReturnType<TaskSetupDeps['refreshBrain']>>;
    };
  };

  it('adds the ways of a later setup to those it was given before', async () => {
    const x = await make();
    givenBefore(x, [
      { page: 'wiki/way-coupon.md', steps: 1 },
      { page: 'wiki/way-refund.md', steps: 1 },
    ]);
    const setup = withWays(x, {
      coupon: '1. Ask the shop.\n2. Try the coupon.\n',
    });
    const t = await setup.create(x.input());
    await setup.setupDone(t.id, x.never);
    expect(x.task(t.id).ways).toEqual([
      { page: 'wiki/way-coupon.md', steps: 2, full: true },
      { page: 'wiki/way-refund.md', steps: 1 },
    ]);
  });

  it('keeps the ways it was given when a later setup gives none', async () => {
    const x = await make();
    const earlier = [{ page: 'wiki/way-refund.md', steps: 1 }];
    givenBefore(x, earlier);
    const setup = withWays(x, {});
    const t = await setup.create(x.input());
    await setup.setupDone(t.id, x.never);
    expect(x.taskMd(t.id)).toContain('## Context: Shop');
    expect(x.task(t.id).ways).toEqual(earlier);
  });

  it('tells which task was given ways, once they are remembered, and never fails on it', async () => {
    const x = await make();
    const told: unknown[] = [];
    x.deps.gaveWays = async (task, brainId) => {
      told.push([task.id, brainId, task.ways]);
      throw new Error('disk full');
    };
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const setup = withWays(x, { coupon: '1. Ask the shop.\n' });
    const t = await setup.create(x.input());
    expect(await setup.setupDone(t.id, x.never)).toMatchObject({ ok: true });
    expect(told).toEqual([
      [t.id, 'b1', [{ page: 'wiki/way-coupon.md', steps: 1, full: true }]],
    ]);
    log.mockRestore();
  });

  it('counts the ways a setup gave, in full and by name, from skills 26 on', async () => {
    const four = Object.fromEntries(
      ['a', 'b', 'c', 'd'].map((name) => [name, '1. Ask the shop.\n']),
    );
    const given = async (ways: Record<string, string>, version: number) => {
      const x = await make();
      const event = vi.fn();
      x.deps.telemetry = { ...NoopTelemetry, event };
      const setup = withWays(x, ways, version);
      const t = await setup.create(x.input());
      await setup.setupDone(t.id, x.never);
      expect(x.task(t.id).ways ?? []).toHaveLength(Object.keys(ways).length);
      return event.mock.calls.filter(([name]) => name === 'brain.ways.given');
    };
    expect(await given(four, 26)).toEqual([
      ['brain.ways.given', undefined, { full: 3, named: 1, moments: 0 }],
    ]);
    expect(await given({}, 26)).toEqual([]);
    expect(await given(four, 25)).toEqual([]);
  });

  it('remembers no ways when none were written into the brief', async () => {
    const x = await make();
    const setup = withWays(x, {});
    const t = await setup.create(x.input());
    await setup.setupDone(t.id, x.never);
    expect(x.taskMd(t.id)).toContain('## Context: Shop');
    expect(x.task(t.id)).not.toHaveProperty('ways');
  });

  const settings = (assignToMe: boolean) => ({
    connection: {
      workItemOnStart: {
        moveToInProgress: true,
        assignToMe,
        stateOverrides: {},
      },
    },
  });

  it('starts its item once, also when that was cut off and nobody is assigned', async () => {
    const x = await make(settings(false));
    const t = await x.setup.create(x.input(), { startItem: 'after' });
    await x.setup.setupDone(t.id, x.never);
    x.items.update.mockImplementationOnce(async () => {
      x.item.state = 'Doing';
      // The answer never came.
      throw new Error('timeout');
    });
    expect(await x.setup.startItem(t.id)).toEqual({
      ok: false,
      reason: 'timeout',
    });
    expect(x.task(t.id).itemStart).toEqual({ state: 'Doing', assigned: null });
    expect(await createTaskSetup(x.deps).startItem(t.id)).toEqual({ ok: true });
    expect(x.items.update).toHaveBeenCalledTimes(1);
  });

  it('keeps whom it assigned, and reads the board afresh', async () => {
    const x = await make(settings(true));
    const t = await x.setup.create(x.input(), { startItem: 'after' });
    await x.setup.setupDone(t.id, x.never);
    await x.setup.startItem(t.id);
    expect(x.task(t.id).itemStart).toEqual({ state: 'Doing', assigned: ME });
    expect(x.items.forStart).toHaveBeenLastCalledWith(expect.anything(), {
      fresh: true,
    });
  });

  it('starts an item of whoever had it when that was agreed', async () => {
    const x = await make(settings(true));
    const t = await x.setup.create(x.input(), { startItem: 'after' });
    await x.setup.setupDone(t.id, x.never);
    x.item.assignedTo = 'other@example.com';
    expect(
      await x.setup.startItem(t.id, { assignee: 'other@example.com' }),
    ).toEqual({ ok: true });
    expect(x.items.update.mock.calls.map((c) => c[1])).toEqual([
      { state: 'Doing' },
    ]);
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
      openCodex: false,
      environment: 'development',
    });
    x.config.fileError = '.shellie.yml: not valid YAML';
    await expect(x.setup.defaultInput('r1', workItem!)).rejects.toThrow(
      'not valid YAML',
    );
  });
});
