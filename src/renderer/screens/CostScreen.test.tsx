import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CostReport, CostReportQuery } from '../../shared/costReport';
import { useStore } from '../store';
import { installFakeApi } from '../test-helpers/fakeApi';
import { CostScreen } from './CostScreen';

afterEach(cleanup);
beforeEach(() => useStore.setState({ notices: [] }));

const report = (q: CostReportQuery): CostReport => ({
  query: q,
  totals: {
    costEur: 412.8,
    billableEur: 371.4,
    ownWorkEur: 41.4,
    requests: 20326,
    unpriced: { requests: 4628, models: ['claude-fable-5-9'] },
    kinds: [
      { kind: 'person', costEur: 301.2, requests: 9000, count: null },
      { kind: 'bot', costEur: 64.5, requests: 5000, count: 38 },
      { kind: 'dream', costEur: 14.4, requests: 300, count: 1 },
      { kind: 'other', costEur: 10.4, requests: 1768, count: null },
    ],
    notLinkedEur: 41.4,
    notLinkedRequests: 1768,
    notLinkedUnpriced: 0,
    time: null,
  },
  rows: [
    {
      key: 'acme',
      label: 'acme',
      tasks: 14,
      requests: 9810,
      costEur: 268.2,
      unpriced: 0,
      time: null,
      children: [
        {
          key: 'shop',
          label: 'Shop',
          tasks: 14,
          requests: 9810,
          costEur: 268.2,
          unpriced: 0,
          time: null,
          children: [],
        },
      ],
    },
    {
      key: 'fab',
      label: 'fabrikam',
      tasks: 6,
      requests: 4120,
      costEur: 103.2,
      unpriced: 12,
      time: null,
      children: [],
    },
  ],
});

const setup = () => {
  const queries: CostReportQuery[] = [];
  const a = installFakeApi({
    'cost:report': (q) => {
      queries.push(q);
      return report(q);
    },
    'cost:saveCsv': () => ({ path: '/d/shellie-cost.csv' }),
    'shell:showInFolder': () => undefined,
  });
  return { a, queries };
};

