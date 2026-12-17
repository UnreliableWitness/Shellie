import { describe, expect, it } from 'vitest';
import {
  buildSetupSummary,
  inProgressState,
  setupAgents,
} from './setupSummary';
import type { TrackerProvider } from './trackers';
import type { StartSettings, WorkItemTypeMeta } from './types';

const bug: WorkItemTypeMeta = {
  name: 'Bug',
  color: null,
  icon: null,
  states: [
    { name: 'New', category: 'todo', color: null },
    { name: 'Active', category: 'doing', color: null },
    { name: 'Investigating', category: 'doing', color: null },
    { name: 'Resolved', category: 'review', color: null },
  ],
};
const start = (stateOverrides: Record<string, string>): StartSettings => ({
  moveToInProgress: true,
  assignToMe: true,
  stateOverrides,
});

describe('inProgressState', () => {
  it('uses an override that is an In Progress state of the type', () => {
    expect(inProgressState('Bug', start({ Bug: 'Investigating' }), [bug])).toBe(
      'Investigating',
    );
  });

  it('ignores an override that is not an In Progress state, like Start does', () => {
    expect(inProgressState('Bug', start({ Bug: 'Resolved' }), [bug])).toBe(
      'Active',
    );
    expect(inProgressState('Bug', start({ Bug: 'Gone' }), [bug])).toBe(
      'Active',
    );
  });

  it('matches the type name exactly, like Start does', () => {
    expect(inProgressState('bug', start({}), [bug])).toBe('In Progress');
  });

  it('takes the override as it is when the types are unknown', () => {
    expect(inProgressState('Bug', start({ Bug: 'Doing' }), null)).toBe('Doing');
    expect(inProgressState('Bug', start({}), null)).toBe('In Progress');
  });
});

describe('buildSetupSummary', () => {
  const summarize = (
    startSource: 'repo' | 'project' | 'default',
    project: string | null,
  ) =>
    buildSetupSummary({
      repoId: 'r1',
      branch: 'feature/1-x',
      base: 'origin/main',
      config: { copy: [], run: {} },
      copy: false,
      commands: [],
      tabs: [],
      agents: [],
      workItem: { id: '1', title: 'X', type: 'Bug', url: null, project: null },
      start: start({}),
      startSource,
      project,
      types: [bug],
      editor: { default: null, repos: {} },
      brain: null,
    });

  it('the start line says where the settings came from', () => {
    expect(summarize('project', 'DXP').workItem?.source).toBe(
      'from project DXP',
    );
    expect(summarize('repo', 'DXP').workItem?.source).toBe('set on this repo');
    expect(summarize('default', null).workItem?.source).toBe('default');
  });

  it('shows a chosen apm list narrowed to the harnesses the task opens', () => {
    const apmFor = (flags: Parameters<typeof setupAgents>[0]) =>
      buildSetupSummary({
        repoId: 'r1',
        branch: 'feature/1-x',
        base: 'origin/main',
        config: { copy: [], run: {}, apm: ['claude', 'opencode'] },
        copy: false,
        commands: [],
        tabs: [],
        agents: setupAgents(flags),
        workItem: null,
        start: start({}),
        startSource: 'default',
        project: null,
        types: null,
        editor: { default: null, repos: {} },
        brain: null,
      }).apm;
    expect(
      apmFor({ startClaude: false, openOpencode: true, openShell: false }),
    ).toEqual(['opencode']);
    expect(
      apmFor({ startClaude: true, openOpencode: true, openShell: false }),
    ).toEqual(['claude', 'opencode']);
    expect(apmFor({ startClaude: false, openShell: true })).toEqual([
      'claude',
      'opencode',
    ]);
  });
});

describe('buildSetupSummary: what Start will really change', () => {
  const doneBug: WorkItemTypeMeta = {
    ...bug,
    states: [...bug.states, { name: 'Closed', category: 'done', color: null }],
  };
  const board: WorkItemTypeMeta = {
    name: 'Issue',
    color: null,
    icon: null,
    states: [
      { name: 'Todo', category: 'todo', color: null },
      { name: 'In Progress', category: 'doing', color: null },
      { name: 'Done', category: 'done', color: null },
    ],
  };
  const change = (
    state: string,
    assignedTo: string | null,
    over: {
      type?: WorkItemTypeMeta;
      provider?: TrackerProvider;
      start?: StartSettings;
    } = {},
  ) => {
    const type = over.type ?? doneBug;
    return buildSetupSummary({
      repoId: 'r1',
      branch: 'b',
      base: 'origin/main',
      config: { copy: [], run: {} },
      copy: false,
      commands: [],
      tabs: [],
      agents: [],
      workItem: {
        id: '1',
        title: 'X',
        type: type.name,
        url: null,
        project: null,
      },
      current: { state, assignedTo },
      provider: over.provider,
      start: over.start ?? start({}),
      startSource: 'default',
      project: null,
      types: [type],
      editor: { default: null, repos: {} },
      brain: null,
    }).workItem;
  };

  it('moves and assigns a new, unassigned item', () => {
    expect(change('New', null)).toMatchObject({ move: 'Active', assign: true });
  });

  it('does not promise a move for an item already in progress', () => {
    expect(change('Active', null)).toMatchObject({ move: null, assign: true });
  });

  it('does not promise an assignment for an item that has an assignee', () => {
    expect(change('New', 'me@x.com')).toMatchObject({
      move: 'Active',
      assign: false,
    });
  });

  it('promises nothing for an item in progress and assigned', () => {
    expect(change('Active', 'me@x.com')).toMatchObject({
      move: null,
      assign: false,
    });
  });

  it('does not move a Done item, as Start does not', () => {
    expect(change('Closed', null)).toMatchObject({ move: null, assign: true });
  });

  it('names the board option on a GitHub project', () => {
    expect(
      change('Todo', null, { type: board, provider: 'github' }),
    ).toMatchObject({ move: 'In Progress', assign: true });
    expect(
      change('Todo', null, {
        type: board,
        provider: 'github',
        start: start({ Issue: 'Todo' }),
      }),
    ).toMatchObject({ move: 'Todo' });
  });

  it('keeps the settings-only wording when the item is not known', () => {
    const w = buildSetupSummary({
      repoId: 'r1',
      branch: 'b',
      base: 'o',
      config: { copy: [], run: {} },
      copy: false,
      commands: [],
      tabs: [],
      agents: [],
      workItem: { id: '1', title: 'X', type: 'Bug', url: null, project: null },
      start: start({}),
      startSource: 'default',
      project: null,
      types: [bug],
      editor: { default: null, repos: {} },
      brain: null,
    }).workItem;
    expect(w).toMatchObject({ move: 'Active', assign: true });
  });
});
