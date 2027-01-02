import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BlockedOwner } from '../../../shared/addProject';
import { useStore } from '../../store';
import {
  answer,
  project,
  repository,
  teamBrain,
} from '../../test-helpers/addProjectFixture';
import { parseRepoJoin } from '../../../shared/brainShare';
import { brainView } from '../../test-helpers/brainFixture';
import { installFakeApi, type FakeHandlers } from '../../test-helpers/fakeApi';
import { ChooseRepositories } from './ChooseRepositories';

const WEBSHOP = teamBrain('Webshop', [
  ['api', 'work'],
  ['web', 'work'],
  ['docs', 'reference'],
]);
const BRAIN = repository('webshop-brain', { brain: true });
const LIST = [
  repository('orders-api'),
  repository('orders-app'),
  repository('web'),
  repository('docs'),
  BRAIN,
  repository('notes', { owner: 'anna', ownerKind: 'user' }),
];

function open(
  over: FakeHandlers = {},
  o: { link?: string; connections?: ReturnType<typeof project>[] } = {},
) {
  const connections = o.connections ?? [project()];
  useStore.setState({
    screen: { kind: 'add-project', step: 'choose' },
    connections,
    repos: [],
    notices: [],
    settings: null,
    connectionId: null,
  });
  const onAdded = vi.fn();
  const fake = installFakeApi({
    'addProject:sources': () =>
      connections.length
        ? [{ connectionId: 'c1', login: 'anna', host: 'github' as const }]
        : [],
    'addProject:repositories': () => answer(LIST),
    'addProject:brains': () => ({ brains: [WEBSHOP], unread: 0 }),
    'addProject:states': (_o, names) =>
      names.map(() => ({ projectId: null, here: null })),
    'addProject:add': (i) => ({
      connection: project({ id: 'new', project: i.title }),
      repositories: i.repositories.map((r) => ({
        identity: `github.com/acme/${r.name}`,
        name: r.name,
        state: 'downloading' as const,
      })),
    }),
    'addProject:into': () => ({ repositories: [], note: null }),
    'connections:list': () => connections,
    'github:connect:boards': () => ({ boards: [], note: null }),
    'github:connect:cancel': () => undefined,
    'shell:openExternal': () => undefined,
    ...over,
  });
  render(
    <ChooseRepositories
      link={o.link}
      onAdded={onAdded}
      onBack={() => undefined}
    />,
  );
  const sent = (channel: string) =>
    fake.calls.filter((c) => c.channel === channel).map((c) => c.args);
  return { ...fake, onAdded, sent };
}
const tick = async (name: string) =>
  userEvent.click(
    await screen.findByRole('checkbox', { name: new RegExp(`^${name}\\b`) }),
  );
const press = async (name: string | RegExp) =>
  userEvent.click(await screen.findByRole('button', { name }));
const box = () => screen.getByLabelText('Search, or paste a link');
const row = (name: string) => screen.getByText(name).closest('li')!;
const addButton = () => screen.getByRole('button', { name: 'Add project' });
async function paste(text: string) {
  await userEvent.click(box());
  await userEvent.paste(text);
}

afterEach(() => vi.useRealTimers());

