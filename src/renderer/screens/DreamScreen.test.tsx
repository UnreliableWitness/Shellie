import { useShortcuts } from '../hooks/useShortcuts';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  DreamAdjustment,
  DreamFileDiff,
  DreamProposal,
  DreamResult,
  DreamView,
} from '../../shared/dreams';
import type { TaskView } from '../../shared/types';
import { allCommands } from '../commands/registry';
import { useStore } from '../store';
import { emptyState, result, viewOf } from '../test-helpers/dreamFixtures';
import {
  callsOf,
  installFakeApi,
  type FakeHandlers,
} from '../test-helpers/fakeApi';
import { LEAK_IN_BRANCH } from '../../shared/secrets';
import { DreamScreen } from './DreamScreen';
import { activateProject } from '../test-helpers/project';

// Monaco does not run in jsdom: the full diff is a stand-in that shows what it was given.
vi.mock('../components/review/DiffView', () => ({
  DiffView: (p: { uriKey: string; before: string; after: string }) => (
    <div data-testid="full-diff" data-key={p.uriKey}>
      {`${p.before}|${p.after}`}
    </div>
  ),
}));

const proposal = (
  id: string,
  over: Partial<DreamProposal> = {},
): DreamProposal => ({
  id,
  kind: 'new-rule',
  title: `Title ${id}`,
  why: `Why ${id}`,
  evidence: [],
  files: [],
  commit: 'c'.repeat(40),
  dropped: false,
  target: 'repo',
  ...over,
});

const twoProposals = (over: Partial<DreamResult> = {}): DreamResult =>
  result('2026-11-20-1', 'r1', [], {
    branch: 'dream/2026-11-20-1',
    at: '2026-11-20T03:12:00',
    proposals: [
      proposal('p1', {
        title: 'Migrations are written by hand, never generated',
        why: 'In three tasks the agent generated a migration.',
        evidence: [
          {
            taskId: 't1',
            label: '812 Rounding in invoice totals',
            date: '2026-11-14',
            quote: 'No, we never use the generator here.',
            who: 'you',
          },
          {
            taskId: 'gone',
            label: '820 Archive old statements',
            date: '2026-11-17',
            quote: 'Again a generated migration.',
            who: 'agent',
          },
        ],
      }),
      proposal('p2', {
        kind: 'changed-skill',
        title: 'Skill release-notes: description rewritten',
        why: 'It was never used in 4 tasks that needed it.',
        evidence: [
          {
            taskId: 't1',
            label: '812 Rounding in invoice totals',
            date: '2026-11-19',
            quote: 'Use the release-notes skill.',
            who: 'you',
          },
        ],
      }),
    ],
    ...over,
  });

const line = (
  kind: 'context' | 'add' | 'del' | 'note',
  text: string,
  oldNo: number | null,
  newNo: number | null,
) => ({ kind, text, oldNo, newNo });

const diffs: Record<string, DreamFileDiff[]> = {
  p1: [
    {
      path: '.apm/instructions/database.instructions.md',
      added: 2,
      removed: 1,
      hunks: [
        {
          header: '@@ -1,3 +1,4 @@',
          lines: [
            line('context', '## Schema', 1, 1),
            line('del', '- old line', 2, null),
            line('add', '- new line', null, 2),
            line('context', '- keep', 3, 3),
            line('add', '- more', null, 4),
          ],
        },
      ],
    },
  ],
  own: [
    {
      path: '.apm/instructions/database.instructions.md',
      added: 1,
      removed: 0,
      hunks: [
        {
          header: '@@ -3,1 +3,2 @@',
          lines: [
            line('context', '- keep', 3, 3),
            line('add', 'only this ask', null, 4),
          ],
        },
      ],
    },
  ],
  p2: [
    {
      path: '.apm/skills/release-notes/SKILL.md',
      added: 400,
      removed: 0,
      truncated: true,
      hunks: [
        {
          header: '@@ -0,0 +1,450 @@',
          lines: Array.from({ length: 400 }, (_, i) =>
            line('add', `line ${i}`, null, i + 1),
          ),
        },
      ],
    },
    {
      path: '.apm/skills/release-notes/logo.png',
      added: 0,
      removed: 0,
      hunks: [],
      binary: true,
    },
  ],
};

/** A fake main that holds the view: drop changes it and sends `dream:changed`, as main does. */
function fakeMain(r: DreamResult | null, extra: FakeHandlers = {}) {
  let view: DreamView = withResult(r);
  function withResult(res: DreamResult | null): DreamView {
    const v = viewOf();
    v.repos[0].state = emptyState({ result: res });
    return v;
  }
  const api = installFakeApi({
    'dream:get': () => view,
    'dream:diff': (_repoId, id) => diffs[id] ?? [],
    'dream:file': () => ({
      before: '## Schema\n- old line\n- keep\n',
      after: '## Schema\n- new line\n- keep\n- more\n',
    }),
    'dream:drop': (_repoId, id, dropped) => {
      const res = view.repos[0].state.result!;
      view = withResult({
        ...res,
        proposals: res.proposals.map((p) =>
          p.id === id ? { ...p, dropped } : p,
        ),
      });
      api.emit('dream:changed', {});
    },
    ...extra,
  });
  return {
    ...api,
    set(res: DreamResult | null) {
      view = withResult(res);
      api.emit('dream:changed', {});
    },
  };
}

const openCommand = () =>
  allCommands().find((c) => c.id === 'dream.openAsTask');

const list = () => screen.getByRole('navigation', { name: 'Proposal list' });
const rowButton = (title: string) =>
  within(list()).getByRole('button', { name: new RegExp(title) });
const detail = () =>
  screen.getByRole('region', { name: /^(Title|Migrations|Skill )/ });

beforeEach(() => {
  useStore.setState({ askDrafts: {}, askQueue: {}, askUnseen: {} });
  useStore.setState({
    screen: { kind: 'dream', repoId: 'r1' },
    previous: null,
    notices: [],
    tasks: [
      {
        id: 't1',
        status: 'ready',
        repoId: 'r1',
        name: 'Rounding',
        worktreePath: '/src/portal.worktrees/rounding',
      } as TaskView,
    ],
  });
});

function ShortcutHost() {
  useShortcuts();
  return null;
}

