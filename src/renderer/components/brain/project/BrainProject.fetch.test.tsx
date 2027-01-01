import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FetchState } from '../../../../shared/projectFetch';
import type { ProjectView } from '../../../../shared/projectView';
import type { Repo, TaskView } from '../../../../shared/types';
import { NO_WORK } from '../../../../shared/workAtRisk';
import { useStore } from '../../../store';
import {
  callsOf,
  installFakeApi,
  type FakeHandlers,
} from '../../../test-helpers/fakeApi';
import {
  projectView,
  repoFacts,
  viewRepo,
} from '../../../test-helpers/projectViewFixture';
import { partMap, partOf } from '../../../test-helpers/projectScreen';
import { BrainProject } from './BrainProject';

const API = 'dev.azure.com/acme/shop/api';
const WEB = 'dev.azure.com/acme/shop/web';

const notHere = viewRepo({ here: 'not-here' });
const web = viewRepo({
  name: 'web',
  path: 'wiki/shellie-repo-web.md',
  facts: repoFacts({ address: 'https://dev.azure.com/acme/Shop/_git/web' }),
  here: 'added',
  repoId: 'r-web',
});
const ownRepo = (over: Partial<Repo> = {}): Repo =>
  ({
    id: 'r-web',
    name: 'web',
    path: '/code/web',
    managed: false,
    connectionId: 'c1',
    ...over,
  }) as Repo;

afterEach(() => useStore.setState({ repos: [], tasks: [] }));

function setup(
  view: ProjectView,
  handlers: FakeHandlers = {},
  connectionId: string | null = 'c1',
) {
  let states: Record<string, FetchState> = {};
  let reads = 0;
  const fake = installFakeApi({
    'brain:project:get': () => {
      reads += 1;
      return view;
    },
    'project:fetchStates': () => states,
    ...handlers,
  });
  render(
    <BrainProject
      brainId="b1"
      connectionId={connectionId}
      templatesVersion={20}
      onOpenPage={vi.fn()}
      onUpdateSkills={vi.fn()}
    />,
  );
  /** Main says the fetches changed. */
  const push = async (next: Record<string, FetchState>) => {
    states = next;
    await act(async () => {
      fake.emit('project:fetchChanged', { connectionId: 'c1', states });
      await Promise.resolve();
    });
  };
  const actions = () =>
    fake.tracked
      .filter((t) => t.type === 'event' && t.name === 'brain.screen.action')
      .map((t) => (t as { props?: { action?: string } }).props?.action);
  return { fake, push, reads: () => reads, actions };
}
const card = (name: string) => partOf(name);

