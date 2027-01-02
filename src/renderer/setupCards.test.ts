import { describe, expect, it } from 'vitest';
import type {
  SetupState,
  SetupStepDef,
  SetupSummary,
  TaskView,
} from '../shared/types';
import { setupCards, setupLine } from './setupCards';

type Step = SetupState['steps'][number];
type Kind = SetupStepDef['kind'];

const summary: SetupSummary = {
  branch: 'feature/12-show',
  base: 'origin/main',
  copy: ['.env', 'config/local.json'],
  commands: ['npm ci'],
  apm: null,
  tabs: ['Claude Code', 'Shell'],
  run: [],
  workItem: { move: 'Active', assign: true },
  editor: null,
  brain: 'Contoso Shop',
};
const task = (
  over: Partial<TaskView> = {},
  s: SetupSummary | null = summary,
): TaskView =>
  ({
    id: 't1',
    repoId: 'r1',
    workItem: { id: '12', type: 'Bug', title: 'Show', url: null },
    status: 'setting-up',
    setup: { summary: s },
    reopen: null,
    extraWorkspaces: [],
    ...over,
  }) as unknown as TaskView;

const DETAIL: Partial<Record<Kind, string>> = {
  fetch: 'origin/main',
  worktree: 'feature/12-show',
  'work-item': 'Move to Active',
  'task-file': '.shellie/task.md',
  brain: 'Contoso Shop',
  apm: 'apm install --target claude',
  terminals: 'Claude Code, Setup (npm ci)',
};
const step = (
  kind: Kind,
  status: Step['status'] = 'todo',
  over: Partial<SetupStepDef> = {},
  detail?: string,
): Step => ({
  def: { kind, label: kind, detail: DETAIL[kind] ?? '', ...over },
  status,
  ...(detail ? { detail } : {}),
});
/** The steps of a usual setup, in the order they run; the first `done` of them done and the next one running. */
const ORDER: Kind[] = [
  'fetch',
  'worktree',
  'work-item',
  'copy',
  'task-file',
  'brain',
  'apm',
  'terminals',
];
const at = (done: number, next: Step['status'] = 'running') =>
  ORDER.map((k, i) => step(k, i < done ? 'done' : i === done ? next : 'todo'));
const states = (steps: Step[], t = task()) =>
  setupCards(t, steps).map((c) => c.state);
const card = (id: string, steps: Step[], t = task()) => {
  const c = setupCards(t, steps).find((x) => x.id === id);
  if (!c) throw new Error(`No card ${id}`);
  return c;
};
const fact = (id: string, label: string, steps: Step[], t = task()) =>
  card(id, steps, t).facts.find((f) => f.label === label)?.text;

describe('the states of the cards', () => {
  it('follows the steps from the first to the last', () => {
    expect(states(at(0, 'todo'))).toEqual(['next', 'waits', 'waits', 'waits']);
    expect(states(at(0))).toEqual(['busy', 'next', 'waits', 'waits']);
    // The local files are copied after the work item moved.
    expect(states(at(2))).toEqual(['started', 'busy', 'next', 'waits']);
    expect(states(at(3))).toEqual(['busy', 'ready', 'next', 'waits']);
    expect(states(at(5))).toEqual(['ready', 'ready', 'busy', 'next']);
    expect(states(at(8))).toEqual(['ready', 'ready', 'ready', 'ready']);
  });

  it('after a failure nothing is next', () => {
    expect(states(at(1, 'failed'))).toEqual([
      'failed',
      'waits',
      'waits',
      'waits',
    ]);
  });

  it('a warning asks for a look once the card has ended, its text shows at once', () => {
    const warned = at(6);
    warned[6] = step('apm', 'warn', {}, 'apm is not installed');
    expect(card('agents', warned)).toMatchObject({
      state: 'started',
      warnings: ['apm is not installed'],
    });
    warned[7] = step('terminals', 'done');
    expect(card('agents', warned).state).toBe('look');
  });

  it('commands that wait for a yes say so with their own sentence', () => {
    const steps = [
      ...at(8),
      step('commands-wait', 'warn', {
        label: 'The commands of webshop wait for you.',
        detail: 'Review them in the Project view',
      }),
    ];
    expect(card('code', steps).warnings).toEqual([
      'The commands of webshop wait for you. Review them in the Project view',
    ]);
  });
});

