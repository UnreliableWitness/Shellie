import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { KindRecord, RecordEnd } from '../../../../shared/botRecord';
import { botsView, implementerCard } from '../../../test-helpers/botFixtures';
import { installFakeApi } from '../../../test-helpers/fakeApi';
import { botNeedsForList } from '../botNeeds';
import { OpensItself } from './OpensItself';

const end = (n: number, how: RecordEnd['end'] = 'good'): RecordEnd => ({
  work: `item-${n}`,
  title: `Item ${n}`,
  end: how,
  at: '2026-12-20T10:00:00.000Z',
});
const record = (over: Partial<KindRecord> = {}): KindRecord => ({
  kind: 'bug|s',
  type: 'Bug',
  size: 's',
  last: [end(5), end(4), end(3), end(2, 'mixed'), end(1)],
  state: 'ready',
  asks: true,
  because: null,
  ...over,
});
const viewOf = (...records: KindRecord[]) =>
  botsView({ bots: [implementerCard()], records: { implementer: records } });
const show = (...records: KindRecord[]) => {
  const { calls } = installFakeApi({ 'bot:opensOf': () => undefined });
  render(
    <OpensItself project="p" view={viewOf(...records)} botId="implementer" />,
  );
  return () => calls.map((c) => [c.channel, ...c.args]);
};
const click = (name: string) =>
  userEvent.click(screen.getByRole('button', { name }));

describe('the card of what the Implementer opens by itself', () => {
  it('says there is no record yet, and offers nothing', () => {
    show();
    expect(screen.getByText(/no record yet/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Let it/ })).toBeNull();
  });

  it('shows the five before a person switches it on', async () => {
    const calls = show(record());
    expect(screen.getByText('Merged after a change')).toBeVisible();
    expect(screen.getByText('Item 2')).toBeVisible();
    await click('Let it open these');
    await click('Not now');
    expect(calls()).toEqual([
      ['bot:opensOf', 'p', 'implementer', 'bug|s', true],
      ['bot:opensOf', 'p', 'implementer', 'bug|s', false],
    ]);
  });

  it('offers no switch while the record is short', () => {
    show(record({ state: 'building', asks: false, last: [end(1)] }));
    expect(screen.getByText('1 of 5 ended, 1 merged as it was.')).toBeVisible();
    expect(screen.queryByRole('button', { name: /Let it/ })).toBeNull();
  });

  it('is stopped when it is on', async () => {
    const calls = show(record({ state: 'on', asks: false }));
    await click('Stop this');
    expect(calls()).toEqual([
      ['bot:opensOf', 'p', 'implementer', 'bug|s', false],
    ]);
  });

  it('is on the one list when it asks or stopped, with why', () => {
    const rows = (r: KindRecord) =>
      botNeedsForList(viewOf(r)).filter((n) => n.botId === 'implementer');
    expect(rows(record())[0].text).toContain('can open its pull requests');
    expect(
      rows(record({ state: 'back', because: end(9, 'bad') }))[0].sub,
    ).toContain('“Item 9” was not used');
    expect(rows(record({ asks: false }))).toEqual([]);
  });
});
