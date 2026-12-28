import {
  cleanup,
  render,
  screen,
  within,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LimitRow } from '../../../shared/limitsView';
import { botsView } from '../../test-helpers/botFixtures';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { Limits } from './Limits';

afterEach(cleanup);
beforeEach(() => localStorage.clear());

const brain: LimitRow = {
  what: { of: 'brain', brainId: 'b1' },
  name: 'Brain Shop',
  limit: { kind: 'tokens', perDay: 500_000 },
  used: { tokens: 100_000, eur: 0.3 },
  eurPerToken: 3e-6,
  euros: true,
};
const bots: LimitRow = {
  ...brain,
  what: { of: 'bots', project: 'c1' },
  name: 'Bots of Shop',
  limit: { kind: 'eur', perDay: 2 },
  used: { tokens: 700_000, eur: 2.1 },
};
const triage: LimitRow = {
  ...brain,
  what: { of: 'bot', project: 'c1', bot: 'triage' },
  name: 'Triage',
  limit: { kind: 'none' },
};
const builds: LimitRow = {
  ...brain,
  what: { of: 'builds', project: 'c1', bot: 'implementer' },
  name: 'Implementer, builds',
};
const audits: LimitRow = {
  ...brain,
  what: { of: 'bot', project: 'c1', bot: 'security-auditor' },
  name: 'Security auditor',
  limit: { kind: 'tokens', perDay: 2_000_000 },
  usual: { limit: { kind: 'tokens', perDay: 5_000_000 }, isSet: true },
};
const computer: LimitRow = {
  ...brain,
  what: { of: 'computer' },
  name: 'Bots of all projects together',
};

const show = (rows: LimitRow[]) => {
  const saved: unknown[][] = [];
  const keep =
    (channel: string) =>
    (...args: unknown[]) =>
      void saved.push([channel, ...args]) as never;
  installFakeApi({
    'limits:get': () => rows,
    'bot:get': () => botsView(),
    'bot:save': keep('bot:save'),
    'bot:limitOf': keep('bot:limitOf'),
    'bot:buildLimitOf': keep('bot:buildLimitOf'),
    'bot:computerLimit': keep('bot:computerLimit'),
    'brain:update': keep('brain:update'),
  });
  render(<Limits />);
  return saved;
};
const field = (name: string) =>
  screen.findByRole('textbox', { name: `Daily limit of ${name}` });
const type = async (el: HTMLElement, text: string) => {
  await userEvent.clear(el);
  await userEvent.type(el, `${text}{Enter}`);
};

