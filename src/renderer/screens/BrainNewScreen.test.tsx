import { act, render, screen, waitFor, within } from '@testing-library/react';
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
    // Somebody who already works with Shellie: only the brain is left.
    tasks: [{ id: 't1' } as never],
  });
}

beforeEach(() => open());

describe('BrainNewScreen', () => {
  it('has the step strip, the project in its title and one question', async () => {
    installFakeApi();
    render(<BrainNewScreen />);
    expect(screen.getByRole('list', { name: 'Setup steps' })).toBeTruthy();
    expect(
      screen.getByRole('heading', { name: 'The brain of Shellie' }),
    ).toBeTruthy();
    expect(
      screen.getByText(
        'Every task reads it, and every finished task adds to it.',
      ),
    ).toBeTruthy();
    expect(
      await screen.findByLabelText(
        'What should every agent know that is not in the code?',
      ),
    ).toHaveValue('');
    expect(screen.getByLabelText('Name')).toHaveValue('Shellie brain');
    expect(screen.queryByRole('button', { name: 'Skip for now' })).toBeNull();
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
        connectionId: 'c1',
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

  it('a team brain makes Join the way on; a new one is a link away', async () => {
    installFakeApi({
      'brain:discover': () => [
        { repositoryId: 'r1', name: 'Acme', joinLink: 'shellie://join?a' },
      ],
    });
    render(<BrainNewScreen />);
    const card = await screen.findByRole('region', { name: 'Join a brain' });
    expect(within(card).getByRole('button', { name: 'Join' })).toHaveClass(
      'btn-primary',
    );
    expect(screen.queryByRole('button', { name: 'Create brain' })).toBeNull();
    await userEvent.click(
      screen.getByRole('button', { name: 'Create a new one instead' }),
    );
    expect(screen.getByRole('button', { name: 'Create brain' })).toBeTruthy();
  });

  it('a team brain found while somebody types does not take the page from them', async () => {
    const answers: ((v: never) => void)[] = [];
    installFakeApi({
      'brain:discover': () => new Promise<never>((r) => answers.push(r)),
    });
    render(<BrainNewScreen />);
    const box = await screen.findByLabelText(/^What should every agent know/);
    await userEvent.type(box, 'Never on Friday');
    for (const answer of answers)
      answer([
        { repositoryId: 'r1', name: 'Acme', joinLink: 'shellie://join?a' },
      ] as never);
    await screen.findByRole('region', { name: 'Join a brain' });
    expect(screen.getByLabelText(/^What should every agent know/)).toHaveValue(
      'Never on Friday',
    );
    expect(screen.getByRole('button', { name: 'Create brain' })).toBeTruthy();
  });

  it('the new brain in the list does not take the page away while its text is refused', async () => {
    let brains: unknown[] = [];
    const { emit } = installFakeApi({
      'brain:list': () => brains as never,
      'brain:create': () => brainView(),
      'brain:addText': () => {
        brains = [listedBrain()];
        emit('brain:changed', { brainId: 'b1' });
        return { ok: false, reason: 'secret', message: 'It holds a password.' };
      },
    });
    render(<BrainNewScreen />);
    await userEvent.type(
      await screen.findByLabelText(/^What should every agent know/),
      'pw',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Create brain' }));
    expect(
      await screen.findByText('Your text: It holds a password.'),
    ).toBeTruthy();
    await act(async () => {});
    expect(useStore.getState().screen.kind).toBe('brain-new');
    await userEvent.click(
      screen.getByRole('button', { name: 'Go on without it' }),
    );
    expect(useStore.getState().screen).toEqual({ kind: 'home' });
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
    useStore.setState({
      screen: { kind: 'get-started' },
      previous: null,
      tasks: [],
    });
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

  it('what was typed stays when another project is picked', async () => {
    open([conn('c1', 'Shellie'), conn('c2', 'Webshop')]);
    installFakeApi();
    render(<BrainNewScreen />);
    const know = 'What should every agent know that is not in the code?';
    await userEvent.type(await screen.findByLabelText(know), 'No Fridays');
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Create it for' }),
      'unreliablewitness / Webshop',
    );
    expect(screen.getByLabelText(know)).toHaveValue('No Fridays');
    expect(screen.getByLabelText('Name')).toHaveValue('Webshop brain');
  });

  it('once the brain is made the project is fixed, so no second one is made', async () => {
    open([conn('c1', 'Shellie'), conn('c2', 'Webshop')]);
    installFakeApi({
      'brain:create': () => brainView(),
      'brain:addText': () => ({
        ok: false,
        reason: 'secret',
        message: 'It holds a password.',
      }),
    });
    render(<BrainNewScreen />);
    await userEvent.type(
      await screen.findByLabelText(
        'What should every agent know that is not in the code?',
      ),
      'pw',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Create brain' }));
    await screen.findByText('Your text: It holds a password.');
    expect(
      screen.getByRole('combobox', { name: 'Create it for' }),
    ).toBeDisabled();
    expect(
      screen.queryByRole('button', { name: 'Join an existing brain…' }),
    ).toBeNull();
  });

  it('waits to create until the search for the team’s brain answered', async () => {
    const answers: ((v: never) => void)[] = [];
    installFakeApi({
      'brain:discover': () => new Promise<never>((r) => answers.push(r)),
    });
    render(<BrainNewScreen />);
    expect(
      await screen.findByText('Looking for a brain your team already has…'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Create brain' })).toBeDisabled();
    await act(async () => {
      for (const answer of answers) answer([] as never);
    });
    expect(screen.getByRole('button', { name: 'Create brain' })).toBeEnabled();
    expect(
      screen.queryByText('Looking for a brain your team already has…'),
    ).toBeNull();
  });

  it('a search that does not answer holds Create for eight seconds at most', async () => {
    vi.useFakeTimers();
    try {
      installFakeApi({ 'brain:discover': () => new Promise<never>(() => {}) });
      render(<BrainNewScreen />);
      await act(async () => vi.advanceTimersByTimeAsync(7000));
      expect(
        screen.getByRole('button', { name: 'Create brain' }),
      ).toBeDisabled();
      await act(async () => vi.advanceTimersByTimeAsync(1500));
      expect(
        screen.getByRole('button', { name: 'Create brain' }),
      ).toBeEnabled();
    } finally {
      vi.useRealTimers();
    }
  });
});