describe('BrainProject: fetching', () => {
  it('fetches a repository that is not here, shows its progress with Cancel, a failure with Try again, and reads the view again when done', async () => {
    const user = userEvent.setup();
    const t = setup(projectView({ repositories: [notHere] }));
    const api = await card('api');
    await user.click(within(api).getByRole('button', { name: 'Download api' }));
    expect(callsOf(t.fake.calls, 'project:fetch')).toEqual([['c1', [API]]]);

    await t.push({
      [API]: { state: 'fetching', step: 'receiving', percent: 40 },
    });
    expect(await within(api).findByText('Downloading 40%')).toBeTruthy();
    expect(screen.getByRole('status')).toHaveTextContent('Downloading 1 part');
    await user.click(
      within(api).getByRole('button', { name: 'Cancel downloading api' }),
    );
    expect(callsOf(t.fake.calls, 'project:fetchCancel')).toEqual([['c1', API]]);

    await t.push({
      [API]: {
        state: 'failed',
        reason: 'unauthorized',
        message: 'The sign-in cannot read api.',
      },
    });
    expect(
      await within(api).findByText('The sign-in cannot read api.'),
    ).toBeTruthy();
    expect(screen.queryByText(/Downloading \d/)).toBeNull();
    await user.click(
      within(api).getByRole('button', { name: 'Try again to download api' }),
    );
    expect(callsOf(t.fake.calls, 'project:fetch')).toHaveLength(2);

    const before = t.reads();
    await t.push({
      [API]: {
        state: 'done',
        repoId: 'r1',
        note: 'The default branch main is gone; Shellie took develop.',
      },
    });
    await waitFor(() => expect(t.reads()).toBe(before + 1));
    expect(
      within(api).getByText(
        'The default branch main is gone; Shellie took develop.',
      ),
    ).toBeTruthy();
    // The states come with each event: asked once, on mount (before: once more on every event, four in all).
    expect(callsOf(t.fake.calls, 'project:fetchStates')).toHaveLength(1);
    expect(t.actions()).toEqual([
      'project-fetch',
      'project-fetch-cancel',
      'project-fetch-again',
    ]);
  });

  it('an empty repository that is not here can get its first commit', async () => {
    const user = userEvent.setup();
    const t = setup(projectView({ repositories: [notHere] }), {
      'project:firstCommit': () => undefined,
    });
    const api = await card('api');
    await t.push({
      [API]: { state: 'failed', reason: 'empty', message: 'No commit yet.' },
    });
    expect(
      within(api).getByText(/No commit yet\. Shellie can make the first one/),
    ).toBeVisible();
    const again = { name: 'Try again to download api' };
    expect(within(api).getByRole('button', again)).toBeVisible();
    await user.click(
      within(api).getByRole('button', {
        name: 'Make the first commit in api',
      }),
    );
    expect(callsOf(t.fake.calls, 'project:firstCommit')).toEqual([['c1', API]]);
    expect(t.actions()).toEqual(['project-first-commit']);
    await t.push({
      [API]: { state: 'fetching', step: 'first-commit', percent: null },
    });
    expect(within(api).getByText('Making the first commit')).toBeVisible();
  });

  it('a folder of the person’s own is not offered a first commit', async () => {
    useStore.setState({ repos: [ownRepo()] });
    const t = setup(projectView({ repositories: [web] }));
    const own = await card('web');
    await t.push({
      [WEB]: { state: 'failed', reason: 'empty', message: 'No commit yet.' },
    });
    expect(within(own).getByText('No commit yet.')).toBeVisible();
    expect(
      within(own).queryByRole('button', { name: /first commit/ }),
    ).toBeNull();
  });

  it('counts the fetches that wait or run in one quiet line', async () => {
    const t = setup(
      projectView({
        repositories: [
          notHere,
          { ...web, here: 'not-here', repoId: undefined },
        ],
      }),
    );
    await card('api');
    await t.push({
      [API]: { state: 'waiting' },
      [WEB]: { state: 'fetching', step: 'connecting', percent: null },
    });
    expect(await screen.findByText('Downloading 2 parts')).toBeTruthy();
    expect(screen.getByText('Waiting to download')).toBeTruthy();
    // Each part on the map says it is downloading; the chosen one says how far.
    expect(
      within(await partMap()).getByRole('button', { name: 'web' }),
    ).toHaveAccessibleDescription(expect.stringContaining('Downloading'));
    expect(within(await card('web')).getByText('Connecting')).toBeTruthy();
  });

  it('lets Shellie keep the person’s own repository: asks in place naming the work its copy will not have, then keeps it', async () => {
    const user = userEvent.setup();
    useStore.setState({ repos: [ownRepo()], tasks: [] });
    const t = setup(projectView({ repositories: [web] }), {
      'project:keepCheck': () => ({
        refusal: null,
        work: {
          ...NO_WORK,
          uncommitted: 3,
          settingsFile: true,
          unpushed: ['feature/x'],
          ignored: { count: 2, names: ['.env'] },
        },
        seen: 'seen-7',
      }),
    });
    const w = await card('web');
    expect(
      within(w).queryByRole('button', { name: 'Download web' }),
    ).toBeNull();
    // Outlined, like Use another folder beside it.
    expect(
      within(w).getByRole('button', { name: 'Let Shellie keep it' }),
    ).toHaveClass('btn btn-sm');
    expect(
      within(w).getByRole('button', { name: 'Let Shellie keep it' }),
    ).not.toHaveClass('btn-ghost');
    await user.click(
      within(w).getByRole('button', { name: 'Let Shellie keep it' }),
    );
    const ask = await within(w).findByRole('alertdialog');
    expect(ask).toHaveTextContent('Let Shellie keep its own copy of web?');
    expect(ask).toHaveTextContent(
      'Shellie’s settings file for this repository is not committed. Shellie’s copy will not have it.',
    );
    expect(ask).toHaveTextContent(
      '2 other files have changes that are not committed.',
    );
    expect(ask).toHaveTextContent(
      '2 files or folders git ignores are only there, such as .env.',
    );
    expect(ask).toHaveTextContent(
      'Branch feature/x has commits that are not pushed.',
    );
    // Never a path in the question.
    expect(ask.textContent).not.toContain('/code/web');
    await waitFor(() =>
      expect(
        within(ask).getByRole('button', { name: 'Let Shellie keep it' }),
      ).toBeEnabled(),
    );
    await user.click(
      within(ask).getByRole('button', { name: 'Let Shellie keep it' }),
    );
    expect(callsOf(t.fake.calls, 'project:keep')).toEqual([
      ['c1', 'r-web', 'seen-7'],
    ]);

    // A keep that failed is asked again (the folder may hold other work by now), then kept again.
    await t.push({
      [WEB]: {
        state: 'failed',
        reason: 'failed',
        message: 'web has 1 open task. Finish it first.',
      },
    });
    await user.click(
      await within(w).findByRole('button', {
        name: 'Try again to download web',
      }),
    );
    const again = await within(w).findByRole('alertdialog');
    await waitFor(() =>
      expect(
        within(again).getByRole('button', { name: 'Let Shellie keep it' }),
      ).toBeEnabled(),
    );
    await user.click(
      within(again).getByRole('button', { name: 'Let Shellie keep it' }),
    );
    expect(callsOf(t.fake.calls, 'project:keep')).toHaveLength(2);
    expect(callsOf(t.fake.calls, 'project:fetch')).toEqual([]);
    expect(t.actions()).toEqual([
      'project-keep',
      'project-keep-confirm',
      'project-fetch-again',
      'project-keep-confirm',
    ]);
  });

  it('names the old folder after a keep until the person dismisses it, also after a restart', async () => {
    const user = userEvent.setup();
    useStore.setState({
      repos: [ownRepo({ managed: true, keptFrom: '/code/web' })],
      tasks: [],
    });
    const t = setup(projectView({ repositories: [web] }));
    const w = await card('web');
    expect(
      within(w).getByText(
        /Shellie now uses its own copy of web. Your folder \/code\/web is left as it was/,
      ),
    ).toBeTruthy();
    await user.click(within(w).getByRole('button', { name: 'Dismiss' }));
    expect(callsOf(t.fake.calls, 'repos:dismissKept')).toEqual([['r-web']]);
  });

  it('says why Shellie cannot keep it when main refuses, and cancels the question without asking', async () => {
    const user = userEvent.setup();
    useStore.setState({ repos: [ownRepo()], tasks: [] });
    let refusal: string | null = 'web has no page in the project’s brain.';
    const t = setup(projectView({ repositories: [web] }), {
      'project:keepCheck': () => ({ refusal, work: null, seen: 's' }),
    });
    const w = await card('web');
    await user.click(
      within(w).getByRole('button', { name: 'Let Shellie keep it' }),
    );
    expect(await within(w).findByRole('alert')).toHaveTextContent(
      'web has no page in the project’s brain.',
    );
    refusal = null;
    await user.click(
      within(w).getByRole('button', { name: 'Let Shellie keep it' }),
    );
    const ask = await within(w).findByRole('alertdialog');
    await user.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(within(w).queryByRole('alertdialog')).toBeNull();
    expect(callsOf(t.fake.calls, 'project:keep')).toEqual([]);
  });

  it('leaves a page’s repository out on this computer, and fetches one left out at the join after all', async () => {
    const user = userEvent.setup();
    let out: string[] = [API];
    const t = setup(projectView({ repositories: [notHere] }), {
      'brain:project:leftOut': () => out,
      'brain:project:setLeftOut': (_b, id, o) => {
        out = o ? [...out, id] : out.filter((x) => x !== id);
        return out;
      },
    });
    const api = await card('api');
    // Left out at the join: said, with the way back.
    expect(
      await within(api).findByText('Left out on this computer'),
    ).toBeVisible();
    expect(
      within(api).queryByRole('button', { name: 'Download api' }),
    ).toBeNull();
    await user.click(
      within(api).getByRole('button', { name: 'Download api after all' }),
    );
    await waitFor(() =>
      expect(callsOf(t.fake.calls, 'brain:project:setLeftOut')).toEqual([
        ['b1', API, false],
      ]),
    );
    expect(callsOf(t.fake.calls, 'project:fetch')).toEqual([['c1', [API]]]);
    // Off the list: Fetch, and Leave out on this computer beside it, outlined like Fetch.
    const leaveOut = await within(api).findByRole('button', {
      name: 'Leave api out on this computer',
    });
    expect(leaveOut).not.toHaveClass('btn-ghost');
    await user.click(leaveOut);
    await waitFor(() =>
      expect(callsOf(t.fake.calls, 'brain:project:setLeftOut').at(-1)).toEqual([
        'b1',
        API,
        true,
      ]),
    );
    expect(
      await within(api).findByText('Left out on this computer'),
    ).toBeVisible();
  });

  it('a failed fetch offers Leave out on this computer beside Try again', async () => {
    const user = userEvent.setup();
    const t = setup(projectView({ repositories: [notHere] }), {
      'brain:project:leftOut': () => [],
      'brain:project:setLeftOut': (_b, id) => [id],
    });
    await t.push({
      [API]: { state: 'failed', reason: 'denied', message: 'Refused.' },
    });
    const api = await card('api');
    expect(
      await within(api).findByRole('button', {
        name: 'Try again to download api',
      }),
    ).toBeVisible();
    await user.click(
      within(api).getByRole('button', {
        name: 'Leave api out on this computer',
      }),
    );
    await waitFor(() =>
      expect(callsOf(t.fake.calls, 'brain:project:setLeftOut')).toEqual([
        ['b1', API, true],
      ]),
    );
  });

  it('a failed keep whose card can no longer be kept says so plainly on Try again, asking nothing', async () => {
    const user = userEvent.setup();
    useStore.setState({
      repos: [ownRepo()],
      tasks: [{ id: 't', repoId: 'r-web', status: 'ready' } as TaskView],
    });
    const t = setup(projectView({ repositories: [web] }));
    await t.push({
      [WEB]: { state: 'failed', reason: 'failed', message: 'It failed.' },
    });
    const w = await card('web');
    await user.click(
      await within(w).findByRole('button', {
        name: 'Try again to download web',
      }),
    );
    expect(await within(w).findByRole('alert')).toHaveTextContent(
      'Shellie cannot keep its own copy of web now.',
    );
    expect(callsOf(t.fake.calls, 'project:keepCheck')).toEqual([]);
  });

  it('offers nothing for Shellie’s own copy, a repository with an open task, or without a connection', async () => {
    useStore.setState({ repos: [ownRepo({ managed: true })], tasks: [] });
    const first = setup(projectView({ repositories: [web] }));
    let w = await card('web');
    expect(
      within(w).queryByRole('button', { name: /keep|Download/ }),
    ).toBeNull();
    first.fake.calls.length = 0;

    useStore.setState({
      repos: [ownRepo()],
      tasks: [{ id: 't', repoId: 'r-web', status: 'ready' } as TaskView],
    });
    document.body.innerHTML = '';
    setup(projectView({ repositories: [web] }));
    w = await card('web');
    expect(within(w).queryByRole('button', { name: /keep/ })).toBeNull();
    // Said in one quiet line, not hidden.
    expect(
      within(w).getByText(
        'This part is in a folder of your own. Shellie can keep its own copy once its open task is finished.',
      ),
    ).toBeVisible();

    document.body.innerHTML = '';
    setup(projectView({ repositories: [notHere] }), {}, null);
    const api = await card('api');
    expect(within(api).queryByRole('button', { name: /Download/ })).toBeNull();
  });
});

