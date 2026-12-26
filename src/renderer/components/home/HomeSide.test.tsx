import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { HomeStats } from '../../../shared/home';
import { useStore } from '../../store';
import { botsOff } from '../../test-helpers/botFixtures';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { HomeSide } from './HomeSide';

const stats = (over: Partial<HomeStats>): HomeStats => ({
  period: 'month',
  from: '',
  to: '',
  costEur: 0,
  costByTool: { 'claude-code': 0, 'copilot-cli': 0, opencode: 0, codex: 0 },
  costByConnection: [],
  activeSeconds: 0,
  activeByTask: {},
  agentSeconds: 0,
  accuracy: null,
  accuracyTasks: 0,
  tasksFinished: 0,
  prsOpened: 0,
  ...over,
});

beforeEach(() =>
  useStore.setState({
    screen: { kind: 'home' },
    connections: [],
    repos: [],
    settings: null,
  }),
);
afterEach(cleanup);

describe('HomeSide', () => {
  it('says the month’s cost of tasks, bots and dreams', async () => {
    installFakeApi({
      'home:stats': (period) =>
        period === 'month'
          ? stats({ costEur: 212.4 })
          : stats({ period, activeSeconds: 7200, agentSeconds: 18_600 }),
    });
    render(
      <HomeSide
        today={stats({
          period: 'today',
          activeSeconds: 7200,
          agentSeconds: 18_600,
        })}
      />,
    );
    const cost = await screen.findByRole('region', { name: 'AI cost' });
    expect(await within(cost).findByText('€212.40')).toBeInTheDocument();
    expect(
      within(cost).getByText('tasks, bots and dreams'),
    ).toBeInTheDocument();
    await userEvent.click(
      within(cost).getByRole('button', { name: 'Open Cost' }),
    );
    expect(useStore.getState().screen).toEqual({ kind: 'cost' });
  });

  it('says today’s time, yours and the agents’, and leads to Week', async () => {
    installFakeApi({
      'home:stats': (period) =>
        stats({ period, activeSeconds: 7200, agentSeconds: 18_600 }),
    });
    render(
      <HomeSide
        today={stats({
          period: 'today',
          activeSeconds: 7200,
          agentSeconds: 18_600,
        })}
      />,
    );
    const time = await screen.findByRole('region', { name: 'Time today' });
    expect(await within(time).findByText('2h')).toBeInTheDocument();
    expect(within(time).getByText(/5h 10m agents/)).toBeInTheDocument();
    await userEvent.click(
      within(time).getByRole('button', { name: 'Open Week' }),
    );
    expect(useStore.getState().screen).toEqual({ kind: 'week' });
  });

  it('names the Sprint place Issues for a GitHub project without sprints', async () => {
    installFakeApi({
      'home:stats': (period) => stats({ period }),
    });
    useStore.setState({
      connections: [
        {
          id: 'g1',
          provider: 'github',
          github: { owner: 'acme', ownerKind: 'user', board: null },
        } as never,
      ],
      connectionId: 'g1',
    });
    render(<HomeSide today={stats({ period: 'today' })} />);
    const places = await screen.findByRole('navigation', { name: 'Places' });
    expect(
      within(places).queryByRole('button', { name: /^Sprint/ }),
    ).toBeNull();
    await userEvent.click(
      within(places).getByRole('button', { name: /^Issues/ }),
    );
    expect(useStore.getState().screen).toEqual({ kind: 'sprint' });
  });

  it('lists the places as a plain list', async () => {
    installFakeApi({
      'home:stats': (period) => stats({ period }),
    });
    render(
      <HomeSide
        today={stats({
          period: 'today',
          activeSeconds: 7200,
          agentSeconds: 18_600,
        })}
      />,
    );
    const places = await screen.findByRole('navigation', { name: 'Places' });
    for (const name of ['Sprint', 'Week', 'Cost', 'Secrets', 'Settings'])
      expect(
        within(places).getByRole('button', { name: new RegExp(`^${name}`) }),
      ).toBeInTheDocument();
    await userEvent.click(
      within(places).getByRole('button', { name: /^Secrets/ }),
    );
    expect(useStore.getState().screen).toEqual({ kind: 'secrets' });
  });

  it('lists Get started while the first steps are not done or put away', async () => {
    installFakeApi({
      'home:stats': (period) => stats({ period }),
    });
    useStore.setState({
      settings: { onboarding: { dismissedAt: null } } as never,
    });
    render(
      <HomeSide
        today={stats({
          period: 'today',
          activeSeconds: 7200,
          agentSeconds: 18_600,
        })}
      />,
    );
    const places = await screen.findByRole('navigation', { name: 'Places' });
    await userEvent.click(
      within(places).getByRole('button', { name: /^Get started/ }),
    );
    expect(useStore.getState().screen).toEqual({ kind: 'get-started' });
  });

  it('lists Bots for a project, with how they stand here, one click from their page', async () => {
    installFakeApi({
      'home:stats': (period) => stats({ period }),
      'bot:get': () => botsOff(),
    });
    useStore.setState({
      connections: [{ id: 'c1', name: 'Work', project: 'Fenix' } as never],
      connectionId: 'c1',
    });
    render(<HomeSide today={null} />);
    const places = await screen.findByRole('navigation', { name: 'Places' });
    const bots = await within(places).findByRole('button', {
      name: /^Bots.*Needs your OK/,
    });
    await userEvent.click(bots);
    expect(useStore.getState().screen).toEqual({ kind: 'bots' });
  });

  it('has no Bots without a project', async () => {
    installFakeApi({
      'home:stats': (period) => stats({ period }),
    });
    render(<HomeSide today={null} />);
    const places = await screen.findByRole('navigation', { name: 'Places' });
    expect(within(places).queryByRole('button', { name: /^Bots/ })).toBeNull();
  });
});
