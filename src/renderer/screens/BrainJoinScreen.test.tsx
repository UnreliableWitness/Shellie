import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type { JoinPreview } from '../../shared/brainShare';
import type { Connection, Repo } from '../../shared/types';
import { defaultSettings } from '../../shared/usage';
import { useStore } from '../store';
import { brainView } from '../test-helpers/brainFixture';
import { installFakeApi, type FakeHandlers } from '../test-helpers/fakeApi';
import { BrainJoinScreen } from './BrainJoinScreen';

const preview = (over: Partial<JoinPreview> = {}): JoinPreview => ({
  name: 'Acme',
  organizationUrl: 'https://dev.azure.com/acme',
  project: 'Shellie',
  connectionId: 'c1',
  needsToken: false,
  alreadyHave: false,
  ...over,
});
const setup = (p: JoinPreview, over: FakeHandlers = {}) =>
  installFakeApi({
    'brain:previewJoin': () => p,
    'brain:join': () => brainView({ id: 'joined' }),
    ...over,
  });
beforeEach(() => useStore.setState({ screen: { kind: 'home' } }));

describe('BrainJoinScreen', () => {
  it('joins and opens the brain', async () => {
    const a = setup(preview());
    render(<BrainJoinScreen link="shellie://join?x" />);
    expect(
      await screen.findByText('Acme, the brain for Shellie'),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Token')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Join' }));
    await waitFor(() =>
      expect(useStore.getState().screen).toEqual({
        kind: 'brain',
        brainId: 'joined',
      }),
    );
    expect(a.calls).toContainEqual({
      channel: 'brain:join',
      args: ['shellie://join?x', undefined, 'link'],
    });
  });
  it('asks to add the project first when there is no connection', async () => {
    setup(preview({ connectionId: null }));
    render(<BrainJoinScreen link="l" />);
    expect(
      await screen.findByText('Add the Shellie project in Shellie first.'),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Join' }),
    ).not.toBeInTheDocument();
  });
  // What main answers before a token is typed (previewJoin's needsToken shape): nothing of the brain is known yet.
  const needsToken = preview({
    name: '',
    project: '',
    connectionId: null,
    needsToken: true,
  });
  it('asks for a token first, previews again with it and joins with it, saying the card opened it', async () => {
    const a = installFakeApi({
      'brain:previewJoin': (_link, pat) => (pat ? preview() : needsToken),
      'brain:join': () => brainView({ id: 'joined' }),
    });
    render(<BrainJoinScreen link="l" via="card" />);
    expect(
      await screen.findByText(/A token for https:\/\/dev.azure.com\/acme/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Add the/)).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Join' }),
    ).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Token'), 'secret-pat');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(
      await screen.findByText('Acme, the brain for Shellie'),
    ).toBeInTheDocument();
    expect(a.calls).toContainEqual({
      channel: 'brain:previewJoin',
      args: ['l', 'secret-pat'],
    });
    await userEvent.click(screen.getByRole('button', { name: 'Join' }));
    await waitFor(() =>
      expect(a.calls).toContainEqual({
        channel: 'brain:join',
        args: ['l', 'secret-pat', 'card'],
      }),
    );
  });
  it('asks to add the project after the token when the person has no connection for it', async () => {
    installFakeApi({
      'brain:previewJoin': (_link, pat) =>
        pat ? preview({ connectionId: null }) : needsToken,
    });
    render(<BrainJoinScreen link="l" />);
    await userEvent.type(await screen.findByLabelText('Token'), 'pat');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(
      await screen.findByText('Add the Shellie project in Shellie first.'),
    ).toBeInTheDocument();
  });
  it('shows a refusal of the typed token', async () => {
    installFakeApi({
      'brain:previewJoin': (_link, pat) => {
        if (pat) throw new Error("You don't have access to this brain");
        return needsToken;
      },
    });
    render(<BrainJoinScreen link="l" />);
    await userEvent.type(await screen.findByLabelText('Token'), 'pat');
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "You don't have access to this brain",
    );
    expect(screen.getByLabelText('Token')).toBeInTheDocument();
  });
  it('says when the person already has the brain', async () => {
    setup(preview({ alreadyHave: true }));
    render(<BrainJoinScreen link="l" />);
    expect(
      await screen.findByText('You already have a brain for this project.'),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Join' }),
    ).not.toBeInTheDocument();
  });
  it('shows an access error from the join', async () => {
    setup(preview(), {
      'brain:join': () => {
        throw new Error('Access denied: you are not a member of acme');
      },
    });
    render(<BrainJoinScreen link="l" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Join' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Access denied: you are not a member of acme',
    );
    expect(useStore.getState().screen).toEqual({ kind: 'home' });
  });
});

