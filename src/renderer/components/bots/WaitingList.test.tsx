import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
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
      ['ready', /^Implementer · built #1423/],
      ['halfOpened', /^Implementer · not every pull request is open/],
      ['stuck', /^Implementer · stuck on /],
      ['waitsOff', /^Implementer · half done with #1423/],
      ['waitsPractising', /^Implementer · waits for you on #1423/],
      ['failedAgain', /^Implementer · could not set up a task for #1423/],
    ] as const) {
      const [row, ...more] = rows(name);
      expect(more).toEqual([]);
      expect(row.text).toMatch(text);
      expect(row.open).toEqual({ kind: 'bot-run', runId: 'im1' });
    }
  });
  it('asks for the pull request in a line of its own, which a long title cannot push out', () => {
    expect(rows('ready')[0].sub).toBe('Open the pull request?');
    expect(rows('practising')[0].sub).toMatch(
      /^Open the pull request\? The bot is practising: .* until you open it or keep the task\.$/,
    );
  });
  it('gives the reason of a setup that failed, and what ends it', () => {
    expect(rows('failedAgain')[0].sub).toBe(
      'npm ci ended with 1. Nothing is built in shop-api until you try this one again, or its setup changes.',
    );
  });
  it('one that you have is a row only once you forgot it, and opens its task', async () => {
    for (const name of ['youHaveIt', 'youHaveReady'] as const)
      for (const state of ['waiting', 'ready', 'stuck'] as const)
        for (const forgotten of [false, true])
          for (const holdsLane of [false, true]) {
            const v = buildingView(name);
            const [b] = v.builds;
            const has = { ...b.has!, forgotten, holdsLane };
            const items = waitingItems(
              'p',
              { ...v, builds: [{ ...b, state, has }] },
              [],
            );
            expect(items).toHaveLength(forgotten ? 1 : 0);
            if (!forgotten) continue;
            expect(items[0].text).toBe(
              'You still have #1423 Discount is lost when the basket is edited',
            );
            expect(items[0].sub).toBe(
              holdsLane
                ? 'Nothing else is built until you hand it back or keep it.'
                : undefined,
            );
          }
    const openTask = vi.fn();
    useStore.setState({ openTask });
    render(
      <WaitingList
        items={rows('youHaveReady')}
        onAction={() => undefined}
        busy={false}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(openTask).toHaveBeenCalledWith('task-1423');
  });
  it('one that goes on by itself, or was handled, is not', () => {
    for (const name of [
      'building',
      'waitsForLimit',
      'waitsPaused',
      'failed',
      'opened',
      'takenOver',
      'letGo',
    ] as const)
      expect(rows(name)).toEqual([]);
  });
});