describe('Limits', () => {
  it('reads a limit in tokens as about so many euros, and never saves that by itself', async () => {
    const saved = show([brain]);
    const f = await field('Brain Shop, euros');
    expect(f).toHaveValue('1.50');
    expect(screen.getByText('about')).toBeInTheDocument();
    await userEvent.click(f);
    await userEvent.tab();
    await userEvent.click(screen.getByRole('radio', { name: 'tokens' }));
    expect(await field('Brain Shop, tokens')).toHaveValue('500 000');
    expect(screen.queryByText('about')).toBeNull();
    expect(saved).toEqual([]);
  });
  it('remembers the unit', async () => {
    show([brain]);
    await userEvent.click(await screen.findByRole('radio', { name: 'tokens' }));
    cleanup();
    show([brain]);
    expect(await field('Brain Shop, tokens')).toBeInTheDocument();
  });
  it('saves each limit where it is kept, in the unit it was typed in', async () => {
    const saved = show([brain, bots, triage, builds, computer]);
    await type(await field('Brain Shop, euros'), '2.50');
    await type(await field('Bots of Shop, euros'), '3');
    await type(await field('Triage, euros'), '1');
    await type(await field('Implementer, builds, euros'), '9');
    await type(await field('Bots of all projects together, euros'), '4');
    const { settings } = botsView();
    expect(saved).toEqual([
      ['brain:update', 'b1', { options: { dailyEurCap: 2.5 } }],
      [
        'bot:save',
        'c1',
        {
          limit: { kind: 'eur', perDay: 3 },
          when: settings.when,
          mainsOnly: settings.mainsOnly,
        },
      ],
      ['bot:limitOf', 'c1', 'triage', { kind: 'eur', perDay: 1 }],
      ['bot:buildLimitOf', 'c1', 'implementer', { kind: 'eur', perDay: 9 }],
      ['bot:computerLimit', { kind: 'eur', perDay: 4 }],
    ]);
  });
  it('a limit in tokens takes the place of one in euros', async () => {
    const saved = show([{ ...brain, limit: { kind: 'eur', perDay: 1.5 } }]);
    await userEvent.click(await screen.findByRole('radio', { name: 'tokens' }));
    await type(await field('Brain Shop, tokens'), '600000');
    expect(saved).toEqual([
      [
        'brain:update',
        'b1',
        { options: { dailyTokenCap: 600_000, dailyEurCap: null } },
      ],
    ]);
  });
  it('no limit for a project’s bots asks once more; a brain always has one', async () => {
    const saved = show([bots, brain]);
    const f = await field('Bots of Shop, euros');
    await type(f, 'none');
    expect(saved).toEqual([]);
    const ask = screen.getByRole('group', { name: 'No limit' });
    await userEvent.click(
      within(ask).getByRole('button', { name: 'Keep the limit' }),
    );
    expect(f).toHaveValue('2.00');
    await type(f, 'none');
    await userEvent.click(screen.getByRole('button', { name: 'No limit' }));
    expect(saved[0]![2]).toMatchObject({ limit: { kind: 'none' } });
    const b = await field('Brain Shop, euros');
    await userEvent.clear(b);
    await userEvent.tab();
    expect(screen.getByRole('alert')).toHaveTextContent(/always there/);
    expect(b).toHaveValue('1.50');
  });
  it('a model without a price stays in tokens, and says why', async () => {
    show([{ ...brain, euros: false, eurPerToken: null }]);
    expect(await field('Brain Shop, tokens')).toHaveValue('500 000');
    expect(
      screen.getByText('In tokens: a model here has no known price.'),
    ).toBeInTheDocument();
  });
  it('without use yet a limit in euros can be typed, beside the tokens it is now', async () => {
    const saved = show([{ ...computer, eurPerToken: null }]);
    const f = await field('Bots of all projects together, euros');
    expect(f).toHaveValue('');
    expect(
      screen.getByText('Set to 500 000 tokens. No use yet to say it in euros.'),
    ).toBeInTheDocument();
    await type(f, '€ 4');
    expect(saved).toEqual([['bot:computerLimit', { kind: 'eur', perDay: 4 }]]);
  });
  it('marks a limit that is reached', async () => {
    show([bots, brain]);
    expect(await screen.findAllByText('reached')).toHaveLength(1);
  });
  it('refuses what is no amount', async () => {
    const saved = show([brain]);
    await type(await field('Brain Shop, euros'), 'lots');
    expect(screen.getByRole('alert')).toHaveTextContent(/amount above zero/);
    expect(saved).toEqual([]);
  });

  it('the Security auditor’s goes back to Shellie’s amount when it is emptied, and says so', async () => {
    const saved = show([audits]);
    expect(
      await screen.findByText(
        'beside the bots’ limit, not in it. Empty it to go back to 5 000 000 tokens.',
      ),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: 'tokens' }));
    const f = await field('Security auditor, tokens');
    await userEvent.clear(f);
    await userEvent.tab();
    expect(saved).toEqual([['bot:limitOf', 'c1', 'security-auditor', null]]);
    // Never empty: there is always a limit.
    await waitFor(() => expect(f).toHaveValue('2 000 000'));
  });
  it('and emptied while it has that amount it saves nothing', async () => {
    const saved = show([
      {
        ...audits,
        limit: { kind: 'tokens', perDay: 5_000_000 },
        usual: { limit: { kind: 'tokens', perDay: 5_000_000 }, isSet: false },
      },
    ]);
    expect(
      await screen.findByText(
        'beside the bots’ limit, not in it. This is what Shellie gives it until you set one.',
      ),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: 'tokens' }));
    const f = await field('Security auditor, tokens');
    await userEvent.clear(f);
    await userEvent.tab();
    expect(saved).toEqual([]);
    expect(f).toHaveValue('5 000 000');
  });
});
