import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { RepoSchema, type Repo, type Task } from '../../shared/types';
import { loadEffectiveConfig } from './effectiveConfig';
import { ShellieConfigError } from './ShellieConfig';

const tmpDirs: string[] = [];
const dir = () => {
  const d = realpathSync.native(
    mkdtempSync(path.join(os.tmpdir(), 'shellie-eff-')),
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
    name: path.basename(p),
    path: p,
    baseBranch: 'develop',
    connectionId: null,
    configFound: true,
    ...over,
  }) as Repo;

/** Only the fields the lookup reads; the rest of a task does not matter here. */
const taskAt = (worktreePath: string, extra: string): Task =>
  ({
    id: 't1',
    repoId: 'r1',
    worktreePath,
    extraWorkspaces: [{ id: 'w1', repoId: 'r2', worktreePath: extra }],
  }) as unknown as Task;

describe('loadEffectiveConfig', () => {
  it('applies the overrides of the repo at that path', async () => {
    const r = dir();
    writeFileSync(
      path.join(r, '.shellie.yml'),
      'copy: [.env]\nsetup: [npm ci]\n',
    );
    const repo = repoAt(r, { overrides: { setup: ['pnpm i'] } });
    const c = await loadEffectiveConfig(r, {
      repos: () => [repo],
      tasks: () => [],
    });
    expect(c).toMatchObject({
      copy: ['.env'],
      setup: ['pnpm i'],
      // The file sets no base: the live default (no git here, so 'main'), not the stored 'develop'.
      base: 'main',
      found: true,
      fileError: null,
    });
    expect(c.sources).toMatchObject({
      setup: 'override',
      copy: 'file',
      base: 'default',
      run: 'default',
    });
    expect(c.file).toEqual({ copy: ['.env'], setup: ['npm ci'] });
  });

  it("applies the repo's overrides for a task worktree path", async () => {
    const home = dir();
    const extra = dir();
    const repo = repoAt('/repos/webshop', { overrides: { branch: 'x/{id}' } });
    const other = repoAt('/repos/api', {
      id: 'r2',
      overrides: { copy: ['.env.api'] },
    });
    const deps = {
      repos: () => [repo, other],
      tasks: () => [taskAt(home, extra)],
    };
    expect((await loadEffectiveConfig(home, deps)).branch).toBe('x/{id}');
    const e = await loadEffectiveConfig(extra, deps);
    expect(e.copy).toEqual(['.env.api']);
    expect(e.sources.copy).toBe('override');
  });

  it("a file without base follows the live default branch, not the repo's stored base", async () => {
    const r = dir();
    const repo = repoAt(r, { baseBranch: 'master' });
    const c = await loadEffectiveConfig(r, {
      repos: () => [repo],
      tasks: () => [],
      load: async () => ({
        config: {
          base: 'main',
          branch: 'x/{id}',
          copy: [],
          copyAgentConfig: true,
          setup: [],
          run: {},
          found: true,
        },
        fileKeys: new Set(['copy'] as const),
        file: { copy: [] },
      }),
    });
    expect(c.base).toBe('main');
    expect(c.sources.base).toBe('default');
  });

  it('without a file the stored base is used', async () => {
    const r = dir();
    const repo = repoAt(r, { baseBranch: 'master' });
    const c = await loadEffectiveConfig(r, {
      repos: () => [repo],
      tasks: () => [],
      load: async () => ({
        config: {
          base: 'main',
          branch: 'x/{id}',
          copy: [],
          copyAgentConfig: true,
          setup: [],
          run: {},
          found: false,
        },
        fileKeys: new Set(),
        file: {},
      }),
    });
    expect(c.base).toBe('master');
  });

  it('unknown path: file only', async () => {
    const r = dir();
    writeFileSync(path.join(r, '.shellie.yml'), 'base: release\n');
    const c = await loadEffectiveConfig(r, {
      repos: () => [repoAt('/somewhere/else', { overrides: { base: 'x' } })],
      tasks: () => [],
    });
    expect(c.base).toBe('release');
    expect(c.sources.base).toBe('file');
    expect(c.file).toEqual({ base: 'release' });
  });

  it('broken yml throws unless lenient', async () => {
    const r = dir();
    writeFileSync(path.join(r, '.shellie.yml'), 'copy: [\n');
    const repo = repoAt(r, { overrides: { setup: ['make'] } });
    const deps = { repos: () => [repo], tasks: () => [] };
    await expect(loadEffectiveConfig(r, deps)).rejects.toBeInstanceOf(
      ShellieConfigError,
    );
    const c = await loadEffectiveConfig(r, deps, { lenient: true });
    expect(c.fileError).toMatch(/not valid YAML/);
    expect(c).toMatchObject({ setup: ['make'], copy: [], base: 'main' });
    expect(c.file).toEqual({});
  });

  describe('with the settings on the repository page', () => {
    const throwingLoad = async (): Promise<never> => {
      throw new Error('the file must not be read');
    };

    it('reads the page and never the file; the page wins over defaults', async () => {
      const r = dir();
      writeFileSync(
        path.join(r, '.shellie.yml'),
        'copy: [.env]\nsetup: [make]\n',
      );
      writeFileSync(path.join(r, 'package-lock.json'), '{}');
      const repo = repoAt(r);
      const c = await loadEffectiveConfig(r, {
        repos: () => [repo],
        tasks: () => [],
        load: throwingLoad,
        pageSettings: () => ({
          baseBranch: 'develop',
          runCommands: { dev: 'npm run dev' },
          agentPackages: false,
        }),
      });
      expect(c).toMatchObject({
        base: 'develop',
        run: { dev: 'npm run dev' },
        apm: false,
        // The file's copy and setup count as absent: defaults.
        copy: [],
        setup: ['npm ci'],
        branch: '{type}/{id}-{slug}',
        fromPage: true,
        fileError: null,
      });
      expect(c.file).toEqual({});
      expect(c.sources).toMatchObject({
        base: 'page',
        run: 'page',
        apm: 'page',
        copy: 'default',
        setup: 'default',
      });
      expect(c.pageCommands).toEqual({
        setup: null,
        run: { dev: 'npm run dev' },
        apm: false,
      });
    });

    it('an override wins over the page', async () => {
      const r = dir();
      const repo = repoAt(r, { overrides: { setup: ['pnpm i'] } });
      const c = await loadEffectiveConfig(r, {
        repos: () => [repo],
        tasks: () => [],
        load: throwingLoad,
        pageSettings: async () => ({
          setupCommands: ['make'],
          copyFiles: ['.env'],
          reviewCollapse: ['*.lock'],
          copyAgentConfig: false,
          branchName: 'f/{id}',
        }),
      });
      expect(c).toMatchObject({
        setup: ['pnpm i'],
        copy: ['.env'],
        reviewCollapse: ['*.lock'],
        copyAgentConfig: false,
        branch: 'f/{id}',
      });
      expect(c.sources.setup).toBe('override');
      expect(c.sources.copy).toBe('page');
      expect(c.pageCommands).toEqual({ setup: ['make'], run: null, apm: null });
    });

    it('a page without settings: the file as today', async () => {
      const r = dir();
      writeFileSync(path.join(r, '.shellie.yml'), 'setup: [make]\n');
      const repo = repoAt(r);
      const c = await loadEffectiveConfig(r, {
        repos: () => [repo],
        tasks: () => [],
        pageSettings: () => null,
      });
      expect(c.setup).toEqual(['make']);
      expect(c.sources.setup).toBe('file');
      expect(c.fromPage).toBe(false);
      expect(c.pageCommands).toBeNull();
    });

    it('neither page nor file: defaults', async () => {
      const r = dir();
      const repo = repoAt(r, { baseBranch: 'master' });
      const c = await loadEffectiveConfig(r, {
        repos: () => [repo],
        tasks: () => [],
        pageSettings: () => null,
      });
      expect(c).toMatchObject({ setup: [], run: {}, base: 'master' });
      expect(Object.values(c.sources).every((s) => s === 'default')).toBe(true);
    });

    it('an unknown path is not looked up on any page', async () => {
      const r = dir();
      writeFileSync(path.join(r, '.shellie.yml'), 'setup: [make]\n');
      let asked = 0;
      const c = await loadEffectiveConfig(r, {
        repos: () => [],
        tasks: () => [],
        pageSettings: () => {
          asked++;
          return { setupCommands: ['x'] };
        },
      });
      expect(c.setup).toEqual(['make']);
      expect(asked).toBe(0);
    });

    it("a task worktree reads its repository's page", async () => {
      const home = dir();
      const extra = dir();
      const repo = repoAt('/repos/webshop');
      const c = await loadEffectiveConfig(home, {
        repos: () => [repo],
        tasks: () => [taskAt(home, extra)],
        load: throwingLoad,
        pageSettings: (r) =>
          r.id === 'r1' ? { setupCommands: ['make'] } : null,
      });
      expect(c.setup).toEqual(['make']);
    });
  });
});
