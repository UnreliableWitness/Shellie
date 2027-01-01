import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type {
  JoinPreview,
  JoinProject,
  JoinProjectRepository,
} from '../../../../shared/brainShare';
import type { FetchState } from '../../../../shared/projectFetch';
import type {
  ProjectView,
  ProjectViewRepository,
} from '../../../../shared/projectView';
import { remoteIdentity } from '../../../../shared/remoteIdentity';
import { defaultSettings } from '../../../../shared/usage';
import { BrainJoinScreen } from '../../../screens/BrainJoinScreen';
import { useStore } from '../../../store';
import { brainView } from '../../../test-helpers/brainFixture';
import {
  installFakeApi,
  type FakeHandlers,
} from '../../../test-helpers/fakeApi';
import { forgetJoins } from './joinRun';

const repo = (
  over: Partial<JoinProjectRepository> = {},
): JoinProjectRepository => ({
  identity: 'dev.azure.com/contoso/webshop/api',
  name: 'api',
  role: 'work',
  address: 'https://dev.azure.com/contoso/Webshop/_git/api',
  defaultBranch: 'main',
  here: false,
  problems: [],
  ...over,
});
const API = repo();
const DOCS = repo({
  identity: 'github.com/acme/docs',
  name: 'docs',
  role: 'reference',
  address: 'https://github.com/acme/docs',
});
const WEB = repo({
  identity: 'dev.azure.com/contoso/webshop/web',
  name: 'web',
  role: null,
  address: 'https://dev.azure.com/contoso/Webshop/_git/web',
  here: true,
});
const OLD = repo({
  identity: 'old.example.com/x/old',
  name: 'old',
  address: 'http://old.example.com/x/old',
  problems: [
    {
      field: 'address',
      message:
        'Shellie fetches a repository only from an https or ssh address.',
    },
  ],
});

const page = (over: Partial<JoinProject> = {}): JoinProject => ({
  facts: {
    name: 'Webshop',
    tracker: {
      kind: 'azure-devops',
      organization: 'contoso',
      project: 'Webshop',
    },
    signIns: [],
    bots: ['triage', 'review'],
  },
  problems: [],
  connection: { state: 'would-be-made', note: null },
  repositories: [API, DOCS, WEB, OLD],
  bots: 2,
  differs: null,
  ownBrain: null,
  alsoHere: [],
  seen: 'seen-1',
  ...over,
});
const githubPage = (connection: JoinProject['connection']) =>
  page({
    facts: {
      name: 'Webshop',
      tracker: { kind: 'github', owner: 'acme', board: 3 },
      signIns: [],
      bots: [],
    },
    connection,
    bots: 0,
  });

const preview = (projectPage?: JoinProject | null): JoinPreview => ({
  name: 'Webshop brain',
  organizationUrl: 'https://dev.azure.com/contoso',
  project: 'Webshop',
  connectionId: null,
  needsToken: false,
  alreadyHave: false,
  ...(projectPage !== undefined && { projectPage, joinKey: 'k1' }),
});

/** The joined brain's project as main's Project view has it. */
const viewRepo = (
  r: JoinProjectRepository,
  here: ProjectViewRepository['here'] = 'not-here',
): ProjectViewRepository => ({
  name: r.name,
  path: `wiki/shellie-repo-${r.name}.md`,
  state: r.problems.length ? 'broken' : 'there',
  facts: r.problems.length
    ? null
    : {
        address: r.address,
        role: r.role,
        defaultBranch: 'main',
        needs: [],
        callsRepository: [],
        dependsOnRepository: [],
        usesRepositoryAsReference: [],
        showsHowToUseRepository: [],
        settings: null,
      },
  identity: r.problems.length ? null : remoteIdentity(r.address),
  summary: '',
  here,
  problems: r.problems,
});
const LEFT = repo({
  identity: 'dev.azure.com/contoso/webshop/legacy',
  name: 'legacy',
  address: 'https://dev.azure.com/contoso/Webshop/_git/legacy',
});
const joinedView = (): ProjectView => ({
  ready: true,
  project: {
    state: 'there',
    facts: page().facts,
    path: 'wiki/shellie-project.md',
    problems: [],
  },
  repositories: [
    viewRepo(API),
    viewRepo(DOCS),
    viewRepo(WEB, 'added'),
    viewRepo(OLD),
    viewRepo(LEFT),
  ],
  bots: [],
  notProposed: [],
});
/** What main has once the join is in: the brain's pages, its left-out list and the fetches. */
const afterJoin = (states: () => Record<string, FetchState>): FakeHandlers => ({
  'brain:project:get': () => joinedView(),
  'brain:project:leftOut': () => [LEFT.identity],
  'project:fetchStates': () => states(),
});

