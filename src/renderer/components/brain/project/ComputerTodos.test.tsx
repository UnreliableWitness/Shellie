import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FetchState } from '../../../../shared/projectFetch';
import type {
  ProjectReport,
  ReportLine,
} from '../../../../shared/projectReport';
import { useStore } from '../../../store';
import { installFakeApi } from '../../../test-helpers/fakeApi';
import { setupTodos } from '../../../test-helpers/projectComputerHarness';
import {
  agent,
  allOk,
  apiCommands,
  apiEnv,
  apiFork,
  apiGo,
  apiHere,
  apiMaven,
  apiNode,
  botsWait,
  missing,
  NODE_FIX,
  pages,
  reportOf,
  SETUP_WITH_NODE_MISSING,
  signIn,
  WEB,
  webFailed,
  webFetching,
  webMissing,
  webWaiting,
} from '../../../test-helpers/projectReportFixture';
import { ComputerTodos } from './ComputerTodos';

// The setup fix panel's terminal: a stand-in, as in the setup list's own tests.
vi.mock('../../TerminalView', () => ({
  TerminalView: ({ terminalId }: { terminalId: string }) => (
    <div data-testid="terminal">{terminalId}</div>
  ),
}));

afterEach(() => useStore.setState({ connectionId: null, connections: [] }));

const AGAIN_FAILED =
  'The check could not be finished. These are the last answers.';

/** The to-do cards, by their titles, in order. */
const titles = (s: HTMLElement) =>
  within(s)
    .queryAllByRole('group')
    .filter((g) => g.classList.contains('computer-todo'))
    .map((g) => g.getAttribute('aria-label'));

const cardOf = (s: HTMLElement, title: string) =>
  within(s).getByRole('group', { name: title });

/** Node, needed by web as well as api. */
const webNode: ReportLine = {
  ...apiNode,
  id: `need:${WEB}:node`,
  repository: 'web',
  identity: WEB,
  text: 'web needs Node 20 or newer. Node is not on this computer.',
};

