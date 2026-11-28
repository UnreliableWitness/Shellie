import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { installFakeApi } from '../test-helpers/fakeApi';
import { CostScreen } from './CostScreen';

afterEach(cleanup);

describe('CostScreen', () => {
  it('holds the stats and the budgets that left Home', async () => {
    installFakeApi({});
    render(<CostScreen />);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Cost' }),
    ).toBeTruthy();
    expect(await screen.findByRole('region', { name: 'Stats' })).toBeTruthy();
    expect(await screen.findByRole('region', { name: /Claude/ })).toBeTruthy();
  });
});
