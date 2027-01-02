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
import type { UnattendedView } from '../../shared/unattended';
import { useStore } from '../store';
import { installFakeApi } from '../test-helpers/fakeApi';
import { CostScreen } from './CostScreen';

afterEach(cleanup);
beforeEach(() => useStore.setState({ notices: [] }));

describe('unattended work', () => {
  const show = (over: Partial<UnattendedView>) => {
    const invoke = installFakeApi({
      'cost:report': (q: CostReportQuery) => report(q),
      'budget:unattended': () => ({
        usedUp: [],
        spentEur: 21,
        from: '2026-12-01',
        until: '2026-12-31',
        aboutEur: 16,
        atMostEur: 48,
        noLimit: [],
        ...over,
      }),
      'budget:goOn': (vendor, on) => void went.push([vendor, on]),
    });
    render(<CostScreen tab="limits" />);
    return invoke;
  };
  let went: unknown[][] = [];
  beforeEach(() => (went = []));
  const usedUp = {
    vendor: 'claude' as const,
    budgetEur: 150,
    spentEur: 152,
    unattendedEur: 21,
    nextDay: '2027-01-01',
    company: false,
    goesOn: false,
  };

  it('says what it cost and may still cost', async () => {
    show({});
    const band = await screen.findByRole('region', { name: 'Unattended work' });
    expect(band).toHaveTextContent('€21.00 since 1 Dec');
    expect(band).toHaveTextContent(
      'About €16.00 more by 31 Dec, at most €48.00',
    );
  });
  it('names what has no limit', async () => {
    show({
      atMostEur: null,
      noLimit: [{ name: 'the bots of Shop', why: 'none' }],
    });
    expect(
      await screen.findByText(
        'No “at most”: there is no daily limit on the bots of Shop.',
      ),
    ).toBeInTheDocument();
  });
  it('a used-up budget can be passed by the person who set it', async () => {
    show({ usedUp: [usedUp] });
    expect(
      await screen.findByText(/unattended work on it waits until 1 Jan/),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'Go on this month' }),
    );
    expect(went).toEqual([['claude', true]]);
  });
  it('a budget of the company cannot', async () => {
    show({ usedUp: [{ ...usedUp, company: true }] });
    expect(
      await screen.findByText(/Your company set this budget/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Go on this month' }),
    ).toBeNull();
  });
  it('one that goes on can be stopped again', async () => {
    show({ usedUp: [{ ...usedUp, goesOn: true }] });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Stop unattended work' }),
    );
    expect(went).toEqual([['claude', false]]);
  });
});

describe('budgets', () => {
  it('has the monthly budgets on a tab of their own, apart from what it cost', async () => {
    installFakeApi({ 'cost:report': (q: CostReportQuery) => report(q) });
    render(<CostScreen tab="budgets" />);
    expect(
      await screen.findByRole('region', { name: 'Claude budget' }),
    ).toBeInTheDocument();
    cleanup();
    render(<CostScreen />);
    expect(screen.queryByRole('region', { name: 'Claude budget' })).toBeNull();
  });
});