describe('DreamScreen', () => {
  it('has a way back to Dreams in its head, now that no breadcrumb leads there', async () => {
    fakeMain(twoProposals());
    render(<DreamScreen repoId="r1" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Dreams' }),
    );
    expect(useStore.getState().screen).toEqual({ kind: 'dreams' });
  });

  it('shows the head: title and meta, the kept count in its group, without Change with an agent', async () => {
    fakeMain(twoProposals());
    render(<DreamScreen repoId="r1" />);
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'What portal’s sessions taught',
      }),
    ).toBeInTheDocument();
    expect(screen.getByText(/from 6 sessions/)).toBeInTheDocument();
    expect(screen.getByText('zai/glm-5.3')).toBeInTheDocument();
    expect(screen.getByText('790 000 tokens')).toBeInTheDocument();
    expect(screen.getByText('dream/2026-11-20-1')).toBeInTheDocument();
    expect(screen.getByText('Skills and rules · 2 kept')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Change with an agent' }),
    ).toBeNull();
  });

  it('puts the cursor in the ask box on Mod+L, from anywhere on the page', async () => {
    fakeMain(twoProposals());
    render(
      <>
        <ShortcutHost />
        <DreamScreen repoId="r1" />
      </>,
    );
    await screen.findByRole('navigation', { name: 'Proposal list' });
    rowButton('Migrations').focus();
    fireEvent.keyDown(window, { code: 'KeyL', key: 'l', ctrlKey: true });
    expect(
      screen.getByRole('textbox', {
        name: 'Ask for a change to this proposal',
      }),
    ).toHaveFocus();
  });

  it('goes back to Dreams when the repo is not there any more', async () => {
    fakeMain(twoProposals());
    render(<DreamScreen repoId="gone" />);
    await waitFor(() =>
      expect(useStore.getState().screen).toEqual({ kind: 'dreams' }),
    );
  });

  it('opens on the proposal the route names', async () => {
    fakeMain(twoProposals());
    render(<DreamScreen repoId="r1" proposalId="p2" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    expect(rowButton('Skill release-notes')).toHaveAttribute(
      'aria-current',
      'true',
    );
  });

  it('chooses the first proposal that is not dropped on open', async () => {
    const r = twoProposals();
    r.proposals[0].dropped = true;
    fakeMain(r);
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    expect(rowButton('Skill release-notes')).toHaveAttribute(
      'aria-current',
      'true',
    );
    expect(rowButton('Migrations')).not.toHaveAttribute('aria-current');
    expect(detail()).toHaveAccessibleName(
      'Skill release-notes: description rewritten',
    );
  });

  it('shows the chosen proposal with its evidence and files, and another one when chosen', async () => {
    const { calls } = fakeMain(twoProposals());
    render(<DreamScreen repoId="r1" />);
    const first = await screen.findByRole('region', { name: /^Migrations/ });
    expect(within(first).getByText('New rule')).toBeInTheDocument();
    expect(
      within(first).getByText(
        'In three tasks the agent generated a migration.',
      ),
    ).toBeInTheDocument();
    // The screen adds the quotation marks.
    expect(
      within(first).getByText('“No, we never use the generator here.”'),
    ).toBeInTheDocument();
    expect(
      await within(first).findByText(
        '.apm/instructions/database.instructions.md',
      ),
    ).toBeInTheDocument();
    expect(within(first).getByText('+2')).toBeInTheDocument();
    expect(within(first).getByText('−1')).toBeInTheDocument();
    expect(within(first).getByText('- new line')).toBeInTheDocument();
    expect(within(first).getByText('- old line')).toBeInTheDocument();
    // As many added and removed lines shown as the counts beside them say.
    const file = within(first).getByRole('group', {
      name: '.apm/instructions/database.instructions.md',
    });
    expect(file.querySelectorAll('.dream-line.is-add')).toHaveLength(2);
    expect(file.querySelectorAll('.dream-line.is-del')).toHaveLength(1);

    await userEvent.click(rowButton('Skill release-notes'));
    const second = screen.getByRole('region', { name: /^Skill / });
    expect(within(second).getByText('Changed skill')).toBeInTheDocument();
    expect(
      within(second).getByText('“Use the release-notes skill.”'),
    ).toBeInTheDocument();
    expect(
      await within(second).findByText('.apm/skills/release-notes/SKILL.md'),
    ).toBeInTheDocument();
    expect(
      within(second).getByText('Binary file: no lines to show.'),
    ).toBeInTheDocument();
    expect(
      within(second).getByText(
        'Showing the first 400 lines of this change. Open in full diff for the rest.',
      ),
    ).toBeInTheDocument();
    expect(callsOf(calls, 'dream:diff')).toEqual([
      ['r1', 'p1'],
      ['r1', 'p2'],
    ]);
  });

  it('shows the kind and the tasks seen in each row', async () => {
    fakeMain(twoProposals());
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    expect(rowButton('Migrations')).toHaveTextContent(
      'New rule · seen in 2 tasks',
    );
    expect(rowButton('Skill release-notes')).toHaveTextContent(
      'Changed skill · seen in 1 task',
    );
  });

  it('says who said each quote, and shows quotes nobody was found to say last', async () => {
    const r = twoProposals();
    r.proposals[0].evidence = [
      {
        taskId: 'gone',
        label: '820 Archive old statements',
        date: '2026-11-17',
        quote: 'Words not in the sessions.',
        who: 'unknown',
      },
      {
        taskId: 't1',
        label: '812 Rounding in invoice totals',
        date: '2026-11-14',
        quote: 'No, we never use the generator here.',
        who: 'you',
      },
      {
        taskId: 'gone',
        label: '820 Archive old statements',
        date: '2026-11-17',
        quote: 'I generated the migration.',
        who: 'agent',
      },
    ];
    fakeMain(r);
    const { container } = render(<DreamScreen repoId="r1" />);
    await screen.findByRole('region', { name: 'Where it comes from' });
    const captions = [...container.querySelectorAll('.dream-quote')].map(
      (f) => [
        f.querySelector('blockquote')!.textContent,
        f.querySelector('figcaption')!.textContent,
      ],
    );
    expect(captions).toEqual([
      [
        '“No, we never use the generator here.”',
        'You, in812 Rounding in invoice totals14 Nov',
      ],
      [
        '“I generated the migration.”',
        'The agent, in820 Archive old statements17 Nov',
      ],
      ['“Words not in the sessions.”', 'From820 Archive old statements17 Nov'],
    ]);
  });

  it('shows the way of working a rule was made from', async () => {
    const r = twoProposals();
    r.proposals[0].way = {
      page: 'wiki/way-migrations.md',
      title: 'The database changes',
    };
    r.proposals[0].evidence = [];
    fakeMain(r);
    render(<DreamScreen repoId="r1" />);
    const part = await screen.findByRole('region', {
      name: 'The way of working it is made from',
    });
    expect(part).toHaveTextContent('The database changes');
    expect(part).toHaveTextContent('wiki/way-migrations.md');
    expect(
      screen.queryByRole('region', { name: 'Where it comes from' }),
    ).toBeNull();
  });

  it('links evidence to a task in the store and leaves a missing one plain', async () => {
    fakeMain(twoProposals());
    render(<DreamScreen repoId="r1" />);
    const ev = await screen.findByRole('region', {
      name: 'Where it comes from',
    });
    expect(
      within(ev).queryByRole('button', { name: '820 Archive old statements' }),
    ).toBeNull();
    expect(
      within(ev).getByText('820 Archive old statements'),
    ).toBeInTheDocument();
    expect(within(ev).getByText('17 Nov')).toBeInTheDocument();
    await userEvent.click(
      within(ev).getByRole('button', {
        name: '812 Rounding in invoice totals',
      }),
    );
    expect(useStore.getState().selectedTaskId).toBe('t1');
    expect(useStore.getState().screen).toEqual({ kind: 'task' });
  });

  it('Drop calls dream:drop and the head and row follow the view; Undo takes it back', async () => {
    const { calls } = fakeMain(twoProposals());
    render(<DreamScreen repoId="r1" />);
    const drop = await screen.findByRole('button', {
      name: 'Drop this proposal',
    });
    await userEvent.click(drop);
    expect(callsOf(calls, 'dream:drop')).toEqual([['r1', 'p1', true]]);
    expect(
      await screen.findByText('Skills and rules · 1 kept'),
    ).toBeInTheDocument();
    expect(rowButton('Migrations')).toHaveTextContent('Dropped');
    const undo = within(list()).getByRole('button', { name: /^Undo/ });
    await userEvent.click(undo);
    expect(callsOf(calls, 'dream:drop')).toEqual([
      ['r1', 'p1', true],
      ['r1', 'p1', false],
    ]);
    expect(
      await screen.findByText('Skills and rules · 2 kept'),
    ).toBeInTheDocument();
  });

  it('keeps Drop disabled until the new view has arrived', async () => {
    let release = () => {};
    const m = fakeMain(twoProposals(), {
      'dream:drop': () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    });
    render(<DreamScreen repoId="r1" />);
    const drop = await screen.findByRole('button', {
      name: 'Drop this proposal',
    });
    await userEvent.click(drop);
    expect(drop).toBeDisabled();
    await act(async () => {
      release();
      await new Promise((r) => setTimeout(r, 200));
    });
    expect(drop).toBeDisabled();
    const r = twoProposals();
    r.proposals[0].dropped = true;
    m.set(r);
    const detail = screen.getByRole('region', { name: /^Migrations/ });
    await waitFor(() =>
      expect(
        within(detail).getByRole('button', { name: 'Undo' }),
      ).toBeEnabled(),
    );
  });

  it('enables Drop again when the call fails, and says why', async () => {
    fakeMain(twoProposals(), {
      'dream:drop': () => {
        throw new Error('The dream could not be saved');
      },
    });
    render(<DreamScreen repoId="r1" />);
    const drop = await screen.findByRole('button', {
      name: 'Drop this proposal',
    });
    await userEvent.click(drop);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The dream could not be saved',
    );
    expect(drop).toBeEnabled();
  });

  it('does not offer Open this dream as a task when every proposal is dropped', async () => {
    const r = twoProposals();
    for (const p of r.proposals) p.dropped = true;
    fakeMain(r);
    render(<DreamScreen repoId="r1" />);
    expect(
      await screen.findByText('Skills and rules · 0 kept'),
    ).toBeInTheDocument();
    expect(openCommand()).toBeUndefined();
  });

  it('opens as a task from the palette: New task with the repo, the branch, the dream and its name', async () => {
    const { calls } = fakeMain(twoProposals());
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    expect(openCommand()).toMatchObject({
      title: 'Open this dream as a task',
      group: 'tasks',
    });
    act(() => openCommand()!.run());
    await waitFor(() =>
      expect(useStore.getState().screen).toEqual({
        kind: 'new-task',
        repoId: 'r1',
        dream: {
          id: '2026-11-20-1',
          branch: 'dream/2026-11-20-1',
          name: 'Dream 20 Nov',
        },
      }),
    );
    expect(callsOf(calls, 'dream:openAsTask')).toEqual([['r1']]);
  });

  it('names the task Dream <date> 2 when the repo has a task of that name', async () => {
    useStore.setState({
      tasks: [
        {
          id: 't9',
          status: 'ready',
          repoId: 'r1',
          name: 'Dream 20 Nov',
          worktreePath: '/src/portal.worktrees/dream-20-nov',
        } as TaskView,
      ],
    });
    fakeMain(twoProposals());
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    act(() => openCommand()!.run());
    await waitFor(() =>
      expect(useStore.getState().screen).toMatchObject({
        kind: 'new-task',
        dream: { name: 'Dream 20 Nov 2' },
      }),
    );
  });

  it('shows a refused Open as a task in its phrase and stays', async () => {
    fakeMain(twoProposals(), {
      'dream:openAsTask': () => {
        throw new Error('The dream could not be opened as a task');
      },
    });
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    act(() => openCommand()!.run());
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The dream could not be opened as a task',
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'dream',
      repoId: 'r1',
    });
  });

  it('asks before Discard, then discards and returns to Dreams', async () => {
    const { calls } = fakeMain(twoProposals());
    render(<DreamScreen repoId="r1" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Discard dream' }),
    );
    expect(callsOf(calls, 'dream:discard')).toEqual([]);
    const ask = screen.getByRole('alertdialog');
    expect(ask).toHaveTextContent(
      'Discard this dream? Its branch and proposals are removed. The ideas are remembered so they are not proposed again without new evidence.',
    );
    await userEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(callsOf(calls, 'dream:discard')).toEqual([]);
    await userEvent.click(
      screen.getByRole('button', { name: 'Discard dream' }),
    );
    await userEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', {
        name: 'Discard',
      }),
    );
    expect(callsOf(calls, 'dream:discard')).toEqual([['r1']]);
    await waitFor(() =>
      expect(useStore.getState().screen).toEqual({ kind: 'dreams' }),
    );
  });

  it('names the reverted paths only when there are some', async () => {
    const m = fakeMain(twoProposals());
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    expect(
      screen.queryByText(/Changes outside the allowed folders/),
    ).toBeNull();
    m.set(twoProposals({ reverted: ['src/app.ts', 'package.json'] }));
    expect(
      await screen.findByText(
        'Changes outside the allowed folders were removed: src/app.ts, package.json',
      ),
    ).toBeInTheDocument();
  });

  it('names the links it put back, what it put back in the brain, and allowed folders that are links', async () => {
    fakeMain(
      twoProposals({
        links: [
          { path: 'CLAUDE.md' },
          { path: 'new.md', made: true },
          { path: 'wiki/a.md', brain: true },
        ],
        brainReverted: ['index.md'],
        linkedFolders: [
          { folder: '.claude/skills', to: '.agents/skills' },
          { folder: 'away', to: null },
          { folder: 'rules', to: '.apm/rules', allowed: true },
        ],
      }),
    );
    render(<DreamScreen repoId="r1" />);
    for (const words of [
      'Links it changed were put back: CLAUDE.md, wiki/a.md in the brain. A dream changes the file a link leads to, never the link.',
      'Links it made were removed: new.md. A dream may not make one.',
      'rules is a link to .apm/rules, which is allowed already. Remove rules.',
      'Changes in the brain outside its pages were removed: index.md',
      '.claude/skills is a link to .agents/skills. Allow .agents/skills instead.',
      'away is a link to a place that a dream may not change. Choose another folder.',
    ])
      expect(await screen.findByText(words)).toBeInTheDocument();
  });

  it('says how many ideas the check removed', async () => {
    fakeMain(twoProposals({ removedByCheck: 1 }));
    render(<DreamScreen repoId="r1" />);
    expect(
      await screen.findByText(
        "One more idea did not survive the dream's own check. It is remembered in case it comes up again.",
      ),
    ).toBeInTheDocument();
  });

  it('opens a file in the full diff with both texts', async () => {
    const { calls } = fakeMain(twoProposals());
    render(<DreamScreen repoId="r1" />);
    await userEvent.click(
      await screen.findByRole('button', { name: /^Open in full diff/ }),
    );
    expect((await screen.findByTestId('full-diff')).textContent).toBe(
      '## Schema\n- old line\n- keep\n|## Schema\n- new line\n- keep\n- more\n',
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Back to the changes' }),
    );
    expect(screen.queryByTestId('full-diff')).toBeNull();
    expect(callsOf(calls, 'dream:file')).toEqual([
      ['r1', 'p1', '.apm/instructions/database.instructions.md'],
    ]);
  });

  it('says when the full diff has no text to show', async () => {
    fakeMain(twoProposals(), { 'dream:file': () => ({ tooLarge: true }) });
    render(<DreamScreen repoId="r1" />);
    await userEvent.click(
      await screen.findByRole('button', { name: /^Open in full diff/ }),
    );
    expect(
      await screen.findByText('Too large to show here.'),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('full-diff')).toBeNull();
  });

  it('fetches a proposal’s changes once, also after Drop and choosing it again', async () => {
    const { calls } = fakeMain(twoProposals());
    render(<DreamScreen repoId="r1" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Drop this proposal' }),
    );
    expect(
      await screen.findByText('Skills and rules · 1 kept'),
    ).toBeInTheDocument();
    await userEvent.click(rowButton('Skill release-notes'));
    await userEvent.click(rowButton('Migrations'));
    await screen.findByText('- old line');
    expect(callsOf(calls, 'dream:diff')).toEqual([
      ['r1', 'p1'],
      ['r1', 'p2'],
    ]);
  });

  it('moves between proposals with Up and Down', async () => {
    fakeMain(twoProposals());
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    rowButton('Migrations').focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(rowButton('Skill release-notes')).toHaveAttribute(
      'aria-current',
      'true',
    );
    expect(rowButton('Skill release-notes')).toHaveFocus();
    await userEvent.keyboard('{ArrowUp}');
    expect(rowButton('Migrations')).toHaveAttribute('aria-current', 'true');
  });

  it('leaves Up and Down alone on an Undo button', async () => {
    const r = twoProposals();
    r.proposals[0].dropped = true;
    fakeMain(r);
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    within(list()).getByRole('button', { name: /^Undo/ }).focus();
    await userEvent.keyboard('{ArrowUp}');
    expect(rowButton('Skill release-notes')).toHaveAttribute(
      'aria-current',
      'true',
    );
  });

  it('shows text from the dream as plain text', async () => {
    fakeMain(
      twoProposals({
        proposals: [proposal('p1', { title: '<b>bold</b> **x**' })],
      }),
    );
    render(<DreamScreen repoId="r1" />);
    expect(
      await screen.findByRole('heading', {
        level: 2,
        name: '<b>bold</b> **x**',
      }),
    ).toBeInTheDocument();
  });

  it('goes back to Dreams when the repo has no open result', async () => {
    const m = fakeMain(twoProposals());
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    m.set(null);
    await waitFor(() =>
      expect(useStore.getState().screen).toEqual({ kind: 'dreams' }),
    );
  });

  it('shows the loading state, and a failed load with Try again', async () => {
    let fail = true;
    installFakeApi({
      'dream:get': () => {
        if (fail) throw new Error('no');
        const v = viewOf();
        v.repos[0].state = emptyState({ result: twoProposals() });
        return v;
      },
    });
    render(<DreamScreen repoId="r1" />);
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    expect(
      await screen.findByText('The dream could not be loaded'),
    ).toBeInTheDocument();
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(
      await screen.findByRole('navigation', { name: 'Proposal list' }),
    ).toBeInTheDocument();
  });
});

