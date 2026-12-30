import {
  chmodSync,
  symlinkSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { promises as fsp } from 'node:fs';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { SetupEvent } from '../../shared/types';
import {
  addOrigin,
  cleanupTempRepos,
  commitFile,
  git as gitCli,
  makeRepo,
} from '../test-helpers/gitRepo';
import {
  normaliseEol,
  sleepCmd,
  testPlatform,
  writeLineCmd,
} from '../test-helpers/shell';
import { GitAuthError, GitClient } from './GitClient';
import { installedFor, packageRules } from './packageFiles';
import {
  ensureExcluded,
  planSteps,
  resumeSteps,
  SetupRunner,
  type SetupPlan,
} from './SetupRunner';

afterAll(cleanupTempRepos);

// A step that hangs on the Windows runner fails within these deadlines, naming itself, before the test's 60 s (#148).
const git = new GitClient(undefined, { worktreeTimeoutMs: 30_000 });
const runner = new SetupRunner(git, testPlatform(), undefined, {
  commandTimeoutMs: 30_000,
});

function plan(repo: string, over: Partial<SetupPlan> = {}): SetupPlan {
  const p = {
    taskId: 'task1',
    repoPath: repo,
    worktreePath: path.join(path.dirname(repo), 'repo.worktrees', 'x'),
    branch: 'feature/x',
    baseRef: 'main',
    copy: [],
    commands: [],
    taskMd: '# Task\n',
    startTerminalsLabel: null,
    updateWorkItem: false,
    ...over,
  };
  return {
    taskFilePath: path.join(p.worktreePath, '.shellie', 'task.md'),
    ...p,
  };
}

function collect() {
  const events: SetupEvent[] = [];
  return { events, onEvent: (e: SetupEvent) => events.push(e) };
}

describe('planSteps', () => {
  it('lists fetch, worktree, optional copy, clone, task file, apm and terminals', () => {
    const steps = planSteps(
      plan('/r', {
        copy: ['.env'],
        commands: ['npm ci', 'npm run build'],
        startTerminalsLabel: 'Claude Code, zsh',
        cloneNodeModules: true,
        apmTargets: ['claude', 'copilot'],
      }),
    );
    expect(steps.map((s) => s.kind)).toEqual([
      'fetch',
      'worktree',
      'copy',
      'node-modules',
      'task-file',
      'apm',
      'terminals',
    ]);
    expect(steps[3]).toEqual({
      kind: 'node-modules',
      label: 'Clone node_modules',
      detail: 'from r',
    });
    expect(steps[5]).toEqual({
      kind: 'apm',
      label: 'Install agent packages',
      detail: 'apm install --target claude, copilot',
    });
    expect(steps[6]).toEqual({
      kind: 'terminals',
      label: 'Start terminals',
      detail: 'Claude Code, zsh, Setup (npm ci, npm run build)',
    });
    expect(planSteps(plan('/r')).map((s) => s.kind)).toEqual([
      'fetch',
      'worktree',
      'task-file',
    ]);
  });

  it('starts terminals for the Setup tab alone when no tab was asked for', () => {
    const steps = planSteps(plan('/r', { commands: ['npm ci'] }));
    expect(steps.at(-1)).toEqual({
      kind: 'terminals',
      label: 'Start terminals',
      detail: 'Setup (npm ci)',
    });
    expect(
      planSteps(plan('/r', { apmTargets: [] })).map((s) => s.kind),
    ).not.toContain('apm');
  });

  it('puts the work item step right after the worktree when asked', () => {
    const steps = planSteps(plan('/r', { updateWorkItem: true }));
    expect(steps.map((s) => s.kind)).toEqual([
      'fetch',
      'worktree',
      'work-item',
      'task-file',
    ]);
    expect(steps[2]).toEqual({
      kind: 'work-item',
      label: 'Update work item',
      detail: 'Move to In Progress',
    });
    expect(
      planSteps(plan('/r', { updateWorkItem: false })).map((s) => s.kind),
    ).not.toContain('work-item');
  });

  it('words the work item step by what Start will do when the item is known', () => {
    const step = planSteps(
      plan('/r', { updateWorkItem: true, updateDetail: 'Already in progress' }),
    ).find((s) => s.kind === 'work-item');
    expect(step?.detail).toBe('Already in progress');
  });
});

describe('SetupRunner: work item step', () => {
  const stepEvents = (events: SetupEvent[], index: number) =>
    events.filter((e) => e.type === 'step' && e.index === index);

  it('ends done with the hook detail', async () => {
    const repo = makeRepo();
    const { events, onEvent } = collect();
    const result = await runner.run(plan(repo, { updateWorkItem: true }), {
      onEvent,
      startTerminals: async () => {},
      updateWorkItem: async () => ({ detail: 'New → Doing', warn: false }),
    });
    expect(result).toEqual({ ok: true });
    expect(stepEvents(events, 2).at(-1)).toMatchObject({
      status: 'done',
      detail: 'New → Doing',
    });
  });

  it('writes task.md with the new state when the update moved the item', async () => {
    const repo = makeRepo();
    const p = plan(repo, {
      updateWorkItem: true,
      taskMd: 'State: To Do\n',
      taskMdMovedTo: (state) => `State: ${state}\n`,
    });
    const result = await runner.run(p, {
      onEvent: collect().onEvent,
      startTerminals: async () => {},
      updateWorkItem: async () => ({
        detail: 'To Do → Doing',
        warn: false,
        state: 'Doing',
      }),
    });
    expect(result).toEqual({ ok: true });
    expect(
      readFileSync(path.join(p.worktreePath, '.shellie', 'task.md'), 'utf8'),
    ).toBe('State: Doing\n');
  });

  it('keeps the moved state when a retry starts after the work-item step', async () => {
    const repo = makeRepo();
    const p = plan(repo, {
      updateWorkItem: true,
      taskMd: 'State: To Do\n',
      taskMdMovedTo: (state) => `State: ${state}\n`,
    });
    const hooks = {
      onEvent: collect().onEvent,
      startTerminals: async () => {},
    };
    const first = await runner.run(p, {
      ...hooks,
      updateWorkItem: async () => ({
        detail: 'To Do → Doing',
        warn: false,
        state: 'Doing',
      }),
    });
    expect(first.ok).toBe(true);
    const taskFile = path.join(p.worktreePath, '.shellie', 'task.md');
    writeFileSync(taskFile, 'gone');
    const stepOf = planSteps(p).findIndex((s) => s.kind === 'task-file');
    const retry = await runner.run(p, {
      ...hooks,
      fromStep: stepOf,
      updateWorkItem: async () => {
        throw new Error('must not run again');
      },
    });
    expect(retry.ok).toBe(true);
    expect(readFileSync(taskFile, 'utf8')).toBe('State: Doing\n');
  });

  it('writes task.md with the old state when the update failed or changed nothing', async () => {
    for (const hook of [
      async () => ({ detail: 'Already in progress', warn: false }),
      async () => {
        throw new Error('unreachable');
      },
    ]) {
      const repo = makeRepo();
      const p = plan(repo, {
        updateWorkItem: true,
        taskMd: 'State: To Do\n',
        taskMdMovedTo: (state) => `State: ${state}\n`,
      });
      await runner.run(p, {
        onEvent: collect().onEvent,
        startTerminals: async () => {},
        updateWorkItem: hook,
      });
      expect(
        readFileSync(path.join(p.worktreePath, '.shellie', 'task.md'), 'utf8'),
      ).toBe('State: To Do\n');
    }
  });

  it('ends as warn when the hook says so, and the later steps still run', async () => {
    const repo = makeRepo();
    const p = plan(repo, { updateWorkItem: true });
    const { events, onEvent } = collect();
    const detail =
      'The token cannot update work items (needs Work Items: Read & write)';
    const result = await runner.run(p, {
      onEvent,
      startTerminals: async () => {},
      updateWorkItem: async () => ({ detail, warn: true }),
    });
    expect(result).toEqual({ ok: true });
    expect(stepEvents(events, 2).at(-1)).toMatchObject({
      status: 'warn',
      detail,
    });
    expect(stepEvents(events, 3).at(-1)).toMatchObject({ status: 'done' });
    expect(existsSync(path.join(p.worktreePath, '.shellie', 'task.md'))).toBe(
      true,
    );
    expect(events.at(-1)).toEqual({
      taskId: 'task1',
      type: 'finished',
      ok: true,
    });
  });

  it('turns a throwing hook into a warn with the error message', async () => {
    const repo = makeRepo();
    const { events, onEvent } = collect();
    const result = await runner.run(plan(repo, { updateWorkItem: true }), {
      onEvent,
      startTerminals: async () => {},
      updateWorkItem: async () => {
        throw new Error('Azure DevOps is unreachable');
      },
    });
    expect(result).toEqual({ ok: true });
    expect(stepEvents(events, 2).at(-1)).toMatchObject({
      status: 'warn',
      detail: 'Azure DevOps is unreachable',
    });
    expect(
      events.some(
        (e) => e.type === 'log' && e.line === 'Azure DevOps is unreachable',
      ),
    ).toBe(true);
  });
});

describe('SetupRunner: brain step', () => {
  const BRAIN = {
    id: 'b1',
    name: 'Acme',
    path: '/brains/acme',
    templatesVersion: 25,
  };
  const stepEvents = (events: SetupEvent[], index: number) =>
    events.filter((e) => e.type === 'step' && e.index === index);

  it('planSteps puts the brain step after task-file', () => {
    const steps = planSteps(
      plan('/r', { brain: BRAIN, apmTargets: ['claude'], commands: ['x'] }),
    );
    expect(steps.map((s) => s.kind)).toEqual([
      'fetch',
      'worktree',
      'task-file',
      'brain',
      'apm',
      'terminals',
    ]);
    expect(steps[3]).toEqual({
      kind: 'brain',
      label: 'Brain context',
      detail: 'Acme',
    });
    expect(planSteps(plan('/r')).map((s) => s.kind)).not.toContain('brain');
  });

  it('runs the hook after task.md is written and ends done with its detail', async () => {
    const repo = makeRepo();
    const p = plan(repo, { brain: BRAIN });
    const { events, onEvent } = collect();
    let taskMdThere = false;
    const result = await runner.run(p, {
      onEvent,
      startTerminals: async () => {},
      brainContext: async () => {
        taskMdThere = existsSync(
          path.join(p.worktreePath, '.shellie', 'task.md'),
        );
        return { detail: 'context from Acme' };
      },
    });
    expect(result).toEqual({ ok: true });
    expect(taskMdThere).toBe(true);
    expect(stepEvents(events, 3).at(-1)).toMatchObject({
      status: 'done',
      detail: 'context from Acme',
    });
  });

  it('turns a throwing hook into a warn, and setup goes on', async () => {
    const repo = makeRepo();
    const { events, onEvent } = collect();
    const result = await runner.run(plan(repo, { brain: BRAIN }), {
      onEvent,
      startTerminals: async () => {},
      brainContext: async () => {
        throw new Error('index.md is missing');
      },
    });
    expect(result).toEqual({ ok: true });
    expect(stepEvents(events, 3).at(-1)).toMatchObject({
      status: 'warn',
      detail: 'index.md is missing',
    });
  });
});

describe('SetupRunner', () => {
  it('writes task.md to a task folder outside the worktree without a git exclude', async () => {
    const repo = makeRepo();
    const taskFolder = path.join(path.dirname(repo), 'tasks', 't');
    const p = plan(repo, {
      worktreePath: path.join(taskFolder, 'repo'),
      taskFilePath: path.join(taskFolder, '.shellie', 'task.md'),
    });
    const result = await runner.run(p, {
      onEvent: () => {},
      startTerminals: async () => {},
    });
    expect(result).toEqual({ ok: true });
    expect(
      readFileSync(path.join(taskFolder, '.shellie', 'task.md'), 'utf8'),
    ).toBe('# Task\n');
    expect(existsSync(path.join(p.worktreePath, '.shellie'))).toBe(false);
    const exclude = path.join(repo, '.git', 'info', 'exclude');
    expect(
      existsSync(exclude) ? readFileSync(exclude, 'utf8') : '',
    ).not.toContain('.shellie/');
  });

  it('creates the worktree, copies files, writes the task file and starts terminals with the setup commands', async () => {
    const repo = makeRepo();
    addOrigin(repo);
    writeFileSync(path.join(repo, '.env'), 'SECRET=1');
    const p = plan(repo, {
      baseRef: 'origin/main',
      copy: ['.env', '.env.local'],
      commands: ['npm ci', 'npm run build'],
      startTerminalsLabel: 'zsh',
    });
    const { events, onEvent } = collect();
    let started: string[] | null = null;
    const logged = () =>
      events.flatMap((e) => (e.type === 'log' ? [e.line] : []));
    const result = await runner.run(p, {
      onEvent,
      startTerminals: async (commands) => {
        started = commands;
      },
    });

    expect(result).toEqual({ ok: true });
    // The fetch is logged as the command git runs.
    expect(logged()).toContain('$ git fetch origin main');
    // No node_modules in the worktree: npm ci stays.
    expect(started).toEqual(['npm ci', 'npm run build']);
    expect(readFileSync(path.join(p.worktreePath, '.env'), 'utf8')).toBe(
      'SECRET=1',
    );
    expect(
      readFileSync(path.join(p.worktreePath, '.shellie', 'task.md'), 'utf8'),
    ).toBe('# Task\n');
    expect(
      readFileSync(path.join(repo, '.git', 'info', 'exclude'), 'utf8'),
    ).toContain('.shellie/');
    expect(await git.summary(p.worktreePath, 'origin/main')).toMatchObject({
      files: [{ status: '?', path: '.env' }],
    });

    const stepEvents = events.filter((e) => e.type === 'step');
    expect(
      stepEvents.filter((e) => e.type === 'step' && e.status === 'done'),
    ).toHaveLength(5);
    expect(
      events.some(
        (e) => e.type === 'log' && e.line.includes('skipped .env.local'),
      ),
    ).toBe(true);
    expect(events.at(-1)).toEqual({
      taskId: 'task1',
      type: 'finished',
      ok: true,
    });
  });

  it('reuses an existing worktree and branch when run again from step 0', async () => {
    const repo = makeRepo();
    const p = plan(repo);
    const first = await runner.run(p, {
      onEvent: () => {},
      startTerminals: async () => {},
    });
    expect(first.ok).toBe(true);
    const { events, onEvent } = collect();
    const second = await runner.run(p, {
      onEvent,
      startTerminals: async () => {},
    });
    expect(second).toEqual({ ok: true });
    expect(
      events.some(
        (e) =>
          e.type === 'log' &&
          e.line === `worktree ${p.worktreePath} already exists, reusing it`,
      ),
    ).toBe(true);
    expect(existsSync(path.join(p.worktreePath, '.shellie', 'task.md'))).toBe(
      true,
    );
  });

  it('reports a git failure on the worktree step', async () => {
    const repo = makeRepo();
    const p = plan(repo, { baseRef: 'does-not-exist' });
    const { events, onEvent } = collect();
    const result = await runner.run(p, {
      onEvent,
      startTerminals: async () => {},
    });
    expect(result.ok).toBe(false);
    expect(result.failedStep).toBe(1);
    const failed = events.find(
      (e) => e.type === 'step' && e.status === 'failed',
    );
    expect(failed).toMatchObject({
      index: 1,
      detail: expect.stringMatching(/invalid reference|not a valid|fatal/i),
    });
    expect(
      events.some(
        (e) =>
          e.type === 'log' &&
          !e.line.startsWith('$ git worktree add') &&
          /invalid reference|not a valid|fatal/i.test(e.line),
      ),
    ).toBe(true);
  });

  it('marks a fetch that could not sign in with where it failed', async () => {
    const repo = makeRepo();
    const g = new GitClient();
    const hint = { host: 'dev.azure.com', connectionId: 'c1', path: repo };
    vi.spyOn(g, 'fetch').mockRejectedValue(
      new GitAuthError(
        'git fetch --quiet origin main failed (128): fatal: could not read Password',
        'fatal: could not read Password',
        hint,
      ),
    );
    const { events, onEvent } = collect();
    const result = await new SetupRunner(g, testPlatform()).run(
      plan(repo, { baseRef: 'origin/main' }),
      { onEvent, startTerminals: async () => {} },
    );
    expect(result).toEqual({ ok: false, failedStep: 0 });
    expect(
      events.find((e) => e.type === 'step' && e.status === 'failed'),
    ).toMatchObject({ index: 0, auth: hint });
  });

  it('a failure that is not about signing in has no hint', async () => {
    const repo = makeRepo();
    const { events, onEvent } = collect();
    await runner.run(plan(repo, { baseRef: 'does-not-exist' }), {
      onEvent,
      startTerminals: async () => {},
    });
    const failed = events.find(
      (e) => e.type === 'step' && e.status === 'failed',
    );
    expect(failed && 'auth' in failed).toBe(false);
  });

  it('rejects a fromStep outside the plan', async () => {
    const repo = makeRepo();
    await expect(
      runner.run(plan(repo), {
        onEvent: () => {},
        startTerminals: async () => {},
        fromStep: 99,
      }),
    ).rejects.toThrow('Cannot retry from step 99: the plan has 3 steps');
  });

  it('skips copy entries that escape the repository or worktree', async () => {
    const repo = makeRepo();
    writeFileSync(path.join(repo, '.env'), 'SECRET=1');
    writeFileSync(path.join(path.dirname(repo), 'outside.txt'), 'x');
    const p = plan(repo, { copy: ['../outside.txt', '/etc/hosts', '.env'] });
    const { events, onEvent } = collect();
    const result = await runner.run(p, {
      onEvent,
      startTerminals: async () => {},
    });
    expect(result).toEqual({ ok: true });
    const lines = events.flatMap((e) => (e.type === 'log' ? [e.line] : []));
    expect(lines).toContain('skipped ../outside.txt (outside the repository)');
    expect(lines).toContain('skipped /etc/hosts (outside the repository)');
    expect(readFileSync(path.join(p.worktreePath, '.env'), 'utf8')).toBe(
      'SECRET=1',
    );
    expect(
      existsSync(path.join(path.dirname(p.worktreePath), 'outside.txt')),
    ).toBe(false);
    expect(existsSync(path.join(p.worktreePath, 'hosts'))).toBe(false);
  });

  it('logs the files, bytes and time of each copied entry', async () => {
    const repo = makeRepo();
    mkdirSync(path.join(repo, 'local', 'sub'), { recursive: true });
    writeFileSync(path.join(repo, 'local', 'a.txt'), 'x'.repeat(10));
    writeFileSync(path.join(repo, 'local', 'b.txt'), 'x'.repeat(20));
    writeFileSync(path.join(repo, 'local', 'sub', 'c.txt'), 'x'.repeat(30));
    const p = plan(repo, { copy: ['local'] });
    const { events, onEvent } = collect();
    await runner.run(p, { onEvent, startTerminals: async () => {} });
    const lines = events.flatMap((e) => (e.type === 'log' ? [e.line] : []));
    expect(lines).toContainEqual(
      expect.stringMatching(/^copied local \(3 files, 60 B, \d+ ms\)$/),
    );
    expect(
      readFileSync(path.join(p.worktreePath, 'local', 'sub', 'c.txt'), 'utf8'),
    ).toBe('x'.repeat(30));
    const copyIndex = planSteps(p).findIndex((s) => s.kind === 'copy');
    const done = events.find(
      (e) => e.type === 'step' && e.index === copyIndex && e.status === 'done',
    );
    expect(done && done.type === 'step' && done.copied).toEqual({
      files: 3,
      bytes: 60,
    });
  });
});

describe('SetupRunner: copied env files without stored secrets', () => {
  const run = async (names: string[], files: Record<string, string>) => {
    const repo = makeRepo();
    for (const [f, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(repo, f)), { recursive: true });
      writeFileSync(path.join(repo, f), text);
    }
    const asked: string[] = [];
    const r = new SetupRunner(git, testPlatform(), (repoId) => {
      asked.push(repoId);
      return names;
    });
    const p = plan(repo, { repoId: 'repo-1', copy: Object.keys(files) });
    await r.run(p, { ...collect(), startTerminals: async () => {} });
    return { p, asked };
  };
  const read = (p: SetupPlan, f: string) =>
    readFileSync(path.join(p.worktreePath, f), 'utf8');

  it('drops stored keys from a copied .env and keeps PORT and comments', async () => {
    const { p, asked } = await run(['API_KEY'], {
      '.env': '# local\nPORT=5000\nAPI_KEY=sk_live_abc\n',
    });
    expect(asked).toContain('repo-1');
    expect(read(p, '.env')).toBe('# local\nPORT=5000\n');
  });

  it('drops stored keys from copied JSON, also inside a copied folder', async () => {
    const { p } = await run(['ConnectionStrings__Db', 'TOKEN'], {
      'appsettings.Development.json':
        '{"ConnectionStrings":{"Db":"x"},"Port":1}',
      'secrets/.env.local': 'TOKEN=t\nKEEP=k\n',
    });
    expect(JSON.parse(read(p, 'appsettings.Development.json'))).toEqual({
      ConnectionStrings: {},
      Port: 1,
    });
    expect(read(p, 'secrets/.env.local')).toBe('KEEP=k\n');
  });

  it('rewrites a copied file through a temp file next to it', async () => {
    const spy = vi.spyOn(fsp, 'rename');
    const { p } = await run(['API_KEY'], {
      '.env': 'PORT=5000\nAPI_KEY=sk_live_abc\n',
    });
    const target = path.join(p.worktreePath, '.env');
    expect(
      spy.mock.calls.some(
        ([from, to]) =>
          String(to) === target &&
          path.basename(String(from)) === `.shellie-tmp-${process.pid}-.env`,
      ),
    ).toBe(true);
    spy.mockRestore();
  });

  it('leaves other copied JSON alone', async () => {
    const text = '{"TOKEN":"t","name":"x"}';
    const { p } = await run(['TOKEN', 'name'], {
      'config.json': text,
      'secrets/stripe.json': text,
    });
    expect(read(p, 'config.json')).toBe(text);
    expect(JSON.parse(read(p, 'secrets/stripe.json'))).toEqual({});
  });

  it('copies every file byte for byte with an empty store', async () => {
    const files = {
      '.env': '\uFEFFAPI_KEY=1\r\n# c\r\n',
      'appsettings.json': '{ "ConnectionStrings": { "Db": "x" } }',
    };
    const { p } = await run([], files);
    for (const [f, text] of Object.entries(files))
      expect(read(p, f)).toBe(text);
  });
});

