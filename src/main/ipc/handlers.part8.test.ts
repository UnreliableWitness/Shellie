// handlers tests, part 8: every reader of setup, run and apm goes through the commands gate (project step 4).
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { PageSettings } from '../../shared/projectPages';
import type { PageSettingsRead } from '../projects/pageSettings';
import type { RunBackend } from '../secrets/RunHub';
import { loadEffectiveConfig } from '../services/effectiveConfig';
import { commitFile } from '../test-helpers/gitRepo';
import { fakeCrypto } from '../test-helpers/fakeCrypto';
import type { Services } from './handlers';
import { harness, telemetryEvents } from './handlersHarness';

const PAGE: PageSettings = {
  setupCommands: ['echo from-the-page'],
  runCommands: { dev: 'echo dev-from-the-page' },
};

/** The harness, with `page` as the webshop repository's page settings in the project; the run hub's backend kept. */
async function gated(first: PageSettingsRead = PAGE) {
  let page = first;
  const tel = telemetryEvents();
  let backend: RunBackend | null = null;
  const runs: NonNullable<Services['runs']> = {
    attach: (x) => {
      backend = x;
    },
    names: async () => ({ names: [], refusal: null, fromPage: false }),
    data: () => {},
    exit: () => {},
    tabGone: () => {},
    pendingRuns: () => [],
    approve: () => {},
  };
  const hx = await harness(fakeCrypto(), {
    runs,
    telemetry: tel.telemetry,
    pageSettings: async () => page,
  });
  hx.services.loadConfig = (p, opts) =>
    loadEffectiveConfig(
      p,
      {
        repos: () => hx.services.repos.list(),
        tasks: () => hx.store.state.tasks,
        pageSettings: (r) => (r.id === hx.added.id ? page : null),
      },
      opts,
    );
  return {
    hx,
    tel,
    backend: () => backend!,
    now: (p: PageSettingsRead) => (page = p),
  };
}

