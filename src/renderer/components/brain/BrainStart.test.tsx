import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { AddSourceResult } from '../../../shared/brain';
import type { SetupReport, SetupState } from '../../../shared/setup';
import type { Connection } from '../../../shared/types';
import { brainView } from '../../test-helpers/brainFixture';
import { installFakeApi, type FakeHandlers } from '../../test-helpers/fakeApi';
import { BrainStart } from './BrainStart';

const conn = {
  id: 'c1',
  name: 'acme',
  project: 'Webshop',
  provider: 'azure-devops',
} as Connection;

const report = (state: SetupState): SetupReport => ({
  checkedAt: '2026-12-28T10:00:00.000Z',
  checks: [{ id: 'claude', state, detail: null, needed: false }],
});
const added: AddSourceResult = {
  ok: true,
  path: 'sources/x.md',
  images: 0,
  dropped: 0,
  warnings: [],
  contents: '',
};

function open(handlers: FakeHandlers = {}, state: SetupState = 'ok') {
  const onDone = vi.fn();
  const fake = installFakeApi({
    'setup:check': () => report(state),
    'brain:create': () => brainView(),
    'brain:addText': () => added,
    'brain:addFiles': (_id: string, files: unknown[]) => files.map(() => added),
    ...handlers,
  });
  render(<BrainStart connection={conn} onDone={onDone} />);
  const sent = (channel: string) =>
    fake.calls.filter((c) => c.channel === channel).map((c) => c.args);
  return { onDone, sent };
}
const box = () =>
  screen.getByLabelText(
    'What should every agent know that is not in the code?',
  );
const create = () =>
  userEvent.click(screen.getByRole('button', { name: 'Create brain' }));
const attach = (name: string) =>
  userEvent.upload(
    screen.getByLabelText('Add documents…'),
    new File(['x'], name),
  );

describe('BrainStart', () => {
  it('left empty it only makes the brain, and says nothing about runs', async () => {
    const { onDone, sent } = open();
    expect(screen.queryByText(/runs/)).toBeNull();
    await create();
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(brainView()));
    expect(sent('brain:create')).toHaveLength(1);
    expect(sent('brain:addText')).toEqual([]);
    expect(sent('brain:addFiles')).toEqual([]);
  });

  it('says how many runs the text and each document take, before the press', async () => {
    open();
    await userEvent.type(box(), 'We never deploy on Friday.');
    expect(
      await screen.findByText(
        'Your agent writes this up and then checks the brain: 2 runs on your own Claude Code subscription.',
      ),
    ).toBeTruthy();
    await attach('rules.md');
    expect(await screen.findByText(/: 4 runs on your own/)).toBeTruthy();
  });

  it('adds the text as a note and the documents, then goes on', async () => {
    const { onDone, sent } = open();
    await userEvent.type(box(), 'We never deploy on Friday.');
    await attach('rules.md');
    await create();
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(sent('brain:addText')).toEqual([
      [
        'b1',
        'We never deploy on Friday.',
        'What every agent should know',
        'note',
        undefined,
        undefined,
        { capture: true },
      ],
    ]);
    expect(sent('brain:addFiles')).toEqual([
      [
        'b1',
        [{ path: expect.stringContaining('rules.md'), type: 'doc' }],
        undefined,
        { capture: true },
      ],
    ]);
  });

  it.each([
    ['signed-out', 'Claude Code is not signed in'],
    ['missing', 'Claude Code was not found'],
  ] as const)(
    'with the agent %s it keeps what is given and runs nothing',
    async (state, why) => {
      const { onDone, sent } = open({}, state);
      await userEvent.type(box(), 'We never deploy on Friday.');
      expect(
        await screen.findByText(
          `${why}, so Shellie keeps this for now. You can have it written up later on the brain’s own page.`,
        ),
      ).toBeTruthy();
      expect(screen.queryByText(/runs on your own/)).toBeNull();
      await create();
      await waitFor(() => expect(onDone).toHaveBeenCalled());
      expect(sent('brain:addText')[0].at(-1)).toEqual({ capture: false });
    },
  );

  it('keeps a refused text with the reason, and makes no second brain', async () => {
    let refuse = true;
    const { onDone, sent } = open({
      'brain:addText': () =>
        refuse
          ? { ok: false, reason: 'secret', message: 'It holds a password.' }
          : added,
    });
    await userEvent.type(box(), 'pw');
    await create();
    expect(await screen.findByText('It holds a password.')).toBeTruthy();
    expect(box()).toHaveValue('pw');
    expect(onDone).not.toHaveBeenCalled();
    refuse = false;
    await userEvent.click(screen.getByRole('button', { name: 'Add it' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(sent('brain:create')).toHaveLength(1);
  });

  it('a document already in the brain is no problem', async () => {
    const { onDone } = open({
      'brain:addFiles': () => [
        { ok: false, reason: 'duplicate', message: 'Already there.' },
      ],
    });
    await attach('rules.md');
    await create();
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });

  it('a mail is left for the brain’s own page', async () => {
    open();
    await userEvent.upload(
      screen.getByLabelText('Add documents…'),
      new File(['x'], 'offer.eml'),
      { applyAccept: false },
    );
    expect(
      screen.getByText('offer.eml: add a mail on the brain’s own page.'),
    ).toBeTruthy();
    expect(screen.queryByText(/runs/)).toBeNull();
  });
});