describe('a clone Shellie keeps: copies come from its local folder', () => {
  /** A repository whose own folder has other files than its local folder. */
  function kept(name = 'repo') {
    const repo = makeRepo(name);
    const local = path.join(path.dirname(repo), 'local', name);
    mkdirSync(path.join(local, 'conf'), { recursive: true });
    writeFileSync(path.join(repo, '.env'), 'IN THE CLONE');
    writeFileSync(path.join(local, '.env'), 'KEPT=1\nTOKEN=x\n');
    writeFileSync(path.join(local, 'conf', 'a.json'), '{}');
    return { repo, local };
  }
  const logOf = (events: SetupEvent[]) =>
    events.flatMap((e) => (e.type === 'log' ? [e.line] : []));

  it('the home: files, folders and agent config; what is missing or outside is said, and never what is in a file', async () => {
    const { repo, local } = kept();
    writeFileSync(path.join(repo, '.mcp.json'), 'IN THE CLONE');
    writeFileSync(path.join(local, 'opencode.json'), 'KEPT');
    const p = plan(repo, {
      repoId: 'r1',
      copy: ['.env', 'conf/', 'gone.txt', '../x', '/etc/hosts'],
      copyAgentConfig: true,
      localFiles: local,
    });
    const { events, onEvent } = collect();
    const stripping = new SetupRunner(git, testPlatform(), () => ['TOKEN']);
    expect(
      await stripping.run(p, { onEvent, startTerminals: async () => {} }),
    ).toEqual({ ok: true });
    const read = (rel: string) =>
      readFileSync(path.join(p.worktreePath, rel), 'utf8');
    expect(read('.env')).toBe('KEPT=1\n');
    expect(read('conf/a.json')).toBe('{}');
    expect(read('opencode.json')).toBe('KEPT');
    // Nothing kept for this one: the clone's own, put there by hand.
    expect(read('.mcp.json')).toBe('IN THE CLONE');
    const log = logOf(events);
    expect(log).toContain(
      'skipped gone.txt (not on this computer yet, choose it in the Project view)',
    );
    expect(log).toContain('skipped ../x (outside the repository)');
    expect(log).toContain('skipped /etc/hosts (outside the repository)');
    expect(log.join('\n')).not.toMatch(/KEPT|IN THE CLONE/);
  });

  it.skipIf(process.platform === 'win32')(
    'follows no link out of it, agent config included',
    async () => {
      const { repo, local } = kept();
      const out = path.join(path.dirname(repo), 'out');
      mkdirSync(path.join(out, 'agent'), { recursive: true });
      writeFileSync(path.join(out, 'secret'), 'OUT');
      writeFileSync(path.join(out, 'agent', 'a.md'), 'OUT');
      symlinkSync(path.join(out, 'secret'), path.join(local, 'link'));
      symlinkSync(out, path.join(local, '.opencode'));
      writeFileSync(path.join(out, 'settings.local.json'), 'OUT');
      symlinkSync(out, path.join(local, '.claude'));
      const p = plan(repo, {
        copy: ['link'],
        copyAgentConfig: true,
        localFiles: local,
      });
      const { events, onEvent } = collect();
      await runner.run(p, { onEvent, startTerminals: async () => {} });
      expect(existsSync(path.join(p.worktreePath, 'link'))).toBe(false);
      expect(existsSync(path.join(p.worktreePath, '.opencode'))).toBe(false);
      expect(existsSync(path.join(p.worktreePath, '.claude'))).toBe(false);
      expect(logOf(events)).toContain('skipped link (a link, not followed)');
    },
  );

  it.skipIf(process.platform === 'win32')(
    'copies nothing when the local folder itself is a link',
    async () => {
      const { repo, local } = kept();
      writeFileSync(path.join(local, 'opencode.json'), 'KEPT');
      const linked = path.join(path.dirname(local), 'linked');
      symlinkSync(local, linked);
      const p = plan(repo, {
        copy: ['.env'],
        copyAgentConfig: true,
        localFiles: linked,
      });
      await runner.run(p, {
        onEvent: () => {},
        startTerminals: async () => {},
      });
      expect(existsSync(path.join(p.worktreePath, '.env'))).toBe(false);
      expect(existsSync(path.join(p.worktreePath, 'opencode.json'))).toBe(
        false,
      );
    },
  );

  it('a used repository and a reopened one', async () => {
    const used = kept('api');
    const reopened = kept('web');
    const wt = (name: string) =>
      path.join(path.dirname(used.repo), 'task', name);
    const result = await runner.run(
      plan('/unused', {
        skipHome: true,
        extraNew: [
          {
            workspaceId: 'w2',
            repoName: 'api',
            repoPath: used.repo,
            worktreePath: wt('api'),
            branch: 'feature/x',
            baseRef: 'main',
            copy: ['.env'],
            cloneNodeModules: false,
            commands: [],
            localFiles: used.local,
          },
        ],
        extraRestores: [
          {
            workspaceId: 'w3',
            repoName: 'web',
            repoPath: reopened.repo,
            worktreePath: wt('web'),
            branch: 'feature/x',
            from: 'main',
            copy: ['.env'],
            commands: [],
            localFiles: reopened.local,
          },
        ],
      }),
      { onEvent: () => {}, startTerminals: async () => {} },
    );
    expect(result).toEqual({ ok: true });
    for (const name of ['api', 'web'])
      expect(readFileSync(path.join(wt(name), '.env'), 'utf8')).toBe(
        'KEPT=1\nTOKEN=x\n',
      );
  });
});