describe('choosing', () => {
  it('makes a project of one repository with a tick and a press', async () => {
    const { sent, onAdded } = open();
    await screen.findByText('orders-api');
    expect(addButton()).toBeDisabled();
    await tick('orders-api');
    expect(screen.getByLabelText('Project name')).toHaveValue('orders-api');
    expect(
      screen.getByText(
        'Shellie downloads 1 repository to a folder of its own. Nothing changes on GitHub, and only you see this project.',
      ),
    ).toBeVisible();
    await waitFor(() => expect(addButton()).toBeEnabled());
    await press('Add project');
    await waitFor(() => expect(onAdded).toHaveBeenCalledTimes(1));
    expect(sent('addProject:add')).toEqual([
      [
        {
          auth: { connectionId: 'c1' },
          owner: 'acme',
          title: 'orders-api',
          repositories: [{ name: 'orders-api', role: 'work', folder: null }],
          board: null,
          workItemOnStart: {
            moveToInProgress: false,
            assignToMe: true,
            stateOverrides: {},
          },
        },
      ],
    ]);
  });

  it('adds a second one to the map, says what each is for, and keeps the name', async () => {
    const { sent } = open();
    await tick('orders-api');
    await userEvent.clear(screen.getByLabelText('Project name'));
    await userEvent.type(screen.getByLabelText('Project name'), 'Orders');
    await tick('orders-app');
    expect(screen.getByLabelText('Project name')).toHaveValue('Orders');
    await userEvent.selectOptions(
      screen.getByLabelText('What is orders-app for?'),
      'Only to read',
    );
    expect(screen.getByRole('img', { name: /Orders/ })).toHaveAccessibleName(
      /orders-api and orders-app/,
    );
    await waitFor(() => expect(addButton()).toBeEnabled());
    await press('Add project');
    await waitFor(() =>
      expect(sent('addProject:add')[0][0]).toMatchObject({
        title: 'Orders',
        repositories: [
          { name: 'orders-api', role: 'work' },
          { name: 'orders-app', role: 'reference' },
        ],
      }),
    );
  });

  it('needs one repository whose code is changed', async () => {
    open();
    await tick('orders-api');
    await userEvent.selectOptions(
      screen.getByLabelText('What is orders-api for?'),
      'Example to copy from',
    );
    expect(addButton()).toBeDisabled();
    expect(
      screen.getByText('Choose at least one repository whose code you change.'),
    ).toBeVisible();
  });

  it('turns the rows of another owner off and says why', async () => {
    open();
    await screen.findByText('notes');
    expect(screen.getByRole('checkbox', { name: /^notes/ })).toBeEnabled();
    await tick('orders-api');
    expect(screen.queryByRole('checkbox', { name: /^notes/ })).toBeNull();
    expect(
      screen.getByText(
        'A project’s repositories have one owner. Untick orders-api to choose here.',
      ),
    ).toBeVisible();
  });

  it('a repository of a project here says which, with Open', async () => {
    open({
      'addProject:repositories': () =>
        answer([repository('shop', { owner: 'anna', ownerKind: 'user' })]),
    });
    await screen.findByText('shop');
    expect(row('shop')).toHaveTextContent('in your project Shop');
    expect(within(row('shop')).queryByRole('checkbox')).toBeNull();
    await userEvent.click(
      within(row('shop')).getByRole('button', { name: 'Open Shop' }),
    );
    expect(useStore.getState()).toMatchObject({
      connectionId: 'c1',
      screen: { kind: 'project' },
    });
  });

  it('finds out on the tick that the brain of a project here works on it', async () => {
    open({ 'addProject:states': () => [{ projectId: 'c1', here: null }] });
    await tick('orders-api');
    await waitFor(() =>
      expect(row('orders-api')).toHaveTextContent('in your project Shop'),
    );
    expect(addButton()).toBeDisabled();
  });

  it('downloads nothing of what is here already', async () => {
    open({
      'addProject:states': () => [
        { projectId: null, here: { repoId: 'r1', folder: '/code/orders-api' } },
      ],
    });
    await tick('orders-api');
    expect(
      await screen.findByText(
        /^orders-api is used where it is, in \/code\/orders-api/,
      ),
    ).toBeVisible();
    expect(screen.queryByText(/Shellie downloads/)).toBeNull();
  });

  it('has the board, the folder and what starting does under More choices', async () => {
    const { sent } = open({
      'github:connect:boards': () => ({
        boards: [
          {
            number: 3,
            id: 'B',
            title: 'Roadmap',
            statusFieldId: 'S',
            iterationFieldId: null,
          },
        ],
        note: null,
      }),
      'repos:pickFolder': () => '/mine/orders-api',
    });
    await tick('orders-api');
    await userEvent.click(screen.getByText('More choices'));
    await userEvent.selectOptions(
      await screen.findByLabelText('Board'),
      'Roadmap',
    );
    await press('Use a folder I already have…');
    expect(await screen.findByText('/mine/orders-api')).toBeVisible();
    await press('Add project');
    await waitFor(() =>
      expect(sent('addProject:add')[0][0]).toMatchObject({
        repositories: [{ name: 'orders-api', folder: '/mine/orders-api' }],
        board: { number: 3 },
        workItemOnStart: { moveToInProgress: true, assignToMe: true },
      }),
    );
  });

  it('offers only projects of that owner to add it to', async () => {
    const acme = project({
      id: 'c2',
      project: 'Invoices',
      github: {
        owner: 'acme',
        ownerKind: 'organization',
        board: null,
        repository: 'invoice-service',
      },
    });
    const { sent } = open({}, { connections: [project(), acme] });
    await tick('orders-api');
    const choice = screen.getByLabelText('Is this part of a project you have?');
    expect(
      within(choice)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['No, it is a new project', 'Invoices']);
    await userEvent.selectOptions(choice, 'Invoices');
    await press('Add to Invoices');
    await waitFor(() =>
      expect(sent('addProject:into')[0][0]).toEqual({
        connectionId: 'c2',
        auth: { connectionId: 'c1' },
        repositories: [{ name: 'orders-api', role: 'work', folder: null }],
        everyone: true,
      }),
    );
    expect(sent('addProject:add')).toEqual([]);
    expect(useStore.getState()).toMatchObject({
      connectionId: 'c2',
      screen: { kind: 'project' },
    });
  });

  it('adds once however often it is pressed', async () => {
    const { sent } = open({
      'addProject:add': () => new Promise(() => undefined),
    });
    await tick('orders-api');
    await waitFor(() => expect(addButton()).toBeEnabled());
    await userEvent.dblClick(addButton());
    expect(sent('addProject:add')).toHaveLength(1);
  });

  it('keeps everything when the add is refused', async () => {
    const { onAdded } = open({
      'addProject:add': () => {
        throw new Error('Another project of acme is called Orders.');
      },
    });
    await tick('orders-api');
    await waitFor(() => expect(addButton()).toBeEnabled());
    await press('Add project');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Another project of acme is called Orders.',
    );
    expect(screen.getByRole('checkbox', { name: /^orders-api/ })).toBeChecked();
    expect(addButton()).toBeEnabled();
    expect(onAdded).not.toHaveBeenCalled();
  });
});

