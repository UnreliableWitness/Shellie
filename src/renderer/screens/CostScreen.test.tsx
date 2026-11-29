import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CostReport, CostReportQuery } from '../../shared/costReport';
import { useStore } from '../store';
import { installFakeApi } from '../test-helpers/fakeApi';
import { CostScreen } from './CostScreen';

afterEach(cleanup);

const report = (q: CostReportQuery): CostReport => ({
  query: q,
  totals: {
    costEur: 412.8,
    billableEur: 371.4,
    ownWorkEur: 41.4,
    requests: 20326,
    unpriced: { requests: 4628, models: ['claude-fable-5-2'] },
    notLinkedEur: 41.4,
  },
  rows: [
    {
      key: 'acme',
      label: 'acme',
      tasks: 14,
      requests: 9810,
      costEur: 268.2,
      unpriced: 0,
      children: [
        {
          key: 'shop',
          label: 'Shop',
          tasks: 14,
          requests: 9810,
          costEur: 268.2,
          unpriced: 0,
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
    'cost:csv': (_q, kind) => `csv:${kind}`,
  });
  return { a, queries };
};

describe('CostScreen', () => {
  it('shows the period’s totals and the customers ranked, with what has no price', async () => {
    const { queries } = setup();
    render(<CostScreen />);
    const report = await screen.findByRole('region', { name: 'Report' });
    expect(await within(report).findByText('€412.80')).toBeInTheDocument();
    expect(
      within(report).getByText('billable €371.40 · own work €41.40'),
    ).toBeInTheDocument();
    expect(within(report).getByText('4,628 requests')).toBeInTheDocument();
    const rows = within(report).getAllByRole('row').slice(1);
    expect(rows[0]).toHaveTextContent('acme');
    expect(rows[0]).toHaveTextContent('€268.20');
    expect(rows[1]).toHaveTextContent('12 not priced');
    expect(queries[0]).toMatchObject({
      groupBy: 'customer',
      billableOnly: true,
    });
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

  it('exports the summary and every request as CSV', async () => {
    const { a } = setup();
    const url = vi.fn(() => 'blob:x');
    Object.assign(URL, { createObjectURL: url, revokeObjectURL: vi.fn() });
    render(<CostScreen />);
    await screen.findByRole('region', { name: 'Report' });
    await userEvent.click(
      screen.getByRole('button', { name: 'Export summary' }),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Export every request' }),
    );
    await waitFor(() =>
      expect(
        a.calls.filter((c) => c.channel === 'cost:csv').map((c) => c.args[1]),
      ).toEqual(['summary', 'requests']),
    );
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