describe('agent config copy', () => {
  async function runCopy(repo: string, over: Partial<SetupPlan> = {}) {
    const p = plan(repo, { copyAgentConfig: true, ...over });
    const { events, onEvent } = collect();
    const result = await runner.run(p, {
      onEvent,
      startTerminals: async () => {},
    });
    expect(result).toEqual({ ok: true });
    const lines = events.flatMap((e) => (e.type === 'log' ? [e.line] : []));
    return { p, lines };
  }

  it('copies untracked agent config files and folders', async () => {
    const repo = makeRepo();
    writeFileSync(path.join(repo, 'opencode.json'), '{"mcp":{}}');
    mkdirSync(path.join(repo, '.opencode', 'agent'), { recursive: true });
    writeFileSync(path.join(repo, '.opencode', 'agent', 'a.md'), 'agent');
    writeFileSync(path.join(repo, '.mcp.json'), '{}');
    const { p, lines } = await runCopy(repo);
    expect(
      readFileSync(path.join(p.worktreePath, 'opencode.json'), 'utf8'),
    ).toBe('{"mcp":{}}');
    expect(
      readFileSync(
        path.join(p.worktreePath, '.opencode', 'agent', 'a.md'),
        'utf8',
      ),
    ).toBe('agent');
    expect(existsSync(path.join(p.worktreePath, '.mcp.json'))).toBe(true);
    expect(lines).toContain('copied opencode.json (agent config)');
  });

  it('leaves tracked files to git', async () => {
    const repo = makeRepo();
    commitFile(repo, 'opencode.json', 'committed');
    writeFileSync(path.join(repo, 'opencode.json'), 'local edit');
    const { p, lines } = await runCopy(repo);
    expect(
      readFileSync(path.join(p.worktreePath, 'opencode.json'), 'utf8'),
    ).toBe('committed');
    expect(lines).not.toContain('copied opencode.json (agent config)');
  });

  it('copies nothing when copyAgentConfig is off', async () => {
    const repo = makeRepo();
    writeFileSync(path.join(repo, 'opencode.json'), '{}');
    const { p } = await runCopy(repo, { copyAgentConfig: false });
    expect(existsSync(path.join(p.worktreePath, 'opencode.json'))).toBe(false);
  });

  it('skips a symbolic link, even one pointing outside the repository', async () => {
    const repo = makeRepo();
    const outside = path.join(path.dirname(repo), 'secret.json');
    writeFileSync(outside, 'secret');
    symlinkSync(outside, path.join(repo, 'opencode.json'));
    const { p, lines } = await runCopy(repo);
    expect(existsSync(path.join(p.worktreePath, 'opencode.json'))).toBe(false);
    expect(lines).toContain('skipped opencode.json (symbolic link)');
  });
});

