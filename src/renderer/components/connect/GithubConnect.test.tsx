import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Channels } from '../../../shared/ipc';
import type { Connection, GithubBoard } from '../../../shared/types';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { GithubConnect } from './GithubConnect';

const BOARD: GithubBoard = {
  number: 3,
  id: 'PVT_3',
  title: 'Shellie Test',
  statusFieldId: 'F_status',
  iterationFieldId: 'F_sprint',
};
const BARE: GithubBoard = {
  number: 4,
  id: 'PVT_4',
  title: 'Ideas',
  statusFieldId: null,
  iterationFieldId: null,
};
const PROBE: Channels['github:connect:probe']['result'] = {
  login: 'anna-x',
  owners: [
    { login: 'anna-x', kind: 'user' },
    { login: 'acme', kind: 'organization' },
  ],
  missingScopes: [],
};
const START = {
  moveToInProgress: true,
  assignToMe: true,
  stateOverrides: {},
};
const conn: Connection = {
  id: 'g1',
  name: 'acme',
  organizationUrl: 'https://github.com/acme',
  project: 'Shellie Test',
  user: 'Anna',
  status: 'ok',
  checkedAt: null,
  userUniqueName: 'anna-x',
  provider: 'github',
  workItemOnStart: {
    moveToInProgress: false,
    assignToMe: true,
    stateOverrides: {},
  },
  github: { owner: 'acme', ownerKind: 'organization', board: BOARD },
};

const callsOf = (
  calls: { channel: string; args: unknown[] }[],
  channel: string,
) => calls.filter((c) => c.channel === channel).map((c) => c.args);

function fake(over: Parameters<typeof installFakeApi>[0] = {}) {
  return installFakeApi({
    'github:connect:start': () => ({
      userCode: 'WDJB-MJHT',
      verificationUri: 'https://github.com/login/device',
    }),
    'github:connect:cancel': () => undefined,
    'github:connect:openPage': () => undefined,
    'github:connect:probe': () => PROBE,
    'github:connect:boards': (_auth, owner) => ({
      boards: owner === 'acme' ? [BOARD, BARE] : [],
      note: null,
    }),
    'github:connect:save': () => conn,
    ...over,
  });
}

async function signInWithGithub(emit: ReturnType<typeof fake>['emit']) {
  await userEvent.click(
    screen.getByRole('button', { name: 'Sign in with GitHub' }),
  );
  await screen.findByText('WDJB-MJHT');
  act(() =>
    emit('github:connect:state', {
      state: 'signed-in',
      login: 'anna-x',
      message: null,
    }),
  );
  await screen.findByText('Signed in as anna-x');
}