describe('when the team has it', () => {
  it('says so in the row, and a tick shows the project with Join first', async () => {
    open();
    await waitFor(() =>
      expect(row('web')).toHaveTextContent('your team has it in Webshop'),
    );
    await press('See Webshop');
    expect(
      screen.getByRole('heading', { name: 'web is part of Webshop' }),
    ).toBeVisible();
    expect(
      screen.getByText('api and web, which you change, and docs to read'),
    ).toBeVisible();
    await press('Join Webshop');
    expect(useStore.getState().screen).toMatchObject({
      kind: 'brain-join',
      link: WEBSHOP.joinLink,
    });
  });

  it('a separate project goes on and is not asked again', async () => {
    const { sent } = open();
    await press('See Webshop');
    await press('Start a separate project anyway');
    expect(screen.getByRole('checkbox', { name: /^web/ })).toBeChecked();
    await waitFor(() => expect(addButton()).toBeEnabled());
    await press('Add project');
    await waitFor(() => expect(sent('addProject:add')).toHaveLength(1));
  });

  it('names both when two projects work on it', async () => {
    open({
      'addProject:brains': () => ({
        brains: [WEBSHOP, teamBrain('Portal', [['web', 'work']])],
        unread: 0,
      }),
    });
    await press('See both');
    expect(
      screen.getByRole('heading', { name: 'web is part of two projects' }),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Join Webshop' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Join Portal' })).toBeVisible();
  });

  it('one that is only read there stops nothing', async () => {
    const { sent } = open();
    await tick('docs');
    expect(
      await screen.findByText(
        'Your team’s project Webshop also reads docs. That changes nothing here.',
      ),
    ).toBeVisible();
    await waitFor(() => expect(addButton()).toBeEnabled());
    await press('Add project');
    await waitFor(() => expect(sent('addProject:add')).toHaveLength(1));
  });

  it('a brain goes to the join', async () => {
    open();
    await screen.findByText('webshop-brain');
    expect(row('webshop-brain')).toHaveTextContent('a brain');
    await userEvent.click(
      within(row('webshop-brain')).getByRole('button', { name: /^Join/ }),
    );
    expect(useStore.getState().screen).toMatchObject({
      kind: 'brain-join',
      link: expect.stringContaining('webshop-brain'),
    });
  });

  it('an answer that comes after the tick still shows before anything is added', async () => {
    let done: (v: {
      brains: (typeof WEBSHOP)[];
      unread: number;
    }) => void = () => undefined;
    const { sent } = open({
      'addProject:brains': () => new Promise((r) => (done = r)),
    });
    await tick('web');
    await act(async () => done({ brains: [WEBSHOP], unread: 0 }));
    await waitFor(() => expect(addButton()).toBeEnabled());
    await press('Add project');
    expect(
      screen.getByRole('heading', { name: 'web is part of Webshop' }),
    ).toBeVisible();
    expect(sent('addProject:add')).toEqual([]);
  });

  it('waits for the answer when Add project is pressed before it', async () => {
    let done: (v: {
      brains: (typeof WEBSHOP)[];
      unread: number;
    }) => void = () => undefined;
    const { sent } = open({
      'addProject:brains': () => new Promise((r) => (done = r)),
    });
    await tick('web');
    await waitFor(() => expect(addButton()).toBeEnabled());
    await press('Add project');
    expect(
      screen.getByText('Looking if your team has this already…'),
    ).toBeVisible();
    expect(sent('addProject:add')).toEqual([]);
    await act(async () => done({ brains: [WEBSHOP], unread: 0 }));
    expect(
      await screen.findByRole('heading', { name: 'web is part of Webshop' }),
    ).toBeVisible();
    expect(sent('addProject:add')).toEqual([]);
  });

  it('adds it by itself once nobody has it, and after a while it need not wait', async () => {
    let done: (v: { brains: never[]; unread: number }) => void = () =>
      undefined;
    const first = open({
      'addProject:brains': () => new Promise((r) => (done = r)),
    });
    await tick('web');
    await waitFor(() => expect(addButton()).toBeEnabled());
    await press('Add project');
    await act(async () => done({ brains: [], unread: 0 }));
    await waitFor(() => expect(first.sent('addProject:add')).toHaveLength(1));
    cleanup();

    const second = open({ 'addProject:brains': () => new Promise(() => {}) });
    await tick('web');
    await waitFor(() => expect(addButton()).toBeEnabled());
    vi.useFakeTimers();
    fireEvent.click(addButton());
    await act(async () => vi.advanceTimersByTime(10_001));
    vi.useRealTimers();
    await press('Add it without looking');
    await waitFor(() => expect(second.sent('addProject:add')).toHaveLength(1));
  });

  it('says above the list that it could not look, and goes on', async () => {
    let n = 0;
    const { sent } = open({
      'addProject:brains': (_a, _o, _k, fresh) => {
        n++;
        return fresh
          ? { brains: [WEBSHOP], unread: 0 }
          : { brains: [], unread: 1 };
      },
    });
    const note = await screen.findByText(
      'Shellie could not check if your team has this already',
    );
    await tick('orders-api');
    await waitFor(() => expect(addButton()).toBeEnabled());
    await userEvent.click(
      within(note.closest<HTMLElement>('[role=status]')!).getByRole('button', {
        name: 'Try again',
      }),
    );
    await waitFor(() =>
      expect(row('web')).toHaveTextContent('your team has it in Webshop'),
    );
    expect(n).toBe(2);
    expect(
      screen.queryByText(
        'Shellie could not check if your team has this already',
      ),
    ).toBeNull();
    await press('Add project');
    await waitFor(() => expect(sent('addProject:add')).toHaveLength(1));
  });
});