const LOCK = JSON.stringify({
  lockfileVersion: 3,
  packages: {
    '': { name: 'app' },
    'node_modules/a': {
      version: '1.0.0',
      resolved: 'https://registry.npmjs.org/a/-/a-1.0.0.tgz',
      integrity: 'sha512-a',
    },
  },
});

/** Installs a fake node_modules in the repo whose hidden lockfile is `hidden`. */
function installNodeModules(repo: string, hidden: string) {
  const nm = path.join(repo, 'node_modules');
  mkdirSync(path.join(nm, 'a'), { recursive: true });
  writeFileSync(path.join(nm, 'a', 'index.js'), 'module.exports = 1;\n');
  writeFileSync(path.join(nm, '.package-lock.json'), hidden);
}

/** The test platform with a folder clone that works everywhere (a plain recursive copy). */
const cloningRunner = new SetupRunner(git, {
  ...testPlatform(),
  cloneDir: (src, dest) => ({
    command: process.execPath,
    args: [
      '-e',
      'require("fs").cpSync(process.argv[1], process.argv[2], { recursive: true })',
      src,
      dest,
    ],
    env: { ELECTRON_RUN_AS_NODE: '1' },
  }),
});

describe('SetupRunner: node_modules clone', () => {
  const stepOf = (events: SetupEvent[], kind: number) =>
    events.filter((e) => e.type === 'step' && e.index === kind).at(-1);

  it('clones an up-to-date node_modules and leaves npm ci out of the Setup tab', async () => {
    const repo = makeRepo();
    commitFile(repo, 'package-lock.json', LOCK);
    installNodeModules(repo, LOCK);
    const p = plan(repo, {
      commands: ['npm ci', 'npm run build'],
      cloneNodeModules: true,
    });
    const { events, onEvent } = collect();
    let started: string[] | null = null;
    const result = await cloningRunner.run(p, {
      onEvent,
      startTerminals: async (c) => {
        started = c;
      },
    });
    expect(result).toEqual({ ok: true });
    expect(
      readFileSync(
        path.join(p.worktreePath, 'node_modules', 'a', 'index.js'),
        'utf8',
      ),
    ).toContain('module.exports');
    expect(
      existsSync(`${path.join(p.worktreePath, 'node_modules')}.shellie-clone`),
    ).toBe(false);
    expect(started).toEqual(['npm run build']);
    expect(stepOf(events, 2)).toMatchObject({
      status: 'done',
      detail: 'Cloned from repo, npm ci skipped',
    });
    expect(stepOf(events, 4)).toMatchObject({
      status: 'done',
      detail: 'Setup (npm run build)',
    });
  });

  it('does not clone an out-of-date node_modules, so npm ci runs', async () => {
    const repo = makeRepo();
    commitFile(repo, 'package-lock.json', LOCK);
    installNodeModules(repo, LOCK.replace('1.0.0', '0.9.0'));
    const p = plan(repo, { commands: ['npm ci'], cloneNodeModules: true });
    const { events, onEvent } = collect();
    let started: string[] | null = null;
    await cloningRunner.run(p, {
      onEvent,
      startTerminals: async (c) => {
        started = c;
      },
    });
    expect(existsSync(path.join(p.worktreePath, 'node_modules'))).toBe(false);
    expect(started).toEqual(['npm ci']);
    expect(stepOf(events, 2)).toMatchObject({
      status: 'done',
      detail: expect.stringContaining('out of date, npm ci installs'),
    });
  });

  it('warns and leaves no partial clone when the clone fails', async () => {
    const repo = makeRepo();
    commitFile(repo, 'package-lock.json', LOCK);
    installNodeModules(repo, LOCK);
    const failing = new SetupRunner(git, {
      ...testPlatform(),
      cloneDir: () => ({
        command: process.execPath,
        args: ['-e', 'process.exit(4)'],
        env: { ELECTRON_RUN_AS_NODE: '1' },
      }),
    });
    const p = plan(repo, { commands: ['npm ci'], cloneNodeModules: true });
    const { events, onEvent } = collect();
    let started: string[] | null = null;
    const result = await failing.run(p, {
      onEvent,
      startTerminals: async (c) => {
        started = c;
      },
    });
    expect(result).toEqual({ ok: true });
    expect(stepOf(events, 2)).toMatchObject({ status: 'warn' });
    expect(existsSync(path.join(p.worktreePath, 'node_modules'))).toBe(false);
    expect(started).toEqual(['npm ci']);
  });
});

