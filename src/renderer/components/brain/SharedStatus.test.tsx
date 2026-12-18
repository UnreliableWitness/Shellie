import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { BrainSharing } from '../../../shared/brain';
import { brainJob, brainView } from '../../test-helpers/brainFixture';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { SharedStatus } from './SharedStatus';

const sharing = (over: Partial<BrainSharing>): BrainSharing => ({
  home: 'company',
  remoteUrl: 'https://dev.azure.com/acme/Brains/_git/x',
  repositoryId: 'r',
  homeOrganizationUrl: 'https://dev.azure.com/acme',
  homeProject: 'Brains',
  joinedAt: '2026-11-13T09:00:00.000Z',
  lastPullAt: null,
  lastPushAt: null,
  status: 'ok',
  heldFile: null,
  ...over,
});
const text = (over: Partial<BrainSharing>, brain = {}) => {
  render(
    <SharedStatus brain={brainView({ sharing: sharing(over), ...brain })} />,
  );
};

describe('SharedStatus', () => {
  it('shows nothing for a local brain', () => {
    const { container } = render(<SharedStatus brain={brainView()} />);
    expect(container).toBeEmptyDOMElement();
  });
  it.each([
    [{ status: 'ok' as const }, 'Shared · up to date'],
    [{ status: 'pending' as const, ahead: 3 }, 'Sending 3 changes'],
    [{ status: 'pending' as const, ahead: 1 }, 'Sending 1 change'],
    [
      { status: 'unreachable' as const, ahead: 3 },
      "Can't reach acme · 3 changes waiting",
    ],
    [{ status: 'unauthorized' as const }, "Can't sign in to acme"],
    [
      { status: 'held' as const, heldFile: 'sources/a.md' },
      'Held: possible secret in sources/a.md',
    ],
    [
      { status: 'held' as const, heldReason: 'unchecked' as const },
      "Held: the changes couldn't be checked for secrets",
    ],
    [
      { status: 'held' as const, heldReason: 'scrub' as const },
      'Nothing is sent until you remove the secret again',
    ],
  ])('says it for %j', (over, expected) => {
    text(over);
    expect(screen.getByRole('status')).toHaveTextContent(expected);
  });
  it('says a capture ran again while it is running, or within the hour', () => {
    const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
    for (const job of [
      brainJob({
        kind: 'capture',
        replays: 1,
        status: 'running',
        endedAt: null,
      }),
      brainJob({
        kind: 'capture',
        replays: 1,
        status: 'done',
        endedAt: ago(60_000),
      }),
    ]) {
      const { unmount } = render(
        <SharedStatus
          brain={brainView({ sharing: sharing({}), jobs: [job] })}
        />,
      );
      expect(screen.getByRole('status')).toHaveTextContent(
        'Ran a capture again',
      );
      unmount();
    }
  });
  it('stops saying it an hour after the capture ended, and for jobs that did not replay', () => {
    const old = new Date(Date.now() - 2 * 3_600_000).toISOString();
    text(
      {},
      {
        jobs: [
          brainJob({
            kind: 'capture',
            replays: 1,
            status: 'done',
            endedAt: old,
          }),
          brainJob({
            id: 'j2',
            kind: 'capture',
            replays: 0,
            status: 'running',
            endedAt: null,
          }),
        ],
      },
    );
    expect(screen.getByRole('status')).not.toHaveTextContent(
      'Ran a capture again',
    );
  });
  describe('a brain shared through a Teams folder', () => {
    const folder = (over: Partial<BrainSharing> = {}) => ({
      home: 'folder' as const,
      remoteUrl: '',
      repositoryId: '',
      ...over,
    });
    it.each([
      [{ status: 'ok' as const }, 'Shared through Teams · up to date'],
      [
        { status: 'noOneDrive' as const },
        "OneDrive isn't running · changes will go when it does",
      ],
      [{ status: 'noFolder' as const }, "Can't find the Teams folder"],
      [
        { status: 'newer' as const },
        "A colleague's Shellie is newer: update Shellie.",
      ],
      [{ status: 'pending' as const, ahead: 2 }, 'Sending 2 changes'],
    ])('says it for %j', (over, expected) => {
      text(folder(over));
      const line = screen.getByRole('status');
      expect(line).toHaveTextContent(expected);
      expect(line).not.toHaveTextContent('undefined');
    });
    const synced = (over: object = {}) =>
      folder({
        folder: {
          path: '/od/Shellie brain - X',
          id: 'x',
          installDir: 'anna-1',
          waiting: [],
          dirtySince: null,
          dirtyFile: null,
          missing: 0,
          wholeError: null,
          left: 0,
          ...over,
        },
      });
    const SINCE = '2026-12-18T09:00:00.000Z';
    it.each([
      [{ waiting: [{ from: 'bert', since: SINCE }] }],
      [{ dirtySince: SINCE }],
      [{ missing: 1 }],
    ])('is not up to date with %j', (over) => {
      text(synced(over));
      const line = screen.getByRole('status');
      expect(line).toHaveTextContent(
        /^Shared through Teams · some changes are waiting$/,
      );
      expect(line).toHaveClass('brain-shared-warn');
    });
    it('is up to date with nothing missing', () => {
      text(synced());
      const line = screen.getByRole('status');
      expect(line).toHaveTextContent(/^Shared through Teams · up to date$/);
      expect(line).not.toHaveClass('brain-shared-warn');
    });
    it.each([0, undefined])('never sends %s changes', (ahead) => {
      text({ ...synced(), status: 'pending', ahead });
      const line = screen.getByRole('status');
      expect(line).toHaveTextContent(/^Not in sync yet · trying again$/);
      expect(line).toHaveClass('brain-shared-warn');
    });
    it('a folder that is gone says so first', () => {
      text({ ...synced({ missing: 2 }), status: 'noFolder' });
      expect(screen.getByRole('status')).toHaveTextContent(
        "Can't find the Teams folder",
      );
    });
  });
  it('says a newer Shellie is around', () => {
    text({}, { newerShellie: true });
    expect(
      screen.getByText("A colleague's Shellie is newer: update Shellie."),
    ).toBeInTheDocument();
  });

  describe("a brain signed in through Shellie's GitHub sign-in that can no longer sign in", () => {
    const github = (signInEnded: boolean | undefined) => ({
      home: 'repo' as const,
      remoteUrl: 'https://github.com/acme/brain.git',
      homeOrganizationUrl: 'https://github.com/acme',
      homeProject: 'brain',
      status: 'unauthorized' as const,
      signIn: { kind: 'shellie' as const, user: 'anna-x' },
      signInEnded,
    });

    it('says the sign-in ended, and signs in again in place, then syncs', async () => {
      const a = installFakeApi({
        'brain:githubSignIn:start': () => ({
          userCode: 'AB12-CD34',
          verificationUri: 'https://github.com/login/device',
        }),
        'brain:syncNow': () => undefined,
      });
      text(github(true));
      expect(screen.getByRole('status')).toHaveTextContent(
        'Your GitHub sign-in ended',
      );
      await userEvent.click(
        screen.getByRole('button', { name: 'Sign in again' }),
      );
      expect(
        screen.getByText('You need to sign in to GitHub to open acme/brain.'),
      ).toBeInTheDocument();
      await userEvent.click(
        screen.getByRole('button', { name: 'Sign in with GitHub' }),
      );
      expect(await screen.findByLabelText('Code')).toHaveValue('AB12-CD34');
      act(() =>
        a.emit('brain:githubSignIn', { state: 'done', user: 'anna-x' }),
      );
      await waitFor(() =>
        expect(a.calls).toContainEqual({
          channel: 'brain:syncNow',
          args: ['b1'],
        }),
      );
      expect(screen.queryByLabelText('Code')).not.toBeInTheDocument();
    });

    it('says the account lost the repo when the sign-in itself is good', () => {
      text(github(false));
      expect(screen.getByRole('status')).toHaveTextContent(
        'anna-x can no longer open this repo',
      );
      expect(
        screen.queryByRole('button', { name: 'Sign in again' }),
      ).not.toBeInTheDocument();
    });

    it("keeps today's words when it is not known why", () => {
      text(github(undefined));
      expect(screen.getByRole('status')).toHaveTextContent(
        "Can't sign in to acme",
      );
    });
  });
});
