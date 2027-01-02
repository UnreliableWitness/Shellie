import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type { InvoiceView } from '../../shared/invoiceText';
import { useInvoiceText } from '../hooks/useInvoiceText';
import { useStore } from '../store';
import { callsOf, installFakeApi } from '../test-helpers/fakeApi';
import { InvoiceText } from './InvoiceText';

const base: InvoiceView = {
  asked: true,
  text: 'Visitors can search again.',
  state: 'drafted',
  read: false,
  why: null,
  language: 'Dutch',
  notRead: [],
};
let sent: () => object;
function Page({ finished = false }: { finished?: boolean }) {
  const invoice = useInvoiceText('t1', !finished);
  sent = invoice.forFinish;
  return <InvoiceText invoice={invoice} finished={finished} />;
}
async function open(
  over: Partial<InvoiceView> = {},
  o: { finished?: boolean; refuse?: boolean } = {},
) {
  let view = { ...base, ...over };
  const change = (p: Partial<InvoiceView>) => () => (view = { ...view, ...p });
  const a = installFakeApi({
    'invoice:open': () => view,
    'invoice:get': () => view,
    'invoice:type': (_id, text) =>
      // Main keeps it without the spaces around it.
      change({
        text: text.trim(),
        state: text ? 'typed' : 'none',
        read: !!o.finished,
      })(),
    'invoice:write': change({ state: 'writing' }),
    'invoice:read': change({ read: true }),
    'invoice:language': (_id, language) => {
      if (o.refuse) throw new Error('The page has a change.');
      return change({ language })();
    },
  });
  const r = render(<Page finished={o.finished} />);
  if (view.asked)
    await screen.findByRole('heading', { name: 'For the invoice' });
  return {
    ...a,
    ...r,
    tell: (p: Partial<InvoiceView>) =>
      act(() => a.emit('invoice:changed', { taskId: 't1', view: change(p)() })),
  };
}
const field = () =>
  screen.getByRole('textbox', { name: 'Text for the invoice' });
const button = (name: string) => screen.getByRole('button', { name });

beforeEach(() => useStore.setState({ notices: [] }));

describe('the text for the invoice at Finish', () => {
  it('shows the draft when it comes, and gives it to Finish', async () => {
    const a = await open({ text: '', state: 'writing' });
    expect(screen.getByRole('status')).toHaveTextContent(/does not wait/);
    expect(sent()).toEqual({});
    a.tell({ text: 'It works.', state: 'drafted' });
    expect(field()).toHaveValue('It works.');
    expect(sent()).toEqual({ invoiceText: 'It works.' });
  });

  it('keeps what is typed over a draft that arrives, and tells main once', async () => {
    const a = await open({ text: '', state: 'writing' });
    await userEvent.type(field(), 'Mine');
    a.tell({ text: 'Late.', state: 'drafted' });
    expect(field()).toHaveValue('Mine');
    expect(sent()).toEqual({ invoiceText: 'Mine' });
    await waitFor(() =>
      expect(callsOf(a.calls, 'invoice:type')).toEqual([['t1', 'Mine']]),
    );
    expect(field()).toHaveValue('Mine');
  });

  it('keeps what was typed when the page closes at once', async () => {
    const a = await open();
    await userEvent.type(field(), '!');
    a.unmount();
    expect(callsOf(a.calls, 'invoice:type')).toEqual([
      ['t1', 'Visitors can search again.!'],
    ]);
  });

  it('leaves a space alone when the person pauses', async () => {
    const a = await open({ text: '', state: 'empty' });
    await userEvent.type(field(), 'We ');
    a.tell({ text: 'We', state: 'typed' });
    await waitFor(() =>
      expect(callsOf(a.calls, 'invoice:type')).toHaveLength(1),
    );
    await userEvent.type(field(), 'did');
    expect(field()).toHaveValue('We did');
  });

  it('takes no other language while Finish is busy', async () => {
    installFakeApi({ 'invoice:open': () => base });
    function Busy({ busy }: { busy: boolean }) {
      return <InvoiceText invoice={useInvoiceText('t1', true)} busy={busy} />;
    }
    const r = render(<Busy busy={false} />);
    await userEvent.selectOptions(
      await screen.findByRole('combobox', { name: 'Language' }),
      'Another language',
    );
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Another language' }),
      'Italian',
    );
    r.rerender(<Busy busy />);
    expect(button('Use it')).toBeDisabled();
  });

  it('asks before it replaces what a person wrote, and not for a draft', async () => {
    const a = await open({ state: 'typed' });
    await userEvent.click(button('Write again'));
    expect(callsOf(a.calls, 'invoice:write')).toEqual([]);
    await userEvent.click(button('Keep it'));
    await userEvent.click(button('Write again'));
    await userEvent.click(button('Replace it'));
    expect(callsOf(a.calls, 'invoice:write')).toEqual([['t1', true]]);
    a.unmount();
    const b = await open();
    await userEvent.click(button('Write again'));
    expect(callsOf(b.calls, 'invoice:write')).toHaveLength(1);
  });

  it('says why there is none, and offers to write it', async () => {
    await open({ text: '', state: 'failed', why: 'Claude Code is not there' });
    expect(screen.getByRole('status')).toHaveTextContent(
      'No draft: Claude Code is not there.',
    );
    expect(button('Write it')).toBeEnabled();
    expect(sent()).toEqual({ invoiceText: '' });
  });

  it('takes one of the languages, or another', async () => {
    const a = await open();
    const select = screen.getByRole('combobox', { name: 'Language' });
    expect(select).toHaveValue('Dutch');
    await userEvent.selectOptions(select, 'French');
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Language' }),
      'Another language',
    );
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Another language' }),
      'Italian{Enter}',
    );
    expect(callsOf(a.calls, 'invoice:language')).toEqual([
      ['t1', 'French'],
      ['t1', 'Italian'],
    ]);
    expect(
      await screen.findByRole('combobox', { name: 'Language' }),
    ).toHaveValue('Italian');
  });

  it('says so when the language was not saved', async () => {
    await open({}, { refuse: true });
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Language' }),
      'French',
    );
    expect(useStore.getState().notices.at(-1)).toMatchObject({
      level: 'error',
    });
    expect(screen.getByRole('combobox', { name: 'Language' })).toHaveValue(
      'Dutch',
    );
  });

  it('names what Shellie could not read, and is not there without a customer', async () => {
    const a = await open({ notRead: ['Codex'] });
    expect(
      screen.getByText(/cannot read conversations in Codex/),
    ).toBeVisible();
    a.unmount();
    await open({ asked: false });
    await waitFor(() => expect(sent()).toEqual({}));
    expect(screen.queryByText('For the invoice')).toBeNull();
  });
});

describe('the text for the invoice of a finished task', () => {
  it('asks a person to read it, once', async () => {
    const a = await open({}, { finished: true });
    expect(screen.getByRole('status')).toHaveTextContent(/Nobody has read/);
    await userEvent.click(button('Looks right'));
    expect(callsOf(a.calls, 'invoice:read')).toEqual([['t1']]);
    expect(screen.queryByRole('button', { name: 'Looks right' })).toBeNull();
    expect(callsOf(a.calls, 'invoice:open')).toEqual([]);
  });

  it('can be written for a task without one', async () => {
    const a = await open({ text: '', state: 'empty' }, { finished: true });
    await userEvent.click(button('Write it'));
    expect(callsOf(a.calls, 'invoice:write')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Looks right' })).toBeNull();
  });
});