/** A fake `apm` on the PATH: logs its arguments, says where its time went, exits as a missing command on request, fails one target on request. */
function fakeApm(dir: string) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, 'apm'),
    [
      '#!/bin/sh',
      '[ -n "$FAKE_APM_MISSING" ] && exit 127',
      'echo "$*" >> "$FAKE_APM_LOG"',
      'echo "Phase: resolve -> 0.250s"',
      'if [ -n "$FAKE_APM_TOUCH" ] && [ "$1" = "install" ]; then echo "$3" >> apm.lock.yaml; mkdir -p .claude; echo deployed > .claude/deployed.md; fi',
      'if [ "$1" = "compile" ]; then [ -n "$FAKE_APM_NO_COMPILE" ] && exit 3; echo RULES > "$6"; fi',
      'if [ -n "$FAKE_APM_FAIL" ] && [ "$3" = "$FAKE_APM_FAIL" ]; then echo "install failed" >&2; exit 2; fi',
      'exit 0',
      '',
    ].join('\n'),
  );
  chmodSync(path.join(dir, 'apm'), 0o755);
  writeFileSync(
    path.join(dir, 'apm.cmd'),
    [
      '@echo off',
      'if defined FAKE_APM_MISSING exit /b 127',
      'echo %*>> "%FAKE_APM_LOG%"',
      'echo Phase: resolve -^> 0.250s',
      'if defined FAKE_APM_TOUCH if "%1"=="install" (echo %3>> apm.lock.yaml & if not exist .claude mkdir .claude & echo deployed> .claude\\deployed.md)',
      'if "%1"=="compile" if defined FAKE_APM_NO_COMPILE exit /b 3',
      'if "%1"=="compile" echo RULES> "%6"',
      'if defined FAKE_APM_FAIL if "%3"=="%FAKE_APM_FAIL%" (echo install failed 1>&2 & exit /b 2)',
      'exit /b 0',
      '',
    ].join('\r\n'),
  );
}

