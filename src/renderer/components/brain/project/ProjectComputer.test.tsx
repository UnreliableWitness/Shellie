import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FetchState } from '../../../../shared/projectFetch';
import type {
  ProjectReport,
  ReportLine,
} from '../../../../shared/projectReport';
import type { SetupFix, SetupReport } from '../../../../shared/setup';
import { useStore } from '../../../store';
import {
  installFakeApi,
  type FakeHandlers,
} from '../../../test-helpers/fakeApi';
import {
  ComputerSummary,
  computerSummary,
  groupLines,
  ProjectComputer,
} from './ProjectComputer';

const API = 'dev.azure.com/acme/shop/api';
const WEB = 'dev.azure.com/acme/shop/web';

const line = (over: Partial<ReportLine> & { id: string }): ReportLine => ({
  about: 'pages',
  state: 'ok',
  text: over.id,
  fix: null,
  ...over,
});

const pages = line({
  id: 'pages',
  text: 'The project page and its 2 repository pages fit their form.',
});
const signIn = line({
  id: 'sign-in',
  about: 'sign-in',
  text: 'Signed in to acme/Shop on Azure DevOps.',
});
const apiHere = line({
  id: `repo:${API}`,
  about: 'repository',
  repository: 'api',
  text: 'api is here.',
});
const webMissing = line({
  id: `repo:${WEB}`,
  about: 'repository',
  repository: 'web',
  state: 'missing',
  text: 'web is not on this computer.',
  fix: { kind: 'fetch', identity: WEB },
});
const apiNode = line({
  id: `need:${API}:node`,
  about: 'need',
  repository: 'api',
  state: 'missing',
  text: 'api needs Node 20 or newer. Node is not on this computer.',
  fix: { kind: 'setup-fix', checkId: 'node' },
});
const apiGo = line({
  id: `need:${API}:go`,
  about: 'need',
  repository: 'api',
  state: 'missing',
  text: 'api needs Go 1.22 or newer. Go is not on this computer.',
  fix: { kind: 'link', url: 'https://go.dev/dl/' },
});
const apiMaven = line({
  id: `need:${API}:maven`,
  about: 'need',
  repository: 'api',
  state: 'self-check',
  text: 'Check this yourself: maven 3.9.',
});
const agent = line({
  id: 'agent',
  about: 'agent',
  text: 'Claude Code is installed and signed in.',
});
const bots = line({
  id: 'bots',
  about: 'bots',
  text: '1 of the 2 bots the project expects is set up here.',
  fix: { kind: 'bots' },
});

const reportOf = (lines: ReportLine[]): ProjectReport => ({
  connectionId: 'c1',
  at: '2026-12-21T10:00:00.000Z',
  lines,
  summary: 'ok',
});
const allOk = reportOf([pages, signIn, apiHere, agent]);
const missing = reportOf([
  pages,
  signIn,
  apiHere,
  webMissing,
  apiNode,
  apiGo,
  apiMaven,
  agent,
  bots,
]);

const NODE_FIX: SetupFix = {
  checkId: 'node',
  kind: 'install',
  ways: [{ id: 'brew', label: 'Homebrew', commandLine: 'brew install node' }],
  manualUrl: 'https://nodejs.org',
} as SetupFix;
const SETUP_WITH_NODE_MISSING: SetupReport = {
  checkedAt: '2026-12-21T10:00:00.000Z',
  checks: [
    { id: 'git', state: 'ok', detail: '2.45.0', needed: true },
    { id: 'node', state: 'missing', detail: null, needed: false },
  ],
};

afterEach(() => useStore.setState({ connectionId: null }));

function setup(
  report: ProjectReport | null,
  handlers: FakeHandlers = {},
  o: { fetches?: Record<string, FetchState>; remote?: string | null } = {},
) {
  let current = report;
  const fake = installFakeApi({
    'project:report': () => current,
    ...handlers,
  });
  const go = vi.fn();
  useStore.setState({ go });
  render(
    <ProjectComputer
      connectionId="c1"
      brainId="b1"
      fetches={o.fetches ?? {}}
      remoteOf={() => (o.remote === undefined ? 'github.com/me/api' : o.remote)}
    />,
  );
  const section = () => screen.findByRole('region', { name: 'This computer' });
  /** Main built the report again. */
  const rebuilt = async (next: ProjectReport | null) => {
    current = next;
    await act(async () => {
      fake.emit('project:reportChanged', { connectionId: 'c1' });
      await Promise.resolve();
    });
  };
  const actions = () =>
    fake.tracked
      .filter((t) => t.type === 'event' && t.name === 'brain.screen.action')
      .map((t) => (t as { props?: Record<string, string> }).props);
  const calls = (channel: string) =>
    fake.calls.filter((c) => c.channel === channel).map((c) => c.args);
  return { fake, go, section, rebuilt, actions, calls };
}

