import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BuildView } from '../../../shared/buildView';
import type { TerminalDef } from '../../../shared/types';
import { Shell } from '../../App';
import { useStore } from '../../store';
import { HadFor } from './PersonHasIt';
import {
  BUILD_TASK,
  sampleBuild,
  sampleWork,
} from '../../test-helpers/buildFixtures';
import { buildTaskHandlers, showBuildTask } from '../../test-helpers/buildTask';
import { installFakeApi, type FakeHandlers } from '../../test-helpers/fakeApi';
import '../../test-helpers/pagesFirst';

vi.mock('../TerminalView', () => ({
  TerminalView: ({ terminalId }: { terminalId: string }) => (
    <div data-testid={`term-${terminalId}`} />
  ),
}));

const agentTab: TerminalDef = {
  id: 'a1',
  kind: 'claude',
  label: 'Claude Code',
  command: 'claude',
  sessionId: 's1',
} as TerminalDef;
const shellTab = {
  id: 's1',
  kind: 'shell',
  label: 'zsh',
} as TerminalDef;

beforeEach(() => showBuildTask({ terminals: [agentTab, shellTab] }));

const MIN = 60_000;
const SINCE = new Date(Date.now() - 6 * MIN).toISOString();
/** The build a person has for six minutes. */
const had = (
  over: Partial<BuildView> = {},
  has: Partial<NonNullable<BuildView['has']>> = {},
): BuildView => {
  const b = sampleBuild('youHaveIt', over);
  return {
    ...b,
    has: { ...b.has!, since: SINCE, working: false, ...has },
  };
};

const show = async (b: BuildView, extra: FakeHandlers = {}, tab = 'a1') => {
  const now = { b };
  useStore.setState({
    botWork: sampleWork('youHaveIt'),
    tabByTask: { [BUILD_TASK]: tab },
  });
  const api = installFakeApi({
    ...buildTaskHandlers(() => now.b),
    'build:uncommitted': () => 2,
    'build:handBack': () => ({ ok: true }),
    ...extra,
  });
  const drawn = render(<Shell />);
  const called = (channel: string) =>
    api.calls.filter((c) => c.channel === channel).map((c) => c.args);
  /** The build is another by now, and the windows hear it. */
  const becomes = (next: BuildView) => {
    now.b = next;
    act(() => api.emit('bot:changed', undefined as never));
  };
  const bar = within(
    await screen.findByRole('region', { name: 'You have this build' }),
  );
  return { ...api, ...drawn, now, called, becomes, bar };
};
const press = (name: string) =>
  userEvent.click(screen.getByRole('button', { name }));
const noteField = () => screen.getByLabelText('Anything else it should know?');
const question = () => within(screen.getByRole('alertdialog'));
const noBar = () =>
  waitFor(() =>
    expect(
      screen.queryByRole('region', { name: 'You have this build' }),
    ).toBeNull(),
  );