describe('BrainProject: This computer', () => {
  it('shows the report at the top of the view, and asks for it only once the view has shown', async () => {
    const fake = installFakeApi({
      'brain:project:get': () => projectView({ repositories: [notHere] }),
      'project:report': () => ({
        connectionId: 'c1',
        brainId: 'b1',
        at: '2026-12-21T10:00:00.000Z',
        summary: { text: '1 thing needs you.', open: true, toLookAt: true },
        lines: [
          {
            id: 'pages',
            about: 'pages',
            state: 'ok',
            text: 'The project page fits its form.',
            fix: null,
          },
          {
            id: `repo:${API}`,
            about: 'repository',
            repository: 'api',
            state: 'missing',
            text: 'api is not on this computer.',
            fix: { kind: 'fetch', identity: API },
          },
        ],
      }),
    });
    const props = {
      brainId: 'b1',
      connectionId: 'c1',
      templatesVersion: 20,
      onOpenPage: vi.fn(),
      onUpdateSkills: vi.fn(),
    };
    const { rerender } = render(<BrainProject {...props} hidden />);
    await card('api');
    expect(fake.calls.some((c) => c.channel === 'project:report')).toBe(false);

    rerender(<BrainProject {...props} />);
    const computer = await screen.findByRole('region', {
      name: 'This computer',
    });
    expect(
      await within(computer).findByText(
        '1 thing left to set up on this computer',
      ),
    ).toBeTruthy();
    // On top: above the map of the parts.
    const map = screen.getByRole('region', {
      name: 'How the parts fit together',
    });
    expect(
      computer.compareDocumentPosition(map) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('Leave out on a failed download to-do reaches the map and the part: Left out here, no Download, the header told', async () => {
    const user = userEvent.setup();
    let out: string[] = [];
    const onView = vi.fn();
    const fake = installFakeApi({
      'brain:project:get': () => projectView({ repositories: [notHere] }),
      'brain:project:leftOut': () => out,
      'brain:project:setLeftOut': (_b, id, o) => {
        out = o ? [...out, id as string] : out;
        return out;
      },
      'project:fetchStates': () => ({
        [API]: { state: 'failed', reason: 'denied', message: 'Refused.' },
      }),
      'project:report': () => ({
        connectionId: 'c1',
        brainId: 'b1',
        at: '2026-12-21T10:00:00.000Z',
        summary: { text: '1 thing needs you.', open: true, toLookAt: true },
        lines: [
          {
            id: `repo:${API}`,
            about: 'repository',
            repository: 'api',
            identity: API,
            state: 'missing',
            text: 'api is not on this computer.',
            fix: { kind: 'fetch', identity: API },
          },
        ],
      }),
    });
    render(
      <BrainProject
        brainId="b1"
        connectionId="c1"
        templatesVersion={20}
        onOpenPage={vi.fn()}
        onUpdateSkills={vi.fn()}
        onView={onView}
      />,
    );
    const computer = await screen.findByRole('region', {
      name: 'This computer',
    });
    const todo = await within(computer).findByRole('group', {
      name: 'Download api',
    });
    const map = await partMap();
    expect(within(map).getByText('Not downloaded')).toBeTruthy();
    onView.mockClear();
    await user.click(
      await within(todo).findByRole('button', {
        name: 'Leave api out on this computer',
      }),
    );
    await waitFor(() =>
      expect(within(map).getByText('Left out here')).toBeTruthy(),
    );
    expect(within(map).queryByText('Not downloaded')).toBeNull();
    expect(onView).toHaveBeenCalled();
    const api = await partOf('api', { change: false });
    expect(
      within(api).queryByRole('button', { name: 'Download api' }),
    ).toBeNull();
    expect(callsOf(fake.calls, 'brain:project:setLeftOut')).toEqual([
      ['b1', API, true],
    ]);
  });

  const withBots = (fix: {
    kind: 'bots';
    expected: number;
    botId?: string;
  }) => {
    const go = vi.fn();
    useStore.setState({ go });
    installFakeApi({
      'brain:project:get': () => projectView({ repositories: [web] }),
      'project:report': () => ({
        connectionId: 'c1',
        brainId: 'b1',
        at: '2026-12-21T10:00:00.000Z',
        summary: { text: 'Ready.', open: false, toLookAt: false },
        lines: [
          {
            id: 'bots',
            about: 'bots',
            state: 'ok',
            text: 'The bot the project expects waits for you to look at it.',
            fix,
          },
        ],
      }),
    });
    render(
      <BrainProject
        brainId="b1"
        connectionId="c1"
        templatesVersion={20}
        onOpenPage={vi.fn()}
        onUpdateSkills={vi.fn()}
      />,
    );
    return go;
  };

  it('says under good to know that a bot waits, never as a to-do, and Look at it opens the bot', async () => {
    const go = withBots({ kind: 'bots', expected: 1, botId: 'triage' });
    const good = await screen.findByRole('region', { name: 'Good to know' });
    expect(await within(good).findByText('1 bot waits for you.')).toBeTruthy();
    const computer = screen.getByRole('region', { name: 'This computer' });
    expect(within(computer).queryByText(/bot/)).toBeNull();
    await userEvent.click(
      within(good).getByRole('button', { name: 'Look at it' }),
    );
    expect(useStore.getState().connectionId).toBe('c1');
    expect(go).toHaveBeenCalledWith({ kind: 'bot', botId: 'triage' });
  });

  it('says Look at them when more than one bot waits, and opens the bots', async () => {
    const go = withBots({ kind: 'bots', expected: 2 });
    const good = await screen.findByRole('region', { name: 'Good to know' });
    expect(await within(good).findByText('2 bots wait for you.')).toBeTruthy();
    await userEvent.click(
      within(good).getByRole('button', { name: 'Look at them' }),
    );
    expect(go).toHaveBeenCalledWith({ kind: 'bots' });
  });
});