describe('DreamScreen: what to do with a dream', () => {
  const notices = () => useStore.getState().notices.map((n) => n.message);
  const prCalls = (calls: { channel: string; args: unknown[] }[]) =>
    callsOf(calls, 'dream:pr');

  it('says what a dream is and what to do, and creates the pull request', async () => {
    const { calls } = fakeMain(twoProposals());
    render(<DreamScreen repoId="r1" />);
    expect(
      await screen.findByText(
        /Shellie proposes these changes to this repo’s skills and rules, from your past sessions\. Drop what you don’t want, ask for a change where one is nearly right, then create a pull request\./,
      ),
    ).toBeInTheDocument();
    const create = await screen.findByRole('button', {
      name: 'Create pull request',
    });
    await waitFor(() => expect(create).toBeEnabled());
    expect(create).toHaveClass('btn-primary');
    await userEvent.click(create);
    await waitFor(() =>
      expect(useStore.getState().screen).toEqual({ kind: 'dreams' }),
    );
    expect(prCalls(calls)).toEqual([['r1', false]]);
    expect(notices()).toContain('Pull request !7 created from the dream');
  });

  it('offers Push branch, with the reason, where Shellie can make no pull request', async () => {
    const { calls } = fakeMain(twoProposals(), {
      'dream:prTarget': () => ({
        available: false,
        reason: 'origin is not an Azure Repos URL',
      }),
      'dream:pr': () => ({ kind: 'pushed', branch: 'dream/2026-11-20-1' }),
    });
    render(<DreamScreen repoId="r1" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Push branch' }),
    );
    expect(
      screen.getByText(
        'Shellie cannot make a pull request here: origin is not an Azure Repos URL. It pushes the branch instead.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Create pull request' }),
    ).toBeNull();
    await waitFor(() =>
      expect(notices()).toContain('Branch dream/2026-11-20-1 pushed'),
    );
    expect(prCalls(calls)).toEqual([['r1', false]]);
  });

  it('asks before pushing a stored secret, and pushes only after Push anyway', async () => {
    let anyway = false;
    const { calls } = fakeMain(twoProposals(), {
      'dream:pr': (_repoId, pushAnyway) => {
        if (!pushAnyway) throw new Error(`${LEAK_IN_BRANCH}; not pushed`);
        anyway = true;
        return { kind: 'pr', id: 7, url: 'https://example.invalid/pr/7' };
      },
    });
    render(<DreamScreen repoId="r1" />);
    const create = await screen.findByRole('button', {
      name: 'Create pull request',
    });
    await waitFor(() => expect(create).toBeEnabled());
    await userEvent.click(create);
    expect(
      await screen.findByText(`${LEAK_IN_BRANCH}. Push anyway?`),
    ).toBeInTheDocument();
    expect(useStore.getState().screen).toEqual({ kind: 'dream', repoId: 'r1' });
    expect(anyway).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Push anyway' }));
    await waitFor(() =>
      expect(useStore.getState().screen).toEqual({ kind: 'dreams' }),
    );
    expect(prCalls(calls)).toEqual([
      ['r1', false],
      ['r1', true],
    ]);
  });

  it('takes the secret prompt away when the kept proposals change: the check is asked again', async () => {
    const { calls } = fakeMain(twoProposals(), {
      'dream:pr': () => {
        throw new Error(`${LEAK_IN_BRANCH}; not pushed`);
      },
    });
    render(<DreamScreen repoId="r1" />);
    const create = await screen.findByRole('button', {
      name: 'Create pull request',
    });
    await waitFor(() => expect(create).toBeEnabled());
    await userEvent.click(create);
    await screen.findByRole('button', { name: 'Push anyway' });
    await userEvent.click(
      screen.getByRole('button', { name: 'Drop this proposal' }),
    );
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Push anyway' })).toBeNull(),
    );
    expect(prCalls(calls)).toEqual([['r1', false]]);
  });

  it('shows a failed pull request in its phrase, stays, and can be pressed again', async () => {
    let fail = true;
    fakeMain(twoProposals(), {
      'dream:pr': () => {
        if (fail) throw new Error('Could not create the pull request');
        return { kind: 'pr', id: 7, url: 'https://example.invalid/pr/7' };
      },
    });
    render(<DreamScreen repoId="r1" />);
    const create = await screen.findByRole('button', {
      name: 'Create pull request',
    });
    await waitFor(() => expect(create).toBeEnabled());
    await userEvent.click(create);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not create the pull request',
    );
    expect(useStore.getState().screen).toEqual({ kind: 'dream', repoId: 'r1' });
    fail = false;
    await userEvent.click(create);
    await waitFor(() =>
      expect(useStore.getState().screen).toEqual({ kind: 'dreams' }),
    );
  });

  it('disables Create pull request when every proposal is dropped', async () => {
    fakeMain(twoProposals({ proposals: [proposal('p1', { dropped: true })] }));
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('button', { name: 'Discard dream' });
    await new Promise((r) => setTimeout(r, 20));
    expect(
      screen.getByRole('button', { name: 'Create pull request' }),
    ).toBeDisabled();
  });
});

