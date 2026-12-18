import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BrainSharing } from '../../../shared/brain';
import type { FolderInspect } from '../../../shared/brainShare';
import { brainView } from '../../test-helpers/brainFixture';
import { installFakeApi, type FakeHandlers } from '../../test-helpers/fakeApi';
import { FolderStatus } from './FolderStatus';
import { SharedStatus } from './SharedStatus';

type Folder = NonNullable<BrainSharing['folder']>;
const inTeams = (
  over: Partial<BrainSharing> = {},
  folder: Partial<Folder> = {},
  more = {},
) =>
  brainView({
    sharing: {
      home: 'folder',
      remoteUrl: '',
      repositoryId: '',
      homeOrganizationUrl: 'https://dev.azure.com/acme',
      homeProject: 'Webshop',
      joinedAt: '2026-12-18T09:00:00.000Z',
      lastPullAt: null,
      lastPushAt: null,
      status: 'ok',
      heldFile: null,
      ...over,
      folder: {
        path: '/od/Shellie brain - X',
        id: 'x',
        installDir: 'me-1',
        waiting: [],
        dirtySince: null,
        dirtyFile: null,
        missing: 0,
        wholeError: null,
        failedSince: null,
        left: 0,
        synced: true,
        ...folder,
      },
    },
    ...more,
  });

const show = (brain = inTeams(), handlers: FakeHandlers = {}) => {
  const a = installFakeApi(handlers);
  const onScrub = vi.fn();
  const both = (b = brain) => (
    <>
      <SharedStatus brain={b} />
      <FolderStatus brain={b} onScrub={onScrub} />
    </>
  );
  const { rerender } = render(both());
  const steps = () =>
    a.tracked.flatMap((t) =>
      t.props?.action === 'teams-help' ? [t.props.step] : [],
    );
  const asked = (channel: string) =>
    a.calls.filter((c) => c.channel === channel).map((c) => c.args);
  return { asked, steps, onScrub, now: (b: typeof brain) => rerender(both(b)) };
};
const saw = (over: Partial<FolderInspect> = {}): FolderInspect => ({
  synced: true,
  brain: null,
  duplicateMarker: false,
  writable: true,
  ...over,
});
const press = (name: string) =>
  userEvent.click(screen.getByRole('button', { name }));
const held = { status: 'held' as const, heldReason: 'scrub' as const };

afterEach(() => vi.useRealTimers());

