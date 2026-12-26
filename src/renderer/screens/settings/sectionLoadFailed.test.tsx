import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MonthlyBudgets } from '../../components/budget/MonthlyBudgets';
import { PricesTab } from '../../components/cost/PricesTab';
import { CostServer } from '../../components/cost/CostServer';
import { EditorRow } from '../../components/settings/EditorRow';
import { PhoneRow } from '../../components/settings/PhoneRow';
import { TimeSection } from '../../components/TimeSection';
import { useStore } from '../../store';
import { type FakeHandlers, installFakeApi } from '../../test-helpers/fakeApi';
import { BrainHomeRow } from './project/BrainHomeRow';

afterEach(cleanup);
beforeEach(() => useStore.setState({ notices: [] }));

const reject = () => Promise.reject(new Error('EACCES'));

/** Each section whose first read can fail, the channel it reads, and the words it must say. */
const cases: [string, () => ReactElement, keyof FakeHandlers, string][] = [
  [
    'Budgets',
    () => <MonthlyBudgets />,
    'settings:get',
    'Your budgets could not be read.',
  ],
  [
    'Time',
    () => <TimeSection />,
    'settings:get',
    'Your time settings could not be read.',
  ],
  [
    'Editor',
    () => <EditorRow />,
    'editor:installed',
    'The editors could not be found.',
  ],
  [
    'Rates',
    () => <PricesTab />,
    'rates:list',
    'The rate table could not be read.',
  ],
  [
    'Cost server',
    () => <CostServer />,
    'costServer:status',
    'The cost server’s status could not be read.',
  ],
  [
    'Phone',
    () => <PhoneRow />,
    'reader:status',
    'The phone reader’s status could not be read.',
  ],
  [
    'Brain home',
    () => <BrainHomeRow />,
    'brainHome:get',
    'The brain home could not be read.',
  ],
];

describe('a settings section whose read fails', () => {
  for (const [name, el, channel, words] of cases)
    it(`${name}: says so in place with Try again, never Loading for good, and adds no notice`, async () => {
      const a = installFakeApi({ [channel]: reject } as FakeHandlers);
      render(el());
      const show = screen.queryByRole('button', {
        name: 'Show the list prices',
      });
      if (show) await userEvent.click(show);
      expect(await screen.findByText(words)).toBeInTheDocument();
      expect(useStore.getState().notices).toEqual([]);
      await userEvent.click(
        screen.getAllByRole('button', { name: 'Try again' })[0],
      );
      expect(
        a.calls.filter((c) => c.channel === channel).length,
      ).toBeGreaterThan(1);
    });
});
