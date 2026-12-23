import { describe, expect, it } from 'vitest';
import type { TaskSignal } from '../shared/pulse';
import type { TaskView } from '../shared/types';
import type { AttentionSnapshot } from '../shared/attention';
import type { TaskBotWork } from '../shared/buildView';
import { rowEdge, rowTitle, taskMark } from './taskMark';

const task = (over: Partial<TaskView> = {}): TaskView =>
  ({ id: 't', status: 'ready', worktreeMissing: false, ...over }) as TaskView;
const signal = (over: Partial<TaskSignal> = {}): TaskSignal => ({
  state: 'none',
  story: '',
  prWorkspaceId: null,
  ...over,
});
const waits = signal({ state: 'waits', story: 'CI failing: build' });
const merged = signal({ state: 'merged', story: 'PR merged' });

describe('taskMark', () => {
  it('is broken for a missing worktree, before anything a PR says', () => {
    expect(taskMark(task({ worktreeMissing: true }), waits)).toEqual({
      kind: 'broken',
      label: 'Worktree folder missing',
    });
  });
  it('is broken for a failed setup', () => {
    expect(taskMark(task({ status: 'setup-failed' }), merged)).toEqual({
      kind: 'broken',
      label: 'Setup failed',
    });
  });
  it('is busy while setting up or finishing, whatever the signal says', () => {
    expect(taskMark(task({ status: 'setting-up' }), waits)).toEqual({
      kind: 'busy',
      label: 'Setting up',
    });
    expect(taskMark(task({ status: 'finishing' }), merged)).toEqual({
      kind: 'busy',
      label: 'Finishing',
    });
  });
  it('waits with the story as its label', () => {
    expect(taskMark(task(), waits)).toEqual({
      kind: 'waits',
      label: 'CI failing: build',
    });
  });
  it('waits with a plain label when there is no story', () => {
    expect(taskMark(task(), signal({ state: 'waits' }))?.label).toBe(
      'Waiting for you',
    );
  });
  it('is merged for a ready task whose PRs are merged', () => {
    expect(taskMark(task(), merged)).toEqual({
      kind: 'merged',
      label: 'Merged: finish this task',
    });
  });
  it('is nothing for a quiet task, a missing signal or a done task', () => {
    expect(taskMark(task(), signal({ story: 'waiting 2d' }))).toBeNull();
    expect(taskMark(task(), null)).toBeNull();
    expect(taskMark(task({ status: 'done' }), waits)).toBeNull();
  });
});

describe('rowTitle', () => {
  it('leads with the mark, then the repos, then the cost', () => {
    expect(
      rowTitle({
        mark: { kind: 'waits', label: 'CI failing: build' },
        story: 'CI failing: build',
        repos: 'webshop +1 repo',
        cost: 1.5,
      }),
    ).toBe('CI failing: build\nwebshop +1 repo\n€1.50');
  });
  it('leaves the PR story out for a busy or broken task', () => {
    expect(
      rowTitle({
        mark: { kind: 'busy', label: 'Setting up' },
        story: 'CI failing',
        repos: 'webshop',
        cost: 0,
      }),
    ).toBe('Setting up\nwebshop');
  });
  it('tells the story of a task without a mark', () => {
    expect(
      rowTitle({ mark: null, story: 'waiting 2d', repos: '', cost: 0 }),
    ).toBe('waiting 2d');
  });
  it('is empty when there is nothing to say', () => {
    expect(rowTitle({ mark: null, story: '', repos: '', cost: 0 })).toBe('');
  });
});