describe('BrainJoinScreen, a GitHub repo nothing on the machine opens', () => {
  const stuck = (github: NonNullable<JoinPreview['github']>): JoinPreview =>
    preview({
      name: '',
      project: '',
      connectionId: null,
      organizationUrl: 'https://github.com/acme',
      needsToken: true,
      own: true,
      tried: ['git as it is signed in on this machine'],
      github,
    });
  const CODE = {
    userCode: 'AB12-CD34',
    verificationUri: 'https://github.com/login/device',
  };
  const nobody = stuck({ repo: 'acme/brain', user: null });

  it('shows the button, and the token field only behind Other ways', async () => {
    installFakeApi({ 'brain:previewJoin': () => nobody });
    render(<BrainJoinScreen link="l" />);
    expect(
      await screen.findByText(
        'You need to sign in to GitHub to open acme/brain.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Sign in with GitHub' }),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Token')).not.toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'Other ways: enter a token' }),
    );
    expect(screen.getByLabelText('Token')).toBeInTheDocument();
    expect(
      screen.getByText(/a classic token with the repo scope/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Tried: git as it is signed in/),
    ).toBeInTheDocument();
  });

  it('shows the code and what GitHub may ask after the click', async () => {
    const a = installFakeApi({
      'brain:previewJoin': () => nobody,
      'brain:githubSignIn:start': () => CODE,
      'brain:githubSignIn:openPage': () => undefined,
      'brain:githubSignIn:cancel': () => undefined,
    });
    render(<BrainJoinScreen link="l" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Sign in with GitHub' }),
    );
    expect(await screen.findByLabelText('Code')).toHaveValue('AB12-CD34');
    expect(
      screen.getByText(/may email you a code to check it is you/),
    ).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Waiting for GitHub');
    await userEvent.click(
      screen.getByRole('button', { name: 'Open the page again' }),
    );
    expect(a.calls).toContainEqual({
      channel: 'brain:githubSignIn:openPage',
      args: [],
    });
  });

  it('asks the preview again when the sign-in is done, and names the account at Join', async () => {
    let signedIn = false;
    const a = installFakeApi({
      'brain:previewJoin': () =>
        signedIn
          ? preview({
              own: true,
              github: { repo: 'acme/brain', user: 'anna-x' },
            })
          : nobody,
      'brain:githubSignIn:start': () => CODE,
      'brain:join': () => brainView({ id: 'joined' }),
    });
    render(<BrainJoinScreen link="l" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Sign in with GitHub' }),
    );
    await screen.findByLabelText('Code');
    signedIn = true;
    act(() => a.emit('brain:githubSignIn', { state: 'done', user: 'anna-x' }));
    expect(
      await screen.findByText('Acme, the brain for Shellie'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Signed in to GitHub as anna-x.'),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Join' }));
    await waitFor(() =>
      expect(a.calls).toContainEqual({
        channel: 'brain:join',
        args: ['l', undefined, 'link'],
      }),
    );
  });

  it('says it is looking at the repo after the sign-in, with no button to start again', async () => {
    let answer!: (p: JoinPreview) => void;
    let asked = 0;
    const a = installFakeApi({
      'brain:previewJoin': () => {
        asked += 1;
        return asked === 1
          ? nobody
          : new Promise<JoinPreview>((r) => (answer = r));
      },
      'brain:githubSignIn:start': () => CODE,
    });
    render(<BrainJoinScreen link="l" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Sign in with GitHub' }),
    );
    await screen.findByLabelText('Code');
    act(() => a.emit('brain:githubSignIn', { state: 'done', user: 'anna-x' }));
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Looking at the repo',
    );
    expect(
      screen.queryByRole('button', { name: 'Sign in with GitHub' }),
    ).not.toBeInTheDocument();
    await act(async () => answer(preview({ own: true })));
    expect(
      await screen.findByText('Acme, the brain for Shellie'),
    ).toBeInTheDocument();
  });

  it('cancels a sign-in whose code was still being asked when the person leaves', async () => {
    const a = installFakeApi({
      'brain:previewJoin': () => nobody,
      'brain:githubSignIn:start': () =>
        new Promise<typeof CODE>(() => undefined),
      'brain:githubSignIn:cancel': () => undefined,
    });
    const view = render(<BrainJoinScreen link="l" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Sign in with GitHub' }),
    );
    view.unmount();
    expect(a.calls).toContainEqual({
      channel: 'brain:githubSignIn:cancel',
      args: [],
    });
  });

  it('names the account that has no access, and lets them check again or use another', async () => {
    const a = installFakeApi({
      'brain:previewJoin': () =>
        stuck({
          repo: 'acme/brain',
          user: 'anna-x',
          problem: { kind: 'noAccess' },
        }),
      'brain:githubSignIn:signOut': () => undefined,
    });
    render(<BrainJoinScreen link="l" />);
    expect(
      await screen.findByText(
        /You are signed in to GitHub as anna-x, and that account cannot see acme\/brain/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Copy my account name' }),
    ).toBeInTheDocument();
    const before = a.calls.filter(
      (c) => c.channel === 'brain:previewJoin',
    ).length;
    await userEvent.click(screen.getByRole('button', { name: 'Check again' }));
    await waitFor(() =>
      expect(
        a.calls.filter((c) => c.channel === 'brain:previewJoin').length,
      ).toBe(before + 1),
    );
    await userEvent.click(
      await screen.findByRole('button', { name: 'Use another account' }),
    );
    await waitFor(() =>
      expect(a.calls).toContainEqual({
        channel: 'brain:githubSignIn:signOut',
        args: [],
      }),
    );
  });

  it('accepts a waiting invitation and continues', async () => {
    let accepted = false;
    const a = installFakeApi({
      'brain:previewJoin': () =>
        accepted
          ? preview({
              own: true,
              github: { repo: 'acme/brain', user: 'anna-x' },
            })
          : stuck({
              repo: 'acme/brain',
              user: 'anna-x',
              problem: { kind: 'invited', invitationId: 42, inviter: 'dries' },
            }),
      'brain:githubSignIn:acceptInvitation': () => {
        accepted = true;
      },
    });
    render(<BrainJoinScreen link="l" />);
    expect(
      await screen.findByText('dries invited anna-x to acme/brain.'),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'Accept and continue' }),
    );
    expect(
      await screen.findByText('Acme, the brain for Shellie'),
    ).toBeInTheDocument();
    expect(a.calls).toContainEqual({
      channel: 'brain:githubSignIn:acceptInvitation',
      args: [42],
    });
  });

  it('says read-only', async () => {
    installFakeApi({
      'brain:previewJoin': () =>
        stuck({
          repo: 'acme/brain',
          user: 'anna-x',
          problem: { kind: 'readOnly' },
        }),
    });
    render(<BrainJoinScreen link="l" />);
    expect(
      await screen.findByText(/anna-x can read acme\/brain but not add to it/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Join' }),
    ).not.toBeInTheDocument();
  });

  it("offers Shellie's sign-in when the project's account may only read", async () => {
    const a = installFakeApi({
      'brain:previewJoin': () =>
        stuck({
          repo: 'acme/brain',
          user: 'anna-x',
          problem: { kind: 'readOnly' },
          canSignIn: true,
        }),
      'brain:githubSignIn:start': () => CODE,
    });
    render(<BrainJoinScreen link="l" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Sign in with GitHub' }),
    );
    expect(await screen.findByLabelText('Code')).toHaveValue('AB12-CD34');
    // Back on the same page, it says why the sign-in did not finish.
    act(() => a.emit('brain:githubSignIn', { state: 'expired' }));
    expect(await screen.findByText(/The code expired/)).toBeInTheDocument();
    // There is no account of Shellie's own to leave.
    expect(
      screen.queryByRole('button', { name: 'Use another account' }),
    ).toBeNull();
  });

  it('offers the button again when the code expired', async () => {
    const a = installFakeApi({
      'brain:previewJoin': () => nobody,
      'brain:githubSignIn:start': () => CODE,
    });
    render(<BrainJoinScreen link="l" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Sign in with GitHub' }),
    );
    await screen.findByLabelText('Code');
    act(() => a.emit('brain:githubSignIn', { state: 'expired' }));
    expect(await screen.findByText(/The code expired/)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Sign in with GitHub' }),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Code')).not.toBeInTheDocument();
  });

  it('shows why a sign-in could not start', async () => {
    installFakeApi({
      'brain:previewJoin': () => nobody,
      'brain:githubSignIn:start': () => {
        throw new Error("Can't reach GitHub: offline");
      },
    });
    render(<BrainJoinScreen link="l" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Sign in with GitHub' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Can't reach GitHub: offline",
    );
  });

  it('cancels a waiting sign-in when the person leaves', async () => {
    const a = installFakeApi({
      'brain:previewJoin': () => nobody,
      'brain:githubSignIn:start': () => CODE,
      'brain:githubSignIn:cancel': () => undefined,
    });
    const view = render(<BrainJoinScreen link="l" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Sign in with GitHub' }),
    );
    await screen.findByLabelText('Code');
    view.unmount();
    expect(a.calls).toContainEqual({
      channel: 'brain:githubSignIn:cancel',
      args: [],
    });
  });

  it("is today's screen for a repo without Shellie's GitHub sign-in", async () => {
    installFakeApi({
      'brain:previewJoin': () =>
        preview({
          name: '',
          project: '',
          connectionId: null,
          organizationUrl: 'https://gitlab.com/acme',
          needsToken: true,
          own: true,
          tried: [],
        }),
    });
    render(<BrainJoinScreen link="l" />);
    expect(await screen.findByLabelText('Token')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Sign in with GitHub' }),
    ).not.toBeInTheDocument();
  });
});