describe('SetupRunner: apm step', () => {
  const saved = { ...process.env };
  afterEach(() => {
    for (const k of [
      'PATH',
      'FAKE_APM_LOG',
      'FAKE_APM_MISSING',
      'FAKE_APM_FAIL',
      'FAKE_APM_TOUCH',
      'FAKE_APM_NO_COMPILE',
    ])
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
  });

  const setup = (env: Record<string, string> = {}) => {
    const repo = makeRepo();
    commitFile(repo, 'apm.yml', 'name: test\n');
    const bin = path.join(path.dirname(repo), 'bin');
    fakeApm(bin);
    const log = path.join(path.dirname(repo), 'apm.log');
    process.env.PATH = `${bin}${path.delimiter}${process.env.PATH ?? ''}`;
    process.env.FAKE_APM_LOG = log;
    Object.assign(process.env, env);
    const p = plan(repo, { apmTargets: ['claude', 'copilot'] });
    const calls = () =>
      existsSync(log)
        ? normaliseEol(readFileSync(log, 'utf8'))
            .split('\n')
            .map((l) => l.trim())
            .filter(Boolean)
        : [];
    return { p, calls };
  };
  const apmStep = (events: SetupEvent[]) =>
    events.filter((e) => e.type === 'step' && e.index === 3).at(-1);

  it('runs apm install once per target in the worktree', async () => {
    const { p, calls } = setup();
    const { events, onEvent } = collect();
    const result = await runner.run(p, {
      onEvent,
      startTerminals: async () => {},
    });
    expect(result).toEqual({ ok: true });
    expect(calls()).toEqual([
      'install --target claude --verbose',
      'install --target copilot --verbose',
    ]);
    expect(apmStep(events)).toMatchObject({
      status: 'done',
      detail: 'Installed for claude, copilot',
    });
  });

  it("says where the time of the apm step went, with apm's own phases added up", async () => {
    const { p } = setup();
    const { events, onEvent } = collect();
    await runner.run(p, { onEvent, startTerminals: async () => {} });
    const step = apmStep(events) as { timings?: Record<string, number> };
    expect(step.timings).toEqual({
      git: expect.any(Number),
      install: expect.any(Number),
      'apm.resolve': 500,
    });
  });

  it('keeps committed files apm install rewrites as committed, and what it deployed (#74)', async () => {
    const { p } = setup({ FAKE_APM_TOUCH: '1' });
    commitFile(p.repoPath, 'apm.lock.yaml', 'lock: 1\n');
    const { events, onEvent } = collect();
    const result = await runner.run(p, {
      onEvent,
      startTerminals: async () => {},
    });
    expect(result).toEqual({ ok: true });
    expect(
      normaliseEol(
        readFileSync(path.join(p.worktreePath, 'apm.lock.yaml'), 'utf8'),
      ),
    ).toBe('lock: 1\n');
    expect(
      existsSync(path.join(p.worktreePath, '.claude', 'deployed.md')),
    ).toBe(true);
    expect(apmStep(events)).toMatchObject({
      status: 'done',
      detail: 'Installed for claude, copilot; kept apm.lock.yaml as committed',
    });
  });

  it('converts Claude Code agent files for OpenCode only when opencode is a target (#318)', async () => {
    const { p } = setup();
    const file = path.join(p.worktreePath, '.opencode', 'agents', 'x.md');
    const agent = '---\ntools: Read, Bash\n---\nbody\n';
    const first = await runner.run(p, {
      onEvent: () => {},
      startTerminals: async () => {},
    });
    expect(first).toEqual({ ok: true });
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, agent);
    await runner.run(p, {
      onEvent: () => {},
      startTerminals: async () => {},
      fromStep: 3,
    });
    expect(readFileSync(file, 'utf8')).toBe(agent);

    const { events, onEvent } = collect();
    const result = await runner.run(
      { ...p, apmTargets: ['claude', 'opencode'] },
      { onEvent, startTerminals: async () => {}, fromStep: 3 },
    );
    expect(result).toEqual({ ok: true });
    expect(readFileSync(file, 'utf8')).toBe(
      '---\ntools:\n  read: true\n  bash: true\n---\nbody\n',
    );
    expect(apmStep(events)).toMatchObject({
      status: 'done',
      detail: 'Installed for claude, opencode',
    });
  });

  describe('the rules of packages, for OpenCode', () => {
    const RULE = 'apm_modules/team/pkg/.apm/instructions/a.instructions.md';
    const COMPILE =
      'compile --target opencode --single-agents -o .shellie/package-rules.md';
    const run = async (
      p: SetupPlan,
      apmTargets: string[],
      files: Record<string, string>,
    ) => {
      await runner.run(p, {
        onEvent: () => {},
        startTerminals: async () => {},
      });
      for (const [rel, text] of Object.entries(files)) {
        const file = path.join(p.worktreePath, rel);
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, text);
      }
      const { events, onEvent } = collect();
      await runner.run(
        { ...p, apmTargets },
        { onEvent, startTerminals: async () => {}, fromStep: 3 },
      );
      return apmStep(events);
    };

    it('are compiled into a file of Shellie’s own, and the agents are kept', async () => {
      const { p, calls } = setup();
      expect(packageRules(p.worktreePath)).toBeNull();
      await run(p, ['opencode'], { [RULE]: 'x', 'AGENTS.md': 'own rules\n' });
      expect(calls().at(-1)).toBe(COMPILE);
      expect(packageRules(p.worktreePath)).toBe('RULES');
      expect(readFileSync(path.join(p.worktreePath, 'AGENTS.md'), 'utf8')).toBe(
        'own rules\n',
      );
      expect(await installedFor(p.worktreePath)).toEqual([
        'claude',
        'copilot',
        'opencode',
      ]);
      expect(gitCli(p.worktreePath, 'status', '--porcelain')).not.toContain(
        '.shellie',
      );
    });

    it.each([
      ['for Claude Code only', ['claude'], { [RULE]: 'x' }],
      ['without rules', ['opencode'], {}],
      [
        'when AGENTS.md has them',
        ['opencode'],
        {
          [RULE]: 'x',
          'AGENTS.md': '<!-- Generated by APM CLI from .apm/ primitives -->',
        },
      ],
    ])('are not compiled %s', async (_, targets, files) => {
      const { p, calls } = setup();
      await run(p, targets, files);
      expect(calls()).not.toContain(COMPILE);
    });

    it('are a warning when that fails', async () => {
      const { p } = setup({ FAKE_APM_NO_COMPILE: '1' });
      expect(await run(p, ['opencode'], { [RULE]: 'x' })).toMatchObject({
        status: 'warn',
        detail: 'Installed for opencode, but OpenCode does not get their rules',
      });
    });
  });

  it('warns and goes on when apm is not installed', async () => {
    const { p, calls } = setup({ FAKE_APM_MISSING: '1' });
    const { events, onEvent } = collect();
    const result = await runner.run(p, {
      onEvent,
      startTerminals: async () => {},
    });
    expect(result).toEqual({ ok: true });
    expect(calls()).toEqual([]);
    expect(apmStep(events)).toMatchObject({
      status: 'warn',
      detail: 'apm is not installed, skipped',
    });
  });

  it('warns and goes on when an install fails, so the task still starts (#550)', async () => {
    const { p, calls } = setup({ FAKE_APM_FAIL: 'claude' });
    const { events, onEvent } = collect();
    const started: string[][] = [];
    const result = await runner.run(
      { ...p, commands: ['x'] },
      {
        onEvent,
        startTerminals: async (commands) => {
          started.push(commands);
        },
      },
    );
    expect(result).toEqual({ ok: true });
    expect(calls()).toEqual([
      'install --target claude --verbose',
      'install --target copilot --verbose',
    ]);
    expect(apmStep(events)).toMatchObject({
      status: 'warn',
      detail:
        'apm install failed for claude: apm install --target claude exited with code 2; continuing without it. Installed for copilot',
    });
    expect(started).toHaveLength(1);
  });

  it('keeps committed files as committed when an install fails (#550)', async () => {
    const { p } = setup({ FAKE_APM_TOUCH: '1', FAKE_APM_FAIL: 'copilot' });
    commitFile(p.repoPath, 'apm.lock.yaml', 'lock: 1\n');
    const { events, onEvent } = collect();
    const result = await runner.run(p, {
      onEvent,
      startTerminals: async () => {},
    });
    expect(result).toEqual({ ok: true });
    expect(
      normaliseEol(
        readFileSync(path.join(p.worktreePath, 'apm.lock.yaml'), 'utf8'),
      ),
    ).toBe('lock: 1\n');
    expect(apmStep(events)).toMatchObject({
      status: 'warn',
      detail:
        'apm install failed for copilot: apm install --target copilot exited with code 2; continuing without it. Installed for claude; kept apm.lock.yaml as committed',
    });
  });

  it('skips quietly when the worktree has no apm.yml', async () => {
    const repo = makeRepo();
    const { events, onEvent } = collect();
    await runner.run(plan(repo, { apmTargets: ['claude'] }), {
      onEvent,
      startTerminals: async () => {},
    });
    expect(apmStep(events)).toMatchObject({
      status: 'done',
      detail: 'No apm.yml in the worktree',
    });
  });
});

describe('ensureExcluded', () => {
  it('adds the pattern exactly once under concurrent calls', async () => {
    const repo = makeRepo();
    await Promise.all(
      Array.from({ length: 5 }, () => ensureExcluded(git, repo)),
    );
    const text = readFileSync(
      path.join(repo, '.git', 'info', 'exclude'),
      'utf8',
    );
    expect(
      text.split('\n').filter((l) => l.trim() === '.shellie/'),
    ).toHaveLength(1);
    expect(text.endsWith('\n')).toBe(true);
  });
});

