import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BotOnItem, StartableBot } from '../../../shared/botStart';
import { useStore } from '../../store';
import { type FakeHandlers, installFakeApi } from '../../test-helpers/fakeApi';
import { ItemStart, useStartableBots } from './ItemBots';

const IMPLEMENTER: StartableBot = {
  botId: 'implementer',
  name: 'Implementer',
  kind: 'implementer',
  practising: true,
  why: null,
};
const TRIAGE: StartableBot = {
  botId: 'triage',
  name: 'Triage',
  kind: 'triage',
  practising: false,
  why: null,
};
const on = (over: Partial<BotOnItem> = {}): BotOnItem => ({
  project: 'c1',
  itemId: 7,
  repo: null,
  botId: 'implementer',
  bot: 'Implementer',
  state: 'busy',
  does: 'checks it',
  why: null,
  runId: 'r1',
  off: null,
  ...over,
});

const startTask = vi.fn();
const pickAgent = vi.fn();
function Row({
  repo = null,
  agents = true,
}: {
  repo?: string | null;
  agents?: boolean;
}) {
  const bots = useStartableBots('c1');
  return (
    <ItemStart
      connectionId="c1"
      item={{ itemId: 7, repo }}
      title="Save the address"
      label="Bug 7 Save the address"
      className="btn"
      bots={bots}
      disabled={false}
      onPick={agents ? pickAgent : undefined}
      onStart={startTask}
    >
      <button type="button" onClick={startTask}>
        Start
      </button>
    </ItemStart>
  );
}
const show = (
  over: FakeHandlers = {},
  props: Parameters<typeof Row>[0] = {},
) => {
  const { calls } = installFakeApi({
    'bot:startable': (_project, item) =>
      item
        ? [
            IMPLEMENTER,
            { ...TRIAGE, why: 'Triage has done this item already.' },
          ]
        : [IMPLEMENTER, TRIAGE],
    'bot:start': () => ({ ok: true }),
    'bot:startOff': () => undefined,
    ...over,
  });
  render(<Row {...props} />);
  return (channel: string) =>
    calls.filter((c) => c.channel === channel).map((c) => c.args);
};
const chevron = (what = 'agent or bot') =>
  screen.findByRole('button', {
    name: `Choose the ${what} for Bug 7 Save the address`,
  });
const says = (items: BotOnItem[]) =>
  act(() => useStore.getState().setOnItems(items));

beforeEach(() => {
  vi.clearAllMocks();
  useStore.setState({
    onItems: [],
    notices: [],
    connectionId: 'c1',
    screen: { kind: 'sprint' },
  });
});

describe('the start of an item', () => {
  it('offers the bots under the agents, and says why one cannot start', async () => {
    const asked = show();
    await userEvent.click(await chevron());
    const menu = await screen.findByRole('menu');
    const item = (name: string) =>
      within(menu).findByRole('menuitem', { name });
    expect(await item('Implementer (practising)')).not.toHaveAttribute(
      'aria-disabled',
    );
    await waitFor(async () =>
      expect(await item('Triage')).toHaveAttribute('aria-disabled', 'true'),
    );
    expect(await item('Triage')).toHaveAccessibleDescription(
      'Triage has done this item already.',
    );
    await userEvent.click(await item('Triage'));
    expect(asked('bot:start')).toEqual([]);
    // The names once, the reasons when it opened.
    expect(asked('bot:startable')).toEqual([
      ['c1'],
      ['c1', { itemId: 7, repo: null }],
    ]);
  });

  it.each([null, 'web'])(
    'starts a bot with the keys, and the row keeps the focus (repository: %s)',
    async (repo) => {
      const asked = show({}, { repo });
      (await chevron()).focus();
      await userEvent.keyboard('{Enter}');
      // The agents come a moment after the menu: the first of them has the focus then.
      await waitFor(() =>
        expect(document.activeElement).toHaveAttribute('role', 'menuitem'),
      );
      await userEvent.keyboard('{ArrowUp}{ArrowUp}{Enter}');
      await waitFor(() =>
        expect(asked('bot:start')).toEqual([
          ['c1', 'implementer', { itemId: 7, repo, title: 'Save the address' }],
        ]),
      );
      says([on({ repo })]);
      const now = await screen.findByRole('button', {
        name: 'Bug 7 Save the address: Implementer checks it',
      });
      await userEvent.click(now);
      expect(useStore.getState().screen).toEqual({
        kind: 'bot-run',
        runId: 'r1',
      });
    },
  );

  it('says why when it was refused, and can be started again', async () => {
    show({
      'bot:start': () => ({ ok: false, reason: 'The item is closed.' }),
    });
    await userEvent.click(await chevron());
    await userEvent.click(
      await screen.findByRole('menuitem', { name: /Implementer/ }),
    );
    await waitFor(() =>
      expect(useStore.getState().notices.at(-1)?.message).toBe(
        'Implementer was not started. The item is closed.',
      ),
    );
    await chevron();
  });

  it('shows its place in line with why, and takes it off', async () => {
    const asked = show();
    says([
      on({
        state: 'waits',
        does: 'waits, 2nd in line',
        why: 'Bots are paused on this computer.',
        runId: null,
        off: 'queue',
      }),
    ]);
    expect(
      screen.getByLabelText(
        'Implementer waits, 2nd in line. Bots are paused on this computer.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText('Start')).toBeNull();
    await userEvent.click(
      screen.getByRole('button', { name: /^Take .* out of the line/ }),
    );
    expect(asked('bot:startOff')).toEqual([['c1', { itemId: 7, repo: null }]]);
    says([]);
    expect(screen.getByText('Start')).toBeInTheDocument();
  });

  it('once it is over the same menu starts it again, or puts it away', async () => {
    const asked = show({}, { agents: false });
    says([
      on({ state: 'failed', does: 'could not', why: 'Signed out', off: 'row' }),
    ]);
    expect(
      screen.getByRole('button', {
        name: 'Bug 7 Save the address: Implementer could not: Signed out',
      }),
    ).toBeInTheDocument();
    await userEvent.click(await chevron('bot'));
    const menu = await screen.findByRole('menu');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((m) => m.getAttribute('aria-label') ?? m.textContent),
    ).toEqual([
      'Start a task',
      'Implementer (practising)',
      'Triage',
      'Clear this messageSigned out',
    ]);
    await userEvent.click(within(menu).getByText('Clear this message'));
    expect(asked('bot:startOff')).toHaveLength(1);
  });

  it('is only the Start button in a project without such a bot and without agents to pick', async () => {
    show({ 'bot:startable': () => [] }, { agents: false });
    await act(async () => undefined);
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });

  it('of another item or project the row says nothing', async () => {
    show();
    await chevron();
    says([on({ itemId: 8 }), on({ project: 'c2' }), on({ repo: 'web' })]);
    expect(screen.getByText('Start')).toBeInTheDocument();
  });
});