describe('FolderStatus', () => {
  it('has nothing to say or press when all is well', () => {
    show();
    const [header, line] = screen.getAllByRole('status');
    expect(header).toHaveTextContent('Shared through Teams · up to date');
    expect(line).toBeEmptyDOMElement();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('says one thing, with the name colleagues know', () => {
    show(
      inTeams(
        {},
        {
          waiting: [
            { from: 'anna-peeters', since: '2020-01-02T10:00:00.000Z' },
          ],
        },
        {
          keeper: {
            installId: 'a',
            name: 'Anna Peeters',
            me: false,
            members: [],
          },
        },
      ),
    );
    expect(screen.getAllByRole('status').map((s) => s.textContent)).toEqual([
      '',
      'Waiting for a file from Anna Peeters, since 2 Jan',
    ]);
  });

  it('says a newer Shellie once', () => {
    const words = /A colleague's Shellie is newer/;
    const { now } = show(
      inTeams({ status: 'newer' }, {}, { newerShellie: true }),
    );
    expect(screen.getAllByText(words)).toHaveLength(1);
    now(inTeams({ status: 'noFolder' }, {}, { newerShellie: true }));
    expect(screen.getAllByText(words)).toHaveLength(1);
    expect(screen.getByText(/Can't find the Teams folder/)).toBeInTheDocument();
  });

  it('opens OneDrive', async () => {
    const { asked } = show(inTeams({ status: 'noOneDrive' }));
    await press('Open OneDrive');
    expect(asked('brain:teams:open')).toEqual([['onedrive']]);
  });

  it('takes the folder the person picks, and says why not', async () => {
    let picked: string | null = null;
    let refuse = true;
    const { asked, steps, now } = show(inTeams({ status: 'noFolder' }), {
      'brain:pickFolder': () => picked,
      'brain:teams:inspect': () => saw(),
      'brain:relinkFolder': () => {
        if (refuse) throw new Error('This folder holds another brain.');
      },
    });
    await press('Choose it again');
    expect(asked('brain:relinkFolder')).toEqual([]);
    expect(steps()).toEqual([]);
    picked = '/od/General';
    await press('Choose it again');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This folder holds another brain.',
    );
    refuse = false;
    await press('Choose it again');
    expect(asked('brain:relinkFolder')).toEqual([
      ['b1', '/od/General'],
      ['b1', '/od/General'],
    ]);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    // the button goes: the focus goes to what is said now
    now(inTeams());
    await waitFor(() => expect(screen.getAllByRole('status')[0]).toHaveFocus());
  });

  it('a folder nothing syncs is taken only after a second press', async () => {
    const { asked } = show(inTeams({ status: 'noFolder' }), {
      'brain:pickFolder': () => '/home/General',
      'brain:teams:inspect': () => saw({ synced: false }),
    });
    await press('Choose it again');
    expect(
      await screen.findByText(
        'Nothing seems to sync this folder. Colleagues only get the brain if something does.',
      ),
    ).toBeInTheDocument();
    expect(asked('brain:relinkFolder')).toEqual([]);
    await press('Use this folder');
    expect(asked('brain:relinkFolder')).toEqual([['b1', '/home/General']]);
  });

  it.each([
    [
      { duplicateMarker: true },
      'This folder has two brain files. Ask the person who shared it to remove the copy.',
    ],
    [
      { writable: false },
      "You can't add files to this folder. Ask the person who manages the channel.",
    ],
  ])('never takes a folder with %j', async (over, words) => {
    const { asked } = show(inTeams({ status: 'noFolder' }), {
      'brain:pickFolder': () => '/od/General',
      'brain:teams:inspect': () => saw(over),
    });
    await press('Choose it again');
    expect(await screen.findByRole('alert')).toHaveTextContent(words);
    expect(asked('brain:relinkFolder')).toEqual([]);
  });

  it('an archived brain has no trouble and nothing to press', () => {
    show(
      inTeams(
        { status: 'noFolder' },
        {},
        { archived: true, newerShellie: true },
      ),
    );
    expect(screen.getAllByRole('status').map((s) => s.textContent)).toEqual([
      'Archived · not synced',
      '',
    ]);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('fills the folder only after the second press', async () => {
    const { asked } = show(inTeams({}, { missing: 3 }));
    await press('Fill the folder again');
    expect(
      screen.getByText(
        'Shellie puts the whole brain in the Teams folder again. Do this when someone emptied it by mistake. If OneDrive was just signed out or is still bringing files, wait for it instead. Everything that was ever sent goes in again, also what was taken out of the pages later.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await press('Cancel');
    expect(
      screen.getByRole('button', { name: 'Fill the folder again' }),
    ).toHaveFocus();
    expect(asked('brain:fillFolderAgain')).toEqual([]);
    await press('Fill the folder again');
    await press('Fill it again');
    expect(asked('brain:fillFolderAgain')).toEqual([['b1']]);
  });

  it('a held brain: remove it, or say it was checked, after the second press', async () => {
    const refusal =
      'This brain is held for another reason now. Press Sync now and look again.';
    const { asked, onScrub } = show(inTeams(held), {
      'brain:releaseHold': () => {
        throw new Error(refusal);
      },
    });
    await press('Remove it');
    expect(onScrub).toHaveBeenCalledTimes(1);
    await press('I checked it myself');
    expect(
      screen.getByText(
        'Shellie could not finish removing a secret. Changes that wait may still hold it, and what is sent to the Teams folder cannot be taken back.',
      ),
    ).toBeInTheDocument();
    expect(asked('brain:releaseHold')).toEqual([]);
    await press('I checked what waits. Send it');
    expect(asked('brain:releaseHold')).toEqual([['b1']]);
    expect(await screen.findByRole('alert')).toHaveTextContent(refusal);
  });

  it.each([
    { status: 'held' as const, heldReason: 'secret' as const },
    { status: 'ok' as const, heldReason: 'scrub' as const },
  ])('no release for %j', (over) => {
    show(inTeams(over));
    expect(
      screen.queryByRole('button', { name: 'I checked it myself' }),
    ).not.toBeInTheDocument();
  });

  it('a question goes with the trouble it was about', async () => {
    const { now } = show(inTeams({}, { missing: 3 }));
    await press('Fill the folder again');
    now(inTeams(held));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('lost jobs: what to do, and Got it', async () => {
    const { asked } = show(inTeams({}, { left: 2 }));
    expect(
      screen.getByText(/What they wrote can be added again by hand\./),
    ).toBeInTheDocument();
    await press('Got it');
    expect(asked('brain:dismissLeft')).toEqual([['b1']]);
  });

  it('follows the clock, and leaves the text alone while it stays the same', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 18, 14, 33));
    show(inTeams({ lastPushAt: new Date(2026, 11, 18, 14, 32).toISOString() }));
    const [header] = screen.getAllByRole('status');
    expect(header).toHaveTextContent(
      'Sent to the Teams folder 14:32 · OneDrive uploads it from there',
    );
    const text = header.firstChild;
    act(() => vi.advanceTimersByTime(5 * 60_000));
    expect(header.firstChild).toBe(text);
    act(() => vi.advanceTimersByTime(5 * 60_000));
    expect(header).toHaveTextContent('Shared through Teams · up to date');
  });
});