describe('the bar of a build that you have', () => {
  it('is above the terminal, with what waits and the two ways on', async () => {
    const { bar, container } = await show(had());
    expect(screen.getByTestId('term-a1')).toBeVisible();
    expect(bar.getByText(/^You have #1423/)).toHaveTextContent(
      /^You have #1423 · 6 min/,
    );
    expect(
      bar.getByText('The bot waits. Nothing else is built on this computer.'),
    ).toBeVisible();
    // Beside the terminal, which makes room for it.
    const host = container.querySelector('.termhost')!;
    expect(host.previousElementSibling).toHaveAccessibleName(
      'You have this build',
    );
    expect(bar.getByRole('button', { name: 'Hand back' })).toHaveClass(
      'btn-primary',
    );
    expect(bar.getByRole('button', { name: 'Keep it' })).toBeVisible();
    expect(bar.queryByRole('button', { name: 'Open the terminal' })).toBeNull();
    expect(
      bar.getByRole('button', { name: 'Help: How long you have it' }),
    ).toBeVisible();
  });

  it('is above every tab, and opens the terminal from the Bot tab', async () => {
    const { bar, called } = await show(had(), {
      'build:takeOver': () => ({
        ok: true,
        taskId: BUILD_TASK,
        terminalId: 'a1',
        goesOn: true,
        tabError: null,
      }),
    });
    for (const name of ['Changes', 'Usage', 'zsh', 'Bot']) {
      await userEvent.click(screen.getByRole('tab', { name }));
      expect(bar.getByText(/^You have #1423/)).toBeVisible();
    }
    // Once on the page: the bar has the buttons.
    expect(screen.getAllByRole('button', { name: 'Hand back' })).toHaveLength(
      1,
    );
    expect(screen.getByRole('button', { name: 'Finish' })).toBeDisabled();
    expect(
      screen.getByRole('button', { name: 'Finish' }),
    ).toHaveAccessibleDescription(/Hand it back or keep it first\./);
    expect(
      screen.getByText(/The tab goes on in the bot’s conversation/),
    ).toBeVisible();
    await press('Open the terminal');
    await waitFor(() =>
      expect(useStore.getState().activeTab(BUILD_TASK)).toBe('a1'),
    );
    expect(called('build:takeOver')).toEqual([['c1', 'b1423']]);
  });

  it('says that nothing else is built only when that is so', async () => {
    const { bar } = await show(had({}, { holdsLane: false }));
    expect(bar.getByText('The bot waits.')).toBeVisible();
    expect(bar.queryByText(/Nothing else is built/)).toBeNull();
  });

  it('says whose hours count while it practises', async () => {
    const { bar } = await show(had({ practising: true }));
    expect(
      bar.getByText(
        /Your own hours count for the customer now; what the bot did counts once it is used\./,
      ),
    ).toBeVisible();
  });

  it('counts the minutes on without announcing them', () => {
    vi.useFakeTimers({ now: Date.parse(SINCE) + 6 * MIN });
    try {
      const { container } = render(<HadFor b={had()} />);
      expect(container).toHaveTextContent('· 6 min');
      act(() => vi.advanceTimersByTime(4 * MIN));
      expect(container).toHaveTextContent('· 10 min');
    } finally {
      vi.useRealTimers();
    }
  });

  it('has nothing around the minutes that reads them out', async () => {
    const { bar } = await show(had());
    expect(
      bar
        .getByText(/^You have #1423/)
        .closest('[aria-live], [role="status"], [role="alert"]'),
    ).toBeNull();
  });

  it('is not there for a build that the bot has', async () => {
    useStore.setState({ botWork: sampleWork('building') });
    installFakeApi(buildTaskHandlers('building'));
    render(<Shell />);
    await screen.findByRole('tab', { name: 'Bot' });
    await noBar();
  });

  it('shows on the Bot tab what a stuck one was stuck on', async () => {
    const stuck = sampleBuild('stuck').stuck!;
    await show(
      had({ state: 'stuck', stuck, waits: null }, { holdsLane: false }),
      {},
      'bot',
    );
    const part = await screen.findByRole('region', {
      name: 'What it was stuck on',
    });
    expect(part).toHaveTextContent(stuck.reason);
    expect(part).toHaveTextContent(stuck.question!);
  });
});

describe('Hand back', () => {
  it('asks for a word, counts the files, and gives the note along', async () => {
    const { called, becomes } = await show(had());
    await press('Hand back');
    expect(
      question().getByText(/^Hand #1423 back to the Implementer\?/),
    ).toBeVisible();
    expect(
      question().getByText(
        'It goes on in the same conversation, with what you said and changed there.',
      ),
    ).toBeVisible();
    expect(
      await question().findByText(
        '2 files are not committed. The bot takes them as part of its work.',
      ),
    ).toBeVisible();
    expect(called('build:uncommitted')).toEqual([['c1', 'b1423']]);
    expect(question().queryByText(/still working/)).toBeNull();
    expect(noteField()).toHaveFocus();
    expect(question().getByRole('button', { name: 'Hand back' })).toHaveClass(
      'btn-primary',
    );
    await userEvent.type(noteField(), 'Not the export page.');
    await userEvent.click(
      question().getByRole('button', { name: 'Hand back' }),
    );
    await waitFor(() =>
      expect(called('build:handBack')).toEqual([
        ['c1', 'b1423', 'Not the export page.'],
      ]),
    );
    becomes(sampleBuild('steered'));
    await noBar();
    // From the terminal, which is gone, to what the bot does; its title has the focus.
    expect(screen.getByRole('tab', { name: 'Bot' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
    expect(
      screen.getByRole('region', { name: 'Where you steered it' }),
    ).toHaveTextContent(/Use the exporter that is there/);
    expect(useStore.getState().notices).toEqual([]);
  });

  it.each([
    [1, '1 file is not committed. The bot takes it as part of its work.'],
    [0, null],
    [null, null],
  ])('says it of %s files', async (n, says) => {
    const { called } = await show(had(), { 'build:uncommitted': () => n });
    await press('Hand back');
    await waitFor(() => expect(called('build:uncommitted')).toHaveLength(1));
    await act(async () => {});
    if (says) expect(question().getByText(says)).toBeVisible();
    else expect(question().queryByText(/not committed/)).toBeNull();
  });

  it('says so when nothing was changed', async () => {
    await show(had(), { 'build:handBack': () => ({ ok: true, asWas: true }) });
    await press('Hand back');
    await press('Hand back');
    await waitFor(() =>
      expect(useStore.getState().notices.at(-1)?.message).toBe(
        'Nothing was changed, so the bot goes on where it was.',
      ),
    );
  });

  it('looks again whether the agent works, as it opens and when that changes', async () => {
    const { now, emit, called } = await show(had());
    // Nothing told the window that it works now.
    now.b = had({}, { working: true });
    const says =
      'The agent in the terminal is still working. Handing back stops it.';
    expect(screen.queryByText(says)).toBeNull();
    act(() => emit('activity:working', ['a1']));
    await act(async () => {});
    expect(called('build:uncommitted')).toEqual([]);
    await press('Hand back');
    expect(await question().findByText(says)).toBeVisible();
    await userEvent.type(noteField(), 'half');
    now.b = had();
    act(() => useStore.getState().setWorking([]));
    act(() => useStore.getState().setWorking(['a1']));
    act(() => useStore.getState().setWorking([]));
    await waitFor(() => expect(screen.queryByText(says)).toBeNull());
    expect(noteField()).toHaveValue('half');
  });

  it('is put away with Escape, and keeps what was typed', async () => {
    const { called } = await show(had());
    await press('Hand back');
    await userEvent.type(noteField(), 'Half a word{Escape}');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Hand back' })).toHaveFocus();
    await userEvent.click(screen.getByRole('tab', { name: 'Usage' }));
    await press('Hand back');
    expect(noteField()).toHaveValue('Half a word');
    await userEvent.click(question().getByRole('button', { name: 'Cancel' }));
    expect(called('build:handBack')).toEqual([]);
  });

  it('says a refusal in place, and gives the button the focus back', async () => {
    const { bar } = await show(had(), {
      'build:handBack': () => ({
        ok: false,
        reason:
          'Another build is going on this computer. Hand it back when that is done.',
      }),
    });
    await press('Hand back');
    await userEvent.type(noteField(), 'Keep this');
    await press('Hand back');
    expect(await bar.findByRole('alert')).toHaveTextContent(
      'Another build is going on this computer.',
    );
    expect(bar.getByRole('button', { name: 'Hand back' })).toHaveFocus();
    await press('Hand back');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(noteField()).toHaveValue('Keep this');
  });

  it('keeps a note for this time only', async () => {
    const { becomes } = await show(had());
    await press('Hand back');
    await userEvent.type(noteField(), 'Of the first time{Escape}');
    becomes(had({}, { since: new Date(Date.now() - MIN).toISOString() }));
    await screen.findByText(/· 1 min/);
    await press('Hand back');
    expect(noteField()).toHaveValue('');
  });

  it('says that it is busy, once', async () => {
    let done: (r: { ok: true }) => void = () => undefined;
    const { called } = await show(had(), {
      'build:handBack': () => new Promise((r) => (done = r)),
    });
    await press('Hand back');
    await press('Hand back');
    const busy = await question().findByRole('button', {
      name: 'Handing back…',
    });
    expect(busy).toBeDisabled();
    expect(noteField()).toHaveAttribute('readonly');
    await userEvent.click(busy);
    expect(called('build:handBack')).toHaveLength(1);
    await act(async () => done({ ok: true }));
  });
});

describe('Keep it', () => {
  it('asks first, and says what it means', async () => {
    const { called } = await show(had(), {
      'build:keep': () => ({
        ok: true,
        taskId: BUILD_TASK,
        terminalId: 'a1',
        goesOn: true,
        tabError: null,
      }),
    });
    await press('Keep it');
    expect(question().getByText(/^Keep #1423\?/)).toHaveTextContent(
      'Keep #1423?The bot is done with it and the task is yours. It counts as taken over.',
    );
    expect(called('build:keep')).toEqual([]);
    await press('Keep it');
    await waitFor(() =>
      expect(called('build:keep')).toEqual([['c1', 'b1423']]),
    );
  });

  it('says what it costs while it practises', async () => {
    await show(had({ practising: true }));
    await press('Keep it');
    expect(
      question().getByText(/what this build cost counts for the customer/),
    ).toBeVisible();
  });
});

describe('two questions', () => {
  it('are never open at once', async () => {
    await show(had(), {}, 'bot');
    await press('Hand back');
    await press('Let it go');
    expect(question().getByText(/^Let go of #1423\?/)).toBeVisible();
    await press('Keep it');
    expect(question().getByText(/^Keep #1423\?/)).toBeVisible();
    act(() => useStore.getState().askDiscard(BUILD_TASK));
    expect(question().getByText(/^Discard 1423/)).toBeVisible();
    await waitFor(() =>
      expect(question().getByRole('button', { name: 'Cancel' })).toHaveFocus(),
    );
    await press('Hand back');
    expect(question().getByText(/^Hand #1423 back/)).toBeVisible();
    act(() => useStore.getState().askDiscard(BUILD_TASK));
    await userEvent.click(question().getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});