describe('handlers: the commands gate', () => {
  it('never: New task, quick start and the palette are offered none of the page commands', async () => {
    const { hx } = await gated();
    const { config } = await hx.h['repos:config'](hx.added.id);
    expect(config.setup).toEqual([]);
    // The run list feeds the run tabs and the palette's Run entries.
    expect(config.run).toEqual({});
  });

  it("repos:config gives the page's own commands beside the gated ones, and says they wait", async () => {
    const { hx } = await gated();
    const page = {
      setup: PAGE.setupCommands,
      run: PAGE.runCommands,
      apm: null,
    };
    const waiting = await hx.h['repos:config'](hx.added.id);
    const defaults = { setup: [], run: {}, apm: null };
    expect(waiting.page).toEqual({
      settings: PAGE,
      commands: page,
      defaults,
      waits: ['setup', 'run'],
    });
    expect(waiting.config).not.toHaveProperty('pageCommands');
    await hx.services.repos.acceptCommands(hx.added.id, {
      setup: PAGE.setupCommands!,
      run: PAGE.runCommands!,
      apm: null,
    });
    expect((await hx.h['repos:config'](hx.added.id)).page).toEqual({
      settings: PAGE,
      commands: page,
      defaults,
      waits: [],
    });
    const file = await gated(null);
    expect(
      await file.hx.h['repos:config'](file.hx.added.id),
    ).not.toHaveProperty('page');
  });

  it.each([
    ['never', false],
    ['waiting with only runs accepted', true],
  ])(
    '%s: a task starts without the page setup and its setup says why',
    async (_, runs) => {
      const { hx } = await gated();
      if (runs)
        await hx.services.repos.acceptCommands(hx.added.id, {
          run: PAGE.runCommands,
        });
      const done = hx.setupDone();
      // A New task screen still showing the page's command: it does not run.
      const t = await hx.h['tasks:create'](
        hx.input({ commands: ['echo from-the-page'] }),
      );
      expect((await done).ok).toBe(true);
      const task = hx.store.state.tasks.find((x) => x.id === t.id)!;
      expect(task.setup.commands).toEqual([]);
      expect(task.terminals.some((d) => d.setupCommands)).toBe(false);
      const state = await hx.h['tasks:setupState'](t.id);
      const wait = state!.steps.find((s) =>
        s.def.label.includes('commands wait for someone to accept them'),
      );
      expect(wait?.def.label).toBe(
        "webshop's commands wait for someone to accept them in Shellie.",
      );
      expect(wait?.status).toBe('warn');
      await hx.terminals.killAllForTask(t.id);
    },
  );

  it('never: shellie run is refused with the sentence', async () => {
    const { hx, backend } = await gated();
    const c = await backend().config(hx.repo);
    expect(c.run).toEqual({});
    expect(c.refusal).toBe(
      "webshop's commands wait for a person to accept them in Shellie.",
    );
  });

  it('waiting: the accepted old commands are offered and kept, the new ones are not', async () => {
    const { hx, backend } = await gated();
    await hx.services.repos.acceptCommands(hx.added.id, {
      setup: ['echo old-setup'],
      run: { dev: 'echo old-dev' },
      apm: null,
    });
    const { config } = await hx.h['repos:config'](hx.added.id);
    expect(config.setup).toEqual(['echo old-setup']);
    expect(config.run).toEqual({ dev: 'echo old-dev' });
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](
      hx.input({ commands: ['echo old-setup', 'echo from-the-page'] }),
    );
    expect((await done).ok).toBe(true);
    const task = hx.store.state.tasks.find((x) => x.id === t.id)!;
    expect(task.setup.commands).toEqual(['echo old-setup']);
    expect(task.terminals.find((d) => d.setupCommands)?.setupCommands).toEqual([
      'echo old-setup',
    ]);
    // An agent asking by name is refused even for the old ones.
    expect((await backend().config(hx.repo)).refusal).toContain(
      'A person must accept them in Shellie first.',
    );
    await hx.terminals.killAllForTask(t.id);
  });

  it('a config that cannot be read keeps none of the given commands', async () => {
    const { hx } = await gated();
    const load = hx.services.loadConfig;
    hx.services.loadConfig = (p, opts) =>
      opts?.lenient ? Promise.reject(new Error('busy')) : load(p, opts);
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](
      hx.input({ commands: ['echo from-the-page', 'echo mine'] }),
    );
    expect((await done).ok).toBe(true);
    const task = hx.store.state.tasks.find((x) => x.id === t.id)!;
    expect(task.setup.commands).toEqual([]);
    await hx.terminals.killAllForTask(t.id);
  });

  it('a stored command nobody accepted does not run after the person accepted different ones', async () => {
    const { hx } = await gated();
    hx.failSetup();
    // The failing apm step stands in for any failure before the Setup tab.
    await hx.services.repos.setOverride(hx.added.id, 'apm', ['claude']);
    const failed = hx.setupDone();
    const t = await hx.h['tasks:create'](hx.input({ commands: [] }));
    expect((await failed).ok).toBe(false);
    await hx.store.update((st) => {
      st.tasks[0].setup.commands = ['echo unaccepted', 'echo from-the-page'];
    });
    await hx.services.repos.acceptCommands(hx.added.id, {
      setup: PAGE.setupCommands!,
      run: PAGE.runCommands!,
      apm: null,
    });
    hx.fixSetup();
    const done = hx.setupDone();
    await hx.h['tasks:retrySetup'](t.id);
    expect((await done).ok).toBe(true);
    expect(
      hx.store.state.tasks[0].terminals.find((d) => d.setupCommands)
        ?.setupCommands,
    ).toEqual(['echo from-the-page']);
    await hx.terminals.killAllForTask(t.id);
  });

  it("apm: the page's agent packages reach the setup only after an accept", async () => {
    const page: PageSettings = { agentPackages: ['copilot'] };
    for (const accepted of [false, true]) {
      const { hx } = await gated(page);
      commitFile(hx.repo, 'apm.yml', 'name: webshop\n');
      if (accepted)
        await hx.services.repos.acceptCommands(hx.added.id, {
          setup: null,
          run: null,
          apm: ['copilot'],
        });
      const run = vi.spyOn(hx.services.runner, 'run');
      const done = hx.setupDone();
      const t = await hx.h['tasks:create'](hx.input());
      await done;
      const targets = run.mock.calls[0][0].apmTargets ?? [];
      expect(targets.includes('copilot')).toBe(accepted);
      // Not accepted: no apm at all, not even Shellie's defaults, and the setup's waiting line says so.
      if (!accepted) expect(targets).toEqual([]);
      const wait = (await hx.h['tasks:setupState'](t.id))!.steps.find(
        (x) => x.def.kind === 'commands-wait',
      );
      expect(wait?.def.label).toBe(
        accepted
          ? undefined
          : "webshop's commands wait for someone to accept them in Shellie. Its agent packages are not installed until then.",
      );
      await hx.terminals.killAllForTask(t.id);
    }
  });

  it("never: the page's test command gets no tests secrets", async () => {
    const { hx } = await gated({ runCommands: { test: 'echo page-test' } });
    await hx.services.secrets.save({
      scope: { repoId: hx.added.id },
      name: 'TEST_ONLY',
      givenTo: ['tests'],
      values: { development: { value: 't' } },
    });
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](hx.input({ openShell: false }));
    expect((await done).ok).toBe(true);
    const spawn = vi.spyOn(hx.terminals, 'spawn');
    const open = async () => {
      await hx.h['terminals:open'](t.id, {
        kind: 'run',
        label: 'x',
        command: 'echo page-test',
      });
      return JSON.stringify(spawn.mock.calls.at(-1)).includes('TEST_ONLY');
    };
    expect(await open()).toBe(false);
    await hx.services.repos.acceptCommands(hx.added.id, {
      setup: null,
      run: { test: 'echo page-test' },
      apm: null,
    });
    expect(await open()).toBe(true);
    await hx.terminals.killAllForTask(t.id);
  });

  it('never: the page commands are not written to .shellie.yml, where they would count as accepted', async () => {
    const { hx } = await gated();
    rmSync(path.join(hx.repo, '.shellie.yml'));
    await expect(hx.h['repos:createConfigFile'](hx.added.id)).rejects.toThrow(
      "webshop's settings are in the project. Shellie does not read .shellie.yml for it.",
    );
    expect(existsSync(path.join(hx.repo, '.shellie.yml'))).toBe(false);
  });

  it('file: a repository without page settings reads .shellie.yml exactly as before', async () => {
    const { hx, backend } = await gated(null);
    writeFileSync(
      path.join(hx.repo, '.shellie.yml'),
      'copy: [.env]\nsetup: [echo a]\nrun:\n  dev: echo b\n',
    );
    const raw = await hx.services.loadConfig(hx.repo, { lenient: true });
    const {
      sources,
      file,
      fileError,
      pageUnread,
      fromPage,
      pageCommands,
      page,
      ...config
    } = raw;
    expect([fromPage, pageCommands, page, pageUnread]).toEqual([
      false,
      null,
      null,
      false,
    ]);
    expect(await hx.h['repos:config'](hx.added.id)).toEqual({
      config,
      worktreeRoot: expect.any(String),
      sources,
      file,
      fileError,
    });
    const c = await backend().config(hx.repo);
    expect(c.refusal ?? null).toBeNull();
    expect(c.run).toEqual({ dev: 'echo b' });
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](
      hx.input({ commands: ['echo a', 'echo typed'] }),
    );
    expect((await done).ok).toBe(true);
    // Today's behaviour: what New task sends is what runs.
    expect(
      hx.store.state.tasks.find((x) => x.id === t.id)!.setup.commands,
    ).toEqual(['echo a', 'echo typed']);
    await hx.terminals.killAllForTask(t.id);
  });

  it('commands.gate is told once, at the first start: not on a retry, not on a reopen', async () => {
    const { hx, tel } = await gated();
    hx.failSetup();
    await hx.services.repos.setOverride(hx.added.id, 'apm', ['claude']);
    const failed = hx.setupDone();
    const t = await hx.h['tasks:create'](hx.input());
    expect((await failed).ok).toBe(false);
    hx.fixSetup();
    const retried = hx.setupDone();
    await hx.h['tasks:retrySetup'](t.id);
    expect((await retried).ok).toBe(true);
    await hx.terminals.killAllForTask(t.id);
    await hx.h['tasks:finish'](t.id, {
      closeTerminals: true,
      removeWorktree: true,
      deleteBranch: false,
      confirmDiscardUnsaved: true,
    });
    const reopened = hx.setupDone();
    await hx.h['tasks:reopen'](t.id);
    expect((await reopened).ok).toBe(true);
    expect(tel.named('commands.gate')).toEqual([
      [
        'commands.gate',
        undefined,
        { file: 0, accepted: 0, waiting: 0, never: 1 },
      ],
    ]);
    await hx.terminals.killAllForTask(t.id);
  });

  it('two reads at once store and tell the "nothing changed" accept once', async () => {
    const { hx, tel } = await gated();
    writeFileSync(
      path.join(hx.repo, '.shellie.yml'),
      'setup: [echo from-the-page]\nrun:\n  dev: echo dev-from-the-page\n',
    );
    await Promise.all([
      hx.h['repos:config'](hx.added.id),
      hx.h['repos:config'](hx.added.id),
    ]);
    expect(tel.named('commands.accepted')).toHaveLength(1);
  });

  it('a second retry keeps what an earlier try did after the step that fails again', async () => {
    const { hx } = await gated(null);
    hx.failSetup();
    const steps = async (id: string) =>
      (await hx.h['tasks:setupState'](id))!.steps;
    const failed = hx.setupDone();
    const t = await hx.h['tasks:create'](hx.input());
    const { failedStep } = await failed;
    // As after an accept that brought a command before steps that are done: the last step is done already.
    const now = await steps(t.id);
    now.at(-1)!.status = 'done';
    const run = vi.spyOn(hx.services.runner, 'run');
    for (const _ of [1, 2]) {
      const again = hx.setupDone();
      await hx.h['tasks:retrySetup'](t.id);
      expect((await again).failedStep).toBe(failedStep);
      expect((await steps(t.id)).at(-1)!.status).toBe('done');
    }
    for (const [, hooks] of run.mock.calls)
      expect(hooks.done?.has(now.length - 1)).toBe(true);
    await hx.terminals.killAllForTask(t.id);
  });

  it('after an accept, shellie run setup and a restarted Setup tab run the accepted commands in a task that started without them', async () => {
    const { hx, backend } = await gated();
    // Shellie's own default is all a task gets while the page's commands wait.
    writeFileSync(path.join(hx.repo, 'package-lock.json'), '{}');
    const done = hx.setupDone();
    const t = await hx.h['tasks:create'](hx.input({ commands: ['npm ci'] }));
    expect((await done).ok).toBe(true);
    const task = () => hx.store.state.tasks.find((x) => x.id === t.id)!;
    expect(task().setup.waitedRepos).toEqual([hx.added.id]);
    expect(backend().task(t.id)?.setupWaited).toBe(true);
    const tab = () => task().terminals.find((d) => d.setupCommands)!;
    expect(tab().setupCommands).toEqual(['npm ci']);
    await hx.services.repos.acceptCommands(hx.added.id, {
      setup: PAGE.setupCommands!,
      run: PAGE.runCommands!,
      apm: null,
    });
    await hx.h['terminals:restart'](tab().id);
    expect(tab().setupCommands).toEqual(['echo from-the-page']);
    await hx.terminals.killAllForTask(t.id);
  });
});

