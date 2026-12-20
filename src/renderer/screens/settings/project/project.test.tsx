import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type { BrainView } from '../../../../shared/brain';
import type { Connection, Repo } from '../../../../shared/types';
import { useStore } from '../../../store';
import { installFakeApi } from '../../../test-helpers/fakeApi';
import { useWorkItemTypes } from '../../../workItemTypes';
import { ProjectScope } from '../ProjectScope';

const conn: Connection = {
  id: 'c1',
  name: 'unreliablewitness',
  organizationUrl: 'https://dev.azure.com/unreliablewitness',
  project: 'Shellie',
  user: 'Dries Hoebeke',
  status: 'ok',
  checkedAt: '2026-10-14T10:00:00.000Z',
  userUniqueName: 'dries@example.com',
  provider: 'azure-devops' as const,
  workItemOnStart: {
    moveToInProgress: true,
    assignToMe: true,
    stateOverrides: {},
  },
};
const sibling: Connection = {
  ...conn,
  id: 'c2',
  name: 'unreliablewitness/Webshop',
  project: 'Webshop',
};
const other: Connection = {
  ...conn,
  id: 'c3',
  name: 'client',
  organizationUrl: 'https://dev.azure.com/client',
  project: 'Portal',
};

const repo = (id: string, connectionId: string | null): Repo => ({
  id,
  name: id,
  path: `/src/${id}`,
  baseBranch: 'main',
  connectionId,
  configFound: true,
  discovered: false,
  managed: false,
  overrides: {},
  workItemOnStart: {
    moveToInProgress: true,
    assignToMe: true,
    stateOverrides: {},
  },
});

const brain = (
  id: string,
  name: string,
  connectionId: string,
  archived = false,
): BrainView =>
  ({
    id,
    name,
    connectionId,
    project: 'Shellie',
    path: `/data/brains/${id}`,
    wiki: null,
    archived,
    options: {
      contextInTaskMd: true,
      addDirForClaude: true,
      syncAfterRefresh: false,
      weeklyDigest: false,
      dailyTokenCap: 500000,
      openBrainTerminalOnStart: false,
      model: 'sonnet',
    },
    health: null,
    jobs: [],
    keeper: null,
    newerShellie: false,
  }) as unknown as BrainView;

const row = (id: string) => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`No row ${id}`);
  return el;
};

beforeEach(() => {
  useWorkItemTypes.getState().reset();
  useStore.setState({
    repos: [],
    tasks: [],
    connections: [conn, sibling, other],
    notices: [],
    screen: { kind: 'settings', scope: 'project', connectionId: 'c1' },
  });
});