describe('SetupRunner: reopen with more repos', () => {
  const extra = (
    over: Partial<NonNullable<SetupPlan['extraRestores']>[number]> = {},
  ) => ({
    workspaceId: 'w2',
    repoName: 'api',
    repoPath: '/api',
    worktreePath: '/api-wt',
    branch: 'feature/x',
    from: null,
    copy: [],
    commands: [],
    ...over,
  });

  it('a retry goes on at the right steps when an accept brought commands to an earlier repository', () => {
    const steps = (api: string[], docs: string[]) =>
      planSteps(
        plan('/r', {
          skipHome: true,
          startTerminalsLabel: 'Claude Code',
          extraRestores: [
            extra({ commands: api }),
            extra({ workspaceId: 'w3', repoName: 'docs', commands: docs }),
          ],
        }),
      );
    // Before: worktree api, worktree docs, `make` (failed).
    const before = steps([], ['make']);
    const after = steps(['one', 'two'], ['make']);
    const r = resumeSteps(after, before.slice(0, 2));
    expect(r.fromStep).toBe(1);
    expect(after.filter((_, i) => !r.done.has(i)).map((d) => d.label)).toEqual([
      'one',
      'two',
      'make',
      'Restore terminals',
    ]);
    // Commands taken away: nothing left is skipped by mistake.
    const fewer = resumeSteps(steps([], ['make']), after.slice(0, 4));
    expect(fewer.fromStep).toBe(2);
  });

  it('a command listed twice is left out of a retry only as often as it ran', () => {
    const steps = planSteps(
      plan('/r', {
        skipHome: true,
        extraRestores: [extra({ commands: ['make', 'make'] })],
      }),
    );
    // The worktree and the first `make` ran; the second failed.
    expect([...resumeSteps(steps, steps.slice(0, 2)).done]).toEqual([0, 1]);
    expect(resumeSteps(steps, steps.slice(0, 2)).fromStep).toBe(2);
    expect(resumeSteps(steps, steps).fromStep).toBe(3);
  });

  it('lists each extra repo after the home and before the terminals', () => {
    const steps = planSteps(
      plan('/r', {
        restore: { from: null },
        commands: ['npm ci'],
        startTerminalsLabel: 'Claude Code',
        extraRestores: [
          extra({
            from: 'origin/feature/x',
            copy: ['.env'],
            commands: ['dotnet restore'],
          }),
          extra({ workspaceId: 'w3', repoName: 'docs', commands: ['make'] }),
        ],
      }),
    );
    expect(
      steps.map((s) => [s.kind, s.label, s.detail, s.workspaceId]),
    ).toEqual([
      ['worktree', 'Restore worktree', 'feature/x', undefined],
      ['task-file', 'Write task file', '.shellie/task.md', undefined],
      [
        'worktree',
        'Restore api worktree',
        'feature/x from origin/feature/x',
        'w2',
      ],
      ['copy', 'Copy local files (api)', '.env', 'w2'],
      ['command', 'dotnet restore', 'in api', 'w2'],
      ['worktree', 'Restore docs worktree', 'feature/x', 'w3'],
      ['command', 'make', 'in docs', 'w3'],
      [
        'terminals',
        'Restore terminals',
        'Claude Code, Setup (npm ci)',
        undefined,
      ],
    ]);
  });

  it('skips every home step when the home is not restored', () => {
    const steps = planSteps(
      plan('/r', {
        restore: { from: null },
        skipHome: true,
        copy: ['.env'],
        commands: ['npm ci'],
        startTerminalsLabel: 'Claude Code',
        extraRestores: [extra()],
      }),
    );
    expect(steps.map((s) => [s.kind, s.label, s.detail])).toEqual([
      ['worktree', 'Restore api worktree', 'feature/x'],
      ['terminals', 'Restore terminals', 'Claude Code'],
    ]);
  });

  it('opens no Setup tab for a home that is not restored', async () => {
    const home = makeRepo();
    let commands: string[] | null = null;
    const result = await runner.run(
      plan(home, {
        restore: { from: null },
        skipHome: true,
        commands: ['npm ci'],
        startTerminalsLabel: 'Claude Code',
      }),
      {
        onEvent: () => {},
        startTerminals: async (c) => {
          commands = c;
        },
      },
    );
    expect(result).toEqual({ ok: true });
    expect(commands).toEqual([]);
  });

  it('restores an extra worktree from origin/<branch> and runs its commands there', async () => {
    const home = makeRepo();
    const api = makeRepo('api');
    addOrigin(api);
    const wt = path.join(path.dirname(api), 'api-wt');
    git_(api, 'worktree', 'add', '-q', '-b', 'feature/x', wt, 'main');
    writeFileSync(path.join(wt, 'work.txt'), 'w\n');
    git_(wt, 'add', 'work.txt');
    git_(wt, 'commit', '-q', '-m', 'work');
    git_(wt, 'push', '-q', 'origin', 'feature/x');
    git_(api, 'worktree', 'remove', '--force', wt);
    git_(api, 'branch', '-q', '-D', 'feature/x');
    git_(api, 'fetch', '-q', 'origin');
    writeFileSync(path.join(api, '.env'), 'API=1');
    const p = plan(home, {
      restore: { from: 'main' },
      startTerminalsLabel: 'zsh',
      extraRestores: [
        {
          workspaceId: 'w2',
          repoName: 'api',
          repoPath: api,
          worktreePath: wt,
          branch: 'feature/x',
          from: 'origin/feature/x',
          copy: ['.env'],
          commands: [writeLineCmd('restored', 'built.txt')],
        },
      ],
    });
    const { onEvent } = collect();
    let started = false;
    const result = await runner.run(p, {
      onEvent,
      startTerminals: async () => {
        started = true;
      },
    });
    expect(result).toEqual({ ok: true });
    expect(started).toBe(true);
    expect(existsSync(path.join(p.worktreePath, '.shellie', 'task.md'))).toBe(
      true,
    );
    expect(readFileSync(path.join(wt, 'work.txt'), 'utf8')).toBe('w\n');
    expect(readFileSync(path.join(wt, '.env'), 'utf8')).toBe('API=1');
    expect(readFileSync(path.join(wt, 'built.txt'), 'utf8').trim()).toBe(
      'restored',
    );
    expect(existsSync(path.join(p.worktreePath, 'built.txt'))).toBe(false);
    expect(await git.branchExists(api, 'feature/x')).toBe(true);
  });

  it('copies nothing more and opens no tab once it is stopped', async () => {
    const repo = makeRepo();
    for (const f of ['a.env', 'b.env'])
      writeFileSync(path.join(repo, f), 'A=1');
    mkdirSync(path.join(repo, 'local'));
    for (const n of [1, 2, 3])
      writeFileSync(path.join(repo, 'local', `${n}.txt`), 'x');
    const stop = new AbortController();
    const startTerminals = vi.fn(async () => {});
    const p = plan(repo, {
      copy: ['a.env', 'b.env', 'local'],
      commands: ['npm ci'],
    });
    const done = await new SetupRunner(git, testPlatform()).run(p, {
      onEvent: (e) => {
        if (e.type === 'log' && e.line.startsWith('copied a.env')) stop.abort();
      },
      startTerminals,
      signal: stop.signal,
    });
    expect(done.ok).toBe(false);
    await new Promise((r) => setTimeout(r, 300));
    expect(existsSync(path.join(p.worktreePath, 'a.env'))).toBe(true);
    expect(existsSync(path.join(p.worktreePath, 'b.env'))).toBe(false);
    expect(existsSync(path.join(p.worktreePath, 'local'))).toBe(false);
    expect(startTerminals).not.toHaveBeenCalled();
  });

  it('leaves no secret value in what was copied when it is stopped between two files', async () => {
    const repo = makeRepo();
    mkdirSync(path.join(repo, 'conf'));
    for (const f of ['.env', '.env.local'])
      writeFileSync(path.join(repo, 'conf', f), 'TOKEN=abc\nA=1\n');
    const stop = new AbortController();
    const copy = fsp.cp;
    const cp = vi.spyOn(fsp, 'cp').mockImplementation((from, to, o) =>
      copy(from, to, {
        ...o,
        filter: async (a, b) => {
          const goes = await o?.filter?.(a, b);
          // The first file is copied, the second is not.
          if (a.includes('.env')) stop.abort();
          return goes ?? true;
        },
      }),
    );
    try {
      const p = plan(repo, { repoId: 'r1', copy: ['conf'] });
      const done = await new SetupRunner(git, testPlatform(), () => [
        'TOKEN',
      ]).run(p, {
        onEvent: () => undefined,
        startTerminals: async () => {},
        signal: stop.signal,
      });
      expect(done.ok).toBe(false);
      const to = path.join(p.worktreePath, 'conf');
      await vi.waitFor(() => {
        const there = readdirSync(to);
        expect(there).toHaveLength(1);
        const text = readFileSync(path.join(to, there[0]), 'utf8');
        expect(text).toContain('A=1');
        expect(text).not.toContain('abc');
      });
    } finally {
      cp.mockRestore();
    }
  });

  it('changes nothing that was there when it is stopped before the first file', async () => {
    const repo = makeRepo();
    mkdirSync(path.join(repo, 'conf'));
    commitFile(repo, 'conf/.env', 'TOKEN=abc\nA=1\n');
    const stop = new AbortController();
    const copy = fsp.cp;
    let over: Promise<unknown> | null = null;
    const cp = vi.spyOn(fsp, 'cp').mockImplementation((from, to, o) => {
      stop.abort();
      const copying = copy(from, to, o);
      over = copying.catch(() => undefined);
      return copying;
    });
    try {
      const p = plan(repo, { repoId: 'r1', copy: ['conf'] });
      const done = await new SetupRunner(git, testPlatform(), () => [
        'TOKEN',
      ]).run(p, {
        onEvent: () => undefined,
        startTerminals: async () => {},
        signal: stop.signal,
      });
      expect(done.ok).toBe(false);
      await over;
      await new Promise((r) => setTimeout(r, 200));
      expect(gitCli(p.worktreePath, 'status', '--porcelain')).toBe('');
    } finally {
      cp.mockRestore();
    }
  });

  it('strips only what it copied, not what the branch has beside it', async () => {
    const repo = makeRepo();
    mkdirSync(path.join(repo, 'conf'));
    commitFile(repo, 'conf/.env.example', 'TOKEN=abc\n');
    rmSync(path.join(repo, 'conf', '.env.example'));
    writeFileSync(path.join(repo, 'conf', '.env'), 'TOKEN=abc\nA=1\n');
    const p = plan(repo, { repoId: 'r1', copy: ['conf'] });
    const done = await new SetupRunner(git, testPlatform(), () => [
      'TOKEN',
    ]).run(p, { onEvent: () => undefined, startTerminals: async () => {} });
    expect(done.ok).toBe(true);
    const at = (f: string) =>
      readFileSync(path.join(p.worktreePath, 'conf', f), 'utf8');
    expect(at('.env')).not.toContain('abc');
    expect(at('.env.example')).toContain('abc');
  });

  it.skipIf(process.platform === 'win32').each(['conf', 'conf/.env'])(
    'writes and strips nothing behind a link in the worktree: %s',
    async (entry) => {
      const repo = makeRepo();
      const outside = path.join(path.dirname(repo), 'outside');
      mkdirSync(outside);
      writeFileSync(path.join(outside, '.env'), 'TOKEN=mine\n');
      symlinkSync(outside, path.join(repo, 'conf'));
      gitCli(repo, 'add', 'conf');
      gitCli(repo, 'commit', '-qm', 'link');
      rmSync(path.join(repo, 'conf'));
      mkdirSync(path.join(repo, 'conf'));
      writeFileSync(path.join(repo, 'conf', '.env'), 'TOKEN=abc\nA=1\n');
      const { events, onEvent } = collect();
      const p = plan(repo, { repoId: 'r1', copy: [entry] });
      const done = await new SetupRunner(git, testPlatform(), () => [
        'TOKEN',
      ]).run(p, { onEvent, startTerminals: async () => {} });
      expect(done.ok).toBe(true);
      expect(readFileSync(path.join(outside, '.env'), 'utf8')).toBe(
        'TOKEN=mine\n',
      );
      expect(events).toContainEqual(
        expect.objectContaining({
          type: 'log',
          line: `skipped ${entry} (a link, not followed)`,
        }),
      );
    },
  );

  it('ends a command with what it started when it is stopped', async () => {
    const home = makeRepo();
    const api = makeRepo('api');
    const { events, onEvent } = collect();
    const stop = new AbortController();
    const started = Date.now();
    const running = new SetupRunner(git, testPlatform()).run(
      plan(home, {
        restore: { from: 'main' },
        skipHome: true,
        extraRestores: [
          {
            workspaceId: 'w2',
            repoName: 'api',
            repoPath: api,
            worktreePath: path.join(path.dirname(api), 'api-wt'),
            branch: 'feature/x',
            from: 'main',
            copy: [],
            commands: [sleepCmd(30)],
          },
        ],
      }),
      {
        onEvent: (e) => {
          onEvent(e);
          if (e.type === 'log' && e.line.startsWith('$ '))
            setTimeout(() => stop.abort(), 200);
        },
        startTerminals: async () => {},
        signal: stop.signal,
      },
    );
    expect(await running).toMatchObject({ ok: false });
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(events.at(-1)).toMatchObject({ type: 'finished', ok: false });
  });

  it('fails a setup command that outlives its deadline, naming it (#148)', async () => {
    const home = makeRepo();
    const api = makeRepo('api');
    const cmd = sleepCmd(30);
    const { events, onEvent } = collect();
    const started = Date.now();
    const result = await new SetupRunner(git, testPlatform(), undefined, {
      commandTimeoutMs: 500,
    }).run(
      plan(home, {
        restore: { from: 'main' },
        skipHome: true,
        extraRestores: [
          {
            workspaceId: 'w2',
            repoName: 'api',
            repoPath: api,
            worktreePath: path.join(path.dirname(api), 'api-wt'),
            branch: 'feature/x',
            from: 'main',
            copy: [],
            commands: [cmd],
          },
        ],
      }),
      { onEvent, startTerminals: async () => {} },
    );
    expect(Date.now() - started).toBeLessThan(5000);
    expect(result).toEqual({ ok: false, failedStep: 1 });
    expect(events).toContainEqual(
      expect.objectContaining({
        type: 'step',
        index: 1,
        status: 'failed',
        detail: `${cmd} timed out after 0.5 s`,
      }),
    );
    expect(events).toContainEqual({
      taskId: 'task1',
      type: 'log',
      line: `${cmd} timed out after 0.5 s`,
    });
  });

  it('fails at the extra worktree step and a retry resumes there', async () => {
    const home = makeRepo();
    const api = makeRepo('api');
    const wt = path.join(path.dirname(api), 'api-wt');
    const restore = {
      workspaceId: 'w2',
      repoName: 'api',
      repoPath: api,
      worktreePath: wt,
      branch: 'feature/x',
      from: 'does-not-exist',
      copy: [],
      commands: [],
    };
    const p = plan(home, {
      restore: { from: 'main' },
      extraRestores: [restore],
    });
    const failed = await runner.run(p, {
      onEvent: () => {},
      startTerminals: async () => {},
    });
    expect(failed).toEqual({ ok: false, failedStep: 2 });
    const { events, onEvent } = collect();
    const retried = await runner.run(
      { ...p, extraRestores: [{ ...restore, from: 'main' }] },
      { onEvent, startTerminals: async () => {}, fromStep: 2 },
    );
    expect(retried).toEqual({ ok: true });
    expect(existsSync(wt)).toBe(true);
    expect(
      events.some((e) => e.type === 'log' && e.line.includes('reusing it')),
    ).toBe(false);
  });
});