const open = (over: FakeHandlers = {}) => {
  const a = installFakeApi({
    'brain:previewJoin': () => preview(page()),
    'brain:join': () => brainView({ id: 'joined', connectionId: 'made-1' }),
    ...over,
  });
  return { a, ...render(<BrainJoinScreen link="l" />) };
};
const state = (title: string) =>
  screen.getByRole('heading', { level: 3, name: new RegExp(`^${title} ?\\(`) })
    .textContent;
const calls = (a: ReturnType<typeof installFakeApi>, channel: string) =>
  a.calls.filter((c) => c.channel === channel);
const setUp = () => screen.findByRole('button', { name: 'Set up' });

beforeEach(() => {
  forgetJoins();
  useStore.setState({
    notices: [],
    screen: { kind: 'brain-join', link: 'l' },
    previous: null,
    connectionId: null,
    settings: defaultSettings(),
  });
});

describe('joining a brain with a project page', () => {
  it('shows the project, the connection that will be added and every repository before Set up', async () => {
    const { a, container } = open();
    await setUp();
    expect(
      await screen.findByRole('heading', { name: "Join your team's project" }),
    ).toBeVisible();
    expect(state('The Webshop project')).toContain('Done');
    expect(screen.getByText('Azure DevOps: contoso / Webshop')).toBeVisible();
    expect(state('Connection to Azure DevOps')).toContain('Done');
    expect(screen.getByText('Will be added')).toBeInTheDocument();
    expect(state('Set up')).toContain('Now');
    const rows = within(screen.getByRole('list', { name: 'Repositories' }));
    // A repository to fetch: ticked, its role in words, its host.
    const api = rows.getByRole('checkbox', { name: /api/ });
    expect(api).toBeChecked();
    expect(rows.getByText('Will be fetched from dev.azure.com')).toBeVisible();
    // On another host than the tracker's: said plainly.
    expect(
      rows.getByText(
        "Will be fetched from github.com, another host than the project's",
      ),
    ).toBeVisible();
    expect(rows.getByText('Reference')).toBeVisible();
    // Here already: no tick.
    expect(rows.getByText('Here already')).toBeVisible();
    expect(rows.getByText('No role yet')).toBeVisible();
    expect(rows.queryByRole('checkbox', { name: /web/ })).toBeNull();
    // A page with problems: its problem, never a tick.
    expect(
      rows.getByText(
        'Shellie fetches a repository only from an https or ssh address.',
      ),
    ).toBeVisible();
    expect(rows.queryByRole('checkbox', { name: /old/ })).toBeNull();
    expect(
      screen.getByText(/2 bots are set up for this project/),
    ).toBeVisible();
    expect(
      screen.getByText(
        'Set up joins the brain, adds the connection Azure DevOps: contoso / Webshop and fetches 2 repositories.',
      ),
    ).toBeVisible();
    // Nothing is made before Set up.
    expect(calls(a, 'brain:join')).toHaveLength(0);
    expect(calls(a, 'project:fetch')).toHaveLength(0);
    expect(container).not.toHaveTextContent(
      /projectPage|dev\.azure\.com\/contoso\/webshop\/api/,
    );
  });

  it('unticked reads "Left out on this computer", and Set up joins with what was chosen', async () => {
    const { a } = open();
    await setUp();
    const rows = within(screen.getByRole('list', { name: 'Repositories' }));
    await userEvent.click(rows.getByRole('checkbox', { name: /docs/ }));
    expect(rows.getByText('Left out on this computer')).toBeVisible();
    expect(
      screen.getByText(
        'Set up joins the brain, adds the connection Azure DevOps: contoso / Webshop and fetches 1 repository.',
      ),
    ).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Set up' }));
    await waitFor(() => expect(calls(a, 'brain:join')).toHaveLength(1));
    expect(calls(a, 'brain:join')[0].args).toEqual([
      'l',
      undefined,
      'link',
      {
        seen: 'seen-1',
        joinKey: 'k1',
        fetch: [API.identity],
        leaveOut: [DOCS.identity],
      },
    ]);
  });

  it('after Set up it stays, shows each fetch with Cancel, a failure with Try again, a note, and the bots', async () => {
    let states: Record<string, FetchState> = {
      [API.identity]: { state: 'waiting' },
      [DOCS.identity]: { state: 'waiting' },
    };
    const { a } = open(afterJoin(() => states));
    await userEvent.click(await setUp());
    expect(
      await screen.findByText('You have joined this brain.'),
    ).toBeVisible();
    expect(useStore.getState().screen).toEqual({
      kind: 'brain-join',
      link: 'l',
    });
    const rows = () =>
      within(screen.getByRole('list', { name: 'Repositories' }));
    expect(await rows().findAllByText('Waiting to fetch')).toHaveLength(2);
    expect(rows().getByText('Here already')).toBeVisible();
    expect(rows().getByText('Left out on this computer')).toBeVisible();
    expect(
      rows().getByText(
        'Shellie fetches a repository only from an https or ssh address.',
      ),
    ).toBeVisible();
    expect(
      screen.getByText('Fetching goes on when you leave this page.'),
    ).toBeVisible();
    states = {
      [API.identity]: { state: 'fetching', step: 'receiving', percent: 42 },
      [DOCS.identity]: { state: 'waiting' },
    };
    await act(async () =>
      a.emit('project:fetchChanged', { connectionId: 'made-1', states }),
    );
    expect(await rows().findByText('Downloading 42%')).toBeVisible();
    await userEvent.click(
      rows().getByRole('button', { name: 'Cancel fetching api' }),
    );
    expect(calls(a, 'project:fetchCancel').at(-1)?.args).toEqual([
      'made-1',
      API.identity,
    ]);
    states = {
      [API.identity]: {
        state: 'done',
        repoId: 'r1',
        note: 'The page names the branch dev; the repository has main, so Shellie used main.',
      },
      [DOCS.identity]: {
        state: 'failed',
        reason: 'denied',
        message: 'The sign-in cannot reach this repository.',
      },
    };
    await act(async () =>
      a.emit('project:fetchChanged', { connectionId: 'made-1', states }),
    );
    expect(await rows().findByText('Fetched')).toBeVisible();
    expect(rows().getByText(/Shellie used main/)).toBeVisible();
    expect(
      rows().getByText('The sign-in cannot reach this repository.'),
    ).toBeVisible();
    expect(rows().queryByText('denied')).toBeNull();
    await userEvent.click(
      rows().getByRole('button', { name: 'Try again to fetch docs' }),
    );
    expect(calls(a, 'project:fetch').at(-1)?.args).toEqual([
      'made-1',
      [DOCS.identity],
    ]);
    await userEvent.click(screen.getByRole('button', { name: 'Look at them' }));
    expect(useStore.getState().connectionId).toBe('made-1');
    expect(useStore.getState().screen).toEqual({ kind: 'bots' });
  });

  it('after Set up it says what this computer lacks for the project, with See what is missing', async () => {
    const { a } = open({
      ...afterJoin(() => ({ [API.identity]: { state: 'waiting' } })),
      'project:report': () => ({
        connectionId: 'made-1',
        brainId: 'joined',
        at: '2026-12-21T10:00:00.000Z',
        summary: { text: '1 thing needs you.', open: true, toLookAt: true },
        lines: [
          {
            id: 'agent',
            about: 'agent',
            state: 'missing',
            text: 'No agent is installed.',
            fix: { kind: 'setup-fix', checkId: 'claude' },
          },
        ],
      }),
    });
    await userEvent.click(await setUp());
    expect(
      await screen.findByText('This computer: 1 thing needs you.'),
    ).toBeVisible();
    expect(calls(a, 'project:report').at(-1)?.args).toEqual([
      'made-1',
      { brainId: 'joined' },
    ]);
    await userEvent.click(
      screen.getByRole('button', { name: 'See what is missing' }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'brain',
      brainId: 'joined',
      focus: 'project',
    });
  });

  it('a refused Try again says why in plain words, never Electron’s wrapper', async () => {
    const { a } = open({
      ...afterJoin(() => ({
        [DOCS.identity]: {
          state: 'failed',
          reason: 'denied',
          message: 'The sign-in cannot reach this repository.',
        },
      })),
      'project:fetch': () => {
        throw new Error(
          "Error invoking remote method 'project:fetch': Error: This project has no brain on this computer.",
        );
      },
    });
    await userEvent.click(await setUp());
    const rows = within(
      await screen.findByRole('list', { name: 'Repositories' }),
    );
    await userEvent.click(
      await rows.findByRole('button', { name: 'Try again to fetch docs' }),
    );
    expect(calls(a, 'project:fetch')).toHaveLength(1);
    expect(
      await rows.findByText('This project has no brain on this computer.'),
    ).toBeVisible();
    expect(screen.queryByText(/Error invoking remote method/)).toBeNull();
  });

  it('asks for a token for the Azure DevOps organization when none reaches it, and keeps it for the join', async () => {
    const { a, container } = open({
      'brain:previewJoin': (_l, _pat, signIn) =>
        preview(
          page({
            connection:
              signIn && 'pat' in signIn
                ? { state: 'would-be-made', note: null }
                : {
                    state: 'needs-sign-in',
                    for: 'azure-devops',
                    where: 'contoso on Azure DevOps',
                  },
          }),
        ),
    });
    expect(
      await screen.findByText(
        'Shellie needs a token for contoso on Azure DevOps to add the project.',
      ),
    ).toBeVisible();
    expect(state('Connection to Azure DevOps')).toContain('Now');
    const field = screen.getByLabelText('Personal access token');
    expect(field).toHaveAttribute('type', 'password');
    await userEvent.type(field, 'tracker-pat');
    await userEvent.click(screen.getByRole('button', { name: 'Check' }));
    await userEvent.click(await setUp());
    await waitFor(() => expect(calls(a, 'brain:join')).toHaveLength(1));
    expect(calls(a, 'brain:previewJoin').at(-1)?.args).toEqual([
      'l',
      undefined,
      { pat: 'tracker-pat' },
      // The clone the first preview left waiting is used again.
      'k1',
    ]);
    expect(calls(a, 'brain:join')[0].args[3]).toMatchObject({
      signInForTracker: { pat: 'tracker-pat' },
    });
    expect(container.innerHTML).not.toContain('tracker-pat');
  });

  it("signs in for a GitHub tracker with the connect screens' sign-in, whose token stays in main", async () => {
    const { a } = open({
      'brain:previewJoin': (_l, _pat, signIn) =>
        preview(
          githubPage(
            signIn
              ? { state: 'would-be-made', note: 'The board 3 is gone.' }
              : {
                  state: 'needs-sign-in',
                  for: 'github',
                  where: 'acme on GitHub',
                },
          ),
        ),
      'github:connect:start': () => ({
        userCode: 'ABCD-1234',
        verificationUri: 'https://github.com/login/device',
      }),
    });
    expect(
      await screen.findByText('Sign in for acme on GitHub to add the project.'),
    ).toBeVisible();
    expect(screen.getByText('GitHub: acme, board 3')).toBeVisible();
    await userEvent.click(
      screen.getByRole('button', { name: 'Sign in with GitHub' }),
    );
    await act(async () =>
      a.emit('github:connect:state', { state: 'signed-in' } as never),
    );
    expect(await screen.findByText(/The board 3 is gone/)).toBeVisible();
    expect(calls(a, 'brain:previewJoin').at(-1)?.args[2]).toEqual({
      signIn: true,
    });
    await userEvent.click(await setUp());
    await waitFor(() =>
      expect(calls(a, 'brain:join')[0]?.args[3]).toMatchObject({
        signInForTracker: { signIn: true },
      }),
    );
  });

  it('shows a refusal from main as it is, with the sign-in again', async () => {
    open({
      'brain:previewJoin': () =>
        preview(
          page({
            connection: {
              state: 'refused',
              message:
                'This sign-in has no access to the project Webshop in contoso.',
            },
          }),
        ),
    });
    expect(
      await screen.findByText(
        'This sign-in has no access to the project Webshop in contoso.',
      ),
    ).toBeVisible();
    expect(state('Connection to Azure DevOps')).toContain('Needs you');
    expect(screen.getByLabelText('Personal access token')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Set up' })).toBeNull();
  });

  it('lets the person pick one of several connections, and joins on that one', async () => {
    const { a } = open({
      'brain:previewJoin': () =>
        preview(
          page({
            connection: {
              state: 'several',
              connections: [
                { id: 'c1', name: 'Webshop in contoso' },
                { id: 'c2', name: 'Webshop in contoso (old)' },
              ],
            },
          }),
        ),
    });
    expect(
      await screen.findByText(
        'This computer has more than one connection to this project. Pick the one to use.',
      ),
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Set up' })).toBeNull();
    await userEvent.click(
      screen.getByRole('radio', { name: 'Webshop in contoso (old)' }),
    );
    await userEvent.click(await setUp());
    await waitFor(() =>
      expect(calls(a, 'brain:join')[0]?.args[3]).toMatchObject({
        connectionId: 'c2',
      }),
    );
  });

  it('says so when the brain was made for another project than its page names', async () => {
    open({
      'brain:previewJoin': () => ({
        ...preview(
          page({
            differs:
              'This brain was made for Shop. Its project page says Webshop.',
          }),
        ),
        project: 'Shop',
      }),
    });
    expect(
      await screen.findByText(
        'This brain was made for Shop. Its project page says Webshop.',
      ),
    ).toBeVisible();
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(
      'Webshop brain, the brain for Webshop',
    );
  });

  it('a project page that does not fit its form: its problems, who can fix it, and no Set up', async () => {
    open({
      'brain:previewJoin': () =>
        preview(
          page({
            facts: null,
            problems: [
              { field: 'tracker.owner', message: 'The tracker has no owner.' },
            ],
            connection: null,
          }),
        ),
    });
    expect(await screen.findByText('The tracker has no owner.')).toBeVisible();
    expect(state('The project page')).toContain('Needs you');
    expect(
      screen.getByText(
        'Ask a colleague to open the Project view and fix this page.',
      ),
    ).toBeVisible();
    expect(screen.queryByText('tracker.owner')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Set up' })).toBeNull();
  });

  it('removes the waiting clone when the person goes back, but not while a join runs', async () => {
    const { a, unmount } = open();
    await setUp();
    await userEvent.click(screen.getByRole('button', { name: 'Not now' }));
    unmount();
    expect(calls(a, 'brain:abandonJoin').map((c) => c.args)).toEqual([['k1']]);

    const second = open({
      'brain:join': () => new Promise(() => undefined),
    });
    await userEvent.click(await setUp());
    second.unmount();
    expect(calls(second.a, 'brain:abandonJoin')).toHaveLength(0);
  });
});

describe('leaving, coming back and looking again', () => {
  const LINK = 'https://github.com/Acme/brain';
  const theirs = () =>
    brainView({
      id: 'joined',
      connectionId: 'made-1',
      sharing: {
        home: 'customer',
        homeOrganizationUrl: '',
        homeProject: '',
        joinedAt: '',
        lastPullAt: null,
        lastPushAt: null,
        status: 'ok',
        heldFile: null,
        repositoryId: '',
        remoteUrl: 'https://github.com/acme/brain.git',
      },
    });

  it('a screen opened again while the join runs shows it running, makes no preview, and shows the fetches from main', async () => {
    let finish!: (b: ReturnType<typeof brainView>) => void;
    let running = false;
    const states = {
      [API.identity]: { state: 'waiting' },
      [DOCS.identity]: {
        state: 'fetching',
        step: 'receiving',
        percent: 10,
      },
    } satisfies Record<string, FetchState>;
    const handlers: FakeHandlers = {
      ...afterJoin(() => states),
      'brain:previewJoin': () => preview(page()),
      'brain:joinRunning': () => (running ? { project: true } : null),
      'brain:join': () => {
        running = true;
        return new Promise((r) => (finish = r));
      },
    };
    const a = installFakeApi(handlers);
    const first = render(<BrainJoinScreen link={LINK} />);
    await userEvent.click(await setUp());
    first.unmount();
    // The join took the preview's clone: leaving does not remove it.
    expect(calls(a, 'brain:abandonJoin')).toHaveLength(0);
    render(<BrainJoinScreen link={LINK} />);
    expect(await screen.findByText(/Downloading the brain/)).toBeVisible();
    await act(async () => undefined);
    expect(calls(a, 'brain:previewJoin')).toHaveLength(1);
    running = false;
    await act(async () => finish(theirs()));
    expect(
      await screen.findByText('You have joined this brain.'),
    ).toBeVisible();
    expect(useStore.getState().screen).toEqual({
      kind: 'brain-join',
      link: 'l',
    });
    const rows = within(
      await screen.findByRole('list', { name: 'Repositories' }),
    );
    expect(rows.getByText('Waiting to fetch')).toBeVisible();
    expect(rows.getByText('Downloading 10%')).toBeVisible();
    expect(rows.getByText('Here already')).toBeVisible();
    expect(rows.getByText('Left out on this computer')).toBeVisible();
  });

  it('after the app was reloaded, a join main runs is followed and no preview is made', async () => {
    let mine: ReturnType<typeof brainView>[] = [];
    const a = installFakeApi({
      ...afterJoin(() => ({ [API.identity]: { state: 'waiting' } })),
      'brain:joinRunning': () => ({ project: true }),
      'brain:list': () => mine,
    });
    render(<BrainJoinScreen link={LINK} />);
    expect(await screen.findByText(/Downloading the brain/)).toBeVisible();
    expect(calls(a, 'brain:previewJoin')).toHaveLength(0);
    mine = [theirs()];
    await act(async () => a.emit('brain:changed', { brainId: 'joined' }));
    const rows = within(
      await screen.findByRole('list', { name: 'Repositories' }),
    );
    expect(rows.getByText('Waiting to fetch')).toBeVisible();
    expect(useStore.getState().screen).toEqual({
      kind: 'brain-join',
      link: 'l',
    });
  });

  it('a preview that answers after the screen closed has its clone removed', async () => {
    let answer!: (p: JoinPreview) => void;
    const { a, unmount } = open({
      'brain:previewJoin': () => new Promise((r) => (answer = r)),
    });
    await waitFor(() => expect(calls(a, 'brain:previewJoin')).toHaveLength(1));
    await userEvent.click(screen.getByRole('button', { name: 'Not now' }));
    unmount();
    await act(async () => answer({ ...preview(page()), joinKey: 'k9' }));
    expect(calls(a, 'brain:abandonJoin').map((c) => c.args)).toEqual([['k9']]);
  });

  it('a newer preview with another clone removes the one before', async () => {
    const { a } = open({
      'brain:previewJoin': (_l, _pat, signIn) =>
        signIn
          ? { ...preview(page()), joinKey: 'k2' }
          : preview(
              page({
                connection: {
                  state: 'needs-sign-in',
                  for: 'azure-devops',
                  where: 'contoso on Azure DevOps',
                },
              }),
            ),
    });
    await userEvent.type(
      await screen.findByLabelText('Personal access token'),
      'tracker-pat',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Check' }));
    await setUp();
    expect(calls(a, 'brain:abandonJoin').map((c) => c.args)).toEqual([['k1']]);
  });

  it('"The project changed since you looked" looks again and sets up the project as it is now', async () => {
    let refused = false;
    const NEW = repo({
      identity: 'dev.azure.com/contoso/webshop/admin',
      name: 'admin',
      address: 'https://dev.azure.com/contoso/Webshop/_git/admin',
    });
    const { a } = open({
      'brain:previewJoin': () =>
        refused
          ? {
              ...preview(page({ repositories: [API, NEW], seen: 'seen-2' })),
              joinKey: 'k2',
            }
          : preview(page()),
      'brain:join': () => {
        if (!refused) {
          refused = true;
          throw new Error('The project changed since you looked. Look again.');
        }
        return brainView({ id: 'joined', connectionId: 'made-1' });
      },
    });
    await userEvent.click(await setUp());
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The project changed since you looked. Look again.',
    );
    const rows = within(
      await screen.findByRole('list', { name: 'Repositories' }),
    );
    expect(await rows.findByRole('checkbox', { name: /admin/ })).toBeChecked();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    // A real button to look again, which asks main again and takes the sentence away.
    const looks = calls(a, 'brain:previewJoin').length;
    await userEvent.click(screen.getByRole('button', { name: 'Look again' }));
    await waitFor(() =>
      expect(calls(a, 'brain:previewJoin').length).toBeGreaterThan(looks),
    );
    await waitFor(() =>
      expect(
        screen.queryByText('The project changed since you looked. Look again.'),
      ).toBeNull(),
    );
    expect(screen.queryByRole('button', { name: 'Look again' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Set up' }));
    await waitFor(() => expect(calls(a, 'brain:join')).toHaveLength(2));
    expect(calls(a, 'brain:join')[1].args[3]).toMatchObject({
      seen: 'seen-2',
      joinKey: 'k2',
      fetch: [API.identity, NEW.identity],
    });
  });

  it('lets go of the GitHub sign-in when the person leaves without joining', async () => {
    const { a, unmount } = open({
      'brain:previewJoin': (_l, _pat, signIn) =>
        preview(
          githubPage(
            signIn
              ? { state: 'would-be-made', note: null }
              : {
                  state: 'needs-sign-in',
                  for: 'github',
                  where: 'acme on GitHub',
                },
          ),
        ),
      'github:connect:start': () => ({
        userCode: 'ABCD-1234',
        verificationUri: 'https://github.com/login/device',
      }),
      'github:connect:cancel': () => undefined,
    });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Sign in with GitHub' }),
    );
    await act(async () =>
      a.emit('github:connect:state', { state: 'signed-in' } as never),
    );
    await setUp();
    const before = calls(a, 'github:connect:cancel').length;
    act(() => useStore.setState({ screen: { kind: 'settings' } }));
    unmount();
    expect(calls(a, 'github:connect:cancel').length).toBeGreaterThan(before);
  });
});

it('a sign-in brought along is let go when the join is left', async () => {
  const { a } = open({
    'brain:previewJoin': () => preview(null),
    'github:connect:cancel': () => undefined,
  });
  await screen.findByText('Add the Webshop project in Shellie first.');
  act(() => useStore.setState({ screen: { kind: 'settings' } }));
  cleanup();
  expect(calls(a, 'github:connect:cancel')).toHaveLength(1);
});

it('a step back keeps the sign-in: My work asks the first question again', async () => {
  const { a } = open({ 'brain:previewJoin': () => preview(null) });
  await screen.findByText('Add the Webshop project in Shellie first.');
  act(() => useStore.setState({ screen: { kind: 'home' } }));
  cleanup();
  expect(calls(a, 'github:connect:cancel')).toHaveLength(0);
});

describe('joining a brain without a project page', () => {
  it("is today's screen, with one line on why the project is not set up for them", async () => {
    open({ 'brain:previewJoin': () => preview(null) });
    expect(
      await screen.findByText('Add the Webshop project in Shellie first.'),
    ).toBeVisible();
    expect(
      screen.getByText(
        "This brain does not describe its project yet, so Shellie cannot set the project up for you. A colleague's Shellie adds that once it updates the brain.",
      ),
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Set up' })).toBeNull();
  });
  it('without a preview of the page says nothing more', async () => {
    open({ 'brain:previewJoin': () => preview() });
    await screen.findByText('Add the Webshop project in Shellie first.');
    expect(screen.queryByText(/does not describe its project/)).toBeNull();
  });
  it("joins as today, moving in the preview's clone", async () => {
    const { a } = open({
      'brain:previewJoin': () => ({ ...preview(null), connectionId: 'c1' }),
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Join' }));
    await waitFor(() => expect(calls(a, 'brain:join')).toHaveLength(1));
    expect(calls(a, 'brain:join')[0].args).toEqual([
      'l',
      undefined,
      'link',
      { fetch: [], leaveOut: [], joinKey: 'k1' },
    ]);
  });
});