describe('DreamScreen: asking for a change', () => {
  const box = () =>
    screen.getByRole('textbox', { name: 'Ask for a change to this proposal' });
  const foot = () => screen.getByRole('group', { name: 'Ask for a change' });
  const said = () =>
    within(foot()).getByRole('status', { name: 'What the ask came to' });
  const working = () => within(foot()).getByText('Working').closest('p')!;
  const adjustment = (
    ask: string,
    note: string,
    over: Partial<DreamAdjustment> = {},
  ): DreamAdjustment => ({
    ask,
    at: '2026-11-26T10:00:00',
    note,
    changed: true,
    reverted: [],
    before: { commit: 'b'.repeat(40), files: [], title: 'Old', why: 'Old' },
    ...over,
  });
  const withP1 = (
    over: Partial<DreamProposal>,
    res: Partial<DreamResult> = {},
  ) => {
    const r = twoProposals(res);
    r.proposals[0] = { ...r.proposals[0], ...over };
    return r;
  };
  /** Selects an element's text as a drag would, and lets the page hear of it before anything else happens. */
  const selectText = async (el: HTMLElement) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    await new Promise((r) => setTimeout(r, 0));
  };
  const running = (proposalId: string, ask = 'make it shorter') => ({
    adjusting: { proposalId, ask, startedAt: 1 },
  });

  it('sends the trimmed ask with Enter, and empties the box', async () => {
    const { calls } = fakeMain(twoProposals());
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    expect(box()).toHaveAttribute(
      'placeholder',
      'Ask for a change to this proposal',
    );
    await userEvent.type(box(), '  make it shorter  {Enter}');
    expect(callsOf(calls, 'dream:adjust')).toEqual([
      ['r1', 'p1', 'make it shorter'],
    ]);
    await waitFor(() => expect(box()).toHaveValue(''));
  });

  it('says how to send and how to ask about a line, until the proposal has an ask', async () => {
    const m = fakeMain(twoProposals());
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    const hint =
      'Enter sends · Shift+Enter starts a new line · select text above to ask about it';
    expect(within(foot()).getByText(hint)).toBeInTheDocument();
    m.set(withP1({ adjustments: [adjustment('shorter', 'Cut it.')] }));
    await waitFor(() => expect(within(foot()).queryByText(hint)).toBeNull());
  });

  it('makes a new line with Shift+Enter, and sends with the Ask button', async () => {
    const { calls } = fakeMain(twoProposals());
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    await userEvent.type(box(), 'one{Shift>}{Enter}{/Shift}two');
    expect(callsOf(calls, 'dream:adjust')).toEqual([]);
    expect(box()).toHaveValue('one\ntwo');
    await userEvent.click(screen.getByRole('button', { name: 'Ask' }));
    expect(callsOf(calls, 'dream:adjust')).toEqual([['r1', 'p1', 'one\ntwo']]);
  });

  it('cannot send an empty ask', async () => {
    const { calls } = fakeMain(twoProposals());
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    expect(screen.getByRole('button', { name: 'Ask' })).toBeDisabled();
    await userEvent.type(box(), '   {Enter}');
    expect(screen.getByRole('button', { name: 'Ask' })).toBeDisabled();
    expect(callsOf(calls, 'dream:adjust')).toEqual([]);
  });

  it('sends the text selected in the pane as the quote; Escape and the chip’s button remove it', async () => {
    const { calls } = fakeMain(twoProposals());
    render(<DreamScreen repoId="r1" />);
    const why = await screen.findByText(
      'In three tasks the agent generated a migration.',
    );
    const select = () => selectText(why);
    const chip = 'About: “In three tasks the agent generated a migration.”';
    await select();
    act(() => box().focus());
    expect(screen.getByText(chip)).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByText(chip)).toBeNull();

    act(() => box().blur());
    await select();
    act(() => box().focus());
    await userEvent.click(
      screen.getByRole('button', {
        name: 'Remove the selected text from the ask',
      }),
    );
    expect(screen.queryByText(chip)).toBeNull();
    expect(box()).toHaveFocus();

    act(() => box().blur());
    await select();
    act(() => box().focus());
    window.getSelection()!.removeAllRanges();
    await userEvent.type(box(), 'say why{Enter}');
    expect(callsOf(calls, 'dream:adjust')).toEqual([
      [
        'r1',
        'p1',
        'say why',
        'In three tasks the agent generated a migration.',
      ],
    ]);
    await waitFor(() => expect(screen.queryByText(chip)).toBeNull());
  });

  it('cuts a long quote, and takes no quote from outside the pane', async () => {
    const long = 'x'.repeat(700);
    fakeMain(withP1({ why: long }));
    render(<DreamScreen repoId="r1" />);
    await selectText(await screen.findByText(long));
    act(() => box().focus());
    expect(screen.getByText(`About: “${'x'.repeat(600)}”`)).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');

    act(() => box().blur());
    await selectText(screen.getByText('dream/2026-11-20-1'));
    act(() => box().focus());
    expect(screen.queryByText(/^About:/)).toBeNull();
    window.getSelection()!.removeAllRanges();
  });

  it('keeps the selection while the focus is on another control of the ask', async () => {
    const { calls } = fakeMain(
      withP1({ adjustments: [adjustment('shorter', 'Cut it.')] }),
    );
    render(<DreamScreen repoId="r1" />);
    const why = await screen.findByText(
      'In three tasks the agent generated a migration.',
    );
    await selectText(why);
    act(() => within(foot()).getByRole('button', { name: 'Undo' }).focus());
    window.getSelection()!.removeAllRanges();
    await new Promise((r) => setTimeout(r, 0));
    act(() => box().focus());
    await userEvent.type(box(), 'say why{Enter}');
    expect(callsOf(calls, 'dream:adjust')).toEqual([
      [
        'r1',
        'p1',
        'say why',
        'In three tasks the agent generated a migration.',
      ],
    ]);
  });

  it('keeps the ask and says why when main refuses it', async () => {
    fakeMain(twoProposals(), {
      'dream:adjust': () => {
        throw new Error('A change is already being made');
      },
    });
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    await userEvent.type(box(), 'make it shorter{Enter}');
    expect(await within(foot()).findByRole('alert')).toHaveTextContent(
      'A change is already being made',
    );
    expect(box()).toHaveValue('make it shorter');
  });

  it('keeps what was typed while another proposal is read', async () => {
    fakeMain(twoProposals());
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    await userEvent.type(box(), 'half an ask');
    await userEvent.click(rowButton('Skill release-notes'));
    expect(box()).toHaveValue('');
    await userEvent.click(rowButton('Migrations'));
    expect(box()).toHaveValue('half an ask');
  });

  it('shows the run under way: Working on, Stop, the other boxes and Create pull request off', async () => {
    const { calls } = fakeMain(twoProposals(running('p1')));
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    expect(within(foot()).getByText('make it shorter')).toBeInTheDocument();
    expect(working()).toHaveTextContent(/^Working · /);
    // The box stays, and takes the next ask: kept until the run is done, nothing sent now.
    expect(
      within(foot()).getByText('Sent when this one is done'),
    ).toBeInTheDocument();
    await userEvent.type(box(), 'and add an example{Enter}');
    expect(box()).toHaveValue('');
    expect(callsOf(calls, 'dream:adjust')).toEqual([]);
    expect(
      within(foot()).getByText('Next: and add an example'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ask next' })).toBeDisabled();
    // Taken back: in the box again.
    await userEvent.click(
      within(foot()).getByRole('button', { name: 'Take the waiting ask back' }),
    );
    expect(box()).toHaveValue('and add an example');
    await userEvent.clear(box());
    expect(
      within(rowButton('Migrations')).getByRole('img', {
        name: 'A change is being made',
      }),
    ).toBeInTheDocument();
    expect(within(rowButton('Skill release-notes')).queryByRole('img')).toBe(
      null,
    );
    const sentence =
      'A change to “Migrations are written by hand, never generated” is being made';
    const create = screen.getByRole('button', { name: 'Create pull request' });
    await new Promise((r) => setTimeout(r, 20));
    expect(create).toBeDisabled();
    expect(create).toHaveAttribute('title', sentence);
    expect(
      screen.getByRole('button', { name: 'Drop this proposal' }),
    ).toBeDisabled();
    expect(openCommand()).toBeUndefined();

    await userEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(callsOf(calls, 'dream:adjustStop')).toEqual([['r1']]);

    await userEvent.click(rowButton('Skill release-notes'));
    expect(box()).toBeDisabled();
    expect(box()).toHaveAccessibleDescription(sentence);
    expect(screen.getByRole('button', { name: 'Ask' })).toBeDisabled();
    expect(within(foot()).getByText(sentence)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
  });

  it('says what the ask came to and puts the focus back in the box when the run ends', async () => {
    const m = fakeMain(twoProposals());
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    await userEvent.type(box(), 'make it shorter{Enter}');
    m.set(twoProposals(running('p1')));
    await waitFor(() => expect(working()).toHaveFocus());
    expect(said()).toHaveTextContent('');

    m.set(
      withP1({
        title: 'Migrations are written by hand',
        commit: 'd'.repeat(40),
        adjustments: [adjustment('make it shorter', 'Cut the second example.')],
      }),
    );
    await waitFor(() =>
      expect(said()).toHaveTextContent('Changed: Cut the second example.'),
    );
    expect(box()).toHaveFocus();
    expect(
      screen.getByRole('heading', {
        level: 2,
        name: 'Migrations are written by hand',
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Create pull request' }),
    ).toBeEnabled();
  });

  it('shows the asks as asked and answered, with Undo on the newest that changed something', async () => {
    const { calls } = fakeMain(
      withP1({
        adjustments: [
          adjustment('make it shorter', 'Cut the second example.', {
            quote: 'the second example',
            reverted: ['src/app.ts', 'package.json'],
          }),
          adjustment('why this folder?', 'It is where the rules live.', {
            changed: false,
            before: undefined,
          }),
        ],
      }),
    );
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    const asks = within(foot())
      .getAllByRole('listitem')
      .map((li) => li.textContent);
    expect(asks).toEqual([
      'You: make it shorterAbout: “the second example”ChangedCut the second example.UndoLeft as they were: src/app.ts, package.json',
      'You: why this folder?AnswerIt is where the rules live.',
    ]);
    expect(screen.queryByRole('button', { name: /^Earlier asks/ })).toBeNull();
    expect(rowButton('Migrations')).toHaveTextContent(
      'New rule · seen in 2 tasks · changed',
    );
    expect(rowButton('Skill release-notes')).not.toHaveTextContent('changed');

    await userEvent.click(within(foot()).getByRole('button', { name: 'Undo' }));
    expect(callsOf(calls, 'dream:adjustUndo')).toEqual([['r1', 'p1']]);
    await waitFor(() => expect(box()).toHaveFocus());
    expect(said()).toHaveTextContent('The change was taken back');
  });

  it('shows a note as Markdown, and what an ask changed: its files, its lines, and its own diff', async () => {
    const at = '2026-11-28T10:00:00.000Z';
    const { calls } = fakeMain(
      withP1({
        adjustments: [
          adjustment('make it shorter', 'Cut the **second** example.', {
            at,
            after: { commit: 'c'.repeat(40), files: [], title: 'T', why: 'W' },
            stat: [
              { path: '.apm/rules/b.md', added: 4, removed: 2 },
              { path: '.apm/rules/c.md', added: 1, removed: 0 },
            ],
          }),
        ],
      }),
      {
        'dream:diff': (_repo: string, _p: string, askAt?: string) =>
          askAt ? diffs.own : diffs.p1,
      },
    );
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    expect(within(foot()).getByText('second').tagName).toBe('STRONG');
    const strip = within(foot()).getByRole('group', {
      name: 'What this ask changed',
    });
    expect(strip).toHaveTextContent('.apm/rules/b.md+4−2');
    expect(strip).toHaveTextContent('.apm/rules/c.md+1−0');

    await userEvent.click(
      within(strip).getByRole('button', { name: 'Show what this changed' }),
    );
    expect(callsOf(calls, 'dream:diff')).toContainEqual(['r1', 'p1', at]);
    const showing = screen.getByRole('group', { name: 'Showing' });
    expect(
      within(showing).getByRole('button', { name: 'This ask' }),
    ).toHaveAttribute('aria-pressed', 'true');
    expect(await screen.findByText('only this ask')).toBeInTheDocument();
    await userEvent.click(
      within(showing).getByRole('button', { name: 'The whole proposal' }),
    );
    expect(screen.queryByText('only this ask')).toBeNull();
  });

  it('asks again for an ask’s own change that could not be read, and offers no full diff of it', async () => {
    const at = '2026-11-28T10:00:00.000Z';
    let fail = true;
    const { calls } = fakeMain(
      withP1({
        adjustments: [
          adjustment('make it shorter', 'Cut it.', {
            at,
            after: { commit: 'c'.repeat(40), files: [], title: 'T', why: 'W' },
          }),
        ],
      }),
      {
        'dream:diff': (_repo: string, _p: string, askAt?: string) => {
          if (!askAt) return diffs.p1;
          if (fail) throw new Error('The changes could not be read');
          return diffs.own;
        },
      },
    );
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    // The whole proposal's files can be opened in full.
    expect(
      await screen.findByRole('button', { name: 'Open in full diff' }),
    ).toBeInTheDocument();
    const show = () =>
      within(foot()).getByRole('button', { name: 'Show what this changed' });
    await userEvent.click(show());
    expect(
      await screen.findByText('The changes could not be read'),
    ).toBeInTheDocument();
    fail = false;
    await userEvent.click(show());
    expect(await screen.findByText('only this ask')).toBeInTheDocument();
    expect(
      callsOf(calls, 'dream:diff').filter((c) => c[2] === at),
    ).toHaveLength(2);
    // One ask's lines are not a file of the proposal: no full diff from here.
    expect(
      screen.queryByRole('button', { name: 'Open in full diff' }),
    ).toBeNull();
  });

  it('keeps an undone change in the list, struck through, with Redo where it can be put back', async () => {
    const { calls } = fakeMain(
      withP1({
        adjustments: [
          adjustment('one', 'First.', {
            after: { commit: 'c'.repeat(40), files: [], title: 'T', why: 'W' },
          }),
          adjustment('two', 'Second.', {
            undone: true,
            after: { commit: 'd'.repeat(40), files: [], title: 'T', why: 'W' },
          }),
          adjustment('three', 'Third.', {
            undone: true,
            after: { commit: 'e'.repeat(40), files: [], title: 'T', why: 'W' },
          }),
        ],
      }),
      { 'dream:adjustRedo': () => undefined },
    );
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    const rows = within(foot()).getAllByRole('listitem');
    // Undo on the newest change that stands; Redo on the oldest that was taken back.
    expect(within(rows[0]).getByRole('button', { name: 'Undo' })).toBeEnabled();
    expect(rows[1]).toHaveClass('is-undone');
    expect(rows[1]).toHaveTextContent('Taken back');
    expect(within(rows[1]).queryByRole('button', { name: 'Undo' })).toBeNull();
    expect(within(rows[2]).queryByRole('button', { name: 'Redo' })).toBeNull();
    await userEvent.click(
      within(rows[1]).getByRole('button', { name: 'Redo' }),
    );
    expect(callsOf(calls, 'dream:adjustRedo')).toEqual([['r1', 'p1']]);
    await waitFor(() =>
      expect(said()).toHaveTextContent('The change was put back'),
    );
    expect(rowButton('Migrations')).toHaveTextContent('changed');
    expect(rowButton('Migrations')).not.toHaveTextContent('changed twice');
  });

  it('offers no Redo for a change that can no longer be put back', async () => {
    fakeMain(
      withP1({
        adjustments: [
          adjustment('one', 'First.', {
            undone: true,
            spent: true,
            after: { commit: 'c'.repeat(40), files: [], title: 'T', why: 'W' },
          }),
          adjustment('two', 'Second.'),
        ],
      }),
    );
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    expect(within(foot()).queryByRole('button', { name: 'Redo' })).toBeNull();
    expect(within(foot()).getByRole('button', { name: 'Undo' })).toBeEnabled();
  });

  it('says what Create pull request waits for, and has Open as a task in its group', async () => {
    const m = fakeMain(twoProposals(running('p1')), {
      'dream:openAsTask': () => ({ branch: 'dream/2026-11-26-1' }),
    });
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    expect(
      screen.getByText(
        'Create pull request waits: a change to “Migrations are written by hand, never generated” is being made.',
      ),
    ).toBeInTheDocument();
    const open = screen.getByRole('button', { name: 'Open as a task' });
    expect(open).toBeDisabled();
    m.set(twoProposals());
    await waitFor(() => expect(open).toBeEnabled());
    expect(screen.queryByText(/Create pull request waits/)).toBeNull();
    await userEvent.click(open);
    await waitFor(() =>
      expect(useStore.getState().screen).toMatchObject({ kind: 'new-task' }),
    );
  });

  it('has no Undo when no ask changed the proposal, and none is pressed while a run is under way', async () => {
    const answer = adjustment('why?', 'Because.', {
      changed: false,
      before: undefined,
    });
    const m = fakeMain(withP1({ adjustments: [answer] }));
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    expect(within(foot()).queryByRole('button', { name: 'Undo' })).toBeNull();
    expect(rowButton('Migrations')).not.toHaveTextContent('changed');
    m.set(
      withP1(
        { adjustments: [adjustment('shorter', 'Done.'), answer] },
        running('p2'),
      ),
    );
    expect(
      await within(foot()).findByRole('button', { name: 'Undo' }),
    ).toBeDisabled();
  });

  it('shows the last three asks, and the rest behind Earlier asks (n)', async () => {
    fakeMain(
      withP1({
        adjustments: [1, 2, 3, 4, 5].map((n) =>
          adjustment(`ask ${n}`, `note ${n}`, {
            at: `2026-11-26T10:0${n}:00`,
          }),
        ),
      }),
    );
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    const shown = () =>
      within(foot())
        .getAllByRole('listitem')
        .map((li) => li.querySelector('p')!.textContent);
    expect(shown()).toEqual(['You: ask 3', 'You: ask 4', 'You: ask 5']);
    // Only the newest change can be taken back.
    expect(
      within(foot()).getAllByRole('button', { name: 'Undo' }),
    ).toHaveLength(1);
    const earlier = screen.getByRole('button', { name: 'Earlier asks (2)' });
    expect(earlier).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(earlier);
    expect(earlier).toHaveAttribute('aria-expanded', 'true');
    expect(shown()).toEqual([
      'You: ask 1',
      'You: ask 2',
      'You: ask 3',
      'You: ask 4',
      'You: ask 5',
    ]);
  });

  it('shows an ask that could not finish; Try again runs it at once, with its quote', async () => {
    const { calls } = fakeMain(
      withP1({
        adjustments: [
          adjustment('make it shorter', '', {
            changed: false,
            before: undefined,
            quote: 'the second example',
            outcome: 'failed',
            reason: 'The agent changed nothing',
          }),
        ],
      }),
    );
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    expect(within(foot()).getByRole('alert')).toHaveTextContent(
      'Could not finish. The agent changed nothing',
    );
    expect(
      screen.queryByRole('button', { name: "Open the dream's settings" }),
    ).toBeNull();
    const again = screen.getByRole('button', { name: 'Try again' });
    await userEvent.dblClick(again);
    expect(callsOf(calls, 'dream:adjust')).toEqual([
      ['r1', 'p1', 'make it shorter', 'the second example'],
    ]);
    expect(box()).toHaveValue('');

    // The failure is the other proposal's: nothing about it here.
    await userEvent.click(rowButton('Skill release-notes'));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('leads to the dream’s settings when the cause is there', async () => {
    fakeMain(
      withP1({
        adjustments: [
          adjustment('make it shorter', '', {
            changed: false,
            before: undefined,
            outcome: 'failed',
            reason: 'Another model answered',
            fix: 'settings',
          }),
        ],
      }),
    );
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    await userEvent.click(
      screen.getByRole('button', { name: "Open the dream's settings" }),
    );
    expect(useStore.getState().screen).toEqual({ kind: 'dream-setup' });
  });

  it('shows a stopped ask as stopped, not as an error; Ask again runs it at once', async () => {
    const { calls } = fakeMain(
      withP1({
        adjustments: [
          adjustment('make it shorter', '', {
            changed: false,
            before: undefined,
            outcome: 'stopped',
            durationMs: 18_000,
          }),
        ],
      }),
    );
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    expect(
      within(foot()).getByText('Stopped after 18 s. Nothing was changed.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Ask again' }));
    expect(callsOf(calls, 'dream:adjust')).toEqual([
      ['r1', 'p1', 'make it shorter'],
    ]);
  });

  it('offers no Ask again while a change is being made', async () => {
    fakeMain(
      withP1(
        {
          adjustments: [
            adjustment('make it shorter', '', {
              changed: false,
              before: undefined,
              outcome: 'stopped',
            }),
          ],
        },
        running('p2'),
      ),
    );
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    expect(
      within(foot()).getByText('Stopped. Nothing was changed.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ask again' })).toBeDisabled();
  });

  it('shows a failure an older Shellie stored on the result', async () => {
    fakeMain(
      twoProposals({
        adjustFailed: {
          proposalId: 'p1',
          ask: 'make it shorter',
          reason: 'The agent changed nothing',
        },
      }),
    );
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    expect(within(foot()).getByRole('alert')).toHaveTextContent(
      'Could not finish. The agent changed nothing',
    );
    await userEvent.click(rowButton('Skill release-notes'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps the newest ask in view when the list is longer than its room', async () => {
    const height = vi
      .spyOn(HTMLElement.prototype, 'scrollHeight', 'get')
      .mockReturnValue(900);
    try {
      const m = fakeMain(withP1({ adjustments: [adjustment('one', 'Done.')] }));
      render(<DreamScreen repoId="r1" />);
      const asks = await screen.findByRole('list', {
        name: 'Asks about this proposal',
      });
      expect(asks.scrollTop).toBe(900);
      asks.scrollTop = 0;
      m.set(
        withP1({
          adjustments: [
            adjustment('one', 'Done.'),
            adjustment('two', '', {
              changed: false,
              before: undefined,
              outcome: 'failed',
              reason: 'OpenCode stopped',
            }),
          ],
        }),
      );
      await waitFor(() => expect(asks.scrollTop).toBe(900));
    } finally {
      height.mockRestore();
    }
  });

  it('shows what the agent is doing while it works, and the steps of a finished ask behind their count', async () => {
    const m = fakeMain(twoProposals(running('p1')));
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    expect(
      within(foot()).queryByRole('list', { name: 'What the agent did' }),
    ).toBeNull();
    act(() =>
      useStore.getState().setAskProgress('dream:r1', {
        steps: [{ kind: 'edit', label: 'Edited rules/b.md' }],
        earlier: 0,
        text: '',
      }),
    );
    expect(
      within(foot()).getByRole('list', { name: 'What the agent did' }),
    ).toHaveTextContent('Edited rules/b.md');
    // Another repo's ask is not this one's.
    act(() =>
      useStore.getState().setAskProgress('dream:r2', {
        steps: [{ kind: 'read', label: 'Read other.md' }],
        earlier: 0,
        text: '',
      }),
    );
    expect(within(foot()).queryByText('Read other.md')).toBeNull();

    m.set(
      withP1({
        adjustments: [
          adjustment('make it shorter', 'Cut it.', {
            steps: [
              { kind: 'read', label: 'Read rules/b.md' },
              { kind: 'edit', label: 'Edited rules/b.md' },
            ],
          }),
        ],
      }),
    );
    expect(await within(foot()).findByText('2 steps')).toBeInTheDocument();
  });

  it('says how long a finished ask took', async () => {
    fakeMain(
      withP1({
        adjustments: [
          adjustment('make it shorter', 'Cut it.', { durationMs: 72_000 }),
        ],
      }),
    );
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    expect(within(foot()).getByText('Took 1 min 12 s')).toBeInTheDocument();
  });

  it('says a run that could not finish when it ends', async () => {
    const m = fakeMain(twoProposals(running('p1')));
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    m.set(
      withP1({
        adjustments: [
          adjustment('make it shorter', '', {
            changed: false,
            before: undefined,
            outcome: 'failed',
            reason: 'OpenCode stopped',
          }),
        ],
      }),
    );
    await waitFor(() =>
      expect(said()).toHaveTextContent('Could not finish: OpenCode stopped'),
    );
  });

  it('switches the box off for a dropped proposal', async () => {
    fakeMain(withP1({ dropped: true }));
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    await userEvent.click(rowButton('Migrations'));
    expect(box()).toBeDisabled();
    expect(box()).toHaveAccessibleDescription(
      'Take the proposal back to change it',
    );
    expect(screen.getByRole('button', { name: 'Ask' })).toBeDisabled();
  });

  it('fetches the changes again when an ask gave the chosen proposal a new commit, and shows the last ones meanwhile', async () => {
    let release = () => {};
    let late = false;
    const m = fakeMain(twoProposals(), {
      'dream:diff': (_repoId, id) =>
        late
          ? new Promise<DreamFileDiff[]>((resolve) => {
              release = () =>
                resolve([{ ...diffs.p1[0], path: '.apm/new.md' }]);
            })
          : (diffs[id] ?? []),
    });
    render(<DreamScreen repoId="r1" />);
    await screen.findByText('- old line');
    late = true;
    m.set(
      withP1({
        commit: 'd'.repeat(40),
        adjustments: [adjustment('rename it', 'Renamed.')],
      }),
    );
    await waitFor(() =>
      expect(callsOf(m.calls, 'dream:diff')).toEqual([
        ['r1', 'p1'],
        ['r1', 'p1'],
      ]),
    );
    expect(
      screen.getByText('.apm/instructions/database.instructions.md'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Loading the changes/)).toBeNull();
    await act(async () => release());
    expect(await screen.findByText('.apm/new.md')).toBeInTheDocument();
    expect(
      screen.queryByText('.apm/instructions/database.instructions.md'),
    ).toBeNull();
  });
});

describe('DreamScreen: the brain beside the rules', () => {
  const notices = () => useStore.getState().notices.map((n) => n.message);
  const brainPart = (
    over: Partial<NonNullable<DreamResult['brain']>> = {},
  ): NonNullable<DreamResult['brain']> => ({
    brainId: 'b',
    brainName: 'Portal',
    worktreePath: '/tmp/brain',
    branch: 'dream/2026-11-20-1',
    baseSha: 'b'.repeat(40),
    note: 'sources/2026-11-20-dream-portal-1.md',
    done: null,
    ...over,
  });
  const page = (id: string, over: Partial<DreamProposal> = {}) =>
    proposal(id, {
      target: 'brain',
      kind: 'fix-page',
      title: `Page ${id}`,
      why: `Why page ${id}`,
      files: [`wiki/${id}.md`],
      ...over,
    });
  const withBrain = (
    pages: DreamProposal[] = [page('b1'), page('b2', { kind: 'new-page' })],
    over: Partial<DreamResult> = {},
  ): DreamResult => {
    const r = twoProposals();
    return {
      ...r,
      proposals: [...r.proposals, ...pages],
      brain: brainPart(),
      ...over,
    };
  };
  const group = (name: RegExp) => screen.getByRole('region', { name });

  it('shows two groups with their own actions', async () => {
    fakeMain(withBrain());
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    const rules = group(/^Skills and rules · 2 kept$/);
    expect(
      within(rules).getByRole('button', { name: 'Create pull request' }),
    ).toBeInTheDocument();
    expect(
      within(rules).getByRole('button', { name: 'Open as a task' }),
    ).toBeInTheDocument();
    const brain = group(/^Brain · Portal · 2 kept$/);
    const add = within(brain).getByRole('button', {
      name: 'Add 2 to the brain',
    });
    expect(add).toBeEnabled();
    expect(
      within(brain).getByRole('button', { name: /Page b1/ }),
    ).toHaveTextContent('Fixes page');
    expect(
      within(brain).getByRole('button', { name: /Page b2/ }),
    ).toHaveTextContent('New page');
    expect(
      within(brain).queryByRole('button', { name: 'Create pull request' }),
    ).toBeNull();
  });

  it('turns Add to the brain off while an ask runs and says what it waits for; at 0 it closes the part', async () => {
    const m = fakeMain(
      withBrain(undefined, {
        adjusting: { proposalId: 'b1', ask: 'shorter', startedAt: 1 },
      }),
    );
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    expect(
      screen.getByRole('button', { name: 'Add 2 to the brain' }),
    ).toBeDisabled();
    expect(
      screen.getByText(
        'Add to the brain waits: a change to “Page b1” is being made.',
      ),
    ).toBeInTheDocument();
    m.set(
      withBrain([
        page('b1', { dropped: true }),
        page('b2', { kind: 'new-page', dropped: true }),
      ]),
    );
    // Nothing left to add: the press only closes the brain's part.
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Close the brain part' }),
      ).toBeEnabled(),
    );
    expect(
      screen.queryByRole('button', { name: /^Add \d+ to the brain$/ }),
    ).toBeNull();
  });

  it('offers Close the brain part once the last brain proposal is dropped, and sends dream:toBrain', async () => {
    const m = fakeMain(
      withBrain([page('b1')], {
        repoDone: { as: 'pr', pr: { id: 9, url: 'u' }, branch: 'dream/x' },
      }),
      { 'dream:toBrain': () => ({ added: 0, skipped: 0 }) },
    );
    render(<DreamScreen repoId="r1" proposalId="b1" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Drop this proposal' }),
    );
    const close = await screen.findByRole('button', {
      name: 'Close the brain part',
    });
    expect(close).toBeEnabled();
    await userEvent.click(close);
    expect(callsOf(m.calls, 'dream:toBrain')).toEqual([['r1']]);
  });

  it('hides a group with no proposals', async () => {
    const r = withBrain();
    r.proposals = r.proposals.filter((p) => p.target === 'brain');
    fakeMain(r);
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    expect(
      screen.queryByRole('region', { name: /^Skills and rules/ }),
    ).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Create pull request' }),
    ).toBeNull();
    expect(group(/^Brain · Portal/)).toBeInTheDocument();
  });

  it('shows no brain group for a dream of rules only', async () => {
    fakeMain(twoProposals());
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    expect(screen.queryByRole('region', { name: /^Brain/ })).toBeNull();
  });

  it('Add to the brain sends dream:toBrain and shows the outcome', async () => {
    const m = fakeMain(withBrain(), {
      'dream:toBrain': () => {
        m.set(
          withBrain([
            page('b1', { skipped: false }),
            page('b2', { kind: 'new-page', skipped: true }),
          ]),
        );
        return { added: 1, skipped: 1 };
      },
    });
    render(<DreamScreen repoId="r1" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Add 2 to the brain' }),
    );
    expect(callsOf(m.calls, 'dream:toBrain')).toEqual([['r1']]);
    await waitFor(() =>
      expect(notices()).toContain(
        '1 added to the Portal brain · 1 skipped: the page changed since',
      ),
    );
    expect(useStore.getState().screen).toEqual({ kind: 'dream', repoId: 'r1' });
    expect(
      await screen.findByRole('button', { name: 'Add 1 to the brain' }),
    ).toBeEnabled();
  });

  it('shows a refused Add to the brain in its phrase', async () => {
    fakeMain(withBrain(), {
      'dream:toBrain': () => {
        throw new Error('The brain is busy; try again in a moment');
      },
    });
    render(<DreamScreen repoId="r1" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Add 2 to the brain' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The brain is busy; try again in a moment',
    );
  });

  it('shows a commit as evidence', async () => {
    fakeMain(
      withBrain([
        page('b1', {
          evidence: [
            {
              taskId: 't1',
              label: '812 Rounding in invoice totals',
              date: '2026-11-14',
              quote: '',
              who: 'commit',
              commit: {
                sha: 'abcdef1'.padEnd(40, '0'),
                subject: 'Round per line',
              },
            },
          ],
        }),
      ]),
    );
    const { container } = render(<DreamScreen repoId="r1" proposalId="b1" />);
    await screen.findByRole('region', { name: 'Where it comes from' });
    expect(
      screen.getByText('Commit abcdef1 · Round per line'),
    ).toBeInTheDocument();
    const caption = container.querySelector('.dream-quote figcaption')!;
    expect(caption.textContent).toBe(
      'Merged, in812 Rounding in invoice totals14 Nov',
    );
    expect(container.querySelector('.dream-quote blockquote')).toBeNull();
  });

  it('shows a quote of yours with its commit beside it', async () => {
    fakeMain(
      withBrain([
        page('b1', {
          evidence: [
            {
              taskId: 't1',
              label: '812 Rounding in invoice totals',
              date: '2026-11-14',
              quote: 'round each line',
              who: 'you',
              commit: {
                sha: 'abcdef1'.padEnd(40, '0'),
                subject: 'Round per line',
              },
            },
          ],
        }),
      ]),
    );
    const { container } = render(<DreamScreen repoId="r1" proposalId="b1" />);
    await screen.findByRole('region', { name: 'Where it comes from' });
    expect(
      container.querySelector('.dream-quote blockquote')?.textContent,
    ).toBe('“round each line”');
    expect(
      screen.getByText('Commit abcdef1 · Round per line'),
    ).toBeInTheDocument();
  });

  it('shows a conflict’s claims instead of a diff', async () => {
    const { calls } = fakeMain(
      withBrain([
        page('c1', {
          kind: 'conflict',
          title: 'Rounding per line or per total?',
          files: [],
          commit: '',
          conflict: {
            page: 'wiki/component-billing.md',
            question: 'Are invoices rounded per line or on the total?',
            claims: {
              a: {
                page: 'wiki/component-billing.md',
                quote: 'Totals are rounded once.',
                source: 'sources/sow.md',
                date: '2026-10-01',
              },
              b: {
                page: 'wiki/decision-rounding.md',
                quote: 'Each line is rounded.',
                source: null,
                date: null,
              },
            },
            suggestion: null,
          },
        }),
      ]),
    );
    render(<DreamScreen repoId="r1" proposalId="c1" />);
    const pane = await screen.findByRole('region', {
      name: 'Rounding per line or per total?',
    });
    expect(
      within(pane).getByText('Are invoices rounded per line or on the total?'),
    ).toBeInTheDocument();
    expect(
      within(pane).getByText('“Totals are rounded once.”'),
    ).toBeInTheDocument();
    expect(
      within(pane).getByText('“Each line is rounded.”'),
    ).toBeInTheDocument();
    expect(
      within(pane).getAllByText('wiki/component-billing.md').length,
    ).toBeGreaterThan(0);
    expect(
      within(pane).getByText('wiki/decision-rounding.md'),
    ).toBeInTheDocument();
    expect(
      within(pane).getByText('Goes to Settle in the brain when added'),
    ).toBeInTheDocument();
    expect(within(pane).queryByText('What it changes')).toBeNull();
    expect(
      within(pane).queryByRole('textbox', {
        name: 'Ask for a change to this proposal',
      }),
    ).toBeNull();
    expect(callsOf(calls, 'dream:diff')).toEqual([]);
  });

  it('shows a skipped proposal’s line', async () => {
    fakeMain(withBrain([page('b1', { skipped: true })]));
    render(<DreamScreen repoId="r1" proposalId="b1" />);
    const pane = await screen.findByRole('region', { name: 'Page b1' });
    expect(
      within(pane).getByText(
        'The page changed since; ask for a change or drop it',
      ),
    ).toBeInTheDocument();
  });

  it('a done repo group keeps the brain group open', async () => {
    const m = fakeMain(withBrain(), {
      'dream:pr': () => {
        m.set(
          withBrain(undefined, {
            repoDone: {
              as: 'pr',
              pr: { id: 9, url: 'https://example.invalid/pr/9' },
              branch: 'dream/2026-11-20-1',
            },
          }),
        );
        return { kind: 'pr', id: 9, url: 'https://example.invalid/pr/9' };
      },
    });
    render(<DreamScreen repoId="r1" />);
    const create = await screen.findByRole('button', {
      name: 'Create pull request',
    });
    await waitFor(() => expect(create).toBeEnabled());
    await userEvent.click(create);
    const rules = group(/^Skills and rules/);
    expect(
      await within(rules).findByText('Pull request !9 created'),
    ).toBeInTheDocument();
    expect(
      within(rules).queryByRole('button', { name: 'Create pull request' }),
    ).toBeNull();
    expect(
      within(rules).queryByRole('button', { name: 'Open as a task' }),
    ).toBeNull();
    expect(useStore.getState().screen).toEqual({ kind: 'dream', repoId: 'r1' });
    expect(
      screen.getByRole('button', { name: 'Add 2 to the brain' }),
    ).toBeEnabled();
    // What was sent can no longer be dropped.
    await userEvent.click(rowButton('Migrations'));
    expect(
      screen.queryByRole('button', { name: 'Drop this proposal' }),
    ).toBeNull();
  });

  it('a done brain group says so instead of its action', async () => {
    fakeMain(
      withBrain([page('b1', { skipped: false })], {
        brain: brainPart({
          done: { at: '2026-11-21T10:00:00Z', added: 1, skipped: 0 },
        }),
      }),
    );
    render(<DreamScreen repoId="r1" />);
    await screen.findByRole('navigation', { name: 'Proposal list' });
    const brain = group(/^Brain · Portal/);
    expect(within(brain).getByText('Added to the brain')).toBeInTheDocument();
    expect(
      within(brain).queryByRole('button', { name: /to the brain/ }),
    ).toBeNull();
  });
});

// Dreams belong to a project: every test here has one active.
beforeEach(() => {
  activateProject();
});