describe('ComputerTodos', () => {
  it('says a ready computer in one status line with no cards, and opens what was checked on request', async () => {
    const user = userEvent.setup();
    const t = setupTodos(allOk);
    const s = await t.section();
    expect(
      await within(s).findByRole('heading', {
        name: 'This computer is ready for Shop.',
      }),
    ).toBeTruthy();
    expect(titles(s)).toEqual([]);
    expect(within(s).queryByText('api is here.')).toBeNull();
    const show = within(s).getByRole('button', {
      name: 'Show what was checked (4)',
    });
    expect(show).toHaveAttribute('aria-expanded', 'false');
    expect(
      document.getElementById(show.getAttribute('aria-controls')!),
    ).not.toBeNull();
    await user.click(show);
    expect(within(s).getByText('api is here.')).toBeTruthy();
    expect(
      within(s).getByText(
        "Shellie checks the tracker's sign-in, the parts and the tools it knows. It runs nothing a page names.",
      ),
    ).toBeTruthy();
    await user.click(
      within(s).getByRole('button', { name: 'Hide what was checked' }),
    );
    expect(within(s).queryByText('api is here.')).toBeNull();
  });

  it('says the things to check yourself as tags under the status line', async () => {
    const t = setupTodos(
      reportOf([
        pages,
        apiHere,
        {
          ...apiMaven,
          need: {
            tool: 'Aspire.AppHost.Sdk',
            toolId: null,
            range: '>=13.4.6',
            found: null,
          },
        },
        {
          ...apiMaven,
          id: 'v',
          need: undefined,
          text: 'Check this yourself: Vault.',
        },
      ]),
    );
    const s = await t.section();
    expect(
      await within(s).findByText('This computer is ready for Shop.'),
    ).toBeTruthy();
    expect(within(s).getByText('2 things to check yourself:')).toBeTruthy();
    expect(
      within(s).getByText('Aspire.AppHost.Sdk 13.4.6 or newer'),
    ).toBeTruthy();
    expect(within(s).getByText('Vault')).toBeTruthy();
    expect(within(s).queryByText(/Almost ready/)).toBeNull();
    expect(
      within(s).getByRole('button', { name: 'Show what was checked (4)' }),
    ).toHaveAttribute('aria-expanded', 'false');
  });

  it('marks each checked line with its state in words', async () => {
    const t = setupTodos(
      reportOf([
        pages,
        apiMaven,
        { ...signIn, state: 'unknown', text: 'Not read.' },
      ]),
    );
    const s = await t.section();
    // A line that could not be checked opens the fold by itself.
    await within(s).findByRole('button', { name: 'Hide what was checked' });
    const mark = (text: string) =>
      within(within(s).getByText(text).closest('li')!);
    expect(mark(pages.text).getByText('Fine')).toBeTruthy();
    expect(mark('Not read.').getByText('Could not check')).toBeTruthy();
    expect(mark(apiMaven.text).getByText('Check yourself')).toBeTruthy();
  });

  it('makes one card per thing to do, in order, with the lead for a part not downloaded', async () => {
    const t = setupTodos(missing);
    const s = await t.section();
    expect(
      await within(s).findByRole('heading', {
        name: '3 things left to set up on this computer',
      }),
    ).toBeTruthy();
    expect(
      within(s).getByText(
        'Shellie checks what a part needs once it is downloaded.',
      ),
    ).toBeTruthy();
    expect(titles(s)).toEqual([
      'Download web',
      'Install Node 20 or newer',
      'Install Go 1.22 or newer',
    ]);
    expect(
      within(cardOf(s, 'Download web')).getByText(
        'This part is not on your computer yet.',
      ),
    ).toBeTruthy();
    expect(
      within(cardOf(s, 'Install Go 1.22 or newer')).getByText(
        'api cannot run without it.',
      ),
    ).toBeTruthy();
    // Maven is the person's to check: under what was checked, never a card.
    await userEvent.click(
      within(s).getByRole('button', { name: 'Show what was checked (5)' }),
    );
    expect(
      within(within(s).getByText(apiMaven.text).closest('li')!).getByText(
        'Check yourself',
      ),
    ).toBeTruthy();
    expect(
      within(within(s).getByText('api is here.').closest('li')!).getByText(
        'Fine',
      ),
    ).toBeTruthy();
  });

  it('says what the to-dos give when no part is missing', async () => {
    const t = setupTodos(reportOf([pages, apiHere, apiGo]));
    const s = await t.section();
    expect(
      await within(s).findByText(
        'Do these and you can work on every part of Shop.',
      ),
    ).toBeTruthy();
  });

  it('a bots line is no card and is not under what was checked', async () => {
    const t = setupTodos(
      reportOf([
        pages,
        botsWait,
        { ...botsWait, id: 'bots:2', state: 'refused', text: 'A bot is off.' },
      ]),
    );
    const s = await t.section();
    expect(
      await within(s).findByText('This computer is ready for Shop.'),
    ).toBeTruthy();
    expect(titles(s)).toEqual([]);
    await userEvent.click(
      within(s).getByRole('button', { name: 'Show what was checked (1)' }),
    );
    expect(within(s).queryByText(botsWait.text)).toBeNull();
    expect(within(s).queryByText('A bot is off.')).toBeNull();
    expect(within(s).queryByRole('button', { name: /Look at/ })).toBeNull();
  });

  it('opens for lines that could not be checked, with their state in words', async () => {
    const t = setupTodos(
      reportOf([pages, { ...signIn, state: 'unknown', text: 'Not read.' }]),
    );
    const s = await t.section();
    expect(
      await within(s).findByText('Some things could not be checked.'),
    ).toBeTruthy();
    expect(
      within(within(s).getByText('Not read.').closest('li')!).getByText(
        'Could not check',
      ),
    ).toBeTruthy();
    expect(
      within(s).getByRole('button', { name: 'Hide what was checked' }),
    ).toHaveAttribute('aria-expanded', 'true');
  });

  it('shows six to-dos and Show all 7 for seven', async () => {
    const user = userEvent.setup();
    const t = setupTodos(
      reportOf([
        {
          ...signIn,
          state: 'signed-out',
          text: 'The sign-in for acme/Shop is refused.',
          fix: { kind: 'sign-in', connectionId: 'c1' },
        },
        {
          ...pages,
          state: 'refused',
          text: 'The project page does not fit its form.',
          fix: { kind: 'open-project-view' },
        },
        webMissing,
        apiNode,
        apiGo,
        apiCommands,
        apiEnv,
      ]),
    );
    const s = await t.section();
    await within(s).findByRole('heading', {
      name: '7 things left to set up on this computer',
    });
    expect(titles(s)).toHaveLength(6);
    expect(titles(s)).not.toContain('api needs .env');
    await user.click(within(s).getByRole('button', { name: 'Show all 7' }));
    expect(titles(s)).toHaveLength(7);
    expect(titles(s).at(-1)).toBe('api needs .env');
    expect(within(s).queryByRole('button', { name: /^Show all/ })).toBeNull();
  });

  it('Check again asks for a fresh report, says it is checking and keeps the old cards meanwhile', async () => {
    const user = userEvent.setup();
    let answer!: (r: ProjectReport) => void;
    const t = setupTodos(missing, {
      'project:report': (_id, o) =>
        o?.fresh ? new Promise<ProjectReport>((r) => (answer = r)) : missing,
    });
    const s = await t.section();
    await within(s).findByRole('group', { name: 'Download web' });
    await user.click(within(s).getByRole('button', { name: 'Check again' }));
    expect(t.calls('project:report').at(-1)).toEqual([
      'c1',
      { fresh: true, brainId: 'b1' },
    ]);
    expect(within(s).getByRole('button', { name: 'Checking…' })).toBeDisabled();
    expect(titles(s)).toContain('Download web');
    await act(async () => answer(allOk));
    expect(
      await within(s).findByRole('button', { name: 'Check again' }),
    ).toBeEnabled();
    expect(within(s).queryByText(AGAIN_FAILED)).toBeNull();
    expect(t.actions()).toContainEqual({ action: 'project-computer-again' });
  });

  it('a failed Check again says so and keeps the last answers', async () => {
    const user = userEvent.setup();
    const t = setupTodos(missing, {
      'project:report': (_id, o) => {
        if (o?.fresh) throw new Error('no');
        return missing;
      },
    });
    const s = await t.section();
    await within(s).findByRole('group', { name: 'Download web' });
    await user.click(within(s).getByRole('button', { name: 'Check again' }));
    expect(await within(s).findByText(AGAIN_FAILED)).toBeTruthy();
    expect(titles(s)).toContain('Download web');
  });

  it('starts anew for another connection: no Checking… carried over', async () => {
    const user = userEvent.setup();
    const t = setupTodos(missing, {
      'project:report': (_id, o) =>
        o?.fresh ? new Promise<ProjectReport>(() => undefined) : missing,
    });
    const s = await t.section();
    await within(s).findByRole('group', { name: 'Download web' });
    await user.click(within(s).getByRole('button', { name: 'Check again' }));
    t.view.rerender(<ComputerTodos {...t.props} connectionId="c2" />);
    const s2 = await t.section();
    expect(
      await within(s2).findByRole('button', { name: 'Check again' }),
    ).toBeEnabled();
  });

  it('follows a rebuilt report', async () => {
    const t = setupTodos(missing);
    const s = await t.section();
    await within(s).findByRole('group', { name: 'Download web' });
    await t.rebuilt(allOk);
    expect(
      await within(s).findByText('This computer is ready for Shop.'),
    ).toBeTruthy();
    expect(titles(s)).toEqual([]);
  });

  it('keeps focus in the section when the card that had it is done', async () => {
    const user = userEvent.setup();
    const t = setupTodos(reportOf([pages, apiHere, webMissing, apiGo]));
    const s = await t.section();
    const download = await within(s).findByRole('button', {
      name: 'Download web',
    });
    await user.click(download);
    await t.rebuilt(reportOf([pages, apiHere, apiGo]));
    expect(within(s).queryByRole('group', { name: 'Download web' })).toBeNull();
    expect(s.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(
      within(s).getByRole('heading', {
        name: '1 thing left to set up on this computer',
      }),
    );
  });

  it('gives the focus to the status line when the last card that had it is done', async () => {
    const user = userEvent.setup();
    const t = setupTodos(reportOf([pages, apiHere, webMissing]));
    const s = await t.section();
    const download = await within(s).findByRole('button', {
      name: 'Download web',
    });
    await user.click(download);
    await t.rebuilt(allOk);
    expect(titles(s)).toEqual([]);
    expect(document.activeElement).toBe(
      await within(s).findByRole('heading', {
        name: 'This computer is ready for Shop.',
      }),
    );
  });

  // Chromium takes the focus off a button that is disabled or goes, without a blur: it is on the page's top by then.
  it('gives the focus to the status line when the card lost it to its own busy button', async () => {
    const user = userEvent.setup();
    let asked: () => void = () => undefined;
    const t = setupTodos(reportOf([pages, apiHere, webMissing]), {
      'project:fetch': () =>
        new Promise<void>((done) => {
          asked = done;
        }),
    });
    const s = await t.section();
    const download = await within(s).findByRole('button', {
      name: 'Download web',
    });
    await user.click(download);
    // Disabled while main is asked: the focus leaves it at the next frame.
    expect(download).toBeDisabled();
    await waitFor(() => expect(document.body).toHaveFocus());
    await act(async () => asked());
    await t.rebuilt(allOk);
    expect(titles(s)).toEqual([]);
    expect(document.activeElement).toBe(
      await within(s).findByRole('heading', {
        name: 'This computer is ready for Shop.',
      }),
    );
  });

  it('gives the focus to the status line when the button that had it made way for the progress', async () => {
    const user = userEvent.setup();
    const t = setupTodos(reportOf([pages, apiHere, webMissing]));
    const s = await t.section();
    const download = await within(s).findByRole('button', {
      name: 'Download web',
    });
    await user.click(download);
    await waitFor(() => expect(download).toBeEnabled());
    download.focus();
    t.view.rerender(
      <ComputerTodos {...t.props} fetches={{ [WEB]: { state: 'waiting' } }} />,
    );
    expect(download).not.toBeInTheDocument();
    expect(cardOf(s, 'Download web')).toBeTruthy();
    expect(document.body).toHaveFocus();
    await t.rebuilt(allOk);
    expect(document.activeElement).toBe(
      await within(s).findByRole('heading', {
        name: 'This computer is ready for Shop.',
      }),
    );
  });

  it('leaves the focus where the person put it after a card lost it', async () => {
    const user = userEvent.setup();
    const t = setupTodos(reportOf([pages, apiHere, webMissing]));
    const s = await t.section();
    const download = await within(s).findByRole('button', {
      name: 'Download web',
    });
    await user.click(download);
    await waitFor(() => expect(download).toBeEnabled());
    download.focus();
    t.view.rerender(
      <ComputerTodos {...t.props} fetches={{ [WEB]: { state: 'waiting' } }} />,
    );
    expect(document.body).toHaveFocus();
    const again = within(s).getByRole('button', { name: 'Check again' });
    again.focus();
    await t.rebuilt(allOk);
    expect(titles(s)).toEqual([]);
    expect(again).toHaveFocus();
  });

  it('says one quiet sentence when the project has no page', async () => {
    setupTodos(null);
    expect(
      await screen.findByText(
        'Once the project page is in the brain, Shellie checks what this computer needs for it.',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'This computer' })).toBeNull();
  });

  it('says when the report could not be read, with Check again', async () => {
    setupTodos(null, {
      'project:report': () => {
        throw new Error('no');
      },
    });
    expect(
      await screen.findByText('This computer could not be checked.'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Check again' })).toBeTruthy();
  });

  it('reads nothing without a connection', () => {
    const fake = installFakeApi({});
    const { container } = render(
      <ComputerTodos
        connectionId={null}
        brainId="b1"
        fetches={{}}
        onLeaveOut={vi.fn()}
      />,
    );
    expect(container.textContent).toBe('');
    expect(fake.calls.some((c) => c.channel === 'project:report')).toBe(false);
  });
});

describe('ComputerTodos: downloads', () => {
  it('downloads a part that is not here from its card', async () => {
    const user = userEvent.setup();
    const t = setupTodos(missing);
    const s = await t.section();
    const card = await within(s).findByRole('group', { name: 'Download web' });
    const button = within(card).getByRole('button', { name: 'Download web' });
    expect(button).toHaveTextContent('Download');
    expect(button.className).toContain('btn-primary');
    // Not asked yet: one button, no progress, no Leave out.
    expect(within(card).queryByText('Waiting to download')).toBeNull();
    expect(within(card).queryByRole('button', { name: /Leave/ })).toBeNull();
    await user.click(button);
    expect(t.calls('project:fetch')).toEqual([['c1', [WEB]]]);
  });

  it('keeps the card with its step, percentage and Cancel while the download waits and runs', async () => {
    const user = userEvent.setup();
    const waiting: Record<string, FetchState> = { [WEB]: { state: 'waiting' } };
    const t = setupTodos(reportOf([pages, webWaiting]), {}, waiting);
    const s = await t.section();
    expect(
      await within(s).findByRole('heading', {
        name: '1 thing left to set up on this computer',
      }),
    ).toBeTruthy();
    let card = cardOf(s, 'Download web');
    expect(within(card).getByText('Waiting to download')).toBeTruthy();

    t.view.rerender(
      <ComputerTodos
        {...t.props}
        fetches={{
          [WEB]: { state: 'fetching', step: 'receiving', percent: 30 },
        }}
      />,
    );
    await t.rebuilt(reportOf([pages, webFetching]));
    card = cardOf(s, 'Download web');
    expect(within(card).getByText('Downloading 30%')).toBeTruthy();
    await user.click(
      within(card).getByRole('button', { name: 'Cancel downloading web' }),
    );
    expect(t.calls('project:fetchCancel')).toEqual([['c1', WEB]]);
  });

  it('a failed download says why once, with Try again and Leave out on this computer', async () => {
    const user = userEvent.setup();
    const t = setupTodos(
      reportOf([pages, webFailed]),
      {},
      {
        [WEB]: {
          state: 'failed',
          reason: 'unauthorized',
          message: 'The sign-in cannot read web.',
        },
      },
    );
    const s = await t.section();
    const card = await within(s).findByRole('group', { name: 'Download web' });
    expect(
      within(s).getAllByText(/The sign-in cannot read web\./),
    ).toHaveLength(1);
    await t.rebuilt(reportOf([pages, webFailed]));
    expect(
      within(s).getAllByText(/The sign-in cannot read web\./),
    ).toHaveLength(1);
    await user.click(
      within(card).getByRole('button', { name: 'Try again to download web' }),
    );
    expect(t.calls('project:fetch')).toEqual([['c1', [WEB]]]);
    await user.click(
      within(card).getByRole('button', {
        name: 'Leave web out on this computer',
      }),
    );
    // The screen's editor leaves it out (BrainProject.fetch.test.tsx), so the map and the part follow.
    expect(t.onLeaveOut).toHaveBeenCalledWith(WEB);
  });
});

describe('ComputerTodos: tools and the agent', () => {
  it('one Install for a tool two parts need, started once', async () => {
    const user = userEvent.setup();
    const t = setupTodos(reportOf([pages, apiHere, apiNode, webNode]), {
      'setup:cached': () => SETUP_WITH_NODE_MISSING,
      'setup:fixes': () => [NODE_FIX],
    });
    const s = await t.section();
    await within(s).findByRole('heading', {
      name: '1 thing left to set up on this computer',
    });
    const card = cardOf(s, 'Install Node 20 or newer');
    expect(
      within(card).getByText('api and web cannot run without it.'),
    ).toBeTruthy();
    const install = await within(card).findByRole('button', {
      name: 'Install',
    });
    expect(within(s).getAllByRole('button', { name: 'Install' })).toHaveLength(
      1,
    );
    expect(install.className).toContain('btn-primary');
    await user.click(install);
    expect(t.calls('setup:run')).toEqual([
      [[{ checkId: 'node', wayId: 'brew' }]],
    ]);
    expect(t.actions()).toContainEqual({
      action: 'project-computer-fix',
      fix: 'setup-fix',
    });
    // The install's terminal opens under the cards.
    const terminal = within(s).getByRole('region', { name: 'Setup terminal' });
    expect(
      card.compareDocumentPosition(terminal) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('an install from here, in the real event order, makes no report call: main rebuilds and says so', async () => {
    const user = userEvent.setup();
    const t = setupTodos(missing, {
      'setup:cached': () => SETUP_WITH_NODE_MISSING,
      'setup:fixes': () => [NODE_FIX],
      'setup:run': () => ({
        id: 't1',
        kind: 'shell' as const,
        label: 'Install',
      }),
    });
    const s = await t.section();
    const card = await within(s).findByRole('group', {
      name: 'Install Node 20 or newer',
    });
    await user.click(
      await within(card).findByRole('button', { name: 'Install' }),
    );
    const reportCalls = () => t.calls('project:report').length;
    const before = reportCalls();
    const nodeOk = {
      ...SETUP_WITH_NODE_MISSING,
      checks: SETUP_WITH_NODE_MISSING.checks.map((c) =>
        c.id === 'node' ? { ...c, state: 'ok' as const, detail: '22.1.0' } : c,
      ),
    };
    const fixState = (running: boolean) =>
      t.fake.emit('setup:fixState', {
        running,
        step: 1,
        outcome: running ? null : 'ok',
        checkId: 'node',
        commandLine: null,
      } as never);
    await act(async () => {
      fixState(true);
      t.fake.emit('setup:changed', nodeOk);
      fixState(false);
      await Promise.resolve();
    });
    for (let i = 0; i < 3; i++)
      await act(async () => {
        t.fake.emit('setup:changed', { ...nodeOk });
        await Promise.resolve();
      });
    await new Promise((r) => setTimeout(r, 20));
    expect(reportCalls()).toBe(before);
    await t.rebuilt(reportOf([pages, { ...apiNode, state: 'ok', fix: null }]));
    expect(t.calls('project:report').length).toBe(before + 1);
    expect(
      t
        .calls('project:report')
        .some((a) => (a[1] as { fresh?: boolean })?.fresh),
    ).toBe(false);
  });

  it('setup events alone never make the screen ask for a report', async () => {
    const t = setupTodos(missing, {
      'setup:cached': () => SETUP_WITH_NODE_MISSING,
    });
    await t.section();
    const before = t.calls('project:report').length;
    for (let i = 0; i < 5; i++)
      await act(async () => {
        t.fake.emit('setup:changed', { ...SETUP_WITH_NODE_MISSING });
        await Promise.resolve();
      });
    await new Promise((r) => setTimeout(r, 20));
    expect(t.calls('project:report').length).toBe(before);
  });

  it('opens This computer for a setup fix it does not know', async () => {
    const user = userEvent.setup();
    const t = setupTodos(missing);
    const s = await t.section();
    const card = await within(s).findByRole('group', {
      name: 'Install Node 20 or newer',
    });
    await user.click(
      within(card).getByRole('button', { name: 'Open This computer' }),
    );
    expect(t.go).toHaveBeenCalledWith({ kind: 'computer', from: 'home' });
  });

  it('sets up the agent from its card with the setup check’s fix', async () => {
    const t = setupTodos(
      reportOf([
        pages,
        {
          ...agent,
          state: 'missing',
          text: 'Claude Code is not installed.',
          fix: { kind: 'setup-fix', checkId: 'claude' },
        },
      ]),
    );
    const s = await t.section();
    const card = await within(s).findByRole('group', {
      name: 'Set up an agent',
    });
    expect(
      within(card).getByText('Claude Code is not installed.'),
    ).toBeTruthy();
    expect(
      within(card).getByRole('button', { name: 'Open This computer' }),
    ).toBeTruthy();
  });

  it('links to the install page of a tool Shellie does not install, from Shellie’s table by the tool’s id', async () => {
    const user = userEvent.setup();
    const t = setupTodos(
      reportOf([
        { ...apiGo, text: 'Go, from a page that says https://evil.example/' },
      ]),
      { 'shell:openExternal': () => undefined },
    );
    const s = await t.section();
    const card = await within(s).findByRole('group', {
      name: 'Install Go 1.22 or newer',
    });
    const link = within(card).getByRole('link', { name: /How to get it/ });
    expect(link.getAttribute('href')).toBe('https://go.dev/dl/');
    await user.click(link);
    expect(t.calls('shell:openExternal')).toEqual([['https://go.dev/dl/']]);
    expect(within(card).queryByRole('status')).toBeNull();
  });

  it('says so in place when the page could not be opened', async () => {
    const user = userEvent.setup();
    const t = setupTodos(missing, {
      'shell:openExternal': () => {
        throw new Error('Opening https://go.dev/dl/ is not allowed');
      },
    });
    const s = await t.section();
    const card = await within(s).findByRole('group', {
      name: 'Install Go 1.22 or newer',
    });
    await user.click(within(card).getByRole('link', { name: /How to get it/ }));
    expect(
      await within(card).findByText(
        'Shellie could not open this page. Look it up in your browser.',
      ),
    ).toBeTruthy();
  });

  it('has no link for a tool that is not in Shellie’s table', async () => {
    const t = setupTodos(
      reportOf([
        {
          ...apiGo,
          id: 'need:x:rust',
          need: { tool: 'Rust', toolId: 'rust', range: '', found: null },
          fix: { kind: 'get-tool', toolId: 'rust' },
        },
      ]),
    );
    const s = await t.section();
    const card = await within(s).findByRole('group', { name: 'Install Rust' });
    expect(within(card).queryByRole('link')).toBeNull();
  });
});

describe('ComputerTodos: sign-in, pages and folders', () => {
  it('signs in through the connection in Settings', async () => {
    const user = userEvent.setup();
    const t = setupTodos(
      reportOf([
        pages,
        {
          ...signIn,
          state: 'signed-out',
          text: 'The sign-in for acme/Shop is refused.',
          fix: { kind: 'sign-in', connectionId: 'c1' },
        },
      ]),
    );
    const s = await t.section();
    const card = await within(s).findByRole('group', {
      name: 'Sign in to Azure DevOps',
    });
    const button = within(card).getByRole('button', { name: 'Sign in' });
    expect(button.className).toContain('btn-primary');
    await user.click(button);
    expect(t.go).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'settings',
        scope: 'project',
        connectionId: 'c1',
      }),
    );
  });

  it('authorises single sign-on on GitHub with the line’s link', async () => {
    const t = setupTodos(
      reportOf([
        {
          ...signIn,
          state: 'refused',
          text: 'Authorise the token for acme on GitHub.',
          fix: { kind: 'link', url: 'https://github.com/orgs/acme/sso' },
        },
      ]),
    );
    const s = await t.section();
    const card = await within(s).findByRole('group', {
      name: 'Sign in to GitHub',
    });
    expect(
      within(card).getByRole('link', { name: /Authorise on GitHub/ }),
    ).toBeTruthy();
  });

  it('pages that do not fit are a card with main’s sentence and no button: the parts say the rest', async () => {
    const t = setupTodos(
      reportOf([
        {
          ...pages,
          state: 'refused',
          text: 'The project page does not fit its form.',
          fix: { kind: 'open-project-view' },
        },
      ]),
    );
    const s = await t.section();
    const card = await within(s).findByRole('group', {
      name: "Fix the project's pages",
    });
    expect(
      within(card).getByText('The project page does not fit its form.'),
    ).toBeTruthy();
    expect(within(card).queryByRole('button')).toBeNull();
  });

  it('asks about a fork: Yes remembers the address the line names', async () => {
    const user = userEvent.setup();
    const t = setupTodos(reportOf([pages, apiFork]), {
      'repos:acceptRemote': (id) => ({ id }) as never,
    });
    const s = await t.section();
    const card = await within(s).findByRole('group', {
      name: 'Is this the right folder for api?',
    });
    expect(within(card).getByText(apiFork.text)).toBeTruthy();
    await user.click(within(card).getByRole('button', { name: 'Yes' }));
    expect(t.calls('repos:acceptRemote')).toEqual([
      ['r-api', 'github.com/me/api'],
    ]);
    expect(t.actions()).toContainEqual({
      action: 'project-computer-fix',
      fix: 'confirm-fork',
    });
  });

  it('Add another folder picks the folder that has the page’s address, then Add repository', async () => {
    const user = userEvent.setup();
    const t = setupTodos(reportOf([pages, apiFork]), {
      'repos:pickFolder': () => '/code/api',
    });
    const s = await t.section();
    const card = await within(s).findByRole('group', {
      name: 'Is this the right folder for api?',
    });
    await user.click(
      within(card).getByRole('button', { name: 'Add another folder' }),
    );
    await waitFor(() =>
      expect(t.go).toHaveBeenCalledWith({
        kind: 'add-repo',
        from: 'settings',
        folder: '/code/api',
        connectionId: 'c1',
        returnTo: { kind: 'brain', brainId: 'b1', focus: 'project' },
      }),
    );
  });

  it('says why Yes was refused', async () => {
    const user = userEvent.setup();
    const t = setupTodos(reportOf([pages, apiFork]), {
      'repos:acceptRemote': () => {
        throw new Error('The folder of api no longer has that address.');
      },
    });
    const s = await t.section();
    const card = await within(s).findByRole('group', {
      name: 'Is this the right folder for api?',
    });
    await user.click(within(card).getByRole('button', { name: 'Yes' }));
    expect((await within(card).findByRole('alert')).textContent).toContain(
      'no longer has that address',
    );
  });
});

describe('ComputerTodos: commands and local files', () => {
  it('commands that changed are a card whose Review opens in place', async () => {
    const t = setupTodos(reportOf([pages, apiHere, apiCommands]), {
      'project:commands': () => ({
        name: 'api',
        state: 'waiting',
        old: { setup: ['old'], run: null, apm: null },
        next: { setup: ['new'], run: null, apm: null },
      }),
    });
    const s = await t.section();
    const card = await within(s).findByRole('group', {
      name: "api's commands changed",
    });
    expect(
      within(card).getByText('Shellie runs them only after you say yes.'),
    ).toBeTruthy();
    await userEvent.click(
      within(card).getByRole('button', { name: "Review api's commands" }),
    );
    await userEvent.click(
      await within(card).findByRole('button', { name: 'Accept' }),
    );
    expect(t.calls('project:acceptCommands')).toEqual([
      ['r-api', { setup: ['new'], run: null, apm: null }, undefined],
    ]);
    expect(t.actions()).toContainEqual({
      action: 'project-computer-fix',
      fix: 'review-commands',
    });
  });

  it('a missing local file is chosen in main, or a folder instead', async () => {
    const answers = [null, { ok: true as const, links: 2 }];
    const t = setupTodos(reportOf([pages, apiHere, apiEnv]), {
      'project:chooseLocalFile': () => answers.shift() ?? null,
    });
    const s = await t.section();
    const card = await within(s).findByRole('group', {
      name: 'api needs .env',
    });
    await userEvent.click(
      within(card).getByRole('button', {
        name: 'Choose the file .env for api',
      }),
    );
    expect(within(card).queryByRole('status')).toBeNull();
    await userEvent.click(
      within(card).getByRole('button', {
        name: 'It is a folder: choose .env for api',
      }),
    );
    expect(t.calls('project:chooseLocalFile')).toEqual([
      ['r-api', '.env', 'file'],
      ['r-api', '.env', 'folder'],
    ]);
    expect(await within(card).findByRole('status')).toHaveTextContent(
      'Kept on this computer. 2 links in it were left out.',
    );
  });

  it('says why main refused the file, in place', async () => {
    const t = setupTodos(reportOf([pages, apiHere, apiEnv]), {
      'project:chooseLocalFile': () => ({
        ok: false,
        reason: '.env is kept already.',
      }),
    });
    const s = await t.section();
    const card = await within(s).findByRole('group', {
      name: 'api needs .env',
    });
    await userEvent.click(
      within(card).getByRole('button', { name: /^Choose the file/ }),
    );
    expect(await within(card).findByRole('alert')).toHaveTextContent(
      '.env is kept already.',
    );
  });

  it('shows what every project needs too: git, and who you are in it', async () => {
    const t = setupTodos(allOk, {
      'setup:cached': () => ({
        checkedAt: '2026-12-25T10:00:00Z',
        checks: [
          { id: 'git', state: 'ok', detail: null, needed: true },
          { id: 'git-identity', state: 'missing', detail: null, needed: true },
          { id: 'node', state: 'missing', detail: null, needed: false },
        ],
      }),
    });
    const s = await t.section();
    const card = await within(s).findByRole('group', { name: 'Set up git' });
    expect(card).toHaveTextContent('Your name and email in git are not set.');
    expect(
      within(s).getByRole('heading', {
        name: '1 thing left to set up on this computer',
      }),
    ).toBeTruthy();
    await userEvent.click(within(card).getByRole('button', { name: 'Fix' }));
    expect(t.go).toHaveBeenCalledWith({ kind: 'computer', from: 'home' });
  });
});