/** Joining from first-run setup: Back replaces "Not now", and the join goes on with the setup. */
describe('BrainJoinScreen from Get started', () => {
  const conn = { id: 'c1', project: 'Shellie' } as Connection;
  const repo = { id: 'r1', name: 'webshop' } as Repo;
  const setupState = (repos: Repo[]) => {
    const d = defaultSettings();
    useStore.setState({
      screen: { kind: 'brain-join', link: 'l', from: 'get-started' },
      previous: { kind: 'get-started' },
      settings: {
        ...d,
        onboarding: {
          ...d.onboarding,
          agentsCheckedAt: '2026-10-22T09:00:00Z',
        },
      },
      connections: [conn],
      repos,
    });
  };
  it('has Back, not Not now, and Back returns to Get started', async () => {
    setupState([repo]);
    setup(preview());
    render(<BrainJoinScreen link="l" from="get-started" />);
    expect(
      screen.queryByRole('button', { name: 'Not now' }),
    ).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(useStore.getState().screen).toEqual({ kind: 'get-started' });
  });
  it('has Back while the preview is loading', async () => {
    setupState([repo]);
    installFakeApi({ 'brain:previewJoin': () => new Promise(() => undefined) });
    render(<BrainJoinScreen link="l" from="get-started" />);
    await userEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(useStore.getState().screen).toEqual({ kind: 'get-started' });
  });
  it('has Back when the preview fails', async () => {
    setupState([repo]);
    installFakeApi({
      'brain:previewJoin': () => {
        throw new Error('No such repo');
      },
    });
    render(<BrainJoinScreen link="l" from="get-started" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('No such repo');
    await userEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(useStore.getState().screen).toEqual({ kind: 'get-started' });
  });
  it('goes on to the next unfinished step after the join', async () => {
    setupState([]);
    setup(preview());
    render(<BrainJoinScreen link="l" from="get-started" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Join' }));
    await waitFor(() =>
      expect(useStore.getState().screen).toEqual({
        kind: 'add-repo',
        from: 'get-started',
        connectionId: 'c1',
      }),
    );
  });
  it('opens the brain after the join when setup has nothing left', async () => {
    setupState([repo]);
    useStore.setState({ tasks: [{ id: 't1' } as never] });
    setup(preview());
    render(<BrainJoinScreen link="l" from="get-started" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Join' }));
    await waitFor(() =>
      expect(useStore.getState().screen).toEqual({
        kind: 'brain',
        brainId: 'joined',
      }),
    );
  });
  it('Add project opens Connect inside setup', async () => {
    setupState([repo]);
    setup(preview({ connectionId: null }));
    render(<BrainJoinScreen link="l" from="get-started" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Add project' }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'connect',
      from: 'get-started',
      returnTo: { kind: 'brain-join', link: 'l', from: 'get-started' },
    });
  });
  it('without from, Not now goes Home and Add project opens Connect from Settings', async () => {
    useStore.setState({ screen: { kind: 'brain-join', link: 'l' } });
    setup(preview({ connectionId: null }));
    render(<BrainJoinScreen link="l" />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Add project' }),
    );
    expect(useStore.getState().screen).toEqual({
      kind: 'connect',
      from: 'settings',
      returnTo: { kind: 'brain-join', link: 'l' },
    });
    useStore.setState({ screen: { kind: 'brain-join', link: 'l' } });
    await userEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(useStore.getState().screen).toEqual({ kind: 'home' });
    expect(
      screen.queryByRole('button', { name: 'Back' }),
    ).not.toBeInTheDocument();
  });
});