describe('a link', () => {
  it('is looked up and ticked', async () => {
    open(
      {
        'addProject:find': (_a, owner, name) => repository(name, { owner }),
      },
      { link: 'https://github.com/other/thing' },
    );
    expect(
      await screen.findByRole('checkbox', { name: /^thing/ }),
    ).toBeChecked();
    expect(box()).toHaveValue('');
  });

  it('shows the team’s project for one it works on', async () => {
    open({
      'addProject:find': (_a, owner, name) => repository(name, { owner }),
    });
    await screen.findByText('web');
    await paste('https://github.com/acme/web');
    expect(
      await screen.findByRole('heading', { name: 'web is part of Webshop' }),
    ).toBeVisible();
  });

  it('of a brain goes to the join', async () => {
    open({ 'addProject:find': () => BRAIN });
    await screen.findByText('web');
    await paste('https://github.com/acme/webshop-brain');
    await waitFor(() =>
      expect(useStore.getState().screen.kind).toBe('brain-join'),
    );
  });

  it('asks for a sign-in that can open it', async () => {
    open({
      'addProject:find': () => {
        throw new Error('GitHub has no repository acme/secret');
      },
    });
    await screen.findByText('web');
    await paste('https://github.com/acme/secret');
    expect(
      await screen.findByRole('heading', {
        name: 'Sign in to open acme/secret',
      }),
    ).toBeVisible();
    await press('Back');
    expect(box()).toBeVisible();
  });

  it('says what Shellie works with', async () => {
    open();
    await screen.findByText('web');
    await paste('https://gitlab.com/a/b');
    expect(
      screen.getByText('Shellie works with GitHub and Azure DevOps only.'),
    ).toBeVisible();
  });
});