describe('ProjectScope categories', () => {
  it('saves the default on the connection', async () => {
    const { calls } = installFakeApi({
      'workItems:types': () => [
        {
          name: 'Task',
          color: null,
          icon: null,
          states: [
            { name: 'To Do', color: null, category: 'todo' },
            { name: 'Doing', color: null, category: 'doing' },
          ],
        },
      ],
    });
    render(<ProjectScope connection={conn} active />);
    const move = row('project-workitems-move');
    expect(move).not.toHaveAttribute('data-modified');
    await userEvent.click(
      within(move).getByRole('checkbox', {
        name: 'Move the work item to In Progress on start',
      }),
    );
    await waitFor(() =>
      expect(
        calls.find((c) => c.channel === 'connections:update')?.args,
      ).toEqual([
        'c1',
        {
          workItemOnStart: {
            moveToInProgress: false,
            assignToMe: true,
            stateOverrides: {},
          },
        },
      ]),
    );
    await userEvent.selectOptions(
      await screen.findByLabelText('In Progress state for Task'),
      'Doing',
    );
    await waitFor(() =>
      expect(
        calls.filter((c) => c.channel === 'workItems:types')[0]?.args,
      ).toEqual(['c1']),
    );
  });

  it("default repository lists the project's repos, saves the choice and Reset clears it", async () => {
    const { calls } = installFakeApi();
    useStore.setState({
      repos: [repo('loose', null), repo('api', 'c1'), repo('web', 'c1')],
    });
    const { rerender } = render(<ProjectScope connection={conn} active />);
    const def = row('project-repos-default');
    expect(def).not.toHaveAttribute('data-modified');
    const select = within(def).getByRole('combobox', {
      name: 'Default repository',
    });
    expect(select).toHaveValue('');
    expect(
      within(select)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['First added (api)', 'api', 'web']);
    await userEvent.selectOptions(select, 'web');
    await waitFor(() =>
      expect(
        calls.find((c) => c.channel === 'connections:update')?.args,
      ).toEqual(['c1', { defaultRepoId: 'web' }]),
    );

    rerender(
      <ProjectScope connection={{ ...conn, defaultRepoId: 'web' }} active />,
    );
    expect(row('project-repos-default')).toHaveAttribute(
      'data-modified',
      'true',
    );
    expect(
      screen.getByRole('combobox', { name: 'Default repository' }),
    ).toHaveValue('web');
    await userEvent.click(
      screen.getByRole('button', {
        name: 'More actions for Default repository',
      }),
    );
    await userEvent.click(screen.getByRole('menuitem', { name: 'Reset' }));
    await waitFor(() =>
      expect(
        calls.filter((c) => c.channel === 'connections:update').at(-1)?.args,
      ).toEqual(['c1', { defaultRepoId: null }]),
    );
  });

  it('default repository falls back to First added when the default left the project', () => {
    installFakeApi();
    useStore.setState({ repos: [repo('api', 'c1'), repo('web', 'c2')] });
    render(
      <ProjectScope connection={{ ...conn, defaultRepoId: 'web' }} active />,
    );
    expect(row('project-repos-default')).not.toHaveAttribute('data-modified');
    expect(
      screen.getByRole('combobox', { name: 'Default repository' }),
    ).toHaveValue('');
  });

  it('remove confirms with repo and brain counts and calls connections:remove', async () => {
    const { calls } = installFakeApi({
      'brain:list': () => [
        brain('b1', 'Shellie brain', 'c1'),
        brain('b2', 'Old brain', 'c1', true),
        brain('b3', 'Webshop brain', 'c2'),
      ],
      'connections:remove': () => undefined,
    });
    useStore.setState({
      repos: [repo('r1', 'c1'), repo('r2', 'c1'), repo('r3', 'c2')],
    });
    render(<ProjectScope connection={conn} active />);
    await screen.findByText('Shellie brain');
    await userEvent.click(
      within(row('project-danger-remove')).getByRole('button', {
        name: 'Remove project',
      }),
    );
    expect(
      screen.getByText('2 repositories will be unlinked and 1 brain archived.'),
    ).toBeInTheDocument();
    expect(calls.some((c) => c.channel === 'connections:remove')).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() =>
      expect(useStore.getState().screen).toEqual({
        kind: 'settings',
        scope: 'user',
        section: 'ado',
      }),
    );
    expect(calls.find((c) => c.channel === 'connections:remove')?.args).toEqual(
      ['c1'],
    );
  });

  it('token row names the organization’s project count and updates them all', async () => {
    const { calls } = installFakeApi({
      'connections:save': (input) => ({ ...conn, id: input.id ?? 'x' }),
      'connections:list': () => [conn, sibling, other],
    });
    render(<ProjectScope connection={conn} active />);
    const token = row('project-conn-token');
    expect(token).toHaveTextContent(
      'One token for all 2 projects of unreliablewitness',
    );
    await userEvent.click(
      within(token).getByRole('button', { name: 'Update token' }),
    );
    await userEvent.type(
      within(token).getByLabelText('New personal access token'),
      'secret',
    );
    await userEvent.click(
      within(token).getByRole('button', { name: 'Save token' }),
    );
    await waitFor(() =>
      expect(
        calls
          .filter((c) => c.channel === 'connections:save')
          .map((c) => (c.args[0] as { id: string }).id),
      ).toEqual(['c1', 'c2']),
    );
    await waitFor(() =>
      expect(within(token).queryByLabelText('New personal access token')).toBe(
        null,
      ),
    );
  });

  it('status row shows the status and verifies', async () => {
    const { calls } = installFakeApi({
      'connections:verify': () => conn,
      'connections:list': () => [conn, sibling, other],
    });
    render(<ProjectScope connection={conn} active />);
    const status = row('project-conn-status');
    expect(status).toHaveTextContent('Connected as Dries Hoebeke');
    await userEvent.click(
      within(status).getByRole('button', { name: 'Verify' }),
    );
    await waitFor(() =>
      expect(
        calls.find((c) => c.channel === 'connections:verify')?.args,
      ).toEqual(['c1']),
    );
  });

  it("a GitHub project's state picker lists every board option but done, and hides without a Status field", async () => {
    const board = {
      number: 3,
      id: 'PVT_3',
      title: 'Shellie Test',
      statusFieldId: 'F1',
      iterationFieldId: null,
    };
    const gh: Connection = {
      ...conn,
      id: 'g1',
      organizationUrl: 'https://github.com/acme',
      provider: 'github',
      github: { owner: 'acme', ownerKind: 'organization', board },
    };
    useStore.setState({ connections: [gh] });
    installFakeApi({
      'workItems:types': () => [
        {
          name: 'Issue',
          color: null,
          icon: null,
          states: [
            { name: 'Todo', color: null, category: 'todo' },
            { name: 'In Progress', color: null, category: 'doing' },
            { name: 'In review', color: null, category: 'review' },
            { name: 'Done', color: null, category: 'done' },
          ],
        },
      ],
    });
    const { unmount } = render(<ProjectScope connection={gh} active />);
    const select = await screen.findByLabelText('In Progress state for Issue');
    // A GitHub project says issue where Azure DevOps says work item.
    const onStart = document.getElementById('project-workitems')!;
    expect(onStart.textContent).not.toMatch(/work item/i);
    expect(
      screen.getByLabelText('Move the issue to In Progress on start'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Start moves the issue to In Progress on the board.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Start assigns an unassigned issue to you.'),
    ).toBeInTheDocument();
    expect(
      within(select)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Default', 'Todo', 'In Progress', 'In review']);
    unmount();
    const noStatus = {
      ...gh,
      github: { ...gh.github!, board: { ...board, statusFieldId: null } },
    };
    const { unmount: again } = render(
      <ProjectScope connection={noStatus} active />,
    );
    expect(document.getElementById('project-workitems-states')).toBeNull();
    expect(document.getElementById('project-workitems-move')).toBeNull();
    expect(document.getElementById('project-workitems-assign')).not.toBeNull();
    again();
    render(
      <ProjectScope
        connection={{ ...gh, github: { ...gh.github!, board: null } }}
        active
      />,
    );
    expect(document.getElementById('project-workitems-states')).toBeNull();
  });

  it('a GitHub project shows its owner and board, and Change board saves with the stored token', async () => {
    const board = {
      number: 3,
      id: 'PVT_3',
      title: 'Shellie Test',
      statusFieldId: 'F1',
      iterationFieldId: null,
    };
    const gh: Connection = {
      ...conn,
      id: 'g1',
      name: 'acme',
      organizationUrl: 'https://github.com/acme',
      project: 'Shellie Test',
      provider: 'github',
      github: { owner: 'acme', ownerKind: 'organization', board },
    };
    useStore.setState({ connections: [gh] });
    const { calls } = installFakeApi({
      'github:connect:cancel': () => undefined,
      'github:connect:boards': () => ({ boards: [board], note: null }),
      'github:connect:save': () => ({
        ...gh,
        github: { ...gh.github!, board: null },
      }),
    });
    render(<ProjectScope connection={gh} active />);
    const place = row('project-conn-board');
    expect(place).toHaveTextContent('acme');
    expect(place).toHaveTextContent('Shellie Test');
    await userEvent.click(
      within(place).getByRole('button', { name: 'Change board' }),
    );
    await within(place).findByRole('option', { name: 'Shellie Test' });
    await userEvent.selectOptions(
      within(place).getByLabelText('Board'),
      'No board',
    );
    await userEvent.click(
      within(place).getByRole('button', { name: 'Save board' }),
    );
    await waitFor(() =>
      expect(
        calls.find((c) => c.channel === 'github:connect:save')?.args[0],
      ).toMatchObject({
        auth: { connectionId: 'g1' },
        owner: 'acme',
        board: null,
      }),
    );
  });

  it('a GitHub project keeps one connect form open: Change board closes Update token', async () => {
    const gh: Connection = {
      ...conn,
      id: 'g1',
      name: 'acme',
      organizationUrl: 'https://github.com/acme',
      provider: 'github',
      github: { owner: 'acme', ownerKind: 'organization', board: null },
    };
    useStore.setState({ connections: [gh] });
    installFakeApi({
      'github:connect:cancel': () => undefined,
      'github:connect:boards': () => ({ boards: [], note: null }),
    });
    render(<ProjectScope connection={gh} active />);
    const token = row('project-conn-token');
    await userEvent.click(
      within(token).getByRole('button', { name: 'Update token' }),
    );
    expect(within(token).getByText('Sign in with GitHub')).toBeTruthy();
    await userEvent.click(
      within(row('project-conn-board')).getByRole('button', {
        name: 'Change board',
      }),
    );
    expect(within(token).queryByText('Sign in with GitHub')).toBeNull();
    expect(
      within(token).getByRole('button', { name: 'Update token' }),
    ).toBeTruthy();
    expect(
      await within(row('project-conn-board')).findByLabelText('Board'),
    ).toBeTruthy();
  });

  it('a GitHub project asks to authorise the token for single sign-on, with its link, not as a rejected token', async () => {
    const gh: Connection = {
      ...conn,
      id: 'g1',
      name: 'acme',
      organizationUrl: 'https://github.com/acme',
      provider: 'github',
      github: { owner: 'acme', ownerKind: 'organization', board: null },
    };
    useStore.setState({ connections: [gh] });
    installFakeApi({
      'connections:verify': () => {
        throw new Error(
          'Authorise this token for acme: https://github.com/orgs/acme/sso',
        );
      },
    });
    render(<ProjectScope connection={gh} active />);
    const status = row('project-conn-status');
    await userEvent.click(
      within(status).getByRole('button', { name: 'Verify' }),
    );
    expect(await within(status).findByRole('alert')).toHaveTextContent(
      'Authorise this token for acme.',
    );
    expect(
      within(status).getByRole('link', { name: /Open on GitHub/ }),
    ).toHaveAttribute('href', 'https://github.com/orgs/acme/sso');
    expect(useStore.getState().notices).toEqual([]);
  });

  it('identity row shows who I am there', () => {
    installFakeApi();
    render(<ProjectScope connection={conn} active />);
    const identity = row('project-conn-identity');
    expect(identity).toHaveTextContent('Dries Hoebeke');
    expect(identity).toHaveTextContent('dries@example.com');
  });

  it('brains category lists only this connection’s brains', async () => {
    installFakeApi({
      'brain:list': () => [
        brain('b1', 'Shellie brain', 'c1'),
        brain('b2', 'Old brain', 'c1', true),
        brain('b3', 'Webshop brain', 'c2'),
      ],
    });
    render(<ProjectScope connection={conn} active />);
    const brains = row('project-brains-list');
    expect(
      await within(brains).findByText('Shellie brain'),
    ).toBeInTheDocument();
    expect(
      within(within(brains).getByLabelText('Archived brains')).getByText(
        'Old brain',
      ),
    ).toBeInTheDocument();
    expect(within(brains).queryByText('Webshop brain')).toBeNull();
    expect(
      within(brains).getByRole('button', { name: 'Create brain' }),
    ).toBeInTheDocument();
  });
});