describe('SetupRunner: a repository a task uses (shellie use)', () => {
  const extraNew = (
    over: Partial<NonNullable<SetupPlan['extraNew']>[number]> = {},
  ): NonNullable<SetupPlan['extraNew']>[number] => ({
    workspaceId: 'w2',
    repoName: 'api',
    repoPath: '/api',
    branch: 'feature/x',
    baseRef: 'origin/main',
    worktreePath: '/t/api',
    copy: [],
    cloneNodeModules: false,
    commands: [],
    ...over,
  });

  it('lists fetch, worktree, copy, clone and its setup tab, and no home step', () => {
    const steps = planSteps(
      plan('/r', {
        skipHome: true,
        commands: ['npm ci'],
        startTerminalsLabel: null,
        extraNew: [
          extraNew({
            copy: ['.env'],
            cloneNodeModules: true,
            commands: ['npm ci', 'make'],
          }),
        ],
      }),
    );
    expect(
      steps.map((s) => [s.kind, s.label, s.detail, s.workspaceId]),
    ).toEqual([
      ['fetch', 'Fetch api', 'origin/main', 'w2'],
      ['worktree', 'Create api worktree', 'feature/x', 'w2'],
      ['copy', 'Copy local files (api)', '.env', 'w2'],
      ['node-modules', 'Clone node_modules (api)', 'from api', 'w2'],
      ['terminals', 'Open setup · api', 'npm ci, make', 'w2'],
    ]);
  });

  it('makes the worktree on the branch from the base, copies, tells the hook, and opens its setup tab', async () => {
    const api = makeRepo('api');
    addOrigin(api);
    commitFile(api, 'later.txt', 'l\n');
    gitCli(api, 'push', '-q', 'origin', 'main');
    gitCli(api, 'reset', '-q', '--hard', 'HEAD~1');
    gitCli(api, 'update-ref', '-d', 'refs/remotes/origin/main');
    writeFileSync(path.join(api, '.env'), 'API=1');
    const wt = path.join(path.dirname(api), 'task', 'api');
    const made: [string, string | null][] = [];
    const setupTabs: [string, string[]][] = [];
    let homeStarted = false;
    const result = await runner.run(
      plan('/unused', {
        skipHome: true,
        extraNew: [
          extraNew({
            repoPath: api,
            worktreePath: wt,
            copy: ['.env'],
            commands: ['make'],
          }),
        ],
      }),
      {
        onEvent: () => {},
        startTerminals: async () => {
          homeStarted = true;
        },
        onNewWorktree: async (id, sha) => {
          made.push([id, sha]);
        },
        startWorkspaceSetup: async (id, commands) => {
          setupTabs.push([id, commands]);
        },
      },
    );
    expect(result).toEqual({ ok: true });
    expect(homeStarted).toBe(false);
    expect(gitCli(wt, 'branch', '--show-current').trim()).toBe('feature/x');
    // Fetched first: the commit only origin had is the base.
    expect(readFileSync(path.join(wt, 'later.txt'), 'utf8')).toBe('l\n');
    expect(readFileSync(path.join(wt, '.env'), 'utf8')).toBe('API=1');
    expect(made).toEqual([['w2', gitCli(wt, 'rev-parse', 'HEAD').trim()]]);
    expect(setupTabs).toEqual([['w2', ['make']]]);
  });

  it('checks out the branch when the repository has it already', async () => {
    const api = makeRepo('api');
    gitCli(api, 'branch', 'feature/x');
    const wt = path.join(path.dirname(api), 'task', 'api');
    const made: (string | null)[] = [];
    const result = await runner.run(
      plan('/unused', {
        skipHome: true,
        extraNew: [
          extraNew({ repoPath: api, worktreePath: wt, baseRef: 'main' }),
        ],
      }),
      {
        onEvent: () => {},
        startTerminals: async () => {},
        onNewWorktree: async (_id, sha) => {
          made.push(sha);
        },
      },
    );
    expect(result).toEqual({ ok: true });
    expect(gitCli(wt, 'branch', '--show-current').trim()).toBe('feature/x');
    expect(made).toEqual([null]);
  });
});

function git_(cwd: string, ...args: string[]) {
  return gitCli(cwd, ...args);
}