describe('CostScreen', () => {
  it('shows the period’s totals and the customers ranked, with what has no price', async () => {
    const { queries } = setup();
    render(<CostScreen />);
    const report = await screen.findByRole('region', { name: 'Report' });
    expect(await within(report).findByText('€412.80')).toBeInTheDocument();
    // Billable only: own work is said, and that it is left out.
    expect(
      within(report).getByText('own work €41.40 not included'),
    ).toBeInTheDocument();
    expect(within(report).getByText('4,628 requests')).toBeInTheDocument();
    const rows = within(report).getAllByRole('row').slice(1);
    expect(rows[0]).toHaveTextContent('acme');
    expect(rows[0]).toHaveTextContent('€268.20');
    expect(rows[1]).toHaveTextContent('12 not priced');
    // The rows end with what no task holds and what has no price, as on the mockup.
    expect(rows.at(-2)).toHaveTextContent('Not linked to a task');
    expect(rows.at(-2)).toHaveTextContent('€41.40');
    expect(rows.at(-1)).toHaveTextContent('Not priced');
    expect(rows.at(-1)).toHaveTextContent('4,628');
    expect(queries[0]).toMatchObject({
      groupBy: 'customer',
      billableOnly: true,
    });
  });

  it('splits the total into tasks and outside them', async () => {
    setup();
    render(<CostScreen />);
    expect(
      await screen.findByText('€371.40 in tasks · €41.40 outside'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/All of this is AI use/)).toBeNull();
  });

  it('says so when everything in the period is from outside Shellie’s tasks', async () => {
    installFakeApi({
      'cost:report': (q) => ({
        query: q,
        totals: {
          costEur: 234.81,
          billableEur: 234.81,
          ownWorkEur: 0,
          requests: 7859,
          unpriced: { requests: 0, models: [] },
          kinds: [],
          notLinkedEur: 234.81,
          notLinkedRequests: 7859,
          notLinkedUnpriced: 0,
          time: null,
        },
        rows: [],
      }),
    });
    render(<CostScreen />);
    expect(
      await screen.findByText('€0.00 in tasks · €234.81 outside'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'All of this is AI use on this computer outside Shellie’s tasks. A task’s cost shows here once you start one.',
      ),
    ).toBeInTheDocument();
  });

  it('does not say everything is outside tasks when the period has task rows or own work', async () => {
    const outside = (q: CostReportQuery): CostReport => ({
      query: q,
      totals: {
        costEur: 10,
        billableEur: 10,
        ownWorkEur: 0,
        requests: 50,
        unpriced: { requests: 0, models: [] },
        kinds: [],
        notLinkedEur: 10,
        notLinkedRequests: 40,
        notLinkedUnpriced: 0,
        time: null,
      },
      rows: [],
    });
    // A task on a free model: a row that cost nothing.
    installFakeApi({
      'cost:report': (q) => ({
        ...outside(q),
        rows: [
          {
            key: 'acme',
            label: 'acme',
            tasks: 1,
            requests: 10,
            costEur: 0,
            unpriced: 0,
            time: null,
            children: [],
          },
        ],
      }),
    });
    const first = render(<CostScreen />);
    await screen.findByText('€0.00 in tasks · €10.00 outside');
    expect(screen.queryByText(/All of this is AI use/)).toBeNull();
    first.unmount();
    // Billable only hides tasks marked as own work: they are tasks all the same.
    installFakeApi({
      'cost:report': (q) => ({
        ...outside(q),
        totals: { ...outside(q).totals, ownWorkEur: 4 },
      }),
    });
    render(<CostScreen />);
    await screen.findByText('€0.00 in tasks · €10.00 outside');
    expect(screen.queryByText(/All of this is AI use/)).toBeNull();
  });

  it('leaves the split out when nothing is outside tasks', async () => {
    installFakeApi({
      'cost:report': (q) => ({
        ...report(q),
        totals: { ...report(q).totals, notLinkedEur: 0, notLinkedRequests: 0 },
      }),
    });
    render(<CostScreen />);
    await screen.findByText('€412.80');
    expect(screen.queryByText(/in tasks ·/)).toBeNull();
  });

  it('groups by another level, and a row opens to the next one', async () => {
    const { queries } = setup();
    render(<CostScreen />);
    const report = await screen.findByRole('region', { name: 'Report' });
    await userEvent.click(
      await within(report).findByRole('button', { name: 'Open acme' }),
    );
    expect(within(report).getByText('Shop')).toBeInTheDocument();
    await userEvent.click(
      within(report).getByRole('button', { name: 'Work item' }),
    );
    await waitFor(() => expect(queries.at(-1)?.groupBy).toBe('workItem'));
  });

  it('a period is a month; last month asks for its dates', async () => {
    const { queries } = setup();
    render(<CostScreen />);
    await screen.findByRole('region', { name: 'Report' });
    await userEvent.click(screen.getByRole('button', { name: 'Last month' }));
    await waitFor(() => expect(queries.length).toBeGreaterThan(1));
    const q = queries.at(-1)!;
    const from = new Date(q.from);
    const to = new Date(q.to);
    expect(from.getDate()).toBe(1);
    expect(to.getDate()).toBe(1);
    expect((to.getMonth() - from.getMonth() + 12) % 12).toBe(1);
  });

  it('splits the total by kind, with the runs and the dreams counted', async () => {
    setup();
    render(<CostScreen />);
    const kinds = await screen.findByRole('group', { name: 'Total by kind' });
    // A kind with nothing in the period (the brain here) is not named; one dream is said in the singular.
    expect(kinds).toHaveTextContent(
      'People’s tasks €301.20 · Bots €64.50 (38 runs) · Dreams €14.40 (1 dream) · Other AI use €10.40',
    );
    expect(
      screen.getByText('outside Shellie tasks, repos only'),
    ).toBeInTheDocument();
  });

  it('says what each figure is made of behind a help button', async () => {
    setup();
    render(<CostScreen />);
    await screen.findByRole('group', { name: 'Total by kind' });
    for (const name of [
      'Help: what Total counts',
      'Help: what Requests counts',
      'Help: what Not priced counts',
      'Help: what Not linked to a task counts',
      'Help: what the kinds are',
      'Help: what the cost is',
      'Help: what the exports hold',
    ])
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'Help: what the kinds are' }),
    );
    expect(screen.getByRole('tooltip')).toHaveTextContent(/dream/i);
    // One at a time: the next one opened closes this one.
    await userEvent.click(
      screen.getByRole('button', { name: 'Help: what the exports hold' }),
    );
    expect(screen.getAllByRole('tooltip')).toHaveLength(1);
    expect(screen.getByRole('tooltip')).toHaveTextContent(/OpenCode/);
  });

  it('saves the summary and every request as CSV, and says where', async () => {
    const { a } = setup();
    render(<CostScreen />);
    await screen.findByRole('region', { name: 'Report' });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Export summary' }),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Export every request' }),
    );
    await waitFor(() =>
      expect(
        a.calls
          .filter((c) => c.channel === 'cost:saveCsv')
          .map((c) => c.args[1]),
      ).toEqual(['summary', 'requests']),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Export work items' }),
    );
    await waitFor(() =>
      expect(a.calls.filter((c) => c.channel === 'cost:saveCsv')).toHaveLength(
        3,
      ),
    );
    expect(a.calls.filter((c) => c.channel === 'cost:saveCsv')[2].args[1]).toBe(
      'workItems',
    );
    const notice = useStore
      .getState()
      .notices.find((n) => n.message.startsWith('Saved'));
    expect(notice?.message).toBe('Saved shellie-cost.csv');
    notice?.action?.run();
    expect(a.calls).toContainEqual({
      channel: 'shell:showInFolder',
      args: ['/d/shellie-cost.csv'],
    });
  });

  it('what has no price leads to Prices', async () => {
    setup();
    render(<CostScreen />);
    const report = await screen.findByRole('region', { name: 'Report' });
    await userEvent.click(
      await within(report).findByRole('button', { name: 'Set prices' }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'settings',
      section: 'cost',
    });
  });

  it('keeps the stats and the budgets below', async () => {
    setup();
    render(<CostScreen />);
    expect(await screen.findByRole('region', { name: 'Stats' })).toBeTruthy();
    expect(await screen.findByRole('region', { name: /Claude/ })).toBeTruthy();
  });
});