describe('handlers: settings in the project that cannot be read', () => {
  const WHY =
    "Shellie could not read webshop's settings in the project. Its remote could not be read.";
  const broken = async () => {
    const g = await gated({ unreadable: WHY });
    writeFileSync(
      path.join(g.hx.repo, '.shellie.yml'),
      'setup: [echo old]\nrun:\n  dev: echo old\n',
    );
    return g;
  };

  it('no task starts, and the branch can be tried again', async () => {
    const { hx } = await broken();
    for (const _ of [1, 2])
      await expect(
        hx.h['tasks:create'](hx.input({ commands: ['echo old'] })),
      ).rejects.toThrow(WHY);
    expect(hx.store.state.tasks).toEqual([]);
  });

  it('a setup that meets it fails with the sentence and runs nothing', async () => {
    const { hx, now } = await gated();
    hx.failSetup();
    await hx.services.repos.setOverride(hx.added.id, 'apm', ['claude']);
    const failed = hx.setupDone();
    const t = await hx.h['tasks:create'](hx.input());
    await failed;
    hx.fixSetup();
    now({ unreadable: WHY });
    const run = vi.spyOn(hx.services.runner, 'run');
    const again = hx.setupDone();
    await hx.h['tasks:retrySetup'](t.id);
    expect((await again).ok).toBe(false);
    expect(run).not.toHaveBeenCalled();
    expect(hx.broadcasts).toContainEqual({
      event: 'notice',
      payload: expect.objectContaining({ message: `Setup failed: ${WHY}` }),
    });
    await hx.terminals.killAllForTask(t.id);
  });

  it('Settings shows the reason, shellie run gets it as a refusal, and no .shellie.yml is written', async () => {
    const { hx, backend } = await broken();
    expect(await hx.h['repos:config'](hx.added.id)).toMatchObject({
      fileError: WHY,
      pageUnread: true,
      config: { setup: [], run: {} },
    });
    expect((await backend().config(hx.repo)).refusal).toBe(WHY);
    rmSync(path.join(hx.repo, '.shellie.yml'));
    await expect(hx.h['repos:createConfigFile'](hx.added.id)).rejects.toThrow(
      WHY,
    );
    expect(existsSync(path.join(hx.repo, '.shellie.yml'))).toBe(false);
  });

  it('Add a repository writes no .shellie.yml when the settings are, or may be, in the project', async () => {
    const { hx, now } = await gated({ baseBranch: 'develop' });
    await hx.h['repos:remove'](hx.added.id);
    rmSync(path.join(hx.repo, '.shellie.yml'));
    expect(await hx.h['repos:pageState'](hx.repo, 'c1')).toEqual({
      state: 'settings',
      base: 'develop',
    });
    const add = () => hx.h['repos:add'](hx.repo, { writeConfig: 'base: x\n' });
    await expect(add()).rejects.toThrow(
      "webshop's settings come from the project. Shellie does not write a .shellie.yml for it.",
    );
    now({ unreadable: WHY });
    await expect(add()).rejects.toThrow(WHY);
    expect(existsSync(path.join(hx.repo, '.shellie.yml'))).toBe(false);
    expect(hx.services.repos.list()).toEqual([]);
    // Without the file it is added; a repository with no settings there gets its file as before.
    const added = await hx.h['repos:add'](hx.repo);
    expect(await hx.h['repos:pageStates']()).toEqual({
      [added.id]: { state: 'unreadable', reason: WHY },
    });
    await hx.h['repos:remove'](added.id);
    now(null);
    await add();
    expect(existsSync(path.join(hx.repo, '.shellie.yml'))).toBe(true);
  });
});
