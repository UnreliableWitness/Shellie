import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type {
  AccessGiven,
  AccessList,
  AccessRow,
} from '../../../../shared/brainShare';
import {
  installFakeApi,
  type FakeHandlers,
} from '../../../test-helpers/fakeApi';
import { ShareAccess } from './ShareAccess';

const PAGE = 'https://github.com/acme/shop-brain/settings/access';
const row = (id: string, over: Partial<AccessRow> = {}): AccessRow => ({
  id: `user:${id}`,
  kind: 'person',
  name: id,
  writes: ['shop-api'],
  reads: [],
  has: null,
  ...over,
});
const list = (rows: AccessRow[], partial = false): AccessList => ({
  status: 'ok',
  rows,
  partial,
  pageUrl: PAGE,
});
const open = (over: FakeHandlers) => {
  const onDone = vi.fn();
  const a = installFakeApi(over);
  render(<ShareAccess brainId="b1" onDone={onDone} onGiving={vi.fn()} />);
  const given = () =>
    a.calls.filter((c) => c.channel === 'brain:giveAccess').map((c) => c.args);
  return { a, onDone, given };
};
const box = (name: RegExp) => screen.findByRole('checkbox', { name });
const button = (name: string) => screen.getByRole('button', { name });
/** The line of someone in the list. */
const line = (name: string) =>
  within(
    screen
      .getByRole('checkbox', { name: new RegExp(`^${name}`) })
      .closest('li')!,
  );

