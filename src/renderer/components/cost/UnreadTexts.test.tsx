import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { CostReportQuery } from '../../../shared/costReport';
import type { InvoiceView } from '../../../shared/invoiceText';
import { useStore } from '../../store';
import { callsOf, installFakeApi } from '../../test-helpers/fakeApi';
import { UnreadTexts } from './UnreadTexts';

const q: CostReportQuery = {
  from: 'a',
  to: 'b',
  groupBy: 'customer',
  billableOnly: true,
};
function open() {
  const view = (text: string): InvoiceView => ({
    asked: true,
    text,
    state: text ? 'drafted' : 'empty',
    read: false,
    why: null,
    language: 'English',
    notRead: [],
  });
  const views: Record<string, InvoiceView> = {
    t1: view('Search is faster.'),
    t2: view(''),
  };
  const set = (id: string, o: Partial<InvoiceView>) =>
    (views[id] = { ...views[id], ...o });
  const a = installFakeApi({
    'invoice:unread': () =>
      Object.entries(views)
        .filter(([, v]) => !v.read && v.state !== 'none')
        .map(([taskId, v]) => ({
          taskId,
          name: `Task ${taskId}`,
          hasText: v.text !== '',
        })),
    'invoice:get': (id) => views[id],
    'invoice:read': (id) => set(id, { read: true }),
    'invoice:none': (id) => set(id, { state: 'none' }),
    'invoice:write': (id) => set(id, { state: 'writing' }),
  });
  render(<UnreadTexts query={q} />);
  return {
    ...a,
    tell: (id: string, o: Partial<InvoiceView>) =>
      act(() => a.emit('invoice:changed', { taskId: id, view: set(id, o) })),
  };
}
const row = (id: string) =>
  screen.findByRole('listitem', { name: `Task ${id}` });
const press = async (id: string, name: string) =>
  userEvent.click(within(await row(id)).getByRole('button', { name }));

describe('the texts that nobody has read', () => {
  it('are counted, and listed when asked', async () => {
    open();
    expect(
      await screen.findByText(
        'Not in the work items export: 1 text that nobody has read yet, 1 finished task without a text.',
      ),
    ).toBeVisible();
    expect(screen.queryByRole('listitem')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Show them' }));
    expect(await row('t1')).toHaveTextContent('Search is faster.');
  });

  it('leave the list when they are right, or there is none by choice', async () => {
    const a = open();
    await userEvent.click(
      await screen.findByRole('button', { name: 'Show them' }),
    );
    await press('t1', 'Looks right');
    a.tell('t1', {});
    await waitFor(() =>
      expect(screen.queryByRole('listitem', { name: 'Task t1' })).toBeNull(),
    );
    await press('t2', 'No text');
    a.tell('t2', {});
    await waitFor(() =>
      expect(screen.queryByText(/Not in the work/)).toBeNull(),
    );
    expect(callsOf(a.calls, 'invoice:read')).toEqual([['t1']]);
    expect(callsOf(a.calls, 'invoice:none')).toEqual([['t2']]);
  });

  it('can be written here, and then read', async () => {
    const a = open();
    await userEvent.click(
      await screen.findByRole('button', { name: 'Show them' }),
    );
    await press('t2', 'Write it');
    expect(await row('t2')).toHaveTextContent('Writing it');
    a.tell('t2', { state: 'drafted', text: 'It works.' });
    expect(await row('t2')).toHaveTextContent('It works.');
    await press('t2', 'Looks right');
    expect(callsOf(a.calls, 'invoice:read')).toEqual([['t2']]);
  });

  it('offers nothing more for one that was decided while the list is read again', async () => {
    open();
    await userEvent.click(
      await screen.findByRole('button', { name: 'Show them' }),
    );
    await press('t1', 'Looks right');
    await press('t2', 'No text');
    await waitFor(async () =>
      expect(within(await row('t2')).getAllByRole('button')).toHaveLength(1),
    );
    expect(within(await row('t1')).getAllByRole('button')).toHaveLength(1);
  });

  it('say so when they cannot be read', async () => {
    installFakeApi({
      'invoice:unread': () => {
        throw new Error('no');
      },
    });
    render(<UnreadTexts query={q} />);
    expect(await screen.findByText(/could not be read/)).toBeVisible();
  });

  it('lead to the task', async () => {
    open();
    await userEvent.click(
      await screen.findByRole('button', { name: 'Show them' }),
    );
    await press('t1', 'Open Task t1');
    expect(useStore.getState()).toMatchObject({ selectedTaskId: 't1' });
  });
});