describe('computerSummary', () => {
  it('is ready and folded when every line is ok', () => {
    expect(computerSummary(allOk)).toEqual({
      text: 'Ready to work on this project.',
      open: false,
    });
  });
  it('counts the missing lines, never a line the person checks themselves', () => {
    expect(computerSummary(missing)).toEqual({
      text: '3 things are missing.',
      open: true,
    });
    expect(computerSummary(reportOf([pages, webMissing])).text).toBe(
      '1 thing is missing.',
    );
  });
  it('says what could not be checked, and stays ready with only lines to check yourself', () => {
    expect(
      computerSummary(
        reportOf([pages, { ...signIn, state: 'unknown' }, apiMaven]),
      ),
    ).toEqual({ text: '1 thing could not be checked.', open: true });
    expect(computerSummary(reportOf([pages, apiMaven]))).toEqual({
      text: 'Ready to work on this project.',
      open: false,
    });
  });
});

describe('groupLines', () => {
  it('puts each repository once with its needs under it, in groups', () => {
    const g = groupLines(missing.lines);
    expect(g.project.map((l) => l.id)).toEqual(['pages', 'sign-in']);
    expect(
      g.repositories.map((r) => [r.line?.id, r.needs.map((n) => n.id)]),
    ).toEqual([
      [`repo:${API}`, [apiNode.id, apiGo.id, apiMaven.id]],
      [`repo:${WEB}`, []],
    ]);
    expect(g.agent).toEqual([agent]);
    expect(g.bots).toEqual([bots]);
  });
});

