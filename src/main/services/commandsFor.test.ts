import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RepoSchema, type Repo } from '../../shared/types';
import type { PageSettings } from '../../shared/projectPages';
import type { Commands } from '../../shared/commandsGate';
import { loadEffectiveConfig } from './effectiveConfig';
import {
  agentRefusalOf,
  commandsFor,
  refusesAgents,
  runnableOf,
  setupOf,
  setupWaits,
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
    expect(g.config.apm).toBeUndefined();
    expect(refusesAgents(g.gate)).toBe(true);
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
