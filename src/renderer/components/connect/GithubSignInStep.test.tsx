import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { GithubConnectState } from '../../../shared/ipc';
import { useStore } from '../../store';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { GithubSignInStep } from './GithubSignInStep';

function open() {
  useStore.setState({ connections: [], notices: [] });
  Object.assign(navigator, {
    clipboard: { writeText: vi.fn(async () => undefined) },
  });
  let n = 0;
  const fake = installFakeApi({
    'github:connect:start': () => ({
      userCode: n++ === 0 ? 'AB12-CD34' : 'EF56-GH78',
      verificationUri: 'https://github.com/login/device',
    }),
    'github:connect:openPage': () => undefined,
    'github:connect:cancel': () => undefined,
  });
  const onSignedIn = vi.fn();
  const onCode = vi.fn();
  render(
    <GithubSignInStep
      error={null}
      onSignedIn={onSignedIn}
      onCode={onCode}
      about={<p>Signing in downloads nothing.</p>}
    />,
  );
  const say = (state: GithubConnectState['state'], message?: string) =>
    act(() =>
      fake.emit('github:connect:state', {
        state,
        login: null,
        message: message ?? null,
      }),
    );
  return { ...fake, onSignedIn, onCode, say };
}
const press = (name: string) =>
  userEvent.click(screen.getByRole('button', { name }));
const opened = (calls: { channel: string }[]) =>
  calls.filter((c) => c.channel === 'github:connect:openPage').length;

it('waits for GitHub only after the press, and says where to go when no browser opened', async () => {
  const { calls, onCode } = open();
  expect(screen.getByText('Signing in downloads nothing.')).toBeVisible();
  await press('Sign in with GitHub');
  expect(await screen.findByLabelText('Code')).toHaveTextContent('AB12-CD34');
  expect(onCode).toHaveBeenLastCalledWith(true);
  expect(screen.queryByText('Signing in downloads nothing.')).toBeNull();
  expect(screen.queryByText(/Waiting for GitHub/)).toBeNull();

  await press('Copy code and open GitHub');
  expect(await screen.findByRole('status')).toHaveTextContent(
    'Copied. Waiting for GitHub…',
  );
  expect(screen.getByText('github.com/login/device')).toBeVisible();
  expect(opened(calls)).toBe(1);
  await press('Open GitHub again');
  expect(opened(calls)).toBe(2);

  await press('Cancel');
  expect(onCode).toHaveBeenLastCalledWith(false);
  expect(
    screen.getByRole('button', { name: 'Sign in with GitHub' }),
  ).toBeVisible();
});

it('replaces a code that ran out on the same page', async () => {
  const { say, onSignedIn } = open();
  await press('Sign in with GitHub');
  await screen.findByLabelText('Code');
  say('expired', 'The code ran out. Start the sign-in again.');
  expect(screen.getByRole('alert')).toHaveTextContent('This code ran out.');
  expect(
    screen.queryByRole('button', { name: 'Copy code and open GitHub' }),
  ).toBeNull();
  await press('Get a new code');
  expect(await screen.findByLabelText('Code')).toHaveTextContent('EF56-GH78');
  expect(screen.queryByRole('alert')).toBeNull();
  say('signed-in');
  expect(onSignedIn).toHaveBeenCalledWith({ signIn: true });
});

it('a refused sign-in goes back to the start and says why', async () => {
  const { say } = open();
  await press('Sign in with GitHub');
  await screen.findByLabelText('Code');
  say('denied', 'The sign-in was declined on GitHub.');
  expect(screen.getByRole('alert')).toHaveTextContent('declined');
  await press('Can’t sign in this way? Use a token, with steps');
  expect(screen.getByLabelText('Personal access token')).toBeVisible();
});