describe('ShareAccess', () => {
  it('ticks who can write, not who only reads or has access already, and says what each has', async () => {
    const { given } = open({
      'brain:access': () =>
        list([
          row('developers', {
            id: 'team:acme/developers',
            kind: 'team',
            writes: ['shop-api', 'shop-web'],
          }),
          row('anna-k'),
          row('bert-v', { writes: [], reads: ['shop-web'] }),
          row('cleo', { has: 'write' }),
          row('dirk', { has: 'invited' }),
          row('eva', { has: 'read' }),
        ]),
    });
    expect(
      await box(/^Team developers can write to shop-api, shop-web$/),
    ).toBeChecked();
    expect(await box(/^anna-k can write to shop-api$/)).toBeChecked();
    expect(await box(/^bert-v can only read shop-web$/)).not.toBeChecked();
    const cleo = await box(/^cleo .*has access$/);
    expect(cleo).not.toBeChecked();
    expect(cleo).toBeDisabled();
    expect(await box(/^dirk .*invited$/)).not.toBeChecked();
    expect(await box(/^eva .*can read it now$/)).toBeChecked();
    expect(
      screen.getByText('From the repositories of this project'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'They can also change the brain. People outside the organization get an invitation from GitHub.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/GitHub did not show everyone/)).toBeNull();
    expect(button('Give access to 3')).toBeEnabled();
    expect(given()).toEqual([]);
  });

  it('counts the ticks, and gives nothing at 0', async () => {
    open({ 'brain:access': () => list([row('anna'), row('bert')]) });
    await userEvent.click(await box(/^anna/));
    expect(button('Give access to 1')).toBeEnabled();
    await userEvent.click(await box(/^bert/));
    expect(button('Give access to 0')).toBeDisabled();
  });

  it('says how each went, and tries only the failed one again', async () => {
    let n = 0;
    const { given, onDone } = open({
      'brain:access': () => list([row('anna'), row('bert'), row('cleo')]),
      'brain:giveAccess': (_, ids) =>
        n++ === 0
          ? [
              { id: 'user:anna', ok: true, invited: false },
              { id: 'user:bert', ok: true, invited: true },
              { id: 'user:cleo', ok: false, message: 'GitHub said no.' },
            ]
          : ids.map((id) => ({ id, ok: true, invited: false })),
    });
    await box(/^anna/);
    expect(given()).toEqual([]);
    await userEvent.click(button('Give access to 3'));
    expect(await line('anna').findByText('Access given')).toBeInTheDocument();
    expect(line('bert').getByText('Invitation sent')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Who can use this brain' }),
    ).toHaveFocus();
    const said = line('cleo').getByText('GitHub said no.');
    expect(said.closest('[aria-live="polite"]')).not.toBeNull();
    expect(await box(/^anna/)).toBeDisabled();
    await userEvent.click(button('Try again for 1'));
    expect(await line('cleo').findByText('Access given')).toBeInTheDocument();
    expect(line('cleo').queryByText('GitHub said no.')).toBeNull();
    expect(given()).toEqual([
      ['b1', ['user:anna', 'user:bert', 'user:cleo']],
      ['b1', ['user:cleo']],
    ]);
    expect(button('Give access to 0')).toBeDisabled();
    await userEvent.click(button('Close'));
    expect(onDone).toHaveBeenCalledOnce();
  });

  it('while it gives access it says so, and cannot be ended', async () => {
    let end: (r: AccessGiven[]) => void = () => undefined;
    const { onDone } = open({
      'brain:access': () => list([row('anna')]),
      'brain:giveAccess': () => new Promise<AccessGiven[]>((r) => (end = r)),
    });
    await box(/^anna/);
    await userEvent.click(button('Give access to 1'));
    expect(screen.getByText('Giving access…')).toBeInTheDocument();
    // The pressed button cannot hold the focus now.
    expect(
      screen.getByRole('heading', { name: 'Who can use this brain' }),
    ).toHaveFocus();
    expect(button('Not now')).toBeDisabled();
    await userEvent.click(button('Not now'));
    expect(onDone).not.toHaveBeenCalled();
    await act(async () => end([{ id: 'user:anna', ok: true, invited: false }]));
    expect(line('anna').getByText('Access given')).toBeInTheDocument();
    expect(screen.queryByText('Giving access…')).toBeNull();
    expect(button('Close')).toBeEnabled();
  });

  it('a call that fails as a whole keeps the ticks and says why', async () => {
    open({
      'brain:access': () => list([row('anna')]),
      'brain:giveAccess': () => {
        throw new Error('GitHub cannot be reached.');
      },
    });
    await box(/^anna/);
    await userEvent.click(button('Give access to 1'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'GitHub cannot be reached.',
    );
    expect(await box(/^anna/)).toBeChecked();
    expect(button('Give access to 1')).toBeEnabled();
  });

  it.each([
    [
      'noRepos',
      'This project has no repositories in Shellie yet. Give people access on GitHub.',
    ],
    [
      'cannotList',
      'GitHub does not let your account list these people. Give them access on GitHub.',
    ],
  ] as const)(
    '%s: says so, with the way to GitHub',
    async (status, sentence) => {
      const { a, onDone } = open({
        'brain:access': () => ({ status, pageUrl: PAGE }),
      });
      expect(await screen.findByText(sentence)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Give access/ })).toBeNull();
      await userEvent.click(
        screen.getByRole('link', { name: /Open on GitHub/ }),
      );
      expect(a.calls).toContainEqual({
        channel: 'shell:openExternal',
        args: [PAGE],
      });
      await userEvent.click(button('Not now'));
      expect(onDone).toHaveBeenCalledOnce();
    },
  );

  it('a list that is not whole says so, with the way to GitHub', async () => {
    open({ 'brain:access': () => list([row('anna')], true) });
    expect(
      await screen.findByText(
        /GitHub did not show everyone\. This list may not be complete\./,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /Open on GitHub/ }),
    ).toHaveAttribute('href', PAGE);
  });

  it('nobody else on the project: says so, and offers nothing to give', async () => {
    open({ 'brain:access': () => list([]) });
    expect(
      await screen.findByText(
        'Nobody else is on the repositories of this project yet. Give people access on GitHub.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Give access/ })).toBeNull();
  });

  it('a list that cannot be read is asked again', async () => {
    let n = 0;
    open({
      'brain:access': () => {
        if (n++ === 0) throw new Error('GitHub cannot be reached.');
        return list([row('anna')]);
      },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'GitHub cannot be reached.',
    );
    await userEvent.click(button('Try again'));
    // That button is gone.
    expect(
      screen.getByRole('heading', { name: 'Who can use this brain' }),
    ).toHaveFocus();
    expect(await box(/^anna/)).toBeChecked();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