describe('ProjectComputer', () => {
  it('folds to its summary when everything is ready, and opens on request', async () => {
    const user = userEvent.setup();
    const t = setup(allOk);
    const s = await t.section();
    expect(
      await within(s).findByText('Ready to work on this project.'),
    ).toBeTruthy();
    expect(within(s).queryByText('api is here.')).toBeNull();
    await user.click(within(s).getByRole('button', { name: 'Show' }));
    expect(within(s).getByText('api is here.')).toBeTruthy();
    expect(
      within(s).getByText(
        'Shellie checks sign-ins, repositories and the tools it knows. It runs nothing a page names.',
      ),
    ).toBeTruthy();
    await user.click(within(s).getByRole('button', { name: 'Hide' }));
    expect(within(s).queryByText('api is here.')).toBeNull();
  });

  it('opens when something is missing, with the lines grouped and marked', async () => {
    const t = setup(missing);
    const s = await t.section();
    expect(await within(s).findByText('3 things are missing.')).toBeTruthy();
    const groups = within(s)
      .getAllByRole('group')
      .map((g) => g.getAttribute('aria-label'));
    expect(groups).toEqual(['Project', 'Repositories', 'Agent', 'Bots']);
    const repos = within(s).getByRole('group', { name: 'Repositories' });
    // api, then its three needs, then web.
    expect(
      within(repos)
        .getAllByRole('listitem')
        .filter((li) => li.classList.contains('setup-line'))
        .map((li) => li.querySelector('.setup-line-body > div')?.textContent),
    ).toEqual([
      'api is here.',
      apiNode.text,
      apiGo.text,
      'Check this yourself: maven 3.9.',
      'web is not on this computer.',
    ]);
    const mark = (text: string) =>
      within(s).getByText(text).closest('li')!.querySelector('.setup-mark')!;
    expect(mark('api is here.').className).toContain('is-ok');
    expect(mark(apiNode.text).className).toContain('is-problem');
    expect(mark('Check this yourself: maven 3.9.').className).toContain(
      'is-self',
    );
    expect(mark('Check this yourself: maven 3.9.').className).not.toContain(
      'is-problem',
    );
  });

  it('can be folded while something is missing', async () => {
    const user = userEvent.setup();
    const t = setup(missing);
    const s = await t.section();
    await within(s).findByText(apiNode.text);
    await user.click(within(s).getByRole('button', { name: 'Hide' }));
    expect(within(s).queryByText(apiNode.text)).toBeNull();
    expect(within(s).getByText('3 things are missing.')).toBeTruthy();
  });

  it('marks a line that could not be checked with the quiet ring, and opens for it', async () => {
    const t = setup(
      reportOf([pages, { ...signIn, state: 'unknown', text: 'Not checked.' }]),
    );
    const s = await t.section();
    expect(
      await within(s).findByText('1 thing could not be checked.'),
    ).toBeTruthy();
    const mark = within(s)
      .getByText('Not checked.')
      .closest('li')!
      .querySelector('.setup-mark')!;
    expect(mark.className).toBe('setup-mark');
  });

  it('Check again asks for a fresh report, says it is checking and keeps the old lines meanwhile', async () => {
    const user = userEvent.setup();
    let answer!: (r: ProjectReport) => void;
    const t = setup(missing, {
      'project:report': (_id, o) =>
        o?.fresh ? new Promise<ProjectReport>((r) => (answer = r)) : missing,
    });
    const s = await t.section();
    await within(s).findByText(apiNode.text);
    await user.click(within(s).getByRole('button', { name: 'Check again' }));
    expect(t.calls('project:report').at(-1)).toEqual(['c1', { fresh: true }]);
    const checking = within(s).getByRole('button', { name: 'Checking…' });
    expect(checking).toBeDisabled();
    expect(within(s).getByText(apiNode.text)).toBeTruthy();
    await act(async () => answer(allOk));
    expect(
      await within(s).findByRole('button', { name: 'Check again' }),
    ).toBeEnabled();
    expect(t.actions()).toContainEqual({ action: 'project-computer-again' });
  });

  it('follows a rebuilt report', async () => {
    const t = setup(missing);
    const s = await t.section();
    await within(s).findByText('3 things are missing.');
    await t.rebuilt(allOk);
    expect(
      await within(s).findByText('Ready to work on this project.'),
    ).toBeTruthy();
  });

  it('says one quiet sentence when the project has no page', async () => {
    setup(null);
    expect(
      await screen.findByText(
        'Once the project page is in the brain, Shellie checks what this computer needs for it.',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'This computer' })).toBeNull();
  });

  it('says when the report could not be read, with Check again', async () => {
    setup(null, {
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
      <ProjectComputer
        connectionId={null}
        brainId="b1"
        fetches={{}}
        remoteOf={() => null}
      />,
    );
    expect(container.textContent).toBe('');
    expect(fake.calls.some((c) => c.channel === 'project:report')).toBe(false);
  });

  describe('fixes', () => {
    it('fetches a repository that is not here with the fetch row', async () => {
      const user = userEvent.setup();
      const t = setup(missing);
      const s = await t.section();
      await user.click(
        await within(s).findByRole('button', { name: 'Fetch web' }),
      );
      expect(t.calls('project:fetch')).toEqual([['c1', [WEB]]]);
    });

    it('shows a fetch under way with the fetch row', async () => {
      const t = setup(
        missing,
        {},
        {
          fetches: {
            [WEB]: { state: 'fetching', step: 'receiving', percent: 30 },
          },
        },
      );
      const s = await t.section();
      expect(await within(s).findByText('Downloading 30%')).toBeTruthy();
    });

    it('installs a tool Shellie can install with the setup fix panel', async () => {
      const user = userEvent.setup();
      const t = setup(missing, {
        'setup:cached': () => SETUP_WITH_NODE_MISSING,
        'setup:fixes': () => [NODE_FIX],
      });
      const s = await t.section();
      const nodeLine = (await within(s).findByText(apiNode.text)).closest(
        'li',
      )!;
      await user.click(
        await within(nodeLine).findByRole('button', { name: 'Install' }),
      );
      expect(t.calls('setup:run')).toEqual([
        [[{ checkId: 'node', wayId: 'brew' }]],
      ]);
      expect(t.actions()).toContainEqual({
        action: 'project-computer-fix',
        fix: 'setup-fix',
      });
    });

    it('opens This computer for a setup fix it does not know', async () => {
      const user = userEvent.setup();
      const t = setup(missing);
      const s = await t.section();
      const nodeLine = (await within(s).findByText(apiNode.text)).closest(
        'li',
      )!;
      await user.click(
        within(nodeLine).getByRole('button', { name: 'Open This computer' }),
      );
      expect(t.go).toHaveBeenCalledWith({ kind: 'computer', from: 'home' });
    });

    it('links to the install page of a tool Shellie does not install', async () => {
      const user = userEvent.setup();
      const t = setup(missing, { 'shell:openExternal': () => undefined });
      const s = await t.section();
      const goLine = (await within(s).findByText(apiGo.text)).closest('li')!;
      await user.click(
        within(goLine).getByRole('link', { name: /How to get it/ }),
      );
      expect(t.calls('shell:openExternal')).toEqual([['https://go.dev/dl/']]);
    });

    it('has no fix for a line to check yourself', async () => {
      const t = setup(missing);
      const s = await t.section();
      const maven = (
        await within(s).findByText('Check this yourself: maven 3.9.')
      ).closest('li')!;
      expect(within(maven).queryByRole('button')).toBeNull();
      expect(within(maven).queryByRole('link')).toBeNull();
    });

    it('signs in through the connection in Settings', async () => {
      const user = userEvent.setup();
      const t = setup(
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
      await user.click(
        await within(s).findByRole('button', { name: 'Sign in' }),
      );
      expect(t.go).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: 'settings',
          scope: 'project',
          connectionId: 'c1',
        }),
      );
    });

    it('authorises single sign-on on GitHub with the line’s link', async () => {
      const t = setup(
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
      const t = setup(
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

    it('takes the person to the bots with Look at them', async () => {
      const user = userEvent.setup();
      const t = setup(missing);
      const s = await t.section();
      await user.click(
        await within(s).findByRole('button', { name: 'Look at them' }),
      );
      expect(useStore.getState().connectionId).toBe('c1');
      expect(t.go).toHaveBeenCalledWith({ kind: 'bot-setup' });
    });

    const fork = line({
      id: `repo:${API}`,
      about: 'repository',
      repository: 'api',
      state: 'refused',
      text: 'api is in your own folder, but its address is github.com/me/api, not dev.azure.com/acme/shop/api.',
      fix: { kind: 'confirm-fork', repoId: 'r-api' },
    });

    it('asks in place about a fork: This is the right folder remembers its address', async () => {
      const user = userEvent.setup();
      const t = setup(reportOf([pages, fork]), {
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

    it('chooses another folder for a fork with the folder picker, then Add repository', async () => {
      const user = userEvent.setup();
      const t = setup(reportOf([pages, fork]), {
        'repos:pickFolder': () => '/code/api',
      });
      const s = await t.section();
      await user.click(
        await within(s).findByRole('button', { name: 'Choose the folder' }),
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

    it('offers only Choose the folder when the folder’s address is not known here', async () => {
      const t = setup(reportOf([pages, fork]), {}, { remote: null });
      const s = await t.section();
      expect(
        await within(s).findByRole('button', { name: 'Choose the folder' }),
      ).toBeTruthy();
      expect(
        within(s).queryByRole('button', { name: 'This is the right folder' }),
      ).toBeNull();
    });

    it('says why This is the right folder was refused', async () => {
      const user = userEvent.setup();
      const t = setup(reportOf([pages, fork]), {
        'repos:acceptRemote': () => {
          throw new Error('That repository is gone.');
        },
      });
      const s = await t.section();
      await user.click(
        await within(s).findByRole('button', {
          name: 'This is the right folder',
        }),
      );
      expect((await within(s).findByRole('alert')).textContent).toContain(
        'That repository is gone.',
      );
    });
  });
});

describe('ComputerSummary', () => {
  it('shows the summary and See what is missing, which opens the Project view', async () => {
    const user = userEvent.setup();
    const fake = installFakeApi({ 'project:report': () => missing });
    const go = vi.fn();
    useStore.setState({ go });
    render(<ComputerSummary connectionId="c1" brainId="b1" seeMissing />);
    expect(
      await screen.findByText('This computer: 3 things are missing.'),
    ).toBeTruthy();
    await user.click(
      screen.getByRole('button', { name: 'See what is missing' }),
    );
    expect(go).toHaveBeenCalledWith({
      kind: 'brain',
      brainId: 'b1',
      focus: 'project',
    });
    expect(
      fake.tracked.some(
        (t) =>
          t.type === 'event' &&
          (t as { props?: { action?: string } }).props?.action ===
            'project-computer-open',
      ),
    ).toBe(true);
  });

  it('offers nothing to see when the computer is ready', async () => {
    installFakeApi({ 'project:report': () => allOk });
    render(<ComputerSummary connectionId="c1" brainId="b1" seeMissing />);
    expect(
      await screen.findByText('This computer: Ready to work on this project.'),
    ).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('says one quiet sentence without a project page', async () => {
    installFakeApi({ 'project:report': () => null });
    render(<ComputerSummary connectionId="c1" brainId="b1" />);
    expect(
      await screen.findByText(
        'Once the project page is in the brain, Shellie checks what this computer needs for it.',
      ),
    ).toBeTruthy();
  });
});
