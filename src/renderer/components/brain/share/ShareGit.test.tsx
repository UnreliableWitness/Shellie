import { render, screen, waitFor } from '@testing-library/react';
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
    expect(step(/The repo opens from this computer/)).toHaveTextContent(
      '(Later)',
    );
    await goOn();
    expect(step(/Where the repo lives/)).toHaveTextContent('(Done)');
    expect(step(/Check the brain/)).toHaveTextContent('(Now)');
    expect(step(/Check the brain/)).toContainElement(
      document.activeElement as HTMLElement,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Share' }));
    expect(await screen.findByLabelText('Join link')).toBeInTheDocument();
    expect(step(/The brain is checked/)).toHaveTextContent('(Done)');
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
  ])('does not stop when the git check %s', async (_, check) => {
    open({ 'setup:check': check });
    expect(
      await screen.findByRole('button', { name: 'Continue' }),
    ).toBeInTheDocument();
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
