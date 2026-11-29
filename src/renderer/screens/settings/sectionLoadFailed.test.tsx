import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BudgetSection } from '../../components/BudgetSection';
import { CostSection } from '../../components/CostSection';
import { CostServerSection } from '../../components/CostServerSection';
import { EditorSection } from '../../components/EditorSection';
import { PhoneSection } from '../../components/PhoneSection';
import { TimeSection } from '../../components/TimeSection';
import { useStore } from '../../store';
import { type FakeHandlers, installFakeApi } from '../../test-helpers/fakeApi';
import { BrainHomeSection } from './BrainHomeSection';

afterEach(cleanup);
beforeEach(() => useStore.setState({ notices: [] }));

const reject = () => Promise.reject(new Error('EACCES'));

/** Each section whose first read can fail, the channel it reads, and the words it must say. */
const cases: [string, () => ReactElement, keyof FakeHandlers, string][] = [
  [
    'Budgets',
    () => <BudgetSection managed={{ claude: false, copilot: false }} />,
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
    () => <EditorSection />,
    'editor:installed',
    'The editors could not be found.',
  ],
  [
    'Rates',
    () => <CostSection />,
    'rates:list',
    'The rate table could not be read.',
  ],
  [
    'Cost server',
    () => <CostServerSection />,
    'costServer:status',
    'The cost server’s status could not be read.',
  ],
  [
    'Phone',
    () => <PhoneSection />,
    'reader:status',
    'The phone reader’s status could not be read.',
  ],
  [
    'Brain home',
    () => <BrainHomeSection />,
    'brainHome:get',
    'The brain home could not be read.',
  ],
];

describe('a settings section whose read fails', () => {
  for (const [name, el, channel, words] of cases)
    it(`${name}: says so in place with Try again, never Loading for good, and adds no notice`, async () => {
      const a = installFakeApi({ [channel]: reject } as FakeHandlers);
      render(el());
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
