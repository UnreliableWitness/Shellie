import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FixedSignIns } from '../../../shared/ipc';
import type { Connection } from '../../../shared/types';
import { useStore } from '../../store';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { FixSignIn } from './FixSignIn';

const github = {
  id: 'c1',
  provider: 'github',
  organizationUrl: 'https://github.com/anna',
  project: 'shop',
  userUniqueName: 'anna',
  status: 'unauthorized',
  github: { owner: 'anna', ownerKind: 'user', board: null },
} as Connection;
const azure = {
  id: 'c2',
  provider: 'azure-devops',
  organizationUrl: 'https://dev.azure.com/contoso',
  project: 'Webshop',
  status: 'unauthorized',
} as Connection;

beforeEach(() => useStore.setState({ connections: [], notices: [] }));

function open(
  connection: Connection,
  fix: (o?: { otherAccount?: boolean }) => FixedSignIns,
) {
  const fake = installFakeApi({
    'connections:fixSignIn': (_id, _auth, o) => fix(o),
    'connections:list': () => [connection],
    'github:connect:cancel': () => undefined,
  });
  const onFixed = vi.fn();
  render(
    <FixSignIn
      connection={connection}
      onFixed={onFixed}
      onClose={() => undefined}
    />,
  );
  return { ...fake, onFixed };
}
const signedIn = (emit: ReturnType<typeof installFakeApi>['emit']) =>
  act(async () =>
    emit('github:connect:state', {
      state: 'signed-in',
      login: 'anna',
      message: null,
    }),
  );

describe('Fix sign-in', () => {
  it('repairs every project of the account and says how many', async () => {
    const { emit, onFixed, calls } = open(github, () => ({
      fixed: ['shop', 'site', 'blog'],
      skipped: [{ name: 'old', why: 'Not found.' }],
    }));
    await signedIn(emit);
    await waitFor(() =>
      expect(onFixed).toHaveBeenCalledWith(
        '3 projects fixed. old was skipped: Not found.',
      ),
    );
    expect(
      calls.find((c) => c.channel === 'connections:fixSignIn')?.args,
    ).toEqual(['c1', { signIn: true }, undefined]);
  });

  it('asks before another account takes over', async () => {
    const { emit, onFixed } = open(github, (o) =>
      o?.otherAccount
        ? { fixed: ['shop'], skipped: [] }
        : { otherAccount: { was: 'anna', now: 'bob' } },
    );
    await signedIn(emit);
    expect(
      await screen.findByText(
        /You signed in as bob. shop was signed in as anna/,
      ),
    ).toBeVisible();
    expect(onFixed).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Use bob' }));
    await waitFor(() =>
      expect(onFixed).toHaveBeenCalledWith('1 project fixed.'),
    );
  });

  it('stops a sign-in that still waits when it is left', async () => {
    const { calls } = installFakeApi({
      'github:connect:start': () =>
        ({ userCode: 'AB-12', verificationUri: 'x' }) as never,
      'github:connect:cancel': () => undefined,
    });
    const { unmount } = render(
      <FixSignIn
        connection={github}
        onFixed={() => undefined}
        onClose={() => undefined}
      />,
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Sign in with GitHub' }),
    );
    await screen.findByText('AB-12');
    unmount();
    expect(calls.some((c) => c.channel === 'github:connect:cancel')).toBe(true);
  });

  it('stays open and says why when nothing was fixed', async () => {
    const { emit, onFixed } = open(github, () => ({
      fixed: [],
      skipped: [{ name: 'shop', why: 'This account cannot open it.' }],
    }));
    await signedIn(emit);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This account cannot open it.',
    );
    expect(onFixed).not.toHaveBeenCalled();
  });

  it('takes a checked token for Azure DevOps', async () => {
    const { onFixed, calls } = open(azure, () => ({
      fixed: ['Webshop'],
      skipped: [],
    }));
    await userEvent.type(screen.getByLabelText('Personal access token'), 'abc');
    await userEvent.click(screen.getByRole('button', { name: 'Check' }));
    await waitFor(() => expect(onFixed).toHaveBeenCalled());
    expect(calls.find((c) => c.channel === 'token:check')?.args[0]).toEqual({
      host: 'azure-devops',
      organizationUrl: 'https://dev.azure.com/contoso',
      pat: 'abc',
      project: 'Webshop',
    });
    expect(
      calls.find((c) => c.channel === 'connections:fixSignIn')?.args,
    ).toEqual(['c2', { pat: 'abc' }, undefined]);
  });
});
