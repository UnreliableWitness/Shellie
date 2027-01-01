import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Connection } from '../../../shared/types';
import { type AppSettings, defaultSettings } from '../../../shared/usage';
import { useStore } from '../../store';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { SettingsScreen } from '../SettingsScreen';

const conn: Connection = {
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

const settings = (patch: Partial<AppSettings>): AppSettings => ({
  ...defaultSettings(),
  onboarding: {
    ...defaultSettings().onboarding,
    agentsCheckedAt: '2026-10-22T09:00:00.000Z',
  },
  ...patch,
});

/** The row element of a setting, found by its "Category: Title" heading. */
const row = (text: string) => {
  const title = screen
    .getAllByText((_, el) => el?.classList.contains('setting-title') ?? false)
    .find((el) => el.textContent === text);
  if (!title) throw new Error(`No row ${text}`);
  return title.closest('.setting-row') as HTMLElement;
};

beforeEach(() => {
  window.localStorage.clear();
  useStore.setState({ settings: settings({}) });
  useStore.setState({
    repos: [],
    tasks: [],
    connections: [],
    notices: [],
    screen: { kind: 'settings' },
  });
});

describe('UserScope rows', () => {
  it('theme row shows modified when not system and Reset saves system', async () => {
    let stored = settings({ theme: 'dark' });
    const { calls } = installFakeApi({
      'settings:get': () => stored,
      'settings:save': (next) => (stored = next),
    });
    useStore.setState({
      settings: stored,
      screen: { kind: 'settings', section: 'appearance' },
    });
    render(<SettingsScreen />);
    const select = await screen.findByRole('combobox', { name: 'Theme' });
    await waitFor(() => expect(select).toHaveValue('dark'));
    const theme = row('Theme');
    expect(theme).toHaveAttribute('data-modified', 'true');
    await userEvent.click(
      within(theme).getByRole('button', { name: 'More actions for Theme' }),
    );
    await userEvent.click(screen.getByRole('menuitem', { name: 'Reset' }));
    await waitFor(() => expect(select).toHaveValue('system'));
    expect(
      calls.filter((c) => c.channel === 'settings:save').at(-1)?.args[0],
    ).toMatchObject({ theme: 'system' });
    expect(row('Theme')).not.toHaveAttribute('data-modified');
  });

  it('the look is saved when picked, and Reset goes back to Calm', async () => {
    let stored = settings({});
    const { calls } = installFakeApi({
      'settings:get': () => stored,
      'settings:save': (next) => (stored = next),
    });
    useStore.setState({
      settings: stored,
      screen: { kind: 'settings', section: 'appearance' },
    });
    render(<SettingsScreen />);
    const saved = () =>
      calls.filter((c) => c.channel === 'settings:save').at(-1)?.args[0];
    expect(await screen.findByRole('radio', { name: 'Calm' })).toBeChecked();
    await userEvent.click(screen.getByRole('radio', { name: 'Loud' }));
    await waitFor(() =>
      expect(screen.getByRole('radio', { name: 'Loud' })).toBeChecked(),
    );
    expect(saved()).toMatchObject({ look: 'loud', theme: 'system' });
    await userEvent.click(
      within(row('Look')).getByRole('button', {
        name: 'More actions for Look',
      }),
    );
    await userEvent.click(screen.getByRole('menuitem', { name: 'Reset' }));
    await waitFor(() => expect(saved()).toMatchObject({ look: 'calm' }));
  });

  it("search 'idle' finds Time: Idle minutes only", async () => {
    installFakeApi();
    render(<SettingsScreen />);
    await screen.findByLabelText('Idle minutes');
    await userEvent.type(
      screen.getByRole('searchbox', { name: 'Search settings' }),
      'idle',
    );
    const rows = document.querySelectorAll('.settings-scope .setting-row');
    expect(
      [...rows].map((r) => r.querySelector('.setting-title')?.textContent),
    ).toEqual(['Time: Idle minutes']);
    expect(screen.getByRole('link', { name: 'Time' })).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Appearance' })).toBeNull();
  });

  it('deep link conn-<id> still opens the token form', async () => {
    installFakeApi();
    useStore.setState({
      connections: [conn],
      screen: { kind: 'settings', section: 'conn-c1' },
    });
    render(<SettingsScreen />);
    expect(screen.getByRole('tab', { name: 'User' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByLabelText('Personal access token')).toBeVisible();
    expect(document.getElementById('conn-c1')).toBeVisible();
    expect(row('Your projects')).toContainElement(
      document.getElementById('conn-c1'),
    );
  });

  it('Projects lists connections and a project name opens its scope', async () => {
    installFakeApi();
    useStore.setState({ connections: [conn] });
    render(<SettingsScreen />);
    const projects = row('Your projects');
    expect(projects).toHaveTextContent('Connected as Dries Hoebeke');
    expect(
      within(projects).queryByRole('button', { name: 'Verify' }),
    ).toBeNull();
    expect(
      within(projects).queryByRole('button', { name: 'Remove' }),
    ).toBeNull();
    await userEvent.click(
      within(projects).getByRole('button', { name: 'Shellie' }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'settings',
      scope: 'project',
      connectionId: 'c1',
    });
  });

  it('User has no Brains category', async () => {
    installFakeApi();
    render(<SettingsScreen />);
    await screen.findByLabelText('Idle minutes');
    expect(document.getElementById('brains')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Brains' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Projects' })).toBeVisible();
  });
});
