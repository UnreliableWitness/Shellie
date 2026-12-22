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
    waitingItems('p', botsView({ bots: [implementerCard()], runs }), []);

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

  it.each<[string, BotRunRow[]]>([
    [
      'it would only set a tag',
      [run({ implement: implementSaid({ result: 'clear', questions: [] }) })],
    ],
    ['its questions were posted', [run({ outcome: 'posted' })]],
    ['a person tried it', [run({ shadow: false })]],
    [
      'a person said it was off',
      [run({ feedback: { right: false, note: '' } })],
    ],
    [
      'a newer run asked on the item',
      [run({ id: 'new', outcome: 'posted', shadow: false }), run()],
    ],
  ])('does not wait when %s', (_name, runs) => {
    expect(waits(...runs)).toEqual([]);
  });

  it('waits once per item, for the newest', () => {
    expect(waits(run({ id: 'new' }), run()).map((w) => w.key)).toEqual([
      'questions:new',
    ]);
    expect(waits(run({ id: 'new', repo: 'web' }), run())).toHaveLength(2);
  });
});
