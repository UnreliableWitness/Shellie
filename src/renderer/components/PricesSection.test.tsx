import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { AppSettings, Rate } from '../../shared/usage';
import { installFakeApi } from '../test-helpers/fakeApi';
import { PricesPart } from './PricesSection';

afterEach(cleanup);

const like: Rate = {
  id: 'anthropic-fable-5-1',
  label: 'Claude Fable 5.1',
  match: ['claude-fable-5-1'],
  minInputTokens: 0,
  fast: false,
  inputPerM: 2,
  cachedInputPerM: 0.2,
  cacheWritePerM: 2.5,
  cacheWrite1hPerM: 4,
  outputPerM: 10,
};

const setup = () => {
  let saved: Partial<AppSettings>[] = [];
  let settings = {
    prices: { own: [], usdToEur: 0.92 },
  } as unknown as AppSettings;
  const a = installFakeApi({
    'prices:unpriced': () => [
      { model: 'claude-fable-5-2', tool: 'claude-code', requests: 4285, like },
      {
        model: 'opencode/big-pickle',
        tool: 'opencode',
        requests: 343,
        like: null,
      },
    ],
    'settings:get': () => settings,
    'settings:save': (next) => {
      saved.push(next);
      settings = { ...settings, ...next } as AppSettings;
      return settings;
    },
  });
  return { a, saved: () => saved, reset: () => (saved = []) };
};

describe('PricesPart', () => {
  it('lists the models without a price, and Same as sets the family’s price', async () => {
    const s = setup();
    render(<PricesPart />);
    const row = (await screen.findByText('claude-fable-5-2')).closest('li')!;
    expect(row).toHaveTextContent('4,285 requests');
    await userEvent.click(
      within(row).getByRole('button', { name: 'Same as Claude Fable 5.1' }),
    );
    await waitFor(() => expect(s.saved()).toHaveLength(1));
    expect(s.saved()[0].prices?.own).toEqual([
      {
        model: 'claude-fable-5-2',
        inputPerM: 2,
        outputPerM: 10,
        cachedInputPerM: 0.2,
        cacheWritePerM: 2.5,
        cacheWrite1hPerM: 4,
      },
    ]);
  });

  it('a free model gets €0 in one click', async () => {
    const s = setup();
    render(<PricesPart />);
    const row = (await screen.findByText('opencode/big-pickle')).closest('li')!;
    expect(within(row).queryByRole('button', { name: /^Same as/ })).toBeNull();
    await userEvent.click(
      within(row).getByRole('button', { name: 'Free (€0)' }),
    );
    await waitFor(() => expect(s.saved()).toHaveLength(1));
    expect(s.saved()[0].prices?.own[0]).toMatchObject({
      model: 'opencode/big-pickle',
      inputPerM: 0,
      outputPerM: 0,
    });
  });

  it('a price typed in is saved; a field left empty keeps Save off', async () => {
    const s = setup();
    render(<PricesPart />);
    const row = (await screen.findByText('claude-fable-5-2')).closest('li')!;
    const save = within(row).getByRole('button', { name: 'Save price' });
    expect(save).toBeDisabled();
    for (const [label, v] of [
      ['Input', '3'],
      ['Output', '15'],
      ['Cache read', '0.3'],
      ['Cache write', '3.75'],
    ])
      await userEvent.type(
        within(row).getByLabelText(`${label}, $ per million tokens`),
        v,
      );
    await userEvent.click(save);
    await waitFor(() => expect(s.saved()).toHaveLength(1));
    expect(s.saved()[0].prices?.own[0]).toEqual({
      model: 'claude-fable-5-2',
      inputPerM: 3,
      outputPerM: 15,
      cachedInputPerM: 0.3,
      cacheWritePerM: 3.75,
    });
  });

  it('reads the list again when the ledger has priced again', async () => {
    let list = [
      {
        model: 'opencode/big-pickle',
        tool: 'opencode',
        requests: 343,
        like: null,
      },
    ];
    const a = installFakeApi({
      'prices:unpriced': () => list,
      'settings:get': () => ({ prices: { own: [], usdToEur: 0.92 } }) as never,
    });
    render(<PricesPart />);
    expect(await screen.findByText('opencode/big-pickle')).toBeInTheDocument();
    list = [];
    a.emit('ledger:changed', {});
    expect(
      await screen.findByText('Every model has a price.'),
    ).toBeInTheDocument();
  });

  it('the euro rate can be changed', async () => {
    const s = setup();
    render(<PricesPart />);
    const field = await screen.findByLabelText('Euros per dollar');
    expect(field).toHaveValue('0.92');
    await userEvent.clear(field);
    await userEvent.type(field, '0.95');
    await userEvent.click(screen.getByRole('button', { name: 'Save rate' }));
    await waitFor(() => expect(s.saved()).toHaveLength(1));
    expect(s.saved()[0].prices?.usdToEur).toBe(0.95);
  });

  it('a price of yours is listed, and Remove takes it away', async () => {
    const s = setup();
    installFakeApi({
      'prices:unpriced': () => [],
      'settings:get': () =>
        ({
          prices: {
            own: [
              {
                model: 'claude-fable-5-2',
                inputPerM: 2,
                outputPerM: 10,
                cachedInputPerM: 0.2,
                cacheWritePerM: 2.5,
              },
            ],
            usdToEur: 0.92,
          },
        }) as unknown as AppSettings,
      'settings:save': (next) => {
        s.saved().push(next);
        return next as AppSettings;
      },
    });
    render(<PricesPart />);
    const row = (await screen.findByText('claude-fable-5-2 (yours)')).closest(
      'li',
    )!;
    await userEvent.click(within(row).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(s.saved()).toHaveLength(1));
    expect(s.saved()[0].prices?.own).toEqual([]);
  });
});
