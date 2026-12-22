import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SetupReport, SetupState } from '../../../../shared/setup';
import { defaultSettings } from '../../../../shared/usage';
import { useStore } from '../../../store';
import { brainView } from '../../../test-helpers/brainFixture';
import {
  installFakeApi,
  type FakeHandlers,
} from '../../../test-helpers/fakeApi';
import { ShareDialog } from '../ShareDialog';
import { forgetShareWaiting } from './shareWait';

const report = (state: SetupState, detail: string | null): SetupReport => ({
  checkedAt: new Date().toISOString(),
  checks: [{ id: 'git', state, detail, needed: true }],
});
const open = (over: FakeHandlers = {}) => {
  const a = installFakeApi({
    'setup:check': () => report('ok', '2.47.1'),
    ...over,
  });
  render(
    <ShareDialog brain={brainView()} onClose={vi.fn()} onSources={vi.fn()} />,
  );
  return a;
};
const step = (title: RegExp) =>
  screen.getAllByRole('listitem').find((i) => title.test(i.textContent ?? ''));
const goOn = async () => {
  const button = await screen.findByRole('button', { name: 'Continue' });
  await waitFor(() => expect(button).toBeEnabled());
  await userEvent.click(button);
};
const pickRepo = async (url: string) => {
  await userEvent.click(
    await screen.findByRole('radio', {
      name: 'A repo I made (GitHub or another git host)',
    }),
  );
  await userEvent.clear(screen.getByLabelText('Repo address'));
  await userEvent.type(screen.getByLabelText('Repo address'), url);
};

beforeEach(() => {
  forgetShareWaiting();
  useStore.setState({ settings: defaultSettings(), connections: [] });
});