describe('when the list does not go by itself', () => {
  it('says after ten seconds that GitHub is slow, and keeps what was typed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let done: (v: ReturnType<typeof answer>) => void = () => undefined;
    open({
      'addProject:repositories': () => new Promise((r) => (done = r)),
    });
    expect(await screen.findByText('Reading your repositories…')).toBeVisible();
    await userEvent.type(box(), 'orders');
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(
      screen.getByText(
        'GitHub is slow to answer. You can paste a repository’s link instead.',
      ),
    ).toBeVisible();
    await act(async () => done(answer(LIST)));
    expect(box()).toHaveValue('orders');
    expect(screen.getByText('orders-api')).toBeVisible();
    expect(screen.queryByText('docs')).toBeNull();
    expect(screen.queryByText(/GitHub is slow/)).toBeNull();
  });

  it('helps when a repository is not in the list', async () => {
    open();
    await screen.findByText('web');
    await userEvent.type(box(), 'invoices');
    expect(
      screen.getByRole('heading', {
        name: 'Nothing here is called “invoices”',
      }),
    ).toBeVisible();
    expect(
      screen.getByText(
        'Signed in as anna, who sees 6 repositories of acme and anna.',
      ),
    ).toBeVisible();
    await press('Sign in with another account');
    expect(
      screen.getByRole('heading', { name: 'Where is your code?' }),
    ).toBeVisible();
  });

  const blocked = (b: BlockedOwner[]) => {
    let n = 0;
    return {
      'addProject:repositories': () =>
        n++ === 0
          ? { ...answer([repository('notes', { owner: 'anna' })]), blocked: b }
          : answer(LIST),
    } satisfies FakeHandlers;
  };

  it('shows how to ask an organization to approve Shellie, and looks again', async () => {
    const { sent } = open(
      blocked([{ owner: 'acme', why: 'approval', url: null }]),
    );
    await press('acme has not approved Shellie. See how to ask');
    expect(
      screen.getByRole('heading', {
        name: 'acme has not approved Shellie yet',
      }),
    ).toBeVisible();
    await press(/Open my apps on GitHub/);
    expect(sent('shell:openExternal')).toEqual([
      ['https://github.com/settings/applications'],
    ]);
    await press('Check again');
    expect(await screen.findByText('orders-api')).toBeVisible();
    expect(sent('addProject:repositories')).toHaveLength(2);
  });

  it('opens the company sign-in of an organization, and looks again', async () => {
    const url = 'https://github.com/orgs/acme/sso?authorization_request=1';
    const { sent } = open(blocked([{ owner: 'acme', why: 'sign-in', url }]));
    await press('acme wants your company sign-in. Go on');
    await press(/Go on with GitHub/);
    expect(sent('shell:openExternal')).toEqual([[url]]);
    act(() => void window.dispatchEvent(new Event('focus')));
    expect(await screen.findByText('orders-api')).toBeVisible();
  });

  it('a link into such an organization goes to the same page', async () => {
    open({
      'addProject:find': () => ({ owner: 'corp', why: 'approval', url: null }),
    });
    await screen.findByText('web');
    await paste('https://github.com/corp/thing');
    expect(
      await screen.findByRole('heading', {
        name: 'corp has not approved Shellie yet',
      }),
    ).toBeVisible();
  });

  it('shows one account while another failed', async () => {
    open(
      {
        'addProject:sources': () => [
          { connectionId: 'c1', login: 'anna', host: 'github' },
          { connectionId: 'c2', login: 'work', host: 'github' },
        ],
        'addProject:repositories': (auth) => {
          if ('connectionId' in auth && auth.connectionId === 'c2')
            throw new Error('GitHub rejected the token. Sign in again.');
          return answer(LIST);
        },
      },
      {
        connections: [
          project(),
          project({ id: 'c2', userUniqueName: 'work', status: 'unauthorized' }),
        ],
      },
    );
    expect(await screen.findByText('orders-api')).toBeVisible();
    expect(screen.getByText(/GitHub rejected the token/)).toBeVisible();
    await press('Fix sign-in');
    expect(
      screen.getByRole('button', { name: 'Sign in with GitHub' }),
    ).toBeVisible();
  });
});

