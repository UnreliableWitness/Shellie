import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Connection } from '../../shared/types';
import { useStore } from '../store';
import { installFakeApi } from '../test-helpers/fakeApi';
import { ConnectionsSection } from './ConnectionsSection';

const ok: Connection = {
  id: 'c1',
  name: 'unreliablewitness',
  organizationUrl: 'https://dev.azure.com/unreliablewitness',
  project: 'Shellie',
  user: 'Dries Hoebeke',
  status: 'ok',
  checkedAt: '2026-10-14T10:00:00.000Z',
  userUniqueName: null,
  provider: 'azure-devops' as const,
  workItemOnStart: {
    moveToInProgress: true,
    assignToMe: true,
    stateOverrides: {},
  },
};

beforeEach(() =>
  useStore.setState({
    repos: [],
    tasks: [],
    notices: [],
    connections: [],
    screen: { kind: 'settings' },
  }),
);

describe('ConnectionsSection', () => {
  it('lists connections with their status', () => {
    installFakeApi();
    useStore.setState({
      connections: [
        ok,
        {
          ...ok,
          id: 'c2',
          organizationUrl: 'https://dev.azure.com/client',
          name: 'client',
          status: 'unauthorized',
          user: null,
        },
      ],
    });
    render(<ConnectionsSection />);
    expect(screen.getByText('Connected as Dries Hoebeke')).toBeInTheDocument();
    expect(
      screen.getByText('https://dev.azure.com/unreliablewitness'),
    ).toBeInTheDocument();
    expect(screen.getAllByText('Shellie')).toHaveLength(2);
    expect(
      screen.getByText('Token rejected, enter it again'),
    ).toBeInTheDocument();
  });

  it('groups connections by organization, each group with Add a project', async () => {
    installFakeApi();
    useStore.setState({
      connections: [
        ok,
        {
          ...ok,
          id: 'c2',
          name: 'unreliablewitness/Webshop',
          project: 'Webshop',
        },
        {
          ...ok,
          id: 'c3',
          name: 'client',
          organizationUrl: 'https://dev.azure.com/client',
          project: 'Portal',
        },
      ],
    });
    const { container } = render(<ConnectionsSection />);
    const groups = container.querySelectorAll('.conn-group');
    expect(groups).toHaveLength(2);
    expect(groups[0].querySelectorAll('.list-row')).toHaveLength(2);
    expect(groups[1].querySelectorAll('.list-row')).toHaveLength(1);
    expect(
      screen.getAllByRole('button', { name: 'Add a project' }),
    ).toHaveLength(2);
    expect(
      screen.getAllByRole('button', { name: 'Update token' }),
    ).toHaveLength(2);
    await userEvent.click(
      screen.getAllByRole('button', { name: 'Add a project' })[1],
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'connect',
      from: 'settings',
      connectionId: 'c3',
    });
  });

  it('shows the provider picker and opens the Connect page to add a project', async () => {
    installFakeApi();
    render(<ConnectionsSection />);
    expect(screen.getByRole('heading', { name: 'Projects' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: /Azure DevOps/ })).toBeChecked();
    expect(screen.getByRole('radio', { name: /GitHub/ })).toBeEnabled();
    expect(
      screen.getByText(
        'No projects yet. Add your organization and pick its projects with a personal access token.',
      ),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Add project/ }));
    expect(useStore.getState().screen).toEqual({
      kind: 'connect',
      from: 'settings',
    });
  });

  it('opens the Connect page with GitHub chosen after picking the GitHub card', async () => {
    installFakeApi();
    render(<ConnectionsSection />);
    await userEvent.click(screen.getByRole('radio', { name: /GitHub/ }));
    await userEvent.click(screen.getByRole('button', { name: /Add project/ }));
    expect(useStore.getState().screen).toEqual({
      kind: 'connect',
      from: 'settings',
      provider: 'github',
    });
  });

  it('saves No tracker from the picker', async () => {
    const { calls } = installFakeApi({ 'settings:save': (x) => x });
    render(<ConnectionsSection />);
    await userEvent.click(screen.getByRole('radio', { name: /No tracker/ }));
    await waitFor(() =>
      expect(
        calls.find((c) => c.channel === 'settings:save')?.args[0],
      ).toMatchObject({ onboarding: { tracker: 'none' } }),
    );
    expect(screen.getByRole('radio', { name: /No tracker/ })).toBeChecked();
    expect(screen.queryByRole('button', { name: /Add project/ })).toBeNull();
  });

  it('updates the token of every connection of the organization with the same token', async () => {
    const webshop = {
      ...ok,
      id: 'c2',
      name: 'unreliablewitness/Webshop',
      project: 'Webshop',
    };
    useStore.setState({ connections: [ok, webshop] });
    const { calls } = installFakeApi({
      'connections:save': (input) => (input.id === 'c1' ? ok : webshop),
      'connections:list': () => [ok, webshop],
    });
    render(<ConnectionsSection />);
    await userEvent.click(screen.getByRole('button', { name: 'Update token' }));
    expect(screen.getByText(/Project and Team \(Read\)/)).toBeTruthy();
    await userEvent.type(
      screen.getByLabelText('New personal access token'),
      'fresh-pat',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Save token' }));
    await waitFor(() =>
      expect(
        calls
          .filter((c) => c.channel === 'connections:save')
          .map((c) => c.args[0]),
      ).toEqual([
        {
          id: 'c1',
          name: 'unreliablewitness',
          organizationUrl: 'https://dev.azure.com/unreliablewitness',
          project: 'Shellie',
          pat: 'fresh-pat',
        },
        {
          id: 'c2',
          name: 'unreliablewitness/Webshop',
          organizationUrl: 'https://dev.azure.com/unreliablewitness',
          project: 'Webshop',
          pat: 'fresh-pat',
        },
      ]),
    );
    await waitFor(() =>
      expect(
        screen.queryByLabelText('New personal access token'),
      ).not.toBeInTheDocument(),
    );
  });

  it('a project name opens its Project scope; Verify and Remove live there', async () => {
    installFakeApi();
    useStore.setState({ connections: [ok] });
    render(<ConnectionsSection />);
    expect(screen.queryByRole('button', { name: 'Verify' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Shellie' }));
    expect(useStore.getState().screen).toEqual({
      kind: 'settings',
      scope: 'project',
      connectionId: 'c1',
    });
  });

  it('replaces the token of an existing connection, checked like a new one', async () => {
    useStore.setState({ connections: [{ ...ok, status: 'unauthorized' }] });
    const { calls } = installFakeApi({
      'connections:save': () => ok,
      'connections:list': () => [ok],
    });
    render(<ConnectionsSection />);
    expect(
      screen.queryByLabelText('New personal access token'),
    ).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Update token' }));
    await userEvent.type(
      screen.getByLabelText('New personal access token'),
      'fresh-pat',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Save token' }));
    await waitFor(() =>
      expect(
        calls.find((c) => c.channel === 'connections:save')?.args[0],
      ).toEqual({
        id: 'c1',
        name: 'unreliablewitness',
        organizationUrl: 'https://dev.azure.com/unreliablewitness',
        project: 'Shellie',
        pat: 'fresh-pat',
      }),
    );
    await waitFor(() => expect(useStore.getState().connections).toEqual([ok]));
    expect(
      screen.queryByLabelText('New personal access token'),
    ).not.toBeInTheDocument();
  });

  it('keeps the token form open with a redacted error when the new token is refused', async () => {
    useStore.setState({ connections: [ok] });
    installFakeApi({
      'connections:save': () => {
        throw new Error('Azure DevOps rejected fresh-pat');
      },
    });
    render(<ConnectionsSection />);
    await userEvent.click(screen.getByRole('button', { name: 'Update token' }));
    await userEvent.type(
      screen.getByLabelText('New personal access token'),
      'fresh-pat',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Save token' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Azure DevOps rejected ***',
    );
    expect(
      screen.getByLabelText('New personal access token'),
    ).toBeInTheDocument();
  });

  it('opens the token form of the connection Settings was opened at', () => {
    installFakeApi();
    useStore.setState({
      connections: [
        ok,
        {
          ...ok,
          id: 'c2',
          name: 'client',
          organizationUrl: 'https://dev.azure.com/client',
        },
      ],
      screen: { kind: 'settings', section: 'conn-c2' },
    });
    const { container } = render(<ConnectionsSection />);
    const forms = container.querySelectorAll('.conn-form');
    expect(forms).toHaveLength(1);
    expect(
      container.querySelector('#conn-c2')?.closest('.conn-group'),
    ).toContainElement(forms[0] as HTMLElement);
  });
  it('lists a GitHub project with its owner and board; Update token signs in and saves through GitHub', async () => {
    const board = {
      number: 3,
      id: 'PVT_3',
      title: 'Shellie Test',
      statusFieldId: 'F1',
      iterationFieldId: null,
    };
    const gh: Connection = {
      ...ok,
      id: 'g1',
      name: 'acme',
      organizationUrl: 'https://github.com/acme',
      project: 'Shellie Test',
      provider: 'github',
      github: { owner: 'acme', ownerKind: 'organization', board },
    };
    const { calls } = installFakeApi({
      'github:connect:cancel': () => undefined,
      'github:connect:probe': () => ({
        login: 'anna-x',
        owners: [{ login: 'anna-x', kind: 'user' }],
        missingScopes: [],
      }),
      'github:connect:save': () => gh,
    });
    useStore.setState({ connections: [ok, gh] });
    render(<ConnectionsSection />);
    const row = document.getElementById('conn-g1')!;
    expect(row).toHaveTextContent('Shellie Test');
    expect(row).toHaveTextContent('acme');
    await userEvent.click(
      within(row).getByRole('button', { name: 'Update token' }),
    );
    expect(
      within(row).getByRole('button', { name: 'Sign in with GitHub' }),
    ).toBeTruthy();
    await userEvent.click(
      within(row).getByRole('button', { name: 'or paste a token' }),
    );
    await userEvent.type(
      within(row).getByLabelText('Personal access token'),
      'ghp_new',
    );
    await userEvent.click(
      within(row).getByRole('button', { name: 'Use token' }),
    );
    await userEvent.click(
      await within(row).findByRole('button', { name: 'Save token' }),
    );
    await waitFor(() =>
      expect(
        calls.filter((c) => c.channel === 'github:connect:save')[0]?.args[0],
      ).toMatchObject({
        auth: { pat: 'ghp_new' },
        owner: 'acme',
        board,
      }),
    );
    expect(calls.some((c) => c.channel === 'connections:save')).toBe(false);
    await waitFor(() =>
      expect(within(row).queryByLabelText('Personal access token')).toBeNull(),
    );
  });
  it('keeps one GitHub connect form open at a time', async () => {
    const gh = (id: string, owner: string): Connection => ({
      ...ok,
      id,
      name: owner,
      organizationUrl: `https://github.com/${owner}`,
      project: owner,
      provider: 'github',
      github: { owner, ownerKind: 'organization', board: null },
    });
    installFakeApi({ 'github:connect:cancel': () => undefined });
    useStore.setState({ connections: [gh('g1', 'acme'), gh('g2', 'globex')] });
    render(<ConnectionsSection />);
    const first = document.getElementById('conn-g1')!;
    const second = document.getElementById('conn-g2')!;
    await userEvent.click(
      within(first).getByRole('button', { name: 'Update token' }),
    );
    expect(within(first).getByText('Sign in with GitHub')).toBeTruthy();
    await userEvent.click(
      within(second).getByRole('button', { name: 'Update token' }),
    );
    expect(within(second).getByText('Sign in with GitHub')).toBeTruthy();
    expect(within(first).queryByText('Sign in with GitHub')).toBeNull();
    expect(
      within(first).getByRole('button', { name: 'Update token' }),
    ).toBeEnabled();
  });
});