describe('GithubConnect', () => {
  it('shows the code, copies it and opens GitHub, and Cancel cancels', async () => {
    const { calls } = fake();
    const writeText = vi.fn(async () => undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    render(<GithubConnect mode={{ kind: 'new' }} onSaved={() => undefined} />);
    await userEvent.click(
      screen.getByRole('button', { name: 'Sign in with GitHub' }),
    );
    expect(await screen.findByText('WDJB-MJHT')).toBeTruthy();
    expect(screen.getByText('Waiting for GitHub…')).toBeTruthy();
    await userEvent.click(
      screen.getByRole('button', { name: 'Copy code and open GitHub' }),
    );
    expect(writeText).toHaveBeenCalledWith('WDJB-MJHT');
    await waitFor(() =>
      expect(callsOf(calls, 'github:connect:openPage')).toHaveLength(1),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(callsOf(calls, 'github:connect:cancel')).toHaveLength(1);
    expect(
      screen.getByRole('button', { name: 'Sign in with GitHub' }),
    ).toBeTruthy();
  });

  it('shows one Cancel while waiting for the code', async () => {
    fake();
    const onCancel = vi.fn();
    render(
      <GithubConnect
        mode={{ kind: 'new' }}
        onSaved={() => undefined}
        onCancel={onCancel}
      />,
    );
    expect(screen.getAllByRole('button', { name: 'Cancel' })).toHaveLength(1);
    await userEvent.click(
      screen.getByRole('button', { name: 'Sign in with GitHub' }),
    );
    await screen.findByText('WDJB-MJHT');
    expect(screen.getAllByRole('button', { name: 'Cancel' })).toHaveLength(1);
  });

  it('offers to move the issue only with a board, and saves it off without one', async () => {
    const { emit, calls } = fake();
    render(<GithubConnect mode={{ kind: 'new' }} onSaved={() => undefined} />);
    await signInWithGithub(emit);
    await userEvent.selectOptions(screen.getByLabelText('Owner'), 'acme');
    await screen.findByRole('option', { name: 'Shellie Test' });
    const move = 'Move the issue to In Progress on the board';
    expect(screen.queryByLabelText(move)).toBeNull();
    await userEvent.selectOptions(
      screen.getByLabelText('Board'),
      'Shellie Test',
    );
    expect(screen.getByLabelText(move)).toBeChecked();
    await userEvent.selectOptions(screen.getByLabelText('Board'), 'No board');
    expect(screen.queryByLabelText(move)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() =>
      expect(callsOf(calls, 'github:connect:save')[0]?.[0]).toMatchObject({
        board: null,
        workItemOnStart: { moveToInProgress: false, assignToMe: true },
      }),
    );
  });

  it('lists the owners after signing in, the user first', async () => {
    const { emit, calls } = fake();
    render(<GithubConnect mode={{ kind: 'new' }} onSaved={() => undefined} />);
    await signInWithGithub(emit);
    expect(callsOf(calls, 'github:connect:probe')).toEqual([
      [{ signIn: true }],
    ]);
    const owner = screen.getByLabelText('Owner') as HTMLSelectElement;
    expect([...owner.options].map((o) => o.textContent)).toEqual([
      'anna-x (you)',
      'acme',
    ]);
    expect(
      await screen.findByText(
        'anna-x has no Projects boards. You can connect without one.',
      ),
    ).toBeTruthy();
  });

  it('sends the whole save input for the chosen owner and board', async () => {
    const onSaved = vi.fn();
    const { emit, calls } = fake();
    render(<GithubConnect mode={{ kind: 'new' }} onSaved={onSaved} />);
    await signInWithGithub(emit);
    await userEvent.selectOptions(screen.getByLabelText('Owner'), 'acme');
    await screen.findByRole('option', { name: 'Shellie Test' });
    await userEvent.selectOptions(screen.getByLabelText('Board'), 'Ideas');
    expect(
      screen.getByText(
        'This board has no Status field, so Shellie will not move issues on start.',
      ),
    ).toBeTruthy();
    await userEvent.selectOptions(
      screen.getByLabelText('Board'),
      'Shellie Test',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(conn));
    expect(callsOf(calls, 'github:connect:save')).toEqual([
      [
        {
          auth: { signIn: true },
          owner: 'acme',
          ownerKind: 'organization',
          board: BOARD,
          workItemOnStart: START,
        },
      ],
    ]);
  });

  it('uses a pasted token, named in the save', async () => {
    const { calls } = fake();
    render(<GithubConnect mode={{ kind: 'new' }} onSaved={() => undefined} />);
    await userEvent.click(
      screen.getByRole('button', { name: 'or paste a token' }),
    );
    expect(
      screen.getByRole('link', { name: /Make one on GitHub/ }),
    ).toHaveAttribute(
      'href',
      'https://github.com/settings/tokens/new?scopes=repo,project,workflow,read:org&description=Shellie',
    );
    await userEvent.type(
      screen.getByLabelText('Personal access token'),
      'ghp_secret',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Use token' }));
    await screen.findByText('Signed in as anna-x');
    await screen.findByText(/has no Projects boards/);
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() =>
      expect(callsOf(calls, 'github:connect:save')).toHaveLength(1),
    );
    expect(callsOf(calls, 'github:connect:save')[0][0]).toMatchObject({
      auth: { pat: 'ghp_secret' },
      owner: 'anna-x',
      ownerKind: 'user',
      board: null,
    });
    expect(document.body.textContent).not.toContain('ghp_secret');
  });

  it('a pasted token missing scopes says to make one with them', async () => {
    fake({
      'github:connect:probe': () => ({ ...PROBE, missingScopes: ['read:org'] }),
    });
    render(<GithubConnect mode={{ kind: 'new' }} onSaved={() => undefined} />);
    await userEvent.click(
      screen.getByRole('button', { name: 'or paste a token' }),
    );
    expect(document.body.textContent).toContain('read:org');
    await userEvent.type(
      screen.getByLabelText('Personal access token'),
      'ghp_x',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Use token' }));
    expect(
      await screen.findByText(
        'The token is missing these scopes: read:org. Make one with them.',
      ),
    ).toBeTruthy();
  });

  it('goes back to the sign-in with the reason when GitHub refuses the token', async () => {
    fake({
      'github:connect:probe': () => {
        throw new Error('GitHub rejected the token. Sign in again.');
      },
    });
    render(<GithubConnect mode={{ kind: 'new' }} onSaved={() => undefined} />);
    await userEvent.click(
      screen.getByRole('button', { name: 'or paste a token' }),
    );
    await userEvent.type(
      screen.getByLabelText('Personal access token'),
      'ghp_old',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Use token' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'GitHub rejected the token.',
    );
    expect(
      screen.getByRole('button', { name: 'Sign in with GitHub' }),
    ).toBeTruthy();
  });

  it('shows missing scopes and a note with its link', async () => {
    const { emit } = fake({
      'github:connect:probe': () => ({ ...PROBE, missingScopes: ['project'] }),
      'github:connect:boards': () => ({
        boards: [],
        note: 'Authorise this token for anna-x, then try again: https://github.com/orgs/anna-x/sso',
      }),
    });
    render(<GithubConnect mode={{ kind: 'new' }} onSaved={() => undefined} />);
    await signInWithGithub(emit);
    expect(
      screen.getByText(
        'The sign-in is missing these scopes: project. Sign in again, or paste a token that has them.',
      ),
    ).toBeTruthy();
    const note = await screen.findByRole('note');
    expect(note).toHaveTextContent(
      'Authorise this token for anna-x, then try again.',
    );
    expect(
      screen.getByRole('link', { name: /Open on GitHub/ }),
    ).toHaveAttribute('href', 'https://github.com/orgs/anna-x/sso');
  });

  it('Update token signs in and saves the project with its own owner and board', async () => {
    const { calls } = fake();
    render(
      <GithubConnect
        mode={{ kind: 'token', connection: conn }}
        onSaved={() => undefined}
      />,
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'or paste a token' }),
    );
    await userEvent.type(
      screen.getByLabelText('Personal access token'),
      'ghp_new',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Use token' }));
    await userEvent.click(
      await screen.findByRole('button', { name: 'Save token' }),
    );
    await waitFor(() =>
      expect(callsOf(calls, 'github:connect:save')).toEqual([
        [
          {
            auth: { pat: 'ghp_new' },
            tokenFor: 'g1',
            owner: 'acme',
            ownerKind: 'organization',
            board: BOARD,
            workItemOnStart: conn.workItemOnStart,
          },
        ],
      ]),
    );
    expect(screen.queryByLabelText('Board')).toBeNull();
  });

  it('Change board keeps the stored token and the owner', async () => {
    const { calls } = fake();
    render(
      <GithubConnect
        mode={{ kind: 'board', connection: conn }}
        onSaved={() => undefined}
      />,
    );
    await screen.findByRole('option', { name: 'Ideas' });
    expect(callsOf(calls, 'github:connect:boards')).toEqual([
      [{ connectionId: 'g1' }, 'acme'],
    ]);
    expect(callsOf(calls, 'github:connect:probe')).toEqual([]);
    await userEvent.selectOptions(screen.getByLabelText('Board'), 'No board');
    await userEvent.click(screen.getByRole('button', { name: 'Save board' }));
    await waitFor(() =>
      expect(callsOf(calls, 'github:connect:save')[0]?.[0]).toMatchObject({
        auth: { connectionId: 'g1' },
        owner: 'acme',
        board: null,
      }),
    );
  });

  it('says when GitHub cannot be reached', async () => {
    fake({
      'github:connect:boards': () => {
        throw new Error(
          'Could not reach GitHub. Check your connection and try again.',
        );
      },
    });
    render(
      <GithubConnect
        mode={{ kind: 'board', connection: conn }}
        onSaved={() => undefined}
      />,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not reach GitHub.',
    );
    expect(screen.getByRole('button', { name: 'Save board' })).toBeDisabled();
  });

  it('reads the boards again on Try again after a failure', async () => {
    let fail = true;
    const { calls } = fake({
      'github:connect:boards': () => {
        if (fail)
          throw new Error(
            'Could not reach GitHub. Check your connection and try again.',
          );
        return { boards: [BOARD], note: null };
      },
    });
    render(
      <GithubConnect
        mode={{ kind: 'board', connection: conn }}
        onSaved={() => undefined}
      />,
    );
    await screen.findByRole('alert');
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(
      await screen.findByRole('option', { name: 'Shellie Test' }),
    ).toBeTruthy();
    expect(callsOf(calls, 'github:connect:boards')).toHaveLength(2);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });
});
