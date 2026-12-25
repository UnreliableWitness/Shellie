import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Connection, Repo } from '../../shared/types';
import { type AppSettings, defaultSettings } from '../../shared/usage';
import { useStore } from '../store';
import { brainView, listedBrain } from '../test-helpers/brainFixture';
import { installFakeApi } from '../test-helpers/fakeApi';
import { Shell } from '../App';
import '../test-helpers/pagesFirst';
import { BrainNewScreen } from './BrainNewScreen';

vi.mock('../components/TerminalView', () => ({ TerminalView: () => null }));

const conn = (id: string, project: string): Connection => ({
  id,
  name: 'unreliablewitness',
  organizationUrl: 'https://dev.azure.com/unreliablewitness',
  project,
  user: 'Dries Hoebeke',
  status: 'ok',
  checkedAt: null,
  userUniqueName: null,
  provider: 'azure-devops',
  workItemOnStart: {
    moveToInProgress: true,
    assignToMe: true,
    stateOverrides: {},
  },
});

const settings = (): AppSettings => {
  const s = defaultSettings();
  return {
    ...s,
    onboarding: { ...s.onboarding, agentsCheckedAt: '2026-10-22T09:00:00Z' },
  };
};

const repo = { id: 'r1', name: 'webshop' } as Repo;

function open(
  connections: Connection[] = [conn('c1', 'Shellie')],
  repos: Repo[] = [repo],
) {
  useStore.setState({
    screen: { kind: 'brain-new', from: 'get-started' },
    previous: { kind: 'get-started' },
    notices: [],
    connections,
    repos,
    settings: settings(),
  });
}

beforeEach(() => open());

