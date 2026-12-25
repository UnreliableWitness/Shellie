import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';
import type { BrainView } from '../../../shared/brain';
import { useStore } from '../../store';
import { BrainToday } from './BrainToday';

afterEach(cleanup);

const brain = (options: object, health: object | null) =>
  ({
    options: { dailyTokenCap: 1000, ...options },
    health,
  }) as unknown as BrainView;

it('says what the brain cost today, in the unit of its limit how much of it that is, and opens the limits', async () => {
  const health = { tokensToday: 270, costEurToday: 0.4 };
  const { rerender } = render(<BrainToday brain={brain({}, health)} />);
  await userEvent.click(
    screen.getByRole('button', { name: '€0.40 today, 27% of its limit' }),
  );
  expect(useStore.getState().screen).toEqual({ kind: 'cost', tab: 'limits' });
  rerender(<BrainToday brain={brain({ dailyEurCap: 0.8 }, health)} />);
  expect(screen.getByRole('button')).toHaveTextContent('50% of its limit');
  // A use without a price leaves no room under a limit in euros.
  rerender(
    <BrainToday
      brain={brain({ dailyEurCap: 0.8 }, { ...health, unpricedToday: true })}
    />,
  );
  expect(screen.getByRole('button')).toHaveTextContent(
    '270 tokens today, 100% of its limit',
  );
  rerender(<BrainToday brain={brain({}, null)} />);
  expect(screen.queryByRole('button')).toBeNull();
});
