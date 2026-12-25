import { mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import {
  defaultDreaming,
  type DreamingAll,
  type DreamingSettings,
  type DreamSwitchedOff,
} from '../../shared/dreams';
import type { AppSettings } from '../../shared/usage';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { TaskSchema, type Task } from '../../shared/types';
import { pickMaterial } from './material';

const NO_BRAIN = { merged: {}, brain: false, catchUp: false };
import {
  changedTaskRepos,
  dreamMergeOf,
  dreamSessionsOf,
  taskAgentWorking,
  toProjects,
} from './startDreams';

const T1 = Date.parse('2026-11-19T11:30:00.000Z');
const line = (o: Record<string, unknown>) => JSON.stringify(o) + '\n';

const makeTask = (over: Partial<Task>): Task =>
  TaskSchema.parse({
    id: 't',
    repoId: 'r1',
    name: 'Fix login',
    workItem: null,
    slug: 'fix-login',
    branch: 'feature/x',
    worktreePath: '/w/x',
    baseRef: 'origin/main',
    status: 'ready',
    setup: {
      copy: false,
      commands: [],
      startClaude: false,
      openShell: false,
    },
    terminals: [],
    createdAt: '2026-11-19T10:00:00.000Z',
    finishedAt: null,
    ...over,
  });

describe('dreamSessionsOf', () => {
  it('gives the sessions of the repo’s open and finished tasks, Claude’s with their times', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'dream-sessions-'));
    const file = path.join(dir, 's1.jsonl');
    writeFileSync(
      file,
      line({
        type: 'user',
        timestamp: '2026-11-19T11:00:00.000Z',
        message: { role: 'user', content: 'use the helper' },
      }),
    );
    const open = makeTask({
      id: 'open',
      workItem: {
        id: '42',
        type: 'Bug',
        title: 'Login fails',
        url: null,
        project: null,
      },
      terminals: [
        { id: 'a', kind: 'claude', label: 'Claude', sessionId: 's1' },
      ],
    });
    const finished = makeTask({
      id: 'done',
      status: 'done',
      finishedAt: '2026-11-19T12:00:00.000Z',
      closedTerminals: [{ id: 'b', kind: 'opencode', label: 'OpenCode' }],
    });
    const other = makeTask({ id: 'other', repoId: 'r2' });
    const texts = vi.fn(() => [
      [{ who: 'Developer' as const, text: 'hi', at: T1 }],
    ]);
    const out = await dreamSessionsOf([open, finished, other], 'r1', {
      sessionFile: (id) => (id === 's1' ? file : null),
      opencodeSessionTurns: texts,
    });
    expect(out.map((t) => t.taskId)).toEqual(['open', 'done']);
    expect(out[0]).toMatchObject({
      label: 'Login fails',
      workItemId: 42,
      agents: ['claude'],
      sessions: [
        [
          {
            who: 'Developer',
            text: 'use the helper',
            at: Date.parse('2026-11-19T11:00:00.000Z'),
          },
        ],
      ],
    });
    expect(out[1]).toMatchObject({
      label: 'Fix login',
      workItemId: null,
      agents: ['opencode'],
      sessions: [[{ who: 'Developer', text: 'hi', at: T1 }]],
    });
  });

  describe('an OpenCode-only task', () => {
    const oc = makeTask({
      id: 'oc',
      terminals: [{ id: 'o', kind: 'opencode', label: 'OpenCode' }],
    });
    const sessionsAt = (...times: number[]) =>
      dreamSessionsOf([oc], 'r1', {
        sessionFile: () => null,
        opencodeSessionTurns: () => [
          times.map((at) => ({ who: 'Developer' as const, text: 'x', at })),
        ],
      });

    it('is picked again for a developer turn after its mark, and its newest turn is the mark', async () => {
      const m = pickMaterial(
        await sessionsAt(T1, T1 + 5000),
        { oc: T1 },
        NO_BRAIN,
      );
      expect(m.tasks.map((t) => t.taskId)).toEqual(['oc']);
      expect(m.marks).toEqual({ oc: T1 + 5000 });
    });

    it('is not picked with turns before its mark only', async () => {
      const m = pickMaterial(
        await sessionsAt(T1 - 5000, T1),
        { oc: T1 },
        NO_BRAIN,
      );
      expect(m.tasks).toEqual([]);
    });
  });

  describe('with the covered marks', () => {
    const claudeAt = (mtime: number) => {
      const dir = mkdtempSync(path.join(tmpdir(), 'dream-marks-'));
      const file = path.join(dir, 's1.jsonl');
      writeFileSync(
        file,
        line({
          type: 'user',
          timestamp: new Date(mtime - 1000).toISOString(),
          message: { role: 'user', content: 'use the helper' },
        }),
      );
      utimesSync(file, new Date(mtime), new Date(mtime));
      return file;
    };
    const cl = makeTask({
      id: 'cl',
      terminals: [
        { id: 'a', kind: 'claude', label: 'Claude', sessionId: 's1' },
      ],
    });
    const oc = makeTask({
      id: 'oc',
      closedTerminals: [{ id: 'o', kind: 'opencode', label: 'OpenCode' }],
    });
    const reads = (file: string, updatedAt: number | null) => ({
      sessionFile: () => file,
      opencodeSessionTurns: vi.fn(() => [
        [{ who: 'Developer' as const, text: 'hi', at: T1 }],
      ]),
      opencodeUpdatedAt: vi.fn(() => updatedAt),
    });

    it('reads no task whose sessions did not change after its mark', async () => {
      const file = claudeAt(T1);
      const read = reads(file, T1);
      const out = await dreamSessionsOf([cl, oc], 'r1', read, {
        cl: T1,
        oc: T1,
      });
      expect(out).toEqual([]);
      expect(read.opencodeSessionTurns).not.toHaveBeenCalled();
    });

    it('reads a task changed after its mark, and one without a mark', async () => {
      const read = reads(claudeAt(T1 + 5000), T1 + 5000);
      const out = await dreamSessionsOf([cl, oc], 'r1', read, {
        cl: T1,
        oc: T1,
      });
      expect(out.map((t) => t.taskId)).toEqual(['cl', 'oc']);
      expect(out[0].sessions).toHaveLength(1);
      const unmarked = await dreamSessionsOf(
        [cl, oc],
        'r1',
        reads(claudeAt(T1), T1),
        {},
      );
      expect(unmarked.map((t) => t.taskId)).toEqual(['cl', 'oc']);
    });

    it('reads a task when its file cannot be stat’ed or OpenCode’s time is unknown', async () => {
      const read = {
        ...reads(path.join(tmpdir(), 'no-such-dream-file.jsonl'), null),
        opencodeUpdatedAt: () => {
          throw new Error('locked');
        },
      };
      const out = await dreamSessionsOf([cl, oc], 'r1', read, {
        cl: T1,
        oc: T1,
      });
      expect(out.map((t) => t.taskId)).toEqual(['cl', 'oc']);
    });
  });
});

