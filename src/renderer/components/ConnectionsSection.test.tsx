import { render, screen, within } from '@testing-library/react';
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

const webshop: Connection = {
  ...ok,
  id: 'c2',
  name: 'client',
  organizationUrl: 'https://dev.azure.com/client',
  project: 'Webshop',
};
const kwito: Connection = {
  ...ok,
  id: 'g1',
  name: 'anna',
  organizationUrl: 'https://github.com/anna',
  project: 'kwito',
  provider: 'github',
  userUniqueName: 'anna',
  github: {
    owner: 'anna',
    ownerKind: 'user',
    board: null,
    repository: 'kwito',
  },
};
const row = (id: string) => within(document.getElementById(`conn-${id}`)!);

describe('Settings › Projects', () => {
  it('lists each project with its account and state, and no tracker cards', async () => {
    installFakeApi();
    useStore.setState({ connections: [ok, kwito] });
    render(<ConnectionsSection />);
    expect(screen.queryByRole('radio')).toBeNull();
    expect(
      row('c1').getByText('Azure DevOps · unreliablewitness'),
    ).toBeVisible();
    expect(row('g1').getByText('GitHub · anna')).toBeVisible();
    expect(row('c1').getByText('Connected as Dries Hoebeke')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Fix sign-in' })).toBeNull();
    await userEvent.click(row('g1').getByRole('button', { name: 'kwito' }));
    expect(useStore.getState().screen).toEqual({
      kind: 'settings',
      scope: 'project',
      connectionId: 'g1',
    });
  });

  it('adds a project on its own page', async () => {
    installFakeApi();
    useStore.setState({ screen: { kind: 'settings' } });
    render(<ConnectionsSection />);
    expect(screen.getByText('No projects yet')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Add project' }));
    expect(useStore.getState().screen).toEqual({
      kind: 'add-project',
      returnTo: { kind: 'settings' },
    });
  });

  it('says so when someone works without a project, still with Add project', async () => {
    installFakeApi();
    useStore.setState((s) => ({
      settings: {
        ...s.settings,
        onboarding: { tracker: 'none' },
      } as never,
    }));
    render(<ConnectionsSection />);
    expect(
      screen.getByText(
        'You work without a project. Tasks start blank on a branch.',
      ),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Add project' })).toBeVisible();
    useStore.setState({ settings: null });
  });

  it('fixes a rejected sign-in in its row and says what it repaired', async () => {
    const rejected = { ...webshop, status: 'unauthorized' as const };
    useStore.setState({ connections: [ok, rejected] });
    const { calls } = installFakeApi({
      'connections:fixSignIn': () => ({
        fixed: ['Webshop', 'Portal', 'Shop'],
        skipped: [{ name: 'Old', why: 'It is gone.' }],
      }),
      'connections:list': () => [ok, webshop],
    });
    render(<ConnectionsSection />);
    expect(row('c2').getByText('Sign-in rejected')).toBeVisible();
    await userEvent.click(
      row('c2').getByRole('button', { name: 'Fix sign-in' }),
    );
    await userEvent.type(
      row('c2').getByLabelText('Personal access token'),
      'fresh',
    );
    await userEvent.click(row('c2').getByRole('button', { name: 'Check' }));
    expect(
      await row('c2').findByText(
        '3 projects fixed. Old was skipped: It is gone.',
      ),
    ).toBeVisible();
    expect(row('c2').queryByLabelText('Personal access token')).toBeNull();
    expect(
      calls.find((c) => c.channel === 'connections:fixSignIn')?.args[0],
    ).toBe('c2');
  });

  it('tries one again that cannot be reached', async () => {
    useStore.setState({
      connections: [{ ...webshop, status: 'unreachable' }],
    });
    const { calls } = installFakeApi({ 'connections:verify': () => webshop });
    render(<ConnectionsSection />);
    expect(row('c2').getByText('Cannot be reached')).toBeVisible();
    await userEvent.click(row('c2').getByRole('button', { name: 'Try again' }));
    expect(
      calls
        .filter((c) => c.channel === 'connections:verify')
        .map((c) => c.args),
    ).toEqual([['c2']]);
  });

  it('opens Fix sign-in of the project Settings was opened at', () => {
    installFakeApi();
    useStore.setState({
      connections: [ok, webshop],
      screen: { kind: 'settings', section: 'conn-c2' },
    });
    render(<ConnectionsSection />);
    expect(row('c2').getByLabelText('Personal access token')).toBeVisible();
    expect(row('c1').queryByLabelText('Personal access token')).toBeNull();
  });

  it('has one sign-in open at a time', async () => {
    installFakeApi({ 'github:connect:cancel': () => undefined });
    const bad = { ...kwito, status: 'unauthorized' as const };
    useStore.setState({ connections: [bad, { ...bad, id: 'g2' }] });
    render(<ConnectionsSection />);
    await userEvent.click(
      row('g1').getByRole('button', { name: 'Fix sign-in' }),
    );
    expect(row('g1').getByText('Sign in with GitHub')).toBeVisible();
    await userEvent.click(
      row('g2').getByRole('button', { name: 'Fix sign-in' }),
    );
    expect(row('g2').getByText('Sign in with GitHub')).toBeVisible();
    expect(row('g1').queryByText('Sign in with GitHub')).toBeNull();
  });
});
