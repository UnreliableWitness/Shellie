import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BuildView } from '../../../shared/buildView';
import type { TerminalDef } from '../../../shared/types';
import { Shell } from '../../App';
import type { Terminal } from '@xterm/xterm';
import { useStore } from '../../store';
import { registerTerminal } from '../../terminalRegistry';
import { implementerCard, implementRun } from '../../test-helpers/botFixtures';
import { HadFor } from './PersonHasIt';
import {
  BUILD_TASK,
  sampleBuild,
  sampleWork,
} from '../../test-helpers/buildFixtures';
import {
  buildTask,
  buildTaskHandlers,
  showBuildTask,
} from '../../test-helpers/buildTask';
import { installFakeApi, type FakeHandlers } from '../../test-helpers/fakeApi';
import '../../test-helpers/pagesFirst';

const drawn = vi.hoisted(() => ({ terminals: 0 }));
vi.mock('../TerminalView', () => ({
  TerminalView: ({ terminalId }: { terminalId: string }) => {
    drawn.terminals++;
    return <div data-testid={`term-${terminalId}`} />;
  },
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
  const page = render(<Shell />);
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
  /** The bot's own tab is closed, as main does before it hands back. */
  const closes = () =>
    act(() =>
      useStore.getState().setTasks([{ ...buildTask, terminals: [shellTab] }]),
    );
  return { ...api, ...page, now, called, becomes, closes, bar };
};
/** A call that answers when the test says so. */
const later = <T,>(answer: T) => {
  let done: (x: T) => void = () => undefined;
  return {
    call: () => new Promise<T>((r) => (done = r)),
    answers: () => act(async () => done(answer)),
  };
};
const isOn = (name: string) =>
  expect(screen.getByRole('tab', { name })).toHaveAttribute(
    'aria-selected',
    'true',
  );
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
    const { called, becomes, closes } = await show(had());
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
    closes();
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

  it('gives the focus to what the bot does also when its tab goes before the answer', async () => {
    const back = later({ ok: true as const });
    const { becomes, closes } = await show(had(), {
      'build:handBack': back.call,
    });
    await press('Hand back');
    await press('Hand back');
    closes();
    becomes(sampleBuild('steered'));
    await noBar();
    await back.answers();
    isOn('Bot');
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
  });

  it.each(['zsh', 'Changes'])(
    'leaves a person who went to %s there, with the focus',
    async (name) => {
      const back = later({ ok: true as const });
      const { becomes, closes } = await show(had(), {
        'build:handBack': back.call,
      });
      await press('Hand back');
      await press('Hand back');
      await userEvent.click(screen.getByRole('tab', { name }));
      closes();
      await back.answers();
      becomes(sampleBuild('steered'));
      await noBar();
      isOn(name);
      expect(screen.getByRole('tab', { name })).toHaveFocus();
    },
  );

  it('keeps what was typed for the page of the run too, until it was sent', async () => {
    const b = had();
    await show(b, {
      'bot:run': () => ({
        run: implementRun({ result: 'clear' }),
        bot: implementerCard().bot,
        itemUrl: null,
        build: b,
      }),
      'bot:log': () => ({
        log: '',
        truncated: false,
        output: null,
        outFiles: [],
      }),
    });
    await press('Hand back');
    await userEvent.type(noteField(), 'For both{Escape}');
    act(() => useStore.getState().go({ kind: 'bot-run', runId: 'im1' }));
    const card = within(
      await screen.findByRole('region', { name: 'Where it stands' }),
    );
    await userEvent.click(card.getByRole('button', { name: 'Hand back' }));
    const field = card.getByLabelText('Anything else it should know?');
    expect(field).toHaveValue('For both');
    await userEvent.type(field, ', and more{Escape}');
    act(() => useStore.getState().openTask(BUILD_TASK));
    await press('Hand back');
    expect(noteField()).toHaveValue('For both, and more');
    await press('Hand back');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await press('Hand back');
    expect(noteField()).toHaveValue('');
  });

  it('draws the question alone while a person types', async () => {
    await show(had());
    await press('Hand back');
    await question().findByText(/2 files are not committed/);
    await act(async () => {});
    const before = drawn.terminals;
    await userEvent.type(noteField(), 'Not the export page.');
    expect(drawn.terminals).toBe(before);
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

  it.each([
    [
      'the bot goes on',
      had(),
      'Nothing was changed, so the bot goes on where it was.',
    ],
    [
      'a ready build waits for a person as before',
      had({ state: 'ready', waits: null }, { holdsLane: false }),
      'Nothing was changed, so the build is as it was.',
    ],
    [
      'a stuck build is stuck as before',
      had(
        { state: 'stuck', stuck: sampleBuild('stuck').stuck, waits: null },
        { holdsLane: false },
      ),
      'Nothing was changed, so the build is as it was.',
    ],
  ])('says so when nothing was changed: %s', async (_, b, says) => {
    await show(b, { 'build:handBack': () => ({ ok: true, asWas: true }) });
    await press('Hand back');
    await press('Hand back');
    await waitFor(() =>
      expect(useStore.getState().notices.at(-1)?.message).toBe(says),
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

  const kept = {
    ok: true as const,
    taskId: BUILD_TASK,
    terminalId: 'a1',
    goesOn: true,
    tabError: null,
  };
  it.each(['before', 'after'] as const)(
    'gives the focus to its terminal when the bar goes %s the answer',
    async (when) => {
      const focus = vi.fn();
      const off = registerTerminal('a1', { focus } as unknown as Terminal);
      const keep = later(kept);
      const { becomes } = await show(had(), { 'build:keep': keep.call });
      const gone = async () => {
        act(() => useStore.getState().setBotWork({}));
        becomes(sampleBuild('takenOver'));
        await noBar();
      };
      await press('Keep it');
      await press('Keep it');
      if (when === 'before') await gone();
      await keep.answers();
      if (when === 'after') await gone();
      isOn('Claude Code');
      expect(screen.getByRole('tab', { name: 'Claude Code' })).toHaveFocus();
      expect(focus).toHaveBeenCalled();
      off();
    },
  );

  it.each([
    ['opens its terminal from the Bot tab', null, 'Claude Code'],
    ['but not for who went elsewhere', 'Usage', 'Usage'],
  ] as const)(
    '%s, also when the Bot tab goes before the answer',
    async (_what, to, on) => {
      act(() =>
        useStore
          .getState()
          .setTasks([{ ...buildTask, terminals: [shellTab, agentTab] }]),
      );
      const keep = later(kept);
      const { becomes } = await show(had(), { 'build:keep': keep.call }, 'bot');
      await press('Keep it');
      await press('Keep it');
      if (to) await userEvent.click(screen.getByRole('tab', { name: to }));
      act(() => useStore.getState().setBotWork({}));
      becomes(sampleBuild('takenOver'));
      await noBar();
      await keep.answers();
      isOn(on);
      if (to) expect(screen.getByRole('tab', { name: to })).toHaveFocus();
    },
  );

  it('says what it costs while it practises', async () => {
    await show(had({ practising: true }));
    await press('Keep it');
    expect(
      question().getByText(/what this build cost counts for the customer/),
    ).toBeVisible();
  });
});

describe('two questions', () => {
  it('give the focus back to the button of the last one', async () => {
    await show(had(), {}, 'bot');
    await press('Let it go');
    await press('Keep it');
    await userEvent.click(question().getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Keep it' })).toHaveFocus();
  });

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
