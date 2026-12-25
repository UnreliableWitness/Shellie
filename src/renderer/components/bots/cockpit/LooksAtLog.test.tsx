import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { botsView, implementerCard } from '../../../test-helpers/botFixtures';
import { installFakeApi } from '../../../test-helpers/fakeApi';
import { LooksAtLog } from './LooksAtLog';

const show = (over: object | null) => {
  const { calls } = installFakeApi({ 'bot:looksOf': () => undefined });
  const env = { key: 'k', name: 'dev', isProduction: false, on: false };
  render(
    <LooksAtLog
      project="p"
      view={{
        ...botsView({ bots: [implementerCard()] }),
        looks: { implementer: over ? [{ ...env, ...over }] : [] },
      }}
      botId="implementer"
    />,
  );
  return () => calls.map((c) => [c.channel, ...c.args]);
};
const press = (name: string) =>
  userEvent.click(screen.getByRole('button', { name }));

describe('the card of the log of the running app', () => {
  it('switches an environment on and off', async () => {
    const calls = show({});
    await press('Let it read dev');
    expect(calls()).toEqual([['bot:looksOf', 'p', 'implementer', 'k', true]]);
  });
  it('stops at once', async () => {
    const calls = show({ on: true, isProduction: true });
    await press('Stop reading dev');
    expect(calls()).toEqual([['bot:looksOf', 'p', 'implementer', 'k', false]]);
  });
  it('asks once more before production', async () => {
    const calls = show({ name: 'live', isProduction: true });
    await press('Let it read live');
    expect(calls()).toEqual([]);
    await press('No');
    expect(screen.queryByText(/looks like production/)).toBeNull();
    await press('Let it read live');
    await press('Yes, let it read live');
    expect(calls()).toEqual([['bot:looksOf', 'p', 'implementer', 'k', true]]);
  });
  it('says where to add one', () => {
    show(null);
    expect(screen.getByText(/knows no Azure environment/)).toBeVisible();
  });
});