describe('the git guide', () => {
  it('ticks git with its version, and the rest as it goes', async () => {
    open({
      'brain:share': () => ({ status: 'shared', joinLink: 'shellie://join?x' }),
    });
    await screen.findByRole('button', { name: 'Continue' });
    expect(step(/Git is installed/)).toHaveTextContent(
      /\(Done\)\s*git 2\.47\.1/,
    );
    expect(step(/Where the repo lives/)).toHaveTextContent('(Now)');
    // The customer project's repo is made by Shellie: nothing to open.
    expect(step(/The repo opens from this computer/)).toBeUndefined();
    await goOn();
    expect(step(/Where the repo lives/)).toHaveTextContent('(Done)');
    expect(step(/Check the brain/)).toHaveTextContent('(Now)');
    expect(step(/Check the brain/)).toContainElement(
      document.activeElement as HTMLElement,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Share' }));
    expect(await screen.findByLabelText('Join link')).toBeInTheDocument();
    expect(step(/The brain is checked/)).toHaveTextContent('(Done)');
    expect(step(/Share, and send the join link/)).toHaveTextContent('(Done)');
    expect(screen.getByLabelText('Join link')).toHaveFocus();
  });

  it('git is missing: says so, with the setup help and Check again', async () => {
    let state: SetupState = 'missing';
    open({ 'setup:check': () => report(state, null) });
    expect(await screen.findByText("Git isn't installed")).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Open setup' }),
    ).toBeInTheDocument();
    state = 'ok';
    await userEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(
      await screen.findByRole('button', { name: 'Continue' }),
    ).toBeInTheDocument();
  });

  it.each([
    ['is unknown', () => report('unknown', null)],
    [
      'fails',
      () => {
        throw new Error('no check');
      },
    ],
  ])('when the git check %s: no tick, and it goes on', async (_, check) => {
    open({ 'setup:check': check });
    expect(
      await screen.findByRole('button', { name: 'Continue' }),
    ).toBeInTheDocument();
    expect(step(/Git could not be checked/)).not.toHaveTextContent('(Done)');
    expect(screen.queryByText('Git is installed')).toBeNull();
  });

  it('does not wait for the setup report, nor ticks git without it', async () => {
    open({ 'setup:check': () => new Promise(() => undefined) });
    expect(
      await screen.findByRole('button', { name: 'Continue' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Looking…')).toBeInTheDocument();
    expect(step(/^1?✓?Git/)).not.toHaveTextContent('(Done)');
  });

  it('Check again moves the focus on; a check that comes by itself does not', async () => {
    let state: SetupState = 'missing';
    const a = open({ 'setup:check': () => report(state, null) });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Check again' }),
    );
    state = 'ok';
    await userEvent.click(screen.getByRole('button', { name: 'Check again' }));
    await screen.findByRole('button', { name: 'Continue' });
    expect(step(/Where the repo lives/)).toContainElement(
      document.activeElement as HTMLElement,
    );
    act(() => (document.activeElement as HTMLElement).blur());
    act(() =>
      a.emit('setup:changed', {
        ...report('missing', null),
        checkedAt: '2999-01-01T00:00:00.000Z',
      }),
    );
    act(() =>
      a.emit('setup:changed', {
        ...report('ok', '2.50'),
        checkedAt: '2999-01-02T00:00:00.000Z',
      }),
    );
    expect(document.body).toHaveFocus();
  });

  it('a repo I made: its step holds the Share button, and ticks when the share is past opening it', async () => {
    let done: (r: { status: 'shared'; joinLink: string }) => void = () =>
      undefined;
    const a = open({
      'brain:share': () =>
        new Promise<{ status: 'shared'; joinLink: string }>((r) => (done = r)),
    });
    await pickRepo('https://github.com/acme/brain');
    await goOn();
    const opens = /The repo opens from this computer/;
    expect(step(opens)).toHaveTextContent('(Now)');
    expect(step(opens)).toContainElement(
      screen.getByRole('button', { name: 'Share' }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Share' }));
    const progress = (at: 'opening' | 'checking') =>
      act(() =>
        a.emit('brain:shareProgress', {
          brainId: 'b1',
          step: at,
          percent: null,
        }),
      );
    progress('opening');
    expect(step(opens)).toHaveTextContent('(Now)');
    progress('checking');
    expect(step(opens)).toHaveTextContent('(Done)');
    expect(step(/Check the brain/)).toHaveTextContent('(Now)');
    expect(step(/Check the brain/)).toContainElement(
      document.activeElement as HTMLElement,
    );
    await act(async () => done({ status: 'shared', joinLink: 'x' }));
    expect(screen.getByLabelText('Join link')).toHaveFocus();
  });

  it.each([
    ['syncing', { status: 'syncing' }],
    ['secrets', { status: 'secrets', files: ['a.md'] }],
  ] as const)('the repo opened when the answer is %s', async (_, answer) => {
    open({ 'brain:share': () => ({ ...answer }) as never });
    await pickRepo('https://github.com/acme/brain');
    await goOn();
    await userEvent.click(screen.getByRole('button', { name: 'Share' }));
    await waitFor(() =>
      expect(step(/The repo opens from this computer/)).toHaveTextContent(
        '(Done)',
      ),
    );
  });

  it('shows why the repo cannot be made where the error of a share shows', async () => {
    open({
      'brain:share': () => ({
        status: 'cannotCreate',
        message: "Your account can't create repos in acme.",
      }),
    });
    await goOn();
    await userEvent.click(screen.getByRole('button', { name: 'Share' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Your account can't create repos in acme.",
    );
  });

  it('a refused token keeps its step open, for another one', async () => {
    let n = 0;
    const a = open({
      'brain:share': () => {
        n++;
        if (n === 1)
          return { status: 'needsToken', host: 'github.com', tried: [] };
        if (n === 2) throw new Error("That token can't open acme/brain.");
        return { status: 'shared', joinLink: 'shellie://join?x' };
      },
    });
    await pickRepo('https://github.com/acme/brain');
    await goOn();
    await userEvent.click(screen.getByRole('button', { name: 'Share' }));
    await userEvent.type(await screen.findByLabelText('Token'), 'bad');
    await userEvent.click(screen.getByRole('button', { name: 'Share' }));
    expect(
      await screen.findByText("That token can't open acme/brain."),
    ).toBeInTheDocument();
    const opens = step(/The repo opens from this computer/);
    expect(opens).toHaveTextContent('(Now)');
    const token = screen.getByLabelText('Token');
    expect(opens).toContainElement(token);
    await userEvent.clear(token);
    await userEvent.type(token, 'good');
    await userEvent.click(screen.getByRole('button', { name: 'Share' }));
    expect(await screen.findByLabelText('Join link')).toBeInTheDocument();
    expect(
      a.calls.filter((c) => c.channel === 'brain:share').at(-1)?.args[0],
    ).toMatchObject({ repoToken: 'good' });
  });

  it('a token is asked in its own step, and never goes to another address', async () => {
    const a = open({
      'brain:share': () => ({
        status: 'needsToken',
        host: 'github.com',
        tried: [],
      }),
    });
    await pickRepo('https://github.com/acme/brain');
    await goOn();
    await userEvent.click(screen.getByRole('button', { name: 'Share' }));
    const token = await screen.findByLabelText('Token');
    expect(step(/The repo opens from this computer/)).toContainElement(token);
    expect(token).toHaveFocus();
    await userEvent.type(token, 'secret-1');
    await userEvent.click(
      screen.getByRole('button', { name: 'Change where it lives' }),
    );
    expect(screen.getByLabelText('Repo address')).toHaveValue(
      'https://github.com/acme/brain',
    );
    await pickRepo('https://example.com/acme/brain');
    await goOn();
    await userEvent.click(screen.getByRole('button', { name: 'Share' }));
    await screen.findByLabelText('Token');
    const last = a.calls.filter((c) => c.channel === 'brain:share').at(-1);
    expect(last?.args[0]).not.toHaveProperty('repoToken');
  });

  it('after the choice it is one click away, and shares the same way', async () => {
    useStore.setState({
      settings: { ...defaultSettings(), teamsSharing: true },
    });
    const a = open({
      'brain:share': () => ({ status: 'shared', joinLink: 'shellie://join?x' }),
    });
    await userEvent.click(
      screen.getByRole('button', { name: 'Share through git' }),
    );
    await goOn();
    await userEvent.click(screen.getByRole('button', { name: 'Share' }));
    expect(await screen.findByLabelText('Join link')).toBeInTheDocument();
    expect(a.calls).toContainEqual({
      channel: 'brain:share',
      args: [{ brainId: 'b1', home: 'customer', repoName: 'Acme' }],
    });
  });
});
