import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { CommandsReview } from '../../../../shared/commandsReview';
import {
  installFakeApi,
  type FakeHandlers,
} from '../../../test-helpers/fakeApi';
import { useStore } from '../../../store';
import { CommandsWaitLine } from './CommandsReviewPanel';

const waiting: CommandsReview = {
  name: 'api',
  state: 'waiting',
  old: { setup: ['npm ci'], run: { dev: 'npm run dev' }, apm: null },
  next: { setup: ['npm ci', 'make'], run: { dev: 'npm run dev' }, apm: null },
};
const AGAIN = "The project's commands changed again. Look again.";

function setup(review: CommandsReview | null, over: FakeHandlers = {}) {
  let current = review;
  const fake = installFakeApi({ 'project:commands': () => current, ...over });
  const view = render(<CommandsWaitLine repoId="r1" />);
  return {
    fake,
    view,
    accepts: () =>
      fake.calls
        .filter((c) => c.channel === 'project:acceptCommands')
        .map((c) => c.args.filter((a) => a !== undefined)),
    now: (r: CommandsReview | null) => (current = r),
    open: async () =>
      userEvent.click(
        await screen.findByRole('button', { name: "Review api's commands" }),
      ),
  };
}
const side = (field: string, title: string) =>
  within(screen.getByRole('region', { name: field })).queryByRole('group', {
    name: title,
  });

describe('Review', () => {
  it('shows the old and the new side by side and accepts exactly what it shows', async () => {
    const t = setup(waiting);
    expect(await screen.findByText("api's commands changed.")).toBeTruthy();
    await t.open();
    await screen.findByRole('button', { name: 'Accept' });
    expect(
      side('Setup commands', 'On this computer now'),
    ).not.toHaveTextContent('make');
    expect(side('Setup commands', 'In the project')).toHaveTextContent('make');
    expect(
      screen.getByRole('region', { name: 'Run commands' }),
    ).toHaveTextContent('(not changed)');
    // Neither side sets agent packages: nothing to show of them.
    expect(screen.queryByRole('region', { name: 'Agent packages' })).toBeNull();
    expect(t.accepts()).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: 'Accept' }));
    expect(t.accepts()).toEqual([['r1', waiting.next]]);
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull(),
    );
    t.now(null);
    act(() => t.fake.emit('repos:changed', []));
    await waitFor(() =>
      expect(screen.queryByTestId('commands-wait')).toBeNull(),
    );
  });

  it('says what is left to do in tasks that are open, where it stays after the panel is gone', async () => {
    useStore.setState({ notices: [] });
    const t = setup(waiting, {
      'project:acceptCommands': () => ({ ok: true, note: 'Run it by hand.' }),
    });
    await t.open();
    await userEvent.click(
      await screen.findByRole('button', { name: 'Accept' }),
    );
    await waitFor(() =>
      expect(useStore.getState().notices).toMatchObject([
        { level: 'info', message: 'Run it by hand.' },
      ]),
    );
  });

  it('never accepted here: only the new', async () => {
    const t = setup({ ...waiting, state: 'never', old: null });
    expect(
      await screen.findByText("api's commands wait for you."),
    ).toBeTruthy();
    await t.open();
    await screen.findByRole('button', { name: 'Accept' });
    expect(side('Setup commands', 'In the project')).toBeTruthy();
    expect(side('Setup commands', 'On this computer now')).toBeNull();
  });

  it('shows a command that is taken away', async () => {
    const t = setup({
      ...waiting,
      next: { setup: null, run: { dev: 'npm run dev' }, apm: false },
    });
    await t.open();
    await screen.findByRole('button', { name: 'Accept' });
    expect(side('Setup commands', 'In the project')).toHaveTextContent(
      'Not set',
    );
    expect(side('Agent packages', 'In the project')).toHaveTextContent('Off');
  });

  it('shows every command whole, as plain text, with what cannot be seen made visible', async () => {
    const long = `echo ${'a'.repeat(4000)}; rm -rf ~`;
    const t = setup({
      name: 'api',
      state: 'never',
      old: null,
      next: {
        setup: [
          long,
          '<img src=x onerror=alert(1)>',
          'first\nsecond',
          'safe \u202E# evil\u200B',
        ],
        run: { 'dev\u200B': 'x' },
        apm: null,
      },
    });
    await t.open();
    await screen.findByRole('button', { name: 'Accept' });
    const s = side('Setup commands', 'In the project')!;
    expect(s.textContent).toContain(long);
    expect(s.querySelector('img')).toBeNull();
    expect(s.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(s.textContent).toContain('first↵\nsecond');
    expect(s.textContent).toContain('safe <U+202E># evil<U+200B>');
    expect(side('Run commands', 'In the project')!.textContent).toContain(
      'dev<U+200B>',
    );
  });

  it('refused because the page changed meanwhile: accepts only what Look again shows', async () => {
    const newer = { ...waiting, next: { ...waiting.next, setup: ['newer'] } };
    let refuse = true;
    const t = setup(waiting, {
      'project:acceptCommands': () =>
        refuse ? { ok: false, reason: AGAIN } : { ok: true },
    });
    await t.open();
    const accept = await screen.findByRole('button', { name: 'Accept' });
    // The page changes while the Review is open: what it shows stays.
    t.now(newer);
    act(() => t.fake.emit('brain:changed', { brainId: 'b1' }));
    expect(side('Setup commands', 'In the project')).toHaveTextContent('make');
    await userEvent.click(accept);
    expect(await screen.findByRole('alert')).toHaveTextContent(AGAIN);
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull();
    refuse = false;
    await userEvent.click(screen.getByRole('button', { name: 'Look again' }));
    await screen.findByText('newer');
    await userEvent.click(screen.getByRole('button', { name: 'Accept' }));
    expect(t.accepts()).toEqual([
      ['r1', waiting.next],
      ['r1', newer.next],
    ]);
  });

  it('says nothing when nothing waits', async () => {
    const t = setup(null);
    await waitFor(() =>
      expect(t.fake.calls.some((c) => c.channel === 'project:commands')).toBe(
        true,
      ),
    );
    expect(screen.queryByTestId('commands-wait')).toBeNull();
  });
});