const report = (q: CostReportQuery): CostReport => ({
  query: q,
  totals: {
    costEur: 412.8,
    billableEur: 371.4,
    ownWorkEur: 41.4,
    requests: 20326,
    unpriced: { requests: 4628, models: ['claude-fable-5-9'] },
    kinds: [
      {
        kind: 'person',
        costEur: 301.2,
        requests: 9000,
        agentSeconds: null,
        unattendedSeconds: null,
        count: null,
      },
      {
        kind: 'bot',
        costEur: 64.5,
        requests: 5000,
        agentSeconds: null,
        unattendedSeconds: null,
        count: 38,
      },
      {
        kind: 'dream',
        costEur: 14.4,
        requests: 300,
        agentSeconds: null,
        unattendedSeconds: null,
        count: 1,
      },
      {
        kind: 'other',
        costEur: 10.4,
        requests: 1768,
        agentSeconds: null,
        unattendedSeconds: null,
        count: null,
      },
    ],
    notLinkedEur: 41.4,
    notLinkedRequests: 1768,
    notLinkedUnpriced: 0,
    time: null,
    runs: null,
    notLinkedRuns: null,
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
      runs: null,
      children: [
        {
          key: 'shop',
          label: 'Shop',
          tasks: 14,
          requests: 9810,
          costEur: 268.2,
          unpriced: 0,
          time: null,
          runs: null,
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
      runs: null,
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
  it('keeps the list of unread texts open when the report is grouped otherwise', async () => {
    installFakeApi({
      'cost:report': (q) => report(q),
      'invoice:unread': () => [{ taskId: 't1', name: 'Search', hasText: true }],
    });
    render(<CostScreen />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Show them' }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Work item' }));
    await screen.findByRole('table');
    expect(screen.getByRole('button', { name: 'Hide them' })).toBeVisible();
    expect(screen.getByRole('listitem', { name: 'Search' })).toBeVisible();
  });

  describe('hours', () => {
    const time = (activeSeconds: number, claude: number, opencode: number) => ({
      activeSeconds,
      agentSeconds: {
        'claude-code': claude,
        'copilot-cli': 0,
        opencode,
        codex: 0,
      },
      aloneSeconds: 0,
    });
    const timed = (q: CostReportQuery): CostReport => {
      const rep = report(q);
      return {
        ...rep,
        totals: { ...rep.totals, time: time(7200, 9000, 1800) },
        rows: [{ ...rep.rows[0], time: time(3600, 7200, 1800) }, rep.rows[1]],
      };
    };
    const show = async (make: (q: CostReportQuery) => CostReport) => {
      installFakeApi({ 'cost:report': make });
      render(<CostScreen />);
      const region = await screen.findByRole('region', { name: 'Report' });
      await within(region).findByRole('table');
      return region;
    };

    it('shows person and agent hours per row, and a dash where none is measured', async () => {
      const region = await show(timed);
      const [head, ...rows] = within(region).getAllByRole('row');
      expect(
        within(head)
          .getAllByRole('columnheader')
          .map((h) => h.textContent?.replace(/\?.*$/, '').trim()),
      ).toEqual([
        'Customer',
        'Tasks',
        'Requests',
        'Person h',
        'Agent h',
        'Share',
        'Cost',
      ]);
      const cells = (row: HTMLElement) =>
        within(row)
          .getAllByRole('cell')
          .map((c) => c.textContent);
      // The agents' hours are added together: 2 h of Claude Code and half an hour of OpenCode.
      expect(cells(rows[0]).slice(3, 5)).toEqual(['1.00', '2.50']);
      expect(cells(rows[1]).slice(3, 5)).toEqual(['–', '–']);
      expect(rows.at(-2)).toHaveTextContent('Not linked to a task');
      expect(cells(rows.at(-2)!).slice(3, 5)).toEqual(['–', '–']);
      expect(rows.at(-1)).toHaveTextContent('Not priced');
      expect(cells(rows.at(-1)!).slice(3, 5)).toEqual(['–', '–']);
    });

    it('shows a row’s booked hours beside its measured ones', async () => {
      const region = await show((q) => {
        const rep = timed(q);
        return {
          ...rep,
          rows: [
            { ...rep.rows[0], time: time(0, 0, 0), bookedSeconds: 5400 },
            rep.rows[1],
          ],
        };
      });
      const rows = within(region).getAllByRole('row').slice(1);
      expect(rows[0]).toHaveTextContent('0.00 + 1.50 booked');
    });

    it('shows the period’s person and agent hours in a Time tile, never added together', async () => {
      const region = await show(timed);
      expect(within(region).getByText('2.00 h person')).toBeInTheDocument();
      expect(within(region).getByText('3.00 h agents')).toBeInTheDocument();
    });

    it('counts what bots, dreams and the brain worked, on their lines and in the total', async () => {
      const region = await show((q) => {
        const rep = timed(q);
        const runs = { bot: 5400, dream: 0, brain: 1800, asked: 600 };
        return {
          ...rep,
          totals: {
            ...rep.totals,
            runs,
            notLinkedRuns: { bot: 0, dream: 0, brain: 900, asked: 0 },
            kinds: rep.totals.kinds.map((k) =>
              k.kind === 'bot'
                ? { ...k, agentSeconds: 5400, unattendedSeconds: 5400 }
                : k.kind === 'person'
                  ? { ...k, agentSeconds: 10_800, unattendedSeconds: 3600 }
                  : k,
            ),
          },
          rows: [
            { ...rep.rows[0], runs },
            { ...rep.rows[1], runs },
          ],
        };
      });
      const agents = within(region)
        .getAllByRole('row')
        .slice(1)
        .map((r) => within(r).getAllByRole('cell')[4]!.textContent);
      // The first row has 2.50 hours in tabs.
      expect(agents).toEqual(['4.50', '2.00', '0.25', '–']);
      expect(within(region).getByText('5.00 h agents')).toBeInTheDocument();
      // Without the question somebody waited for.
      expect(
        within(region).getByText('of which 1.83 h nobody attended'),
      ).toBeInTheDocument();
      expect(
        within(region).getByRole('group', { name: 'Total by kind' }),
      ).toHaveTextContent(
        'People’s tasks €301.20, 3.00 h agents (1.00 unattended) · Bots €64.50, 1.50 h agents (38 runs)',
      );
    });

    it('shows a dash in the Time tile when no task is measured', async () => {
      const region = await show(report);
      const tile = within(region).getByText('Time').closest('div')!;
      expect(within(tile).getByText('–')).toBeInTheDocument();
      expect(within(region).queryByText(/h person/)).toBeNull();
    });

    it('says what each figure counts', async () => {
      const region = await show(timed);
      for (const name of [
        'Help: what Time counts',
        'Help: what Person hours counts',
        'Help: what Agent hours counts',
      ])
        expect(
          within(region).getByRole('button', { name }),
        ).toBeInTheDocument();
    });

    it('shows rows with hours and no request as a table, not as an empty period', async () => {
      const region = await show((q) => {
        const rep = report(q);
        return {
          ...rep,
          totals: {
            ...rep.totals,
            costEur: 0,
            requests: 0,
            unpriced: { requests: 0, models: [] },
            notLinkedEur: 0,
            notLinkedRequests: 0,
            time: time(3600, 0, 0),
          },
          rows: [
            {
              ...rep.rows[0],
              requests: 0,
              costEur: 0,
              children: [],
              time: time(3600, 0, 0),
            },
          ],
        };
      });
      const rows = within(region).getAllByRole('row');
      expect(rows).toHaveLength(2);
      expect(rows[1]).toHaveTextContent('1.00');
      expect(
        within(region).queryByText(/Nothing linked to a customer/),
      ).toBeNull();
    });
  });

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
          runs: null,
          notLinkedRuns: null,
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
        runs: null,
        notLinkedRuns: null,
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
            runs: null,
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

  it('says that Codex sessions are missing from the cost, only when some are', async () => {
    const { rerender } = render(<div />);
    installFakeApi({
      'cost:report': (q) => ({ ...report(q), codexUncounted: 2 }),
    });
    rerender(<CostScreen />);
    expect(
      await screen.findByText(/2 Codex sessions not counted/),
    ).toBeInTheDocument();
    cleanup();
    installFakeApi({ 'cost:report': (q) => report(q) });
    render(<CostScreen />);
    await screen.findByRole('region', { name: 'Report' });
    expect(screen.queryByText(/Codex sessions? not counted/)).toBeNull();
  });

  it('what has no price leads to Prices', async () => {
    setup();
    render(<CostScreen />);
    const report = await screen.findByRole('region', { name: 'Report' });
    await userEvent.click(
      await within(report).findByRole('button', { name: 'Set prices' }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'cost',
      tab: 'prices',
    });
  });

  it('keeps the stats below', async () => {
    setup();
    render(<CostScreen />);
    expect(await screen.findByRole('region', { name: 'Stats' })).toBeTruthy();
  });
});
