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
    await screen.findByRole('radio', { name: 'Somewhere else' }),
  );
  await userEvent.click(
    await screen.findByRole('radio', {
      name: 'A repo I made (GitHub or another git host)',
    }),
  );
  await userEvent.clear(screen.getByLabelText('Repo address'));
  await userEvent.type(screen.getByLabelText('Repo address'), url);
};

const connection = {
  id: 'c1',
  name: 'acme',
  organizationUrl: 'https://github.com/acme',
  project: 'Webshop board',
  user: 'dries',
  status: 'ok' as const,
  checkedAt: null,
  userUniqueName: null,
  provider: 'github' as const,
  github: { owner: 'acme', ownerKind: 'organization' as const, board: null },
  workItemOnStart: {
    moveToInProgress: true,
    assignToMe: true,
    stateOverrides: {},
  },
};
const shares = (a: { calls: { channel: string; args: unknown[] }[] }) =>
  a.calls.filter((c) => c.channel === 'brain:share').map((c) => c.args[0]);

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
    expect(step(/Where it lives/)).toHaveTextContent('(Now)');
    // The customer project's repo is made by Shellie: nothing to open.
    expect(step(/The repo opens from this computer/)).toBeUndefined();
    await goOn();
    expect(step(/Where it lives/)).toHaveTextContent('(Done)');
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
    // Continue does not wait for the check: it can be there first.
    await screen.findByText('Git could not be checked');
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
    expect(step(/Where it lives/)).toContainElement(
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

describe('sharing with a GitHub project', () => {
  beforeEach(() => useStore.setState({ connections: [connection] }));

  const NOT_KNOWN =
    'People you give access can read it, and anyone acme lets read all its repos.';
  it.each([
    ['everyone', () => ({ everyone: 'acme' }), 'Everyone in acme can read it.'],
    [
      'only the invited',
      () => ({ invited: true as const }),
      'People you give access can read it.',
    ],
    ['not told', () => ({ unknown: 'acme' }), NOT_KNOWN],
    [
      'no owner known',
      () => ({ unknown: '' }),
      'People you give access can read it.',
    ],
    ['still asked', () => new Promise<never>(() => undefined), NOT_KNOWN],
    [
      'failed',
      () => {
        throw new Error('offline');
      },
      NOT_KNOWN,
    ],
  ])('says who can read it: %s', async (_, readers, line) => {
    const a = open({ 'brain:readers': readers });
    expect(await screen.findByText(line)).toBeInTheDocument();
    expect(a.calls).toContainEqual({ channel: 'brain:readers', args: ['c1'] });
  });

  it('shows the name GitHub will give it, and wants one that is left', async () => {
    open();
    const name = await screen.findByLabelText('Name');
    expect(screen.queryByText(/It will be called/)).toBeNull();
    await userEvent.clear(name);
    await userEvent.type(name, 'Café & brain');
    expect(
      screen.getByText('It will be called Cafe-brain.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
    await userEvent.clear(name);
    await userEvent.type(name, '&&&');
    expect(screen.queryByText(/It will be called/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
  });

  const refused = {
    status: 'cannotCreate' as const,
    message: "Your account can't create repos in acme.",
  };
  const useAnother = { name: 'Use a repo someone made' };

  it('may not make a repo: says why, and goes to the address with the name kept', async () => {
    const a = open({
      'brain:share': (i) =>
        i.home === 'customer'
          ? refused
          : { status: 'shared', joinLink: 'shellie://join?x' },
    });
    const name = await screen.findByLabelText('Name');
    await userEvent.clear(name);
    await userEvent.type(name, 'shop-brain');
    await goOn();
    await userEvent.click(screen.getByRole('button', { name: 'Share' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(refused.message);
    await userEvent.click(screen.getByRole('button', useAnother));
    expect(step(/Where it lives/)).toHaveTextContent('(Now)');
    expect(await screen.findByLabelText('Repo address')).toHaveFocus();
    expect(screen.queryByRole('alert')).toBeNull();
    await userEvent.keyboard('https://github.com/acme/made');
    await goOn();
    await userEvent.click(screen.getByRole('button', { name: 'Share' }));
    expect(await screen.findByLabelText('Join link')).toBeInTheDocument();
    expect(shares(a)[1]).toEqual({
      brainId: 'b1',
      home: 'repo',
      repoName: 'shop-brain',
      repoUrl: 'https://github.com/acme/made',
    });
    // A repo of the person's own: Shellie gives nobody access there.
    expect(screen.queryByText('Who can use this brain')).toBeNull();
  });

  it('left and opened again it shows the same: during the share, and after it was refused', async () => {
    let end: (r: typeof refused) => void = () => undefined;
    installFakeApi({
      'setup:check': () => report('ok', '2.47.1'),
      'brain:share': () => new Promise<typeof refused>((r) => (end = r)),
    });
    const card = () =>
      render(
        <ShareDialog
          brain={brainView()}
          onClose={vi.fn()}
          onSources={vi.fn()}
        />,
      );
    const first = card();
    await goOn();
    await userEvent.click(screen.getByRole('button', { name: 'Share' }));
    first.unmount();
    const second = card();
    expect(screen.getByRole('button', { name: 'Sharing…' })).toBeDisabled();
    await act(async () => end(refused));
    expect(screen.getByRole('alert')).toHaveTextContent(refused.message);
    second.unmount();
    card();
    expect(screen.getByRole('alert')).toHaveTextContent(refused.message);
    expect(screen.getByRole('button', useAnother)).toBeInTheDocument();
  });

  it('asks once who gets access; Not now ends it, also for a card opened again', async () => {
    installFakeApi({
      'setup:check': () => report('ok', '2.47.1'),
      'brain:share': () => ({ status: 'shared', joinLink: 'shellie://join?x' }),
    });
    const { unmount } = render(
      <ShareDialog brain={brainView()} onClose={vi.fn()} onSources={vi.fn()} />,
    );
    await goOn();
    await userEvent.click(screen.getByRole('button', { name: 'Share' }));
    expect(
      await screen.findByText('Who can use this brain'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Join link')).toHaveFocus();
    await userEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.queryByText('Who can use this brain')).toBeNull();
    expect(screen.getByLabelText('Join link')).toHaveFocus();
    unmount();
    render(
      <ShareDialog brain={brainView()} onClose={vi.fn()} onSources={vi.fn()} />,
    );
    expect(screen.getByLabelText('Join link')).toBeInTheDocument();
    expect(screen.queryByText('Who can use this brain')).toBeNull();
  });

  it('the card cannot be closed while access is being given', async () => {
    let end: () => void = () => undefined;
    open({
      'brain:share': () => ({ status: 'shared', joinLink: 'shellie://join?x' }),
      'brain:access': () => ({
        status: 'ok',
        rows: [
          {
            id: 'user:anna',
            kind: 'person',
            name: 'anna',
            writes: ['shop'],
            reads: [],
            has: null,
          },
        ],
        partial: false,
        pageUrl: 'https://github.com/acme/brain/settings/access',
      }),
      'brain:giveAccess': (_, ids) =>
        new Promise((r) => {
          end = () => r(ids.map((id) => ({ id, ok: true, invited: false })));
        }),
    });
    await goOn();
    await userEvent.click(screen.getByRole('button', { name: 'Share' }));
    const give = await screen.findByRole('button', {
      name: 'Give access to 1',
    });
    const done = screen.getByRole('button', { name: 'Done' });
    expect(done).toBeEnabled();
    await userEvent.click(give);
    expect(done).toBeDisabled();
    await act(async () => end());
    expect(screen.getByText('Access given')).toBeInTheDocument();
    expect(done).toBeEnabled();
  });

  it('asks who can read it once, and still knows after another place was looked at', async () => {
    const a = open({ 'brain:readers': () => ({ everyone: 'acme' }) });
    const line = 'Everyone in acme can read it.';
    await screen.findByText(line);
    await userEvent.click(
      screen.getByRole('radio', { name: 'Somewhere else' }),
    );
    expect(screen.queryByText(line)).toBeNull();
    await userEvent.click(
      screen.getByRole('radio', { name: /^With the project/ }),
    );
    expect(screen.getByText(line)).toBeInTheDocument();
    expect(a.calls.filter((c) => c.channel === 'brain:readers')).toHaveLength(
      1,
    );
  });

  it('after Use a repo someone made, the choices keep the focus when picked', async () => {
    open({ 'brain:share': () => refused });
    await goOn();
    await userEvent.click(screen.getByRole('button', { name: 'Share' }));
    await userEvent.click(await screen.findByRole('button', useAnother));
    expect(screen.getByLabelText('Repo address')).toHaveFocus();
    await userEvent.click(
      screen.getByRole('radio', { name: /^With the project/ }),
    );
    const other = screen.getByRole('radio', { name: 'Somewhere else' });
    // With the keyboard, where it matters most.
    act(() => other.focus());
    await userEvent.keyboard(' ');
    expect(screen.getByLabelText('Repo address')).toBeInTheDocument();
    expect(other).toHaveFocus();
  });
});