describe('without a sign-in', () => {
  it('asks where the code is, says what signing in does, then shows the list', async () => {
    const { emit, sent } = open({}, { connections: [] });
    expect(
      await screen.findByRole('heading', { name: 'Where is your code?' }),
    ).toBeVisible();
    expect(screen.getByText('Signing in downloads nothing.')).toBeVisible();
    await press('Azure DevOps');
    expect(useStore.getState().screen).toMatchObject({
      kind: 'connect',
      provider: 'azure-devops',
    });
    act(() =>
      emit('github:connect:state', {
        state: 'signed-in',
        login: 'anna',
        message: null,
      }),
    );
    expect(await screen.findByText('orders-api')).toBeVisible();
    expect(sent('addProject:repositories')).toEqual([[{ signIn: true }]]);
  });
});

it('a repository of a team’s project that is here already is in your project, and its brain is not offered', async () => {
  const shop = teamBrain('Webshop', [
    ['web', 'work'],
    ['api', 'work'],
  ]);
  const { remoteUrl } = parseRepoJoin(shop.joinLink)!;
  open({
    'addProject:repositories': () =>
      answer([repository('webshop-brain', { brain: true }), repository('web')]),
    'addProject:brains': () => ({ brains: [shop], unread: 0 }),
    'brain:list': () => [
      brainView({
        id: 'b1',
        connectionId: 'c1',
        sharing: { home: 'repo', remoteUrl } as never,
      }),
    ],
  });
  await waitFor(() =>
    expect(
      screen.getByText('web', { selector: 'strong' }).closest('li'),
    ).toHaveTextContent('in your project'),
  );
  expect(screen.queryByRole('button', { name: /^Join/ })).toBeNull();
});
