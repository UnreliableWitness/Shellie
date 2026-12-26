import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import type { Rate } from '../../../shared/usage';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { PricesTab } from './PricesTab';

const rates: Rate[] = [
  {
    id: 'anthropic-opus-5-5',
    label: 'Claude Opus 5.5',
    match: ['claude-opus-5-5'],
    minInputTokens: 0,
    fast: false,
    inputPerM: 4,
    cachedInputPerM: 0.2,
    cacheWritePerM: 5,
    outputPerM: 20,
  },
];
it('reads and shows the list prices once asked for, read-only', async () => {
  const { calls } = installFakeApi({
    'rates:list': () => ({ rates, officialAsOf: '2026-10-14' }),
  });
  render(<PricesTab />);
  expect(calls.some((c) => c.channel === 'rates:list')).toBe(false);
  await userEvent.click(
    screen.getByRole('button', { name: 'Show the list prices' }),
  );
  expect(
    await screen.findByText(
      'Official list prices as of 2026-10-14 (USD per 1M tokens)',
    ),
  ).toBeVisible();
  expect(screen.getByText('Claude Opus 5.5')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Save rates' })).toBeNull();
  await userEvent.click(
    screen.getByRole('button', { name: 'Hide the list prices' }),
  );
  expect(screen.queryByText('Claude Opus 5.5')).toBeNull();
});