describe('rowEdge', () => {
  const terminals = [
    { id: 'c1', kind: 'claude', label: 'Claude Code' },
    { id: 'c2', kind: 'opencode', label: 'OpenCode' },
  ];
  const agentTask = (over: Partial<TaskView> = {}) =>
    task({ terminals, ...over } as Partial<TaskView>);
  const agents = (
    attention: AttentionSnapshot = {},
    working: string[] = [],
  ) => ({ attention, working });
  const blocked = {
    reason: 'blocked',
    kind: 'permission',
    message: 'approve Bash: ls',
    since: 1,
  } as const;
  const done = { reason: 'done', since: 1 } as const;

  it('is broken for a missing worktree, even with an agent at work', () => {
    expect(
      rowEdge(agentTask({ worktreeMissing: true }), null, agents({}, ['c1'])),
    ).toEqual({ kind: 'broken', label: 'Worktree folder missing' });
  });
  it('is busy while setting up', () => {
    expect(
      rowEdge(agentTask({ status: 'setting-up' }), null, agents()),
    ).toEqual({ kind: 'busy', label: 'Setting up' });
  });
  it('waits with what a blocked agent asks, before another agent at work', () => {
    expect(rowEdge(agentTask(), null, agents({ c1: blocked }, ['c2']))).toEqual(
      { kind: 'waits', label: 'Needs permission: approve Bash: ls' },
    );
  });
  it('waits with the PR story when no agent asks', () => {
    expect(rowEdge(agentTask(), waits, agents())).toEqual({
      kind: 'waits',
      label: 'CI failing: build',
    });
  });
  it('is done when an agent finished, before another agent at work', () => {
    expect(rowEdge(agentTask(), null, agents({ c1: done }, ['c2']))).toEqual({
      kind: 'done',
      label: 'Claude Code finished',
    });
  });
  it('is busy while an agent works', () => {
    expect(rowEdge(agentTask(), null, agents({}, ['c1']))).toEqual({
      kind: 'busy',
      label: 'Claude Code is working',
    });
  });
  it("ignores terminals that are not the task's own", () => {
    expect(
      rowEdge(agentTask(), null, agents({ x8: done, x7: blocked }, ['x9'])),
    ).toBeNull();
  });
  it('gives a merged task no line of its own, but shows an agent at work', () => {
    expect(rowEdge(agentTask(), merged, agents())).toBeNull();
    expect(rowEdge(agentTask(), merged, agents({}, ['c1']))?.kind).toBe('busy');
  });
  it('gives a finished task no line', () => {
    expect(
      rowEdge(agentTask({ status: 'done' }), null, agents({}, ['c1'])),
    ).toBeNull();
  });

  describe('the bot of a task', () => {
    const bot = (over: Partial<TaskBotWork> = {}): TaskBotWork => ({
      state: 'busy',
      yours: false,
      says: 'Bot is building',
      project: 'c1',
      buildId: 'b1',
      ...over,
    });
    const stuck = bot({ state: 'stuck', yours: true, says: 'Bot is stuck' });
    const ready = bot({
      state: 'waiting',
      yours: true,
      says: 'Bot is done, your turn',
    });
    const edge = (
      b: TaskBotWork,
      signals: TaskSignal | null = null,
      a = agents(),
    ) => rowEdge(agentTask(), signals, { ...a, bot: b });

    it('is on the line of its row: busy, done and stuck', () => {
      expect(edge(bot())).toEqual({ kind: 'busy', label: 'Bot is building' });
      expect(edge(ready)?.kind).toBe('waits');
      expect(edge(stuck)).toEqual({ kind: 'broken', label: 'Bot is stuck' });
      expect(edge(bot({ state: 'waiting', says: 'Bot waits' }))).toBeNull();
    });
    it('comes after what the person’s own tabs and pull requests ask', () => {
      expect(edge(stuck, null, agents({ c1: blocked }))?.label).toMatch(
        /^Needs permission/,
      );
      expect(edge(stuck, null, agents({ c1: done }))?.kind).toBe('done');
      expect(edge(stuck, waits)?.label).toBe('CI failing: build');
      expect(edge(stuck, null, agents({}, ['c1']))?.label).toBe('Bot is stuck');
      expect(edge(bot(), null, agents({}, ['c1']))?.label).toBe(
        'Claude Code is working',
      );
    });
    it('is a mark that waits only when it needs the person', () => {
      expect(taskMark(task(), null, stuck)?.kind).toBe('waits');
      expect(taskMark(task(), null, bot())).toEqual({
        kind: 'bot',
        label: 'Bot is building',
      });
      expect(taskMark(task(), waits, ready)?.label).toBe('CI failing: build');
    });
  });
});