describe('BrainNewScreen', () => {
  it('has the step strip, the header, the intro and the form for the one project', async () => {
    installFakeApi();
    render(<BrainNewScreen />);
    expect(screen.getByRole('list', { name: 'Setup steps' })).toBeTruthy();
    expect(
      screen.getByRole('heading', { name: 'A brain for your project' }),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Drop documents or point it at the project's wiki; your agent writes them up as pages, and every task of the project can read them.",
      ),
    ).toBeTruthy();
    expect(await screen.findByLabelText('Name')).toHaveValue('Shellie brain');
    expect(
      screen.queryByRole('combobox', { name: 'Create it for' }),
    ).toBeNull();
  });

  it('with several projects a select picks the one the form is for', async () => {
    open([conn('c1', 'Shellie'), conn('c2', 'Webshop')]);
    installFakeApi();
    render(<BrainNewScreen />);
    expect(await screen.findByLabelText('Name')).toHaveValue('Shellie brain');
    const pick = screen.getByRole('combobox', { name: 'Create it for' });
    expect(
      Array.from(pick.querySelectorAll('option')).map((o) => o.textContent),
    ).toEqual(['unreliablewitness / Shellie', 'unreliablewitness / Webshop']);
    await userEvent.selectOptions(pick, 'unreliablewitness / Webshop');
    expect(screen.getByLabelText('Name')).toHaveValue('Webshop brain');
  });

  it('Skip for now saves brain none and goes Home when everything else is done', async () => {
    const saved: AppSettings[] = [];
    const { tracked } = installFakeApi({
      'settings:get': () => settings(),
      'settings:save': (s) => {
        saved.push(s);
        return s;
      },
    });
    render(<BrainNewScreen />);
    await userEvent.click(screen.getByRole('button', { name: 'Skip for now' }));
    await waitFor(() =>
      expect(useStore.getState().screen).toEqual({ kind: 'home' }),
    );
    expect(saved[0].onboarding.brain).toBe('none');
    expect(tracked).toContainEqual({
      type: 'event',
      name: 'onboarding.step',
      props: { step: 'brain', outcome: 'skipped' },
    });
  });

  it('creating a brain goes on to the next unfinished step', async () => {
    open([conn('c1', 'Shellie')], []);
    const { tracked } = installFakeApi({ 'brain:create': () => brainView() });
    render(<BrainNewScreen />);
    await screen.findByLabelText('Name');
    await userEvent.click(screen.getByRole('button', { name: 'Create brain' }));
    await waitFor(() =>
      expect(useStore.getState().screen).toEqual({
        kind: 'add-repo',
        from: 'get-started',
      }),
    );
    expect(tracked).toContainEqual({
      type: 'event',
      name: 'onboarding.step',
      props: { step: 'brain', outcome: 'continued' },
    });
  });

  it('Back returns to Get started', async () => {
    const { tracked } = installFakeApi();
    render(<BrainNewScreen />);
    await userEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(useStore.getState().screen).toEqual({ kind: 'get-started' });
    expect(tracked).toContainEqual({
      type: 'event',
      name: 'onboarding.step',
      props: { step: 'brain', outcome: 'back' },
    });
  });

  it('goes straight on when the project already has a brain', async () => {
    installFakeApi({ 'brain:list': () => [listedBrain()] });
    render(<BrainNewScreen />);
    await waitFor(() =>
      expect(useStore.getState().screen).toEqual({ kind: 'home' }),
    );
  });

  it('an archived brain does not count', async () => {
    const { calls } = installFakeApi({
      'brain:list': () => [listedBrain({ archived: true })],
    });
    render(<BrainNewScreen />);
    await waitFor(() =>
      expect(calls.map((c) => c.channel)).toContain('brain:list'),
    );
    expect(await screen.findByLabelText('Name')).toBeTruthy();
    expect(useStore.getState().screen.kind).toBe('brain-new');
  });

  it('without a connected project it offers Connect instead of the form', async () => {
    open([]);
    installFakeApi();
    render(<BrainNewScreen />);
    expect(await screen.findByText('Connect a project first.')).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Back' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Skip for now' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));
    expect(useStore.getState().screen).toEqual({
      kind: 'connect',
      from: 'get-started',
    });
  });

  it('opens on the join form when asked', async () => {
    installFakeApi();
    render(<BrainNewScreen way="join" />);
    expect(
      await screen.findByRole('form', { name: 'Join a shared brain' }),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Create brain' })).toBeNull();
    expect(
      screen.queryByRole('combobox', { name: 'Create it for' }),
    ).toBeNull();
    await userEvent.click(
      screen.getByRole('button', { name: 'Create a new one instead' }),
    );
    expect(await screen.findByLabelText('Name')).toBeTruthy();
    expect(
      screen.queryByRole('form', { name: 'Join a shared brain' }),
    ).toBeNull();
  });

  it('joining is a choice of two ways while Teams sharing is on', async () => {
    installFakeApi();
    useStore.setState({ settings: { ...settings(), teamsSharing: true } });
    render(<BrainNewScreen way="join" />);
    expect(
      screen.queryByRole('textbox', { name: 'Join a shared brain' }),
    ).toBeNull();
    await userEvent.click(
      await screen.findByRole('button', { name: 'Join through Teams' }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'brain-join',
      way: 'teams',
      from: 'get-started',
    });
    useStore.setState({ screen: { kind: 'brain-new', from: 'get-started' } });
    await userEvent.click(
      screen.getByRole('button', { name: 'Join through git' }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'brain-join',
      way: 'git',
      from: 'get-started',
    });
  });

  it('the create form offers joining', async () => {
    installFakeApi();
    render(<BrainNewScreen />);
    await screen.findByLabelText('Name');
    await userEvent.click(
      screen.getByRole('button', { name: 'Join an existing brain…' }),
    );
    expect(
      await screen.findByRole('form', { name: 'Join a shared brain' }),
    ).toBeTruthy();
  });

  it('a team brain is offered above the create form', async () => {
    installFakeApi({
      'brain:discover': () => [
        { repositoryId: 'r1', name: 'Acme', joinLink: 'shellie://join?a' },
      ],
    });
    render(<BrainNewScreen />);
    const card = await screen.findByRole('region', { name: 'Join a brain' });
    expect(within(card).getByRole('button', { name: 'Join' })).toBeTruthy();
    expect(await screen.findByLabelText('Name')).toBeTruthy();
  });

  it('opens on the project it was given', async () => {
    open([conn('c1', 'Shellie'), conn('c2', 'Webshop')]);
    installFakeApi();
    render(<BrainNewScreen connectionId="c2" />);
    expect(
      await screen.findByRole('combobox', { name: 'Create it for' }),
    ).toHaveValue('c2');
    expect(await screen.findByLabelText('Name')).toHaveValue('Webshop brain');
  });

  it('Back on the join screen, reached by a link typed on the join form, returns to Get started', async () => {
    installFakeApi();
    useStore.setState({ screen: { kind: 'get-started' }, previous: null });
    useStore
      .getState()
      .go({ kind: 'brain-new', from: 'get-started', way: 'join' });
    render(<Shell />);
    await userEvent.type(
      await screen.findByRole('textbox', { name: 'Join a shared brain' }),
      'shellie://join?a',
    );
    await userEvent.keyboard('{Enter}');
    expect(useStore.getState().screen).toEqual({
      kind: 'brain-join',
      link: 'shellie://join?a',
      from: 'get-started',
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Back' }));
    expect(useStore.getState().screen).toEqual({ kind: 'get-started' });
  });

  it('the offer card also shows in the join way, for a project of the second connection', async () => {
    open([conn('c1', 'Shellie'), conn('c2', 'Webshop')]);
    installFakeApi({
      'brain:discover': (id: string) =>
        id === 'c2'
          ? [{ repositoryId: 'r2', name: 'Acme', joinLink: 'shellie://join?b' }]
          : [],
    });
    render(<BrainNewScreen way="join" />);
    const card = await screen.findByRole('region', { name: 'Join a brain' });
    expect(
      within(card).getByText('Your team has a brain for Webshop. Join?'),
    ).toBeTruthy();
    expect(
      screen.queryByRole('combobox', { name: 'Create it for' }),
    ).toBeNull();
    await userEvent.click(within(card).getByRole('button', { name: 'Join' }));
    expect(useStore.getState().screen).toEqual({
      kind: 'brain-join',
      link: 'shellie://join?b',
      via: 'card',
      from: 'get-started',
    });
  });

  it('the offer card shows in the join way for the one project', async () => {
    installFakeApi({
      'brain:discover': () => [
        { repositoryId: 'r1', name: 'Acme', joinLink: 'shellie://join?a' },
      ],
    });
    render(<BrainNewScreen way="join" />);
    expect(
      await screen.findByRole('region', { name: 'Join a brain' }),
    ).toBeTruthy();
  });

  it('switching to join and back keeps what was typed in the create form', async () => {
    installFakeApi();
    render(<BrainNewScreen />);
    const name = await screen.findByLabelText('Name');
    await userEvent.clear(name);
    await userEvent.type(name, 'Our brain');
    await userEvent.click(
      screen.getByRole('button', { name: 'Join an existing brain…' }),
    );
    expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull();
    await userEvent.click(
      screen.getByRole('button', { name: 'Create a new one instead' }),
    );
    expect(await screen.findByLabelText('Name')).toHaveValue('Our brain');
  });

  it('from Settings it stands on its own, also beside a brain, and ends on the new brain’s Project tab', async () => {
    const go = vi.fn();
    useStore.setState({ go });
    installFakeApi({
      'brain:list': () => [brainView({ id: 'b1' })],
      'brain:create': () => brainView({ id: 'b9' }),
    });
    render(<BrainNewScreen from="settings" connectionId="c1" />);
    const make = await screen.findByRole('button', { name: 'Create brain' });
    expect(screen.queryByRole('list', { name: 'Setup steps' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Skip for now' })).toBeNull();
    expect(go).not.toHaveBeenCalled();
    await userEvent.click(make);
    await waitFor(() =>
      expect(go).toHaveBeenCalledWith({
        kind: 'brain',
        brainId: 'b9',
        focus: 'project',
      }),
    );
  });
});
