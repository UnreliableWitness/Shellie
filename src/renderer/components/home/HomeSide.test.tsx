import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BudgetView } from '../../../shared/budgetView';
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
  costByTool: { 'claude-code': 0, 'copilot-cli': 0, opencode: 0 },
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
const budget = (spentEur: number, budgetEur: number | null) =>
  ({ spentEur, budgetEur }) as BudgetView;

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
  it('says the month’s cost of tasks, bots and dreams, with a bar for each budget that is set', async () => {
    installFakeApi({
      'home:stats': (period) =>
        period === 'month'
          ? stats({ costEur: 212.4 })
          : stats({ period, activeSeconds: 7200, agentSeconds: 18_600 }),
      'budget:get': (vendor) =>
        vendor === 'claude' ? budget(62, 100) : budget(5, null),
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
    const bars = within(cost).getAllByRole('meter');
    expect(bars).toHaveLength(1);
    expect(bars[0]).toHaveAccessibleName('Claude budget');
    expect(bars[0]).toHaveAttribute('aria-valuenow', '62');
    await userEvent.click(
      within(cost).getByRole('button', { name: 'Open Cost' }),
    );
    expect(useStore.getState().screen).toEqual({ kind: 'cost' });
  });

  it('shows a budget over its amount in red, the bar full, and says what the budget counts', async () => {
    installFakeApi({
      'home:stats': (period) => stats({ period }),
      'budget:get': (vendor) =>
        vendor === 'claude' ? budget(955, 100) : budget(0, null),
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
    const bar = await within(cost).findByRole('meter');
    expect(bar).toHaveAttribute('aria-valuenow', '100');
    expect(bar).toHaveAttribute('aria-valuetext', '955% of the budget');
    expect(bar).toHaveClass('is-over');
    expect(within(cost).getByText('955%')).toHaveClass('text-red');
    expect(
      within(cost).getByText(
        'Budgets count all use in their own month, outside Shellie too',
      ),
    ).toBeInTheDocument();
  });

  it('follows a budget change', async () => {
    let spent = 10;
    const a = installFakeApi({
      'home:stats': (period) => stats({ period }),
      'budget:get': (vendor) =>
        vendor === 'claude' ? budget(spent, 100) : budget(0, null),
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
    expect(await within(cost).findByText('10%')).toBeInTheDocument();
    spent = 40;
    a.emit('budget:changed', {} as never);
    expect(await within(cost).findByText('40%')).toBeInTheDocument();
  });

  it('says today’s time, yours and the agents’, and leads to Week', async () => {
    installFakeApi({
      'home:stats': (period) =>
        stats({ period, activeSeconds: 7200, agentSeconds: 18_600 }),
      'budget:get': () => budget(0, null),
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
      'budget:get': () => budget(0, null),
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
      'budget:get': () => budget(0, null),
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
      'budget:get': () => budget(0, null),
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
      'budget:get': () => budget(0, null),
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
      'budget:get': () => budget(0, null),
    });
    render(<HomeSide today={null} />);
    const places = await screen.findByRole('navigation', { name: 'Places' });
    expect(within(places).queryByRole('button', { name: /^Bots/ })).toBeNull();
  });
});
