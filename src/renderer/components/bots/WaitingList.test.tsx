import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { BotRunRow } from '../../../shared/botView';
import { useStore } from '../../store';
import {
  botRow,
  botsView,
  implementerCard,
  implementSaid,
} from '../../test-helpers/botFixtures';
import {
  buildingView,
  type BuildSample,
} from '../../test-helpers/buildFixtures';
import { WaitingList, waitingItems } from './WaitingList';

const item = (key: string) => ({
  key,
  creature: null,
  text: `Thing ${key}`,
  tone: 'warn' as const,
  card: <textarea aria-label={`Answer ${key}`} />,
});
const list = (keys: string[]) => (
  <WaitingList items={keys.map(item)} onAction={() => undefined} busy={false} />
);

describe('the list of what waits', () => {
  it('keeps the one thing that opened by itself open, with what was typed, when a second arrives', async () => {
    const { rerender } = render(list(['a']));
    await userEvent.type(screen.getByLabelText('Answer a'), 'half an answer');
    rerender(list(['a', 'b']));
    expect(screen.getByLabelText('Answer a')).toHaveValue('half an answer');
    expect(screen.queryByLabelText('Answer b')).toBeNull();
  });

  it('opens the one thing left when the thing a person had open is gone', async () => {
    const { rerender } = render(list(['a', 'b']));
    await userEvent.click(screen.getAllByRole('button', { name: 'Show' })[0]);
    expect(screen.getByLabelText('Answer a')).toBeVisible();
    rerender(list(['b']));
    expect(await screen.findByLabelText('Answer b')).toBeVisible();
  });
});

describe('a practising run of the Implementer', () => {
  const run = (over: Partial<BotRunRow> = {}) =>
    botRow({
      id: 'im1',
      botId: 'implementer',
      itemId: 1423,
      itemTitle: 'Discount is lost',
      outcome: 'tried',
      shadow: true,
      implement: implementSaid({ asked: false }),
      ...over,
    });
  const waits = (...runs: BotRunRow[]) =>
    waitingItems('p', botsView({ bots: [implementerCard()], asks: runs }), []);

  it('with questions waits, and leads to its page', async () => {
    const items = waits(run());
    render(
      <WaitingList items={items} onAction={() => undefined} busy={false} />,
    );
    expect(
      screen.getByText(
        'Implementer · it would ask two questions on #1423 Discount is lost',
      ),
    ).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(useStore.getState().screen).toEqual({
      kind: 'bot-run',
      runId: 'im1',
    });
  });

  it('says that the bot practises only while it does', () => {
    const sub = (shadow: boolean) => {
      const bot = { ...implementerCard().bot, shadow };
      const view = botsView({
        bots: [implementerCard({ bot })],
        asks: [run()],
      });
      return waitingItems('p', view, [])[0].sub;
    };
    expect(sub(true)).toBe('The bot is practising, so nothing was posted.');
    expect(sub(false)).toBe('Nothing was posted yet.');
  });
});

describe('the builds', () => {
  const rows = (...names: BuildSample[]) =>
    waitingItems('p', buildingView(...names), []);
  it('one that is done, stuck or stopped for the person is a row that opens its page', () => {
    for (const [name, text] of [
      ['ready', /^Implementer · built .*Open the pull request\?$/],
      ['halfOpened', /^Implementer · not every pull request is open/],
      ['stuck', /^Implementer · stuck on /],
    ] as const) {
      const [row, ...more] = rows(name);
      expect(more).toEqual([]);
      expect(row.text).toMatch(text);
      expect(row.open).toEqual({ kind: 'bot-run', runId: 'im1' });
    }
  });
  it('one that goes on by itself, or was handled, is not', () => {
    for (const name of [
      'building',
      'waitsForLimit',
      'opened',
      'takenOver',
      'letGo',
    ] as const)
      expect(rows(name)).toEqual([]);
  });
});
