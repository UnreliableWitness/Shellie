import { act, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FetchState } from '../../../../shared/projectFetch';
import { useStore } from '../../../store';
import { setupSection } from '../../../test-helpers/projectComputerHarness';
import { ProjectComputer } from './ProjectComputer';

// The setup fix panel's terminal: a stand-in, as in the setup list's own tests.
vi.mock('../../TerminalView', () => ({
  TerminalView: ({ terminalId }: { terminalId: string }) => (
    <div data-testid="terminal">{terminalId}</div>
  ),
}));
import {
  apiCommands,
  apiEnv,
  apiFork,
  apiHere,
  apiGo,
  apiMaven,
  apiNode,
  missing,
  NODE_FIX,
  botsWait,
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

afterEach(() => useStore.setState({ connectionId: null }));

const lineOf = (s: HTMLElement, text: string) =>
  within(s).getByText(text).closest('li')!;

describe('This computer: fixes', () => {
  it('fetches a repository that is not here with the fetch row', async () => {
    const user = userEvent.setup();
    const t = setupSection(missing);
    const s = await t.section();
    await user.click(
      await within(s).findByRole('button', { name: 'Fetch web' }),
    );
    expect(t.calls('project:fetch')).toEqual([['c1', [WEB]]]);
  });

  // The lines and fetch states main sends together (pinned in src/main/projects/projectReport.test.ts).
  it('keeps the fetch row with its progress and Cancel while the fetch waits and runs, and says it is being fetched', async () => {
    const user = userEvent.setup();
    const waiting: Record<string, FetchState> = { [WEB]: { state: 'waiting' } };
    const t = setupSection(reportOf([pages, webWaiting]), {}, waiting);
    const s = await t.section();
    expect(
      await within(s).findByText('1 repository is being fetched.'),
    ).toBeTruthy();
    let row = lineOf(s, webWaiting.text);
    expect(within(row).getByText('Waiting to fetch')).toBeTruthy();
    expect(within(row).getByText(/^Being fetched: /)).toBeTruthy();

    t.view.rerender(
      <ProjectComputer
        {...t.props}
        fetches={{
          [WEB]: { state: 'fetching', step: 'receiving', percent: 30 },
        }}
      />,
    );
    await t.rebuilt(reportOf([pages, webFetching]));
    row = lineOf(s, webFetching.text);
    expect(within(row).getByText('Downloading 30%')).toBeTruthy();
    await user.click(
      within(row).getByRole('button', { name: 'Cancel fetching web' }),
    );
    expect(t.calls('project:fetchCancel')).toEqual([['c1', WEB]]);
    expect(within(s).queryByText(/could not be checked/)).toBeNull();
  });

  it('a failed fetch says why and offers Try again', async () => {
    const user = userEvent.setup();
    const t = setupSection(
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
    expect(await within(s).findByText('1 thing needs you.')).toBeTruthy();
    const row = lineOf(s, webFailed.text);
    // The reason once, under the line, and it stays across a rebuild of the report.
    expect(
      within(s).getAllByText(/The sign-in cannot read web\./),
    ).toHaveLength(1);
    await t.rebuilt(reportOf([pages, webFailed]));
    expect(
      within(s).getAllByText(/The sign-in cannot read web\./),
    ).toHaveLength(1);
    await user.click(
      within(row).getByRole('button', { name: 'Try again to fetch web' }),
    );
    expect(t.calls('project:fetch')).toEqual([['c1', [WEB]]]);
  });

  it('installs a tool Shellie can install with the setup fix panel', async () => {
    const user = userEvent.setup();
    const t = setupSection(missing, {
      'setup:cached': () => SETUP_WITH_NODE_MISSING,
      'setup:fixes': () => [NODE_FIX],
    });
    const s = await t.section();
    const node = (await within(s).findByText(apiNode.text)).closest('li')!;
    await user.click(
      await within(node).findByRole('button', { name: 'Install' }),
    );
    expect(t.calls('setup:run')).toEqual([
      [[{ checkId: 'node', wayId: 'brew' }]],
    ]);
    expect(t.actions()).toContainEqual({
      action: 'project-computer-fix',
      fix: 'setup-fix',
    });
  });

  it('an install from here, in the real event order, makes no report call: main rebuilds and says so', async () => {
    const user = userEvent.setup();
    const t = setupSection(missing, {
      'setup:cached': () => SETUP_WITH_NODE_MISSING,
      'setup:fixes': () => [NODE_FIX],
      'setup:run': () => ({
        id: 't1',
        kind: 'shell' as const,
        label: 'Install',
      }),
    });
    const s = await t.section();
    const node = (await within(s).findByText(apiNode.text)).closest('li')!;
    await user.click(
      await within(node).findByRole('button', { name: 'Install' }),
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
    // As SetupFixes runs it: the step's recheck (setup:changed) while the run still says running, then the end.
    await act(async () => {
      fixState(true);
      t.fake.emit('setup:changed', nodeOk);
      fixState(false);
      await Promise.resolve();
    });
    // Later setup changes, with the finished panel still open: still nothing asked.
    for (let i = 0; i < 3; i++)
      await act(async () => {
        t.fake.emit('setup:changed', { ...nodeOk });
        await Promise.resolve();
      });
    await new Promise((r) => setTimeout(r, 20));
    expect(reportCalls()).toBe(before);
    // Main rebuilt the report: the card follows it.
    await t.rebuilt(reportOf([pages, { ...apiNode, state: 'ok', fix: null }]));
    expect(t.calls('project:report').length).toBe(before + 1);
    expect(
      t
        .calls('project:report')
        .some((a) => (a[1] as { fresh?: boolean })?.fresh),
    ).toBe(false);
  });

  it('setup events alone never make the screen ask for a report', async () => {
    const t = setupSection(missing, {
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
    const t = setupSection(missing);
    const s = await t.section();
    const node = (await within(s).findByText(apiNode.text)).closest('li')!;
    await user.click(
      within(node).getByRole('button', { name: 'Open This computer' }),
    );
    expect(t.go).toHaveBeenCalledWith({ kind: 'computer', from: 'home' });
  });

  it('links to the install page of a tool Shellie does not install', async () => {
    const user = userEvent.setup();
    const t = setupSection(missing, { 'shell:openExternal': () => undefined });
    const s = await t.section();
    const go = (await within(s).findByText(apiGo.text)).closest('li')!;
    await user.click(within(go).getByRole('link', { name: /How to get it/ }));
    expect(t.calls('shell:openExternal')).toEqual([['https://go.dev/dl/']]);
    expect(within(go).queryByRole('status')).toBeNull();
  });

  it('takes the install page from Shellie’s table by the tool’s id, never from the line', async () => {
    const user = userEvent.setup();
    const t = setupSection(
      reportOf([
        { ...apiGo, text: 'Go, from a page that says https://evil.example/' },
      ]),
      { 'shell:openExternal': () => undefined },
    );
    const s = await t.section();
    const go = (await within(s).findByText(/^Go, from a page/)).closest('li')!;
    const link = within(go).getByRole('link', { name: /How to get it/ });
    expect(link.getAttribute('href')).toBe('https://go.dev/dl/');
    await user.click(link);
    expect(t.calls('shell:openExternal')).toEqual([['https://go.dev/dl/']]);
  });

  it('says so in place when the page could not be opened', async () => {
    const user = userEvent.setup();
    const t = setupSection(missing, {
      'shell:openExternal': () => {
        throw new Error('Opening https://go.dev/dl/ is not allowed');
      },
    });
    const s = await t.section();
    const go = (await within(s).findByText(apiGo.text)).closest('li')!;
    await user.click(within(go).getByRole('link', { name: /How to get it/ }));
    expect(
      await within(go).findByText(
        'Shellie could not open this page. Look it up in your browser.',
      ),
    ).toBeTruthy();
  });

  it('has no link for a tool that is not in Shellie’s table', async () => {
    const t = setupSection(
      reportOf([
        {
          ...apiGo,
          id: 'need:x:rust',
          fix: { kind: 'get-tool', toolId: 'rust' },
        },
      ]),
    );
    const s = await t.section();
    const l = (await within(s).findByText(apiGo.text)).closest('li')!;
    expect(within(l).queryByRole('link')).toBeNull();
  });

  it('has no fix for a line to check yourself', async () => {
    const t = setupSection(missing);
    const s = await t.section();
    const maven = (await within(s).findByText(apiMaven.text)).closest('li')!;
    expect(within(maven).queryByRole('button')).toBeNull();
    expect(within(maven).queryByRole('link')).toBeNull();
  });

  it('signs in through the connection in Settings', async () => {
    const user = userEvent.setup();
    const t = setupSection(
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
    await user.click(await within(s).findByRole('button', { name: 'Sign in' }));
    expect(t.go).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'settings',
        scope: 'project',
        connectionId: 'c1',
      }),
    );
  });

  it('authorises single sign-on on GitHub with the line’s link', async () => {
    const t = setupSection(
      reportOf([
        {
          ...signIn,
          state: 'refused',
          text: 'Authorise the token for acme.',
          fix: { kind: 'link', url: 'https://github.com/orgs/acme/sso' },
        },
      ]),
    );
    const s = await t.section();
    expect(
      await within(s).findByRole('link', { name: /Authorise on GitHub/ }),
    ).toBeTruthy();
  });

  it('shows nothing more for pages that do not fit: the cards below say it', async () => {
    const t = setupSection(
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
    const l = (
      await within(s).findByText('The project page does not fit its form.')
    ).closest('li')!;
    expect(within(l).queryByRole('button')).toBeNull();
  });

  it('takes the person to the bots with Look at it, for one bot', async () => {
    const user = userEvent.setup();
    const t = setupSection(missing);
    const s = await t.section();
    await user.click(
      // One bot expected: "it".
      await within(s).findByRole('button', { name: 'Look at it' }),
    );
    expect(useStore.getState().connectionId).toBe('c1');
    expect(t.go).toHaveBeenCalledWith({ kind: 'bot', botId: 'triage' });
  });

  it('says Look at them when the project expects more than one bot', async () => {
    const t = setupSection(
      reportOf([
        pages,
        {
          ...botsWait,
          fix: { kind: 'bots', expected: 2 },
          text: 'The 2 bots the project expects wait for you to look at them.',
        },
      ]),
    );
    const s = await t.section();
    // Ready: folded; the bots line is under Show what was checked.
    await userEvent.click(
      await within(s).findByRole('button', { name: 'Show what was checked' }),
    );
    await userEvent.click(
      await within(s).findByRole('button', { name: 'Look at them' }),
    );
    expect(t.go).toHaveBeenCalledWith({ kind: 'bots' });
  });

  it('asks in place about a fork: This is the right folder remembers the address the line names', async () => {
    const user = userEvent.setup();
    const t = setupSection(reportOf([pages, apiFork]), {
      'repos:acceptRemote': (id) => ({ id }) as never,
    });
    const s = await t.section();
    expect(
      await within(s).findByText('Is this the right folder?'),
    ).toBeTruthy();
    await user.click(
      within(s).getByRole('button', { name: 'This is the right folder' }),
    );
    expect(t.calls('repos:acceptRemote')).toEqual([
      ['r-api', 'github.com/me/api'],
    ]);
    expect(t.actions()).toContainEqual({
      action: 'project-computer-fix',
      fix: 'confirm-fork',
    });
  });

  it('adds the folder that has the page’s address with the folder picker, then Add repository', async () => {
    const user = userEvent.setup();
    const t = setupSection(reportOf([pages, apiFork]), {
      'repos:pickFolder': () => '/code/api',
    });
    const s = await t.section();
    await user.click(
      await within(s).findByRole('button', {
        name: 'Add the folder that has the address of api',
      }),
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

  it('says why This is the right folder was refused', async () => {
    const user = userEvent.setup();
    const t = setupSection(reportOf([pages, apiFork]), {
      'repos:acceptRemote': () => {
        throw new Error('The folder of api no longer has that address.');
      },
    });
    const s = await t.section();
    await user.click(
      await within(s).findByRole('button', {
        name: 'This is the right folder',
      }),
    );
    expect((await within(s).findByRole('alert')).textContent).toContain(
      'no longer has that address',
    );
  });

  it('a missing repository with no fetch asked yet offers Fetch, not progress', async () => {
    const t = setupSection(reportOf([pages, webMissing]));
    const s = await t.section();
    const row = (await within(s).findByText(webMissing.text)).closest('li')!;
    expect(within(row).getByRole('button', { name: 'Fetch web' })).toBeTruthy();
    expect(within(row).queryByText('Waiting to fetch')).toBeNull();
  });
});

describe('This computer: commands that wait', () => {
  it('sits under its repository, needs the person, and opens the Review in place', async () => {
    const t = setupSection(reportOf([pages, apiHere, apiCommands]), {
      'project:commands': () => ({
        name: 'api',
        state: 'waiting',
        old: { setup: ['old'], run: null, apm: null },
        next: { setup: ['new'], run: null, apm: null },
      }),
    });
    const s = await t.section();
    expect(await within(s).findByText('1 thing needs you.')).toBeTruthy();
    const row = lineOf(s, "api's commands changed.");
    expect(row.className).toContain('is-problem');
    expect(within(row).getByText(/^Needs you: /)).toBeTruthy();
    await userEvent.click(
      within(row).getByRole('button', { name: "Review api's commands" }),
    );
    await userEvent.click(
      await within(row).findByRole('button', { name: 'Accept' }),
    );
    expect(t.calls('project:acceptCommands')).toEqual([
      ['r-api', { setup: ['new'], run: null, apm: null }],
    ]);
    expect(t.actions()).toContainEqual({
      action: 'project-computer-fix',
      fix: 'review-commands',
    });
    expect(t.actions()).toContainEqual({
      action: 'project-commands-accept',
      outcome: 'done',
    });
  });
});

describe('This computer: local files', () => {
  it('sits under its repository; the file is chosen in main, or a folder instead', async () => {
    const answers = [null, { ok: true as const, links: 2 }];
    const t = setupSection(reportOf([pages, apiHere, apiEnv]), {
      'project:chooseLocalFile': () => answers.shift() ?? null,
    });
    const s = await t.section();
    expect(await within(s).findByText('1 thing needs you.')).toBeTruthy();
    const row = lineOf(s, 'api needs .env: choose the file');
    expect(row.className).toContain('is-problem');
    // Cancelled: the choice stays.
    await userEvent.click(
      within(row).getByRole('button', { name: 'Choose the file .env for api' }),
    );
    expect(within(row).queryByRole('status')).toBeNull();
    await userEvent.click(
      within(row).getByRole('button', {
        name: 'It is a folder: choose .env for api',
      }),
    );
    expect(t.calls('project:chooseLocalFile')).toEqual([
      ['r-api', '.env', 'file'],
      ['r-api', '.env', 'folder'],
    ]);
    expect(await within(row).findByRole('status')).toHaveTextContent(
      'Kept on this computer. 2 links in it were left out.',
    );
    expect(t.actions()).toContainEqual({
      action: 'project-computer-fix',
      fix: 'choose-file',
    });
  });

  it('says why main refused, in place', async () => {
    const t = setupSection(reportOf([pages, apiHere, apiEnv]), {
      'project:chooseLocalFile': () => ({
        ok: false,
        reason: '.env is kept already.',
      }),
    });
    const row = lineOf(await t.section(), 'api needs .env: choose the file');
    await userEvent.click(
      within(row).getByRole('button', { name: /^Choose the file/ }),
    );
    expect(await within(row).findByRole('alert')).toHaveTextContent(
      '.env is kept already.',
    );
  });
});