describe('the facts on the cards', () => {
  it('come from the recorded summary', () => {
    const s = at(0);
    expect(fact('code', 'Latest code', s)).toBe('origin/main');
    expect(fact('code', 'Branch', s)).toBe('feature/12-show');
    expect(fact('code', 'Local files', s)).toBe('.env, config/local.json');
    expect(fact('item', 'State', s)).toBe('Moves to Active');
    expect(fact('item', 'Assigned to', s)).toBe('You');
    expect(fact('brain', 'Brain', s)).toBe('Contoso Shop');
    expect(fact('brain', 'The brief', s)).toBe('.shellie/task.md');
    expect(fact('agents', 'Packages', s)).toBe('apm install --target claude');
    expect(fact('agents', 'Opens', s)).toBe('Claude Code, Shell');
    expect(fact('agents', 'Then runs', s)).toBe('npm ci');
  });

  it('come from the steps for a task without a summary', () => {
    const t = task({}, null);
    const s = at(0);
    expect(fact('code', 'Latest code', s, t)).toBe('origin/main');
    expect(fact('code', 'Branch', s, t)).toBe('feature/12-show');
    expect(fact('item', 'Change', s, t)).toBe('Move to Active');
    expect(fact('brain', 'Brain', s, t)).toBe('Contoso Shop');
    expect(fact('agents', 'Opens', s, t)).toBe('Claude Code, Setup (npm ci)');
  });

  it('what the work item step did replaces what it would do', () => {
    const s = at(3);
    s[2] = step('work-item', 'done', {}, 'Moved to Doing, assigned to you');
    expect(card('item', s).facts).toEqual([
      { label: 'Change', text: 'Moved to Doing, assigned to you' },
    ]);
  });

  it('a work item that setup does not touch claims nothing', () => {
    const s = at(4).filter((x) => x.def.kind !== 'work-item');
    const t = task({}, { ...summary, workItem: { move: null, assign: false } });
    expect(card('item', s, t)).toMatchObject({
      state: null,
      facts: [{ label: 'State', text: 'Stays as it is' }],
    });
  });

  it('no work item: no card for it; no brain: the card says so', () => {
    const t = task(
      { workItem: null },
      { ...summary, workItem: null, brain: null },
    );
    const s = at(0).filter(
      (x) => x.def.kind !== 'work-item' && x.def.kind !== 'brain',
    );
    expect(setupCards(t, s).map((c) => c.id)).toEqual([
      'code',
      'brain',
      'agents',
    ]);
    expect(fact('brain', 'Brain', s, t)).toBe('None for this project');
  });

  it('a task without a repository has a folder', () => {
    const t = task({ repoId: null }, null);
    const s = [
      step('worktree', 'running', { detail: '/src/tasks/12' }),
      step('task-file'),
    ];
    expect(card('code', s, t).facts).toEqual([
      { label: 'Folder', text: 'A folder without a repository' },
    ]);
  });

  it('the steps of another repository are on the Code card, whatever they do', () => {
    const s = [
      ...at(8),
      step('worktree', 'done', {
        label: 'Restore api worktree',
        detail: 'feature/12-show',
        workspaceId: 'w2',
      }),
      step('terminals', 'running', { label: 'Open setup', workspaceId: 'w2' }),
    ];
    expect(card('code', s).state).toBe('busy');
    expect(card('agents', s).state).toBe('ready');
    expect(fact('code', 'Restore api worktree', s)).toBe('feature/12-show');
  });

  it('reopening shows only the cards that have steps', () => {
    const t = task({ reopen: { from: null } });
    const s = [step('worktree', 'running'), step('terminals')];
    expect(setupCards(t, s).map((c) => c.id)).toEqual(['code', 'agents']);
  });

  it('reopening says what it does, not what was done at the start', () => {
    const t = task({ reopen: { from: null } });
    expect(setupCards(t, [])).toEqual([]);
    const s = [
      step('worktree', 'running', {
        label: 'Restore api worktree',
        workspaceId: 'w2',
      }),
      step('terminals', 'todo', { detail: 'Claude Code' }),
    ];
    expect(card('code', s, t).facts).toEqual([
      {
        label: 'Restore api worktree',
        text: 'feature/12-show',
        mono: true,
      },
    ]);
    expect(card('agents', s, t).facts).toEqual([
      { label: 'Opens', text: 'Claude Code' },
    ]);
  });

  it('a task on a branch that exists fetches nothing and does not say so', () => {
    const s = at(0).filter((x) => x.def.kind !== 'fetch');
    expect(fact('code', 'Latest code', s)).toBeUndefined();
  });

  it('a task without a repository or a brain says there is no brain', () => {
    const t = task({ repoId: null }, null);
    const s = [step('worktree', 'running'), step('task-file')];
    expect(fact('brain', 'Brain', s, t)).toBe('None for this project');
  });

  it('without steps (after a restart) the facts stand without a state', () => {
    expect(states([])).toEqual([null, null, null, null]);
    expect(fact('code', 'Branch', [])).toBe('feature/12-show');
    expect(setupCards(task({}, null), []).map((c) => c.id)).toEqual([]);
  });
});

describe('the line on top', () => {
  const line = (steps: Step[], failed = false, t = task()) =>
    setupLine(t, steps, failed);

  it('says what goes on', () => {
    expect(line([]).text).toBe('Getting your task ready');
    expect(line(at(0)).text).toBe('Getting the code');
    expect(line(at(2)).text).toBe('Updating the work item');
    expect(line(at(5)).text).toBe('The brain is briefing your agents');
    expect(line(at(7)).text).toBe('Starting your agents');
    const noBrain = at(4).filter((s) => s.def.kind !== 'brain');
    expect(line(noBrain).text).toBe('Writing the brief');
    expect(line(at(0), false, task({ reopen: { from: null } })).text).toBe(
      'Opening your task again',
    );
  });

  it('says which step failed, with its own error', () => {
    const failed = (kind: Kind, over: Partial<SetupStepDef> = {}) =>
      line([step(kind, 'failed', over, 'the error')], true);
    expect(failed('fetch')).toEqual({
      text: 'The latest code could not be fetched',
      reason: 'the error',
    });
    expect(failed('worktree').text).toBe(
      'The branch and its folder could not be made',
    );
    expect(failed('copy').text).toBe('The local files could not be copied');
    expect(failed('task-file').text).toBe('The brief could not be written');
    expect(failed('terminals').text).toBe('The terminals could not be opened');
    expect(failed('command', { label: 'npm ci' }).text).toBe('npm ci failed');
    expect(
      failed('fetch', { label: 'Fetch api', workspaceId: 'w2' }).text,
    ).toBe('Fetch api failed');
  });

  it('a failure without steps says only that', () => {
    expect(line([], true)).toEqual({ text: 'Setup failed', reason: null });
    expect(line([], true, task({ reopen: { from: null } })).text).toBe(
      'Reopening failed',
    );
  });
});
