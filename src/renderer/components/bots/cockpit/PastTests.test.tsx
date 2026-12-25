import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { PastItem, PastTest, PastView } from '../../../../shared/botPast';
import { botsView } from '../../../test-helpers/botFixtures';
import { installFakeApi } from '../../../test-helpers/fakeApi';
import { PastTests } from './PastTests';

const item = (itemId: number, over: Partial<PastItem> = {}): PastItem => ({
  itemId,
  repo: null,
  title: `Item ${itemId}`,
  url: `https://tracker.test/${itemId}`,
  pr: { id: 90, repo: 'shop' },
  verdict: 'same',
  why: 'It multiplies too.',
  missed: [],
  cause: 'The quantity is not used.',
  plan: ['Write a failing test.', 'Multiply.'],
  ways: ['a total is wrong'],
  files: { changed: 3, named: 2 },
  ...over,
});
const past = (over: Partial<PastTest> = {}): PastTest => ({
  id: 't2',
  at: '2026-12-24T10:00:00.000Z',
  bot: 'implementer',
  model: 'claude-code:haiku',
  state: 'done',
  reason: null,
  keys: ['1', '2', '3'],
  items: [
    item(1),
    item(2, { verdict: 'part', missed: ['The rounding.'] }),
    item(3, { verdict: 'failed', why: 'timed out' }),
  ],
  tokens: 120_000,
  eur: 0.4,
  ...over,
});
const show = (view: PastView) => {
  const { calls } = installFakeApi({
    'bot:pastTest': () => undefined,
    'bot:pastStop': () => undefined,
    'shell:openExternal': () => undefined,
  });
  render(
    <PastTests
      project="p"
      view={botsView({ past: view })}
      botId="implementer"
    />,
  );
  return () => calls.map((c) => [c.channel, ...c.args]);
};
const click = (name: string) =>
  userEvent.click(screen.getByRole('button', { name }));

describe('the card of the test on finished items', () => {
  it('says what it is before the first one, and starts it', async () => {
    const calls = show({ tests: [], going: null });
    expect(screen.getByText(/nothing is built/)).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Test the same items again' }),
    ).toBeNull();
    await click('Test it');
    expect(calls()).toEqual([['bot:pastTest', 'p', 'implementer', false]]);
  });

  it('gives the number of the answered items, beside an earlier test on the same', async () => {
    const calls = show({
      tests: [
        past(),
        past({
          id: 't1',
          at: '2026-12-20T10:00:00.000Z',
          items: [item(4), item(5)],
        }),
      ],
      going: null,
    });
    const card = screen.getByRole('region', { name: 'Test on finished items' });
    expect(card).toHaveTextContent('1 of 2 would have worked');
    expect(card).toHaveTextContent('the same items on 20 Dec: 2 of 2');
    const second = within(card).getByText('#2 Item 2').closest('li')!;
    expect(second).toHaveTextContent('Part is missing');
    expect(second).toHaveTextContent('The rounding.');
    expect(second).toHaveTextContent('It named 2 of the 3 files');
    await click('Test the same items again');
    expect(calls()).toEqual([['bot:pastTest', 'p', 'implementer', true]]);
  });

  it('does not compare tests on other items', () => {
    show({ tests: [past(), past({ id: 't1', keys: ['8'] })], going: null });
    expect(screen.queryByText(/the same items on/)).toBeNull();
  });

  it('says where it is, and stops', async () => {
    const calls = show({
      tests: [past({ state: 'going', items: [item(1)] })],
      going: { id: 't2', title: 'Item 2', stopping: false },
    });
    expect(screen.getByRole('status')).toHaveTextContent(
      'Testing 2 of 3: Item 2',
    );
    await click('Stop');
    expect(calls()).toEqual([['bot:pastStop', 'p']]);
  });

  it('says why one ended early', () => {
    show({
      tests: [past({ state: 'failed', reason: 'The day’s limit is used up' })],
      going: null,
    });
    expect(screen.getByRole('status')).toHaveTextContent(
      'The test ended early: The day’s limit is used up',
    );
  });
});