describe('changedTaskRepos', () => {
  it('names the repos of the tasks added, changed, moved or removed only', () => {
    const seen = new Map();
    const a = makeTask({ id: 'a', repoId: 'r1' });
    const b = makeTask({ id: 'b', repoId: 'r2' });
    expect(changedTaskRepos(seen, [a, b])).toEqual(new Set(['r1', 'r2']));
    expect(changedTaskRepos(seen, [a, b])).toEqual(new Set());
    expect(changedTaskRepos(seen, [{ ...a, name: 'Renamed' }, b])).toEqual(
      new Set(['r1']),
    );
    expect(
      changedTaskRepos(seen, [{ ...a, name: 'Renamed', repoId: 'r3' }, b]),
    ).toEqual(new Set(['r1', 'r3']));
    expect(changedTaskRepos(seen, [b])).toEqual(new Set(['r3']));
  });
});

describe('taskAgentWorking', () => {
  const t = makeTask({
    terminals: [
      { id: 'sh', kind: 'shell', label: 'Shell' },
      { id: 'cl', kind: 'claude', label: 'Claude' },
      { id: 'cp', kind: 'copilot', label: 'Copilot' },
    ],
  });
  const states = (m: Record<string, string>) => (id: string) =>
    (m[id] as 'working' | undefined) ?? null;

  it('is true for an agent tab of a task whose last state is working', () => {
    expect(taskAgentWorking([t], states({ cl: 'working' }))).toBe(true);
    expect(taskAgentWorking([t], states({ cp: 'working' }))).toBe(true);
    expect(taskAgentWorking([t], states({ cl: 'idle' }))).toBe(false);
  });

  it('ignores a shell tab (it has the attention route too) and tabs of no task, such as the brain terminal', () => {
    expect(
      taskAgentWorking([t], states({ sh: 'working', brain: 'working' })),
    ).toBe(false);
  });
});

describe('toProjects', () => {
  const block = (over: Partial<DreamingSettings> = {}): DreamingSettings => ({
    ...defaultDreaming(),
    enabled: true,
    repos: {
      r1: { on: true, folders: ['.apm'], brain: false },
      r2: { on: true, folders: ['.apm'], brain: false },
    },
    ...over,
  });
  const make = (dreaming: DreamingAll) => {
    let all = dreaming;
    const writes = vi.fn();
    return {
      get: () => ({ dreaming: all }) as AppSettings,
      updateDreaming: async (fn: (d: DreamingAll) => DreamingAll) => {
        all = fn(all);
        writes();
      },
      all: () => all,
      writes,
    };
  };
  const modelOf = (p: string) => (p === 'p3' ? 'zai/other' : 'zai/glm-5');
  const noRecord = { adoptLegacySwitchedOff: async () => undefined };
  const repos = [
    { id: 'r1', connectionId: 'p1' },
    { id: 'r2', connectionId: 'p2' },
    { id: 'r3', connectionId: 'p3' },
  ];

  it('splits the old single setup over the projects of its repos and forgets it', async () => {
    const s = make({ projects: {}, legacy: block() });
    await toProjects(s, noRecord, repos, modelOf);
    expect(s.all()).toEqual({
      projects: {
        p1: block({
          repos: { r1: { on: true, folders: ['.apm'], brain: false } },
        }),
        p2: block({
          repos: { r2: { on: true, folders: ['.apm'], brain: false } },
        }),
      },
      legacy: null,
    });
  });

  it('keeps a project that was set up since, over the copy', async () => {
    const own = block({ idleMinutes: 45, repos: {}, enabled: false });
    const s = make({ projects: { p1: own }, legacy: block() });
    await toProjects(s, noRecord, repos, modelOf);
    expect(s.all().projects.p1).toEqual(own);
    expect(s.all().projects.p2.enabled).toBe(true);
  });

  it('keeps the old setup for the next start while no repo is known', async () => {
    const s = make({ projects: {}, legacy: block() });
    await toProjects(s, noRecord, [], modelOf);
    expect(s.all()).toEqual({ projects: {}, legacy: block() });
    expect(s.writes).not.toHaveBeenCalled();
    // The old switch-off record waits with it.
    const adopt = vi.fn(async () => undefined);
    await toProjects(s, { adoptLegacySwitchedOff: adopt }, [], modelOf);
    expect(adopt).not.toHaveBeenCalled();
  });

  it('takes a repo out of the block of a project it no longer belongs to, and switches that block off when nothing is left', async () => {
    const s = make({
      projects: {
        p1: block({
          repos: { r2: { on: true, folders: ['.apm'], brain: false } },
        }),
      },
      legacy: null,
    });
    await toProjects(s, noRecord, repos, modelOf);
    expect(s.all().projects.p1).toMatchObject({ enabled: false, repos: {} });
  });

  it('gives the old switch-off record to its repo’s project, or to every project on its model when it names no repo', async () => {
    const s = make({
      projects: {
        p1: block(),
        p2: block(),
        p3: block(),
      },
      legacy: null,
    });
    const asked: string[][] = [];
    const store = (record: DreamSwitchedOff) => ({
      adoptLegacySwitchedOff: async (
        projectsOf: (r: DreamSwitchedOff) => string[],
      ) => {
        asked.push(projectsOf(record));
      },
    });
    const of = { answered: 'x/y', chosen: 'zai/glm-5' };
    await toProjects(s, store({ ...of, repoId: 'r2' }), repos, modelOf);
    await toProjects(s, store({ ...of, repoId: '' }), repos, modelOf);
    await toProjects(s, store({ ...of, repoId: 'gone' }), repos, modelOf);
    expect(asked).toEqual([['p2'], ['p1', 'p2'], ['p1', 'p2']]);
  });
});

describe('dreamMergeOf', () => {
  const base = (git: { run: unknown; branchExists: unknown }, t: Task) => ({
    tasks: () => [t],
    repos: () => [{ id: 'r1', path: '/nowhere' } as never],
    git: git as never,
    baseBranch: async () => 'main',
    pulse: async () => ({ tasks: {}, error: null, checkedAt: null }),
    dreamsDir: mkdtempSync(path.join(tmpdir(), 'dream-code-')),
  });

  it('runs no git for a task whose pull request is not completed and whose branch is there', async () => {
    const run = vi.fn();
    const git = { run, branchExists: vi.fn(async () => true) };
    expect(await dreamMergeOf(base(git, makeTask({})), 'r1', 't')).toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  it('is null, not an error, when git fails', async () => {
    const git = {
      run: vi.fn(async () => {
        throw new Error('secret path /x');
      }),
      branchExists: vi.fn(async () => false),
    };
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await dreamMergeOf(base(git, makeTask({})), 'r1', 't')).toBeNull();
    expect(JSON.stringify(log.mock.calls)).not.toContain('secret');
    log.mockRestore();
  });
});
