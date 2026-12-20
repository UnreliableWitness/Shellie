import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  FolderInspect,
  FolderShareResult,
  TeamsBrain,
  TeamsLook,
} from '../../../../shared/brainShare';
import type { BrainView } from '../../../../shared/brain';
import { defaultSettings } from '../../../../shared/usage';
import { useStore } from '../../../store';
import { brainJob, brainView } from '../../../test-helpers/brainFixture';
import {
  installFakeApi,
  type FakeHandlers,
} from '../../../test-helpers/fakeApi';
import { ShareDialog } from '../ShareDialog';
import { followJoins, forgetJoins } from '../join/joinRun';
import { forgetShareWaiting, shareWaiting } from './shareWait';

const webshop = {
  name: 'Webshop - General',
  path: '/od/Webshop - General',
  account: 'Contoso',
};
const intranet = {
  name: 'Intranet - Development',
  path: '/od/Intranet - Development',
  account: 'Contoso',
};
const teamBrain: TeamsBrain = {
  path: '/od/Webshop - General/Shellie brain - Something else',
  name: 'Something else',
  project: 'Shellie',
  connectionId: 'c1',
  alreadyHave: true,
  ready: true,
};
const ALREADY =
  'This channel already has a brain for Shellie, shared by your team. To use it, archive your own brain first (Settings › Shellie › Brains), then join.';
const WARNING =
  'Everyone in this channel can read and change the brain, customers and guests included. Pick a channel that fits what the brain holds.';

let look: TeamsLook;
const setTeams = (teamsSharing: boolean) =>
  useStore.setState({ settings: { ...defaultSettings(), teamsSharing } });

beforeEach(() => {
  look = {
    oneDrive: 'ok',
    git: 'ok',
    gitVersion: '2.47.1',
    folders: [webshop],
    brains: [],
  };
  forgetShareWaiting();
  setTeams(true);
  useStore.setState({ connections: [], askProgress: {} });
});

const api = (over: FakeHandlers = {}) =>
  installFakeApi({
    'brain:teams:look': () => look,
    'brain:shareFolder': () => ({
      status: 'shared',
      folder: '/x',
      synced: true,
      text: 'We keep the Acme brain in this channel now.\n1. Update Shellie.',
    }),
    ...over,
  });
const card = (brain: BrainView = brainView(), onClose = vi.fn()) => (
  <ShareDialog brain={brain} onClose={onClose} onSources={vi.fn()} />
);
const button = (name: string) => screen.getByRole('button', { name });
const click = async (name: string) =>
  userEvent.click(await screen.findByRole('button', { name }));
const openStep = () =>
  screen
    .getAllByRole('listitem')
    .filter((i) => i.getAttribute('aria-current') === 'step');
/** The window shows again: the guide looks at once instead of after 3 s. */
const lookAgain = () =>
  act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
const openTeams = async (over: FakeHandlers = {}) => {
  const a = api(over);
  const r = render(card());
  await click('Share through Teams');
  return { a, ...r };
};
const toCheck = async (over: FakeHandlers = {}) => {
  const r = await openTeams(over);
  await click('Use this folder');
  return r;
};
const count = (a: { calls: { channel: string }[] }, channel: string) =>
  a.calls.filter((c) => c.channel === channel).length;
const synced = (status: 'running' | 'done' | 'failed') =>
  brainView({
    jobs: [
      brainJob({
        id: 's',
        kind: 'sync',
        status,
        ...(status === 'running'
          ? {}
          : { endedAt: new Date(Date.now() + 1000).toISOString() }),
      }),
    ],
  });

describe('the choice', () => {
  it('shows both ways and what each needs, and no field', async () => {
    api();
    const onClose = vi.fn();
    render(card(brainView(), onClose));
    expect(
      screen.getByRole('heading', { name: 'Share the Acme brain' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("A folder in your project's Teams channel."),
    ).toBeInTheDocument();
    expect(
      screen.getByText('A repo on GitHub, Azure DevOps or another git host.'),
    ).toBeInTheDocument();
    expect(button('Share through Teams')).toHaveClass('btn-primary');
    expect(button('Share through git')).not.toHaveClass('btn-primary');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('radio')).toBeNull();
    await click('Not now');
    expect(onClose).toHaveBeenCalled();
  });

  it('with the setting off opens on the git guide, with no word of Teams', async () => {
    setTeams(false);
    const a = api();
    render(card());
    await screen.findByRole('button', { name: 'Continue' });
    expect(screen.getByRole('dialog')).not.toHaveTextContent(/Teams|OneDrive/);
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    expect(count(a, 'brain:teams:look')).toBe(0);
  });

  it('the git guide has one link to the other way, and Back', async () => {
    api();
    render(card());
    await click('Share through git');
    await screen.findByRole('button', { name: 'Continue' });
    const text = screen.getByRole('dialog').textContent ?? '';
    expect(text.match(/Teams/g)).toHaveLength(1);
    expect(text).not.toMatch(/OneDrive|channel/);
    await click('Share through Teams instead');
    expect(
      screen.getByRole('heading', { name: 'Share through Teams' }),
    ).toBeInTheDocument();
    await click('Back');
    expect(button('Share through git')).toBeInTheDocument();
  });

  it('a way the person is in keeps when the setting changes', async () => {
    await openTeams();
    act(() => setTeams(false));
    expect(
      screen.getByRole('heading', { name: 'Share through Teams' }),
    ).toBeInTheDocument();
  });
});

describe('the Teams guide', () => {
  it('has no field or word of git but the one link', async () => {
    await toCheck();
    const text = screen.getByRole('dialog').textContent ?? '';
    expect(text.match(/\bgit\b/gi)).toHaveLength(1);
    expect(text).not.toMatch(/\brepo\b|join link|token/i);
    await click('Share through git instead');
    expect(
      screen.getByRole('heading', { name: 'Share through git' }),
    ).toBeInTheDocument();
  });

  it.each([
    ['stopped', "OneDrive isn't running", true],
    ['missing', "OneDrive isn't installed", false],
    [
      'personalOnly',
      'OneDrive is signed in to a personal account only. Sign in to your work account.',
      true,
    ],
  ] as const)(
    'OneDrive %s: says so, and what to do',
    async (oneDrive, title, opens) => {
      look = { ...look, oneDrive };
      const { a } = await openTeams();
      expect(await screen.findByText(title)).toBeInTheDocument();
      if (opens) {
        await click('Open OneDrive');
        expect(a.calls).toContainEqual({
          channel: 'brain:teams:open',
          args: ['onedrive'],
        });
      } else
        expect(
          screen.getByText(
            'Install OneDrive from Microsoft, sign in to your work account, and come back here.',
          ),
        ).toBeInTheDocument();
    },
  );

  it('a failed look shows its message, and the guide goes on asking', async () => {
    let fail = true;
    await openTeams({
      'brain:teams:look': () => {
        if (fail) throw new Error('No answer from OneDrive');
        return look;
      },
    });
    expect(
      await screen.findByText('No answer from OneDrive'),
    ).toBeInTheDocument();
    fail = false;
    await lookAgain();
    expect(await screen.findByText('Use this folder')).toBeInTheDocument();
    expect(screen.queryByText('No answer from OneDrive')).toBeNull();
  });

  it('says how to add the folder, opens Teams, and goes on by itself without taking the focus', async () => {
    look = { ...look, folders: [] };
    const { a } = await openTeams();
    expect(
      await screen.findByText('Looking for the folder…'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Wait here. Shellie sees the folder/),
    ).toBeInTheDocument();
    await click('Open Teams');
    expect(a.calls).toContainEqual({
      channel: 'brain:teams:open',
      args: ['teams'],
    });
    look = { ...look, folders: [webshop] };
    await lookAgain();
    const use = await screen.findByRole('button', { name: 'Use this folder' });
    expect(openStep()).toHaveLength(1);
    expect(openStep()[0]).not.toContainElement(
      document.activeElement as HTMLElement,
    );
    expect(use).toBeEnabled();
  });

  it('lists the folders as radios, with the warning before the button', async () => {
    look = { ...look, folders: [webshop, intranet] };
    await openTeams();
    const use = await screen.findByRole('button', { name: 'Use this folder' });
    const group = screen.getByRole('group', { name: 'Channel folder' });
    expect(within(group).getAllByRole('radio')).toHaveLength(2);
    expect(
      screen.getByText('OneDrive - Contoso › Webshop - General'),
    ).toBeInTheDocument();
    const warning = screen.getByText(
      (_, e) => e?.tagName === 'P' && e.textContent === WARNING,
    );
    expect(
      warning.compareDocumentPosition(use) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // With more than one, none is picked for the person.
    expect(use).toBeDisabled();
    await userEvent.click(
      screen.getByRole('radio', { name: /Intranet - Development/ }),
    );
    await click('Use this folder');
    expect(button('Share in Intranet - Development')).toBeInTheDocument();
  });

  it('Use this folder only picks it; the share runs on its own button, and the focus follows', async () => {
    const { a } = await toCheck();
    expect(count(a, 'brain:shareFolder')).toBe(0);
    expect(
      screen.getByText(
        'Everything in Sources goes along. To keep one out, remove it first.',
      ),
    ).toBeInTheDocument();
    expect(openStep()[0]).toContainElement(
      document.activeElement as HTMLElement,
    );
    await click('Share in Webshop - General');
    expect(a.calls).toContainEqual({
      channel: 'brain:shareFolder',
      args: [{ brainId: 'b1', parent: webshop.path }],
    });
  });

  it('shared: the text to paste, Copy the text, Open Teams, Done; and it stops looking', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    const { a } = await toCheck();
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    await click('Share in Webshop - General');
    expect(
      await screen.findByText(/We keep the Acme brain in this channel now/),
    ).toBeInTheDocument();
    expect(screen.getByText('Shared. Tell your colleagues')).toBeVisible();
    expect(
      screen.getByText(
        "The brain is in the channel's folder. OneDrive uploads it; that can take a few minutes.",
      ),
    ).toBeInTheDocument();
    await click('Copy the text');
    expect(writeText).toHaveBeenCalledWith(
      'We keep the Acme brain in this channel now.\n1. Update Shellie.',
    );
    await click('Open Teams');
    expect(a.calls).toContainEqual({
      channel: 'brain:teams:open',
      args: ['teams'],
    });
    const looks = count(a, 'brain:teams:look');
    await lookAgain();
    expect(count(a, 'brain:teams:look')).toBe(looks);
    expect(button('Done')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Share through git instead' }),
    ).toBeNull();
  });

  it('shows the progress in the check step, in words of its own, and does not look meanwhile', async () => {
    let done: (r: FolderShareResult) => void = () => undefined;
    const { a } = await toCheck({
      'brain:shareFolder': () =>
        new Promise<FolderShareResult>((r) => (done = r)),
    });
    await click('Share in Webshop - General');
    act(() =>
      a.emit('brain:shareProgress', {
        brainId: 'b1',
        step: 'creating',
        percent: null,
      }),
    );
    expect(screen.getByText('Getting the brain ready…')).toBeInTheDocument();
    expect(openStep()[0]).toHaveTextContent('Check the brain');
    const looks = count(a, 'brain:teams:look');
    await lookAgain();
    expect(count(a, 'brain:teams:look')).toBe(looks);
    await act(async () => done({ status: 'syncing' }));
    expect(
      screen.getByText('Syncing first. Shellie shares when that is done…'),
    ).toBeInTheDocument();
  });

  it('possible secrets: scrubs them and shares again', async () => {
    let n = 0;
    const { a } = await toCheck({
      'brain:shareFolder': () =>
        ++n === 1
          ? { status: 'secrets', files: ['sources/a.md'] }
          : { status: 'shared', folder: '/x', text: 'Pasted', synced: true },
      'brain:scrubFound': () => ({ values: 1, files: 1 }),
    });
    await click('Share in Webshop - General');
    expect(await screen.findByText('sources/a.md')).toBeInTheDocument();
    await click('Scrub them');
    expect(await screen.findByText('Pasted')).toBeInTheDocument();
    expect(count(a, 'brain:shareFolder')).toBe(2);
  });

  it('old git: the setup help', async () => {
    await toCheck({
      'brain:shareFolder': () => ({ status: 'oldGit', version: '2.30.0' }),
    });
    await click('Share in Webshop - General');
    expect(
      await screen.findByText(
        'This is git 2.30.0. Shellie needs 2.33 or newer.',
      ),
    ).toBeInTheDocument();
    await click('Open setup');
    expect(useStore.getState().screen).toMatchObject({
      kind: 'settings',
      section: 'user-computer',
    });
  });

  it.each([
    [
      'old',
      '2.30.0',
      'This is git 2.30.0. Shellie needs 2.33 or newer.',
      'Update git, then come back here. Shellie goes on when it is there.',
    ],
    [
      'missing',
      null,
      "Git isn't installed",
      'Install git, then come back here. Shellie goes on when it is there.',
    ],
  ] as const)(
    'git that is %s is said when the step opens, with no Share button until it is good',
    async (git, gitVersion, says, help) => {
      look = { ...look, git, gitVersion };
      const { a } = await toCheck();
      expect(screen.getByRole('alert')).toHaveTextContent(says);
      expect(screen.getByText(help)).toBeInTheDocument();
      expect(button('Open setup')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Share in/ })).toBeNull();
      expect(button('Choose another folder')).toBeInTheDocument();
      look = { ...look, git: 'ok', gitVersion: '2.47.1' };
      await lookAgain();
      expect(
        await screen.findByRole('button', { name: /^Share in/ }),
      ).toBeEnabled();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(count(a, 'brain:shareFolder')).toBe(0);
    },
  );

  it('shared to a folder nothing syncs: says so, and not that OneDrive uploads it', async () => {
    await toCheck({
      'brain:shareFolder': () => ({
        status: 'shared',
        folder: '/x',
        text: 'Pasted',
        synced: false,
      }),
    });
    await click('Share in Webshop - General');
    expect(
      await screen.findByText(
        'The brain is in the folder you chose. Nothing seems to sync that folder, so colleagues only get it if something does.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/OneDrive uploads it/)).toBeNull();
  });

  it('an error shows in the step, and another folder can be chosen', async () => {
    await toCheck({
      'brain:shareFolder': () => {
        throw new Error("Can't find that folder any more. Choose it again.");
      },
    });
    await click('Share in Webshop - General');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Can't find that folder any more.",
    );
    await click('Choose another folder');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(button('Use this folder')).toBeInTheDocument();
  });

  it('a folder that has the brain already says so, for that folder only', async () => {
    look = { ...look, folders: [webshop, intranet] };
    await openTeams({
      'brain:shareFolder': () => ({
        status: 'hasBrain',
        brain: { ...teamBrain, connectionId: null },
      }),
    });
    await userEvent.click(
      await screen.findByRole('radio', { name: /Webshop - General/ }),
    );
    await click('Use this folder');
    await click('Share in Webshop - General');
    expect(await screen.findByText(ALREADY)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Share in/ })).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Use this folder' }),
    ).toBeNull();
    await userEvent.click(
      screen.getByRole('radio', { name: /Intranet - Development/ }),
    );
    expect(screen.queryByText(ALREADY)).toBeNull();
    expect(button('Use this folder')).toBeEnabled();
  });

  it('a team brain under another folder name is told before picking, with the way to the brains', async () => {
    look = { ...look, folders: [webshop, intranet], brains: [teamBrain] };
    await openTeams();
    expect(await screen.findByText(ALREADY)).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Use this folder' }),
    ).toBeNull();
    await click("Open the project's brains");
    expect(useStore.getState().screen).toMatchObject({
      kind: 'settings',
      scope: 'project',
      connectionId: 'c1',
      section: 'project-brains',
    });
  });

  it('a team brain that shows up after the pick takes the Share button away', async () => {
    await toCheck();
    look = { ...look, brains: [teamBrain] };
    await lookAgain();
    expect(await screen.findByText(ALREADY)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Share in/ })).toBeNull();
  });

  const byHand = async (
    inspect: Partial<FolderInspect>,
    path = '/else/Own',
  ) => {
    look = { ...look, folders: [] };
    const r = await openTeams({
      'brain:pickFolder': () => path,
      'brain:teams:inspect': () => ({
        synced: true,
        brain: null,
        duplicateMarker: false,
        writable: true,
        ...inspect,
      }),
    });
    await click('Choose the folder myself');
    return r;
  };

  it('a folder outside OneDrive needs two presses', async () => {
    const { a } = await byHand({ synced: false });
    expect(a.calls).toContainEqual({
      channel: 'brain:teams:inspect',
      args: ['/else/Own'],
    });
    const says =
      'Nothing seems to sync this folder. Colleagues only get the brain if something does.';
    expect(await screen.findByRole('radio', { name: /Own/ })).toBeChecked();
    expect(screen.queryByText(says)).toBeNull();
    await click('Use this folder');
    expect(screen.getByText(says)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Share in Own' })).toBeNull();
    await click('Use this folder');
    expect(button('Share in Own')).toBeInTheDocument();
  });

  it('a synced folder chosen by hand needs one press', async () => {
    await byHand({});
    await click('Use this folder');
    expect(button('Share in Own')).toBeInTheDocument();
  });

  it('a folder chosen by hand that holds the team brain says so', async () => {
    await byHand({ brain: teamBrain });
    expect(await screen.findByText(ALREADY)).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Use this folder' }),
    ).toBeNull();
  });

  it('a folder chosen by hand that takes no files cannot be used', async () => {
    await byHand({ writable: false });
    expect(
      await screen.findByText(/You can't add files to that folder/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Use this folder' }),
    ).toBeNull();
  });

  it('"I added another one" waits for a new folder; Cancel goes back', async () => {
    await openTeams();
    await click('I added another one');
    expect(screen.getByText('Waiting for another folder…')).toBeInTheDocument();
    await click('Cancel');
    expect(button('Use this folder')).toBeInTheDocument();
    await click('I added another one');
    look = { ...look, folders: [webshop, intranet] };
    await lookAgain();
    expect(
      await screen.findByRole('radio', { name: /Intranet - Development/ }),
    ).toBeChecked();
  });
});

describe('waiting for the sync, through Teams', () => {
  const syncing = { status: 'syncing' } as const;

  it('survives leaving the page and the setting, opens on the same way, and shares when the sync ends', async () => {
    let n = 0;
    const { a, unmount } = await toCheck({
      'brain:shareFolder': () =>
        ++n === 1
          ? syncing
          : { status: 'shared', folder: '/x', text: 'Pasted', synced: true },
    });
    await click('Share in Webshop - General');
    await screen.findByText('Syncing first. Shellie shares when that is done…');
    unmount();
    expect(shareWaiting('b1')).toBe(true);
    setTeams(false);
    const { rerender } = render(card(synced('running')));
    expect(
      screen.getByText('Syncing first. Shellie shares when that is done…'),
    ).toBeInTheDocument();
    expect(openStep()).toHaveLength(1);
    expect(screen.getByRole('dialog')).not.toHaveTextContent(
      'Share through git instead',
    );
    rerender(card(synced('done')));
    expect(await screen.findByText('Pasted')).toBeInTheDocument();
    expect(a.calls.filter((c) => c.channel === 'brain:shareFolder')).toEqual([
      {
        channel: 'brain:shareFolder',
        args: [{ brainId: 'b1', parent: webshop.path }],
      },
      {
        channel: 'brain:shareFolder',
        args: [{ brainId: 'b1', parent: webshop.path, afterSync: true }],
      },
    ]);
    await click('Done');
    expect(shareWaiting('b1')).toBe(false);
  });

  it('never asks for a second sync by itself', async () => {
    const { a, rerender } = await toCheck({
      'brain:shareFolder': (input) =>
        input.afterSync ? { status: 'changed' } : syncing,
    });
    await click('Share in Webshop - General');
    await screen.findByText('Syncing first. Shellie shares when that is done…');
    rerender(card(synced('done')));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The brain changed while it synced. Share again.',
    );
    expect(count(a, 'brain:shareFolder')).toBe(2);
    expect(shareWaiting('b1')).toBe(false);
  });

  it('does not share when the team got a brain meanwhile', async () => {
    const { a, rerender } = await toCheck({
      'brain:shareFolder': () => syncing,
    });
    await click('Share in Webshop - General');
    await screen.findByText('Syncing first. Shellie shares when that is done…');
    look = { ...look, brains: [teamBrain] };
    await lookAgain();
    rerender(card(synced('done')));
    expect(await screen.findByText(ALREADY)).toBeInTheDocument();
    expect(count(a, 'brain:shareFolder')).toBe(1);
  });

  it('Stop waiting forgets it', async () => {
    const onClose = vi.fn();
    api({ 'brain:shareFolder': () => syncing });
    render(card(brainView(), onClose));
    await click('Share through Teams');
    await click('Use this folder');
    await click('Share in Webshop - General');
    await click('Stop waiting');
    expect(onClose).toHaveBeenCalled();
    await waitFor(() => expect(shareWaiting('b1')).toBe(false));
  });
});

describe('a share belongs to the brain, not to the card', () => {
  const syncing = { status: 'syncing' } as const;
  const shared = {
    status: 'shared',
    folder: '/x',
    text: 'Pasted',
    synced: true,
  } as const;
  /** A share that waits on its sync, with the card closed. */
  const waitClosed = async (over: FakeHandlers) => {
    let n = 0;
    const r = await toCheck({
      'brain:shareFolder': () => (++n === 1 ? syncing : shared),
      ...over,
    });
    await click('Share in Webshop - General');
    await screen.findByText('Syncing first. Shellie shares when that is done…');
    r.unmount();
    return r;
  };
  const held = () => {
    const answers: ((r: FolderShareResult) => void)[] = [];
    return {
      answers,
      'brain:shareFolder': () =>
        new Promise<FolderShareResult>((r) => answers.push(r)),
    };
  };

  it('opened after the sync ended: a team brain in another folder stops it', async () => {
    const { a } = await waitClosed({});
    look = { ...look, folders: [webshop, intranet], brains: [teamBrain] };
    render(card(synced('done')));
    expect(await screen.findByText(ALREADY)).toBeInTheDocument();
    expect(count(a, 'brain:shareFolder')).toBe(1);
    await click('Back');
    expect(shareWaiting('b1')).toBe(false);
  });

  it('opened after the sync ended: waits for the look before it shares', async () => {
    const answers: ((l: TeamsLook) => void)[] = [];
    let slow = false;
    const { a } = await waitClosed({
      'brain:teams:look': () =>
        slow ? new Promise<TeamsLook>((r) => answers.push(r)) : look,
    });
    slow = true;
    render(card(synced('done')));
    await act(async () => undefined);
    expect(count(a, 'brain:shareFolder')).toBe(1);
    await act(async () => answers.forEach((r) => r(look)));
    expect(await screen.findByText('Pasted')).toBeInTheDocument();
  });

  it('opened after the sync ended, and the look fails: says so and leaves it to the person', async () => {
    let fail = false;
    const { a } = await waitClosed({
      'brain:teams:look': () => {
        if (fail) throw new Error('No answer from OneDrive');
        return look;
      },
    });
    fail = true;
    render(card(synced('done')));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'No answer from OneDrive',
    );
    expect(count(a, 'brain:shareFolder')).toBe(1);
    await click('Share in Webshop - General');
    expect(await screen.findByText('Pasted')).toBeInTheDocument();
  });

  const LINE =
    "OneDrive is still bringing a brain folder's files. Share when they are here, or if it is not this project's.";
  const notReady: TeamsBrain = {
    ...teamBrain,
    project: null,
    connectionId: null,
    alreadyHave: false,
    ready: false,
  };
  const after = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  /** The card opens after the sync ended, on a clock of the test's own; `answer` is what the looks say from here on. */
  const openAfterSync = async (
    answer: () => TeamsLook | Promise<TeamsLook>,
  ) => {
    let opened = false;
    const { a } = await waitClosed({
      'brain:teams:look': () => (opened ? answer() : look),
    });
    opened = true;
    vi.useFakeTimers();
    render(card(synced('done')));
    await after(0);
    return a;
  };
  const shares = (a: { calls: { channel: string }[] }) =>
    count(a, 'brain:shareFolder');

  describe('a brain folder OneDrive still brings', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('is looked at again, and shares once it turns out to be another project', async () => {
      let brains = [notReady];
      const a = await openAfterSync(() => ({ ...look, brains }));
      await after(6000);
      expect(shares(a)).toBe(1);
      brains = [{ ...notReady, ready: true, project: 'Other' }];
      await after(3000);
      expect(shares(a)).toBe(2);
      expect(screen.getByText('Pasted')).toBeInTheDocument();
    });

    it('is looked at again, and stops the share when it is the team brain', async () => {
      let brains = [notReady];
      const a = await openAfterSync(() => ({ ...look, brains }));
      brains = [teamBrain];
      await after(3000);
      expect(shares(a)).toBe(1);
      expect(screen.getByText(ALREADY)).toBeInTheDocument();
    });

    it('still not there after five more looks: leaves it to the person', async () => {
      const a = await openAfterSync(() => ({ ...look, brains: [notReady] }));
      await after(14_000);
      expect(screen.queryByText(LINE)).toBeNull();
      await after(1000);
      expect(screen.getByText(LINE)).toBeInTheDocument();
      expect(button('Share in Webshop - General')).toBeEnabled();
      await after(60_000);
      expect(shares(a)).toBe(1);
    });

    it('a look that does not answer in 30 s ends as a failed one', async () => {
      const a = await openAfterSync(() => new Promise<TeamsLook>(() => {}));
      await after(29_000);
      expect(screen.queryByRole('alert')).toBeNull();
      await after(1000);
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Shellie could not look at the Teams folders in time.',
      );
      expect(button('Share in Webshop - General')).toBeEnabled();
      expect(shares(a)).toBe(1);
    });
  });

  it('the guide says it too, where the folder is picked', async () => {
    look = { ...look, brains: [notReady] };
    await openTeams();
    expect(await screen.findByText(LINE)).toBeInTheDocument();
    expect(button('Use this folder')).toBeEnabled();
    look = { ...look, brains: [] };
    await lookAgain();
    await lookAgain();
    expect(screen.queryByText(LINE)).toBeNull();
  });

  it('a shared result goes when the brain is no longer shared', async () => {
    let sharing: BrainView['sharing'] = {} as never;
    const { a } = await toCheck({
      'brain:shareFolder': () => shared,
      'brain:list': () => [brainView({ sharing })],
    });
    await click('Share in Webshop - General');
    await screen.findByText('Pasted');
    await act(async () => a.emit('brain:changed', { brainId: 'b1' }));
    await waitFor(() => expect(count(a, 'brain:list')).toBe(2));
    expect(shareWaiting('b1')).toBe(true);
    sharing = null;
    await act(async () => a.emit('brain:changed', { brainId: 'b1' }));
    await waitFor(() => expect(shareWaiting('b1')).toBe(false));
  });

  it('a list asked before the share ended does not take its result away', async () => {
    const h = held();
    const lists: ((b: BrainView[]) => void)[] = [];
    const { a } = await toCheck({
      'brain:shareFolder': h['brain:shareFolder'],
      'brain:list': () => new Promise<BrainView[]>((r) => lists.push(r)),
    });
    await click('Share in Webshop - General');
    await act(async () => a.emit('brain:changed', { brainId: 'b1' }));
    await waitFor(() => expect(lists).toHaveLength(2));
    await act(async () => h.answers[0](shared));
    await act(async () => lists[1]([brainView({ sharing: null })]));
    expect(shareWaiting('b1')).toBe(true);
  });

  it('a burst of changes asks for the list once, with a share and a followed join open', async () => {
    const h = held();
    const { a } = await toCheck({
      'brain:shareFolder': h['brain:shareFolder'],
      'brain:list': () => [brainView()],
    });
    await click('Share in Webshop - General');
    const off = followJoins();
    act(() =>
      a.emit('brain:joinProgress', { folder: '/od/Intranet', read: 1, of: 2 }),
    );
    off();
    await act(async () => undefined);
    const before = count(a, 'brain:list');
    await act(async () => {
      for (let i = 0; i < 5; i++) a.emit('brain:changed', { brainId: 'b1' });
    });
    await waitFor(() => expect(count(a, 'brain:list')).toBe(before + 1));
    await new Promise((r) => setTimeout(r, 250));
    expect(count(a, 'brain:list')).toBe(before + 1);
    expect(shareWaiting('b1')).toBe(true);
    forgetJoins();
  });

  it('while main works the card only closes; opened again it shows the same share, and starts no second one', async () => {
    const h = held();
    const onClose = vi.fn();
    const a = api({ 'brain:shareFolder': h['brain:shareFolder'] });
    const first = render(card(brainView(), onClose));
    await click('Share through Teams');
    await click('Use this folder');
    await click('Share in Webshop - General');
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    expect(
      screen.getByText('The share goes on when you close this.'),
    ).toBeInTheDocument();
    await click('Close');
    expect(onClose).toHaveBeenCalled();
    first.unmount();
    act(() =>
      a.emit('brain:shareProgress', {
        brainId: 'b1',
        step: 'uploading',
        percent: null,
      }),
    );
    expect(shareWaiting('b1')).toBe(true);
    const second = render(card());
    expect(
      screen.getByText('Writing the brain to the folder…'),
    ).toBeInTheDocument();
    expect(button('Sharing…')).toBeDisabled();
    second.unmount();
    await act(async () => h.answers[0](shared));
    const third = render(card());
    expect(screen.getByText('Pasted')).toBeInTheDocument();
    third.unmount();
    render(card());
    expect(screen.getByText('Pasted')).toBeInTheDocument();
    await click('Done');
    expect(shareWaiting('b1')).toBe(false);
    expect(count(a, 'brain:shareFolder')).toBe(1);
  });

  it('an error while the card was closed is shown once', async () => {
    let fail: (e: Error) => void = () => undefined;
    const r = await toCheck({
      'brain:shareFolder': () =>
        new Promise<FolderShareResult>((_, no) => (fail = no)),
    });
    await click('Share in Webshop - General');
    r.unmount();
    await act(async () => fail(new Error('The disk is full')));
    expect(shareWaiting('b1')).toBe(true);
    const again = render(card());
    expect(await screen.findByText('The disk is full')).toBeInTheDocument();
    expect(
      await screen.findByRole('button', { name: 'Share in Webshop - General' }),
    ).toBeEnabled();
    again.unmount();
    expect(shareWaiting('b1')).toBe(false);
    render(card());
    expect(button('Share through git')).toBeInTheDocument();
  });

  it('the share after the sync says so, and cannot be stopped', async () => {
    const h = held();
    const { a, rerender } = await toCheck({
      'brain:shareFolder': h['brain:shareFolder'],
    });
    await click('Share in Webshop - General');
    await act(async () => h.answers[0](syncing));
    expect(screen.getByText(/Nothing is shared yet/)).toBeInTheDocument();
    rerender(card(synced('done')));
    await waitFor(() => expect(count(a, 'brain:shareFolder')).toBe(2));
    expect(screen.queryByText(/Nothing is shared yet/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Stop waiting' })).toBeNull();
    await act(async () => h.answers[1](shared));
    await click('Done');
    expect(count(a, 'brain:shareFolder')).toBe(2);
  });

  it('a sync that ends after Stop waiting shares nothing', async () => {
    const { a, rerender } = await toCheck({
      'brain:shareFolder': () => syncing,
    });
    await click('Share in Webshop - General');
    await click('Stop waiting');
    rerender(card(synced('done')));
    await act(async () => undefined);
    expect(count(a, 'brain:shareFolder')).toBe(1);
  });

  it('a scrub that ends for a brain that is gone shares nothing', async () => {
    let scrubbed: (r: { values: number; files: number }) => void = () =>
      undefined;
    const { a } = await toCheck({
      'brain:shareFolder': () => ({ status: 'secrets', files: ['a.md'] }),
      'brain:scrubFound': () =>
        new Promise<{ values: number; files: number }>((r) => (scrubbed = r)),
      'brain:list': () => [brainView({ archived: true })],
    });
    await click('Share in Webshop - General');
    await click('Scrub them');
    expect(button('Close')).toBeInTheDocument();
    await act(async () => a.emit('brain:changed', { brainId: 'b1' }));
    await waitFor(() => expect(shareWaiting('b1')).toBe(false));
    await act(async () => scrubbed({ values: 1, files: 1 }));
    expect(count(a, 'brain:shareFolder')).toBe(1);
  });

  it('a brain that is still there keeps its share when it changes', async () => {
    const h = held();
    const { a } = await toCheck({
      'brain:shareFolder': h['brain:shareFolder'],
      'brain:list': () => [brainView()],
    });
    await click('Share in Webshop - General');
    await act(async () => a.emit('brain:changed', { brainId: 'b1' }));
    await waitFor(() => expect(count(a, 'brain:list')).toBe(2));
    expect(shareWaiting('b1')).toBe(true);
  });

  it('opened again on a hand-picked folder that has the brain already: says so', async () => {
    look = { ...look, folders: [] };
    const h = held();
    const r = await openTeams({
      'brain:shareFolder': h['brain:shareFolder'],
      'brain:pickFolder': () => '/else/Own',
    });
    await click('Choose the folder myself');
    await click('Use this folder');
    await click('Share in Own');
    r.unmount();
    await act(async () =>
      h.answers[0]({
        status: 'hasBrain',
        brain: { ...teamBrain, connectionId: null },
      }),
    );
    render(card());
    expect(await screen.findByText(ALREADY)).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Own/ })).toBeChecked();
    expect(screen.queryByText('Looking for the folder…')).toBeNull();
  });

  it('a team brain that turns up during the sync is told at once, and ends the wait', async () => {
    await toCheck({ 'brain:shareFolder': () => syncing });
    await click('Share in Webshop - General');
    await screen.findByText('Syncing first. Shellie shares when that is done…');
    look = { ...look, brains: [teamBrain] };
    await lookAgain();
    expect(await screen.findByText(ALREADY)).toBeInTheDocument();
    expect(
      screen.queryByText('Syncing first. Shellie shares when that is done…'),
    ).toBeNull();
    expect(screen.queryByRole('button', { name: 'Stop waiting' })).toBeNull();
  });

  it('the focus goes to the result of a press, not to one that follows a sync', async () => {
    const h = held();
    const { rerender } = await toCheck({
      'brain:shareFolder': h['brain:shareFolder'],
    });
    await click('Share in Webshop - General');
    await act(async () => h.answers[0](syncing));
    act(() => (document.activeElement as HTMLElement).blur());
    rerender(card(synced('done')));
    await waitFor(() => expect(h.answers).toHaveLength(2));
    await act(async () => h.answers[1](shared));
    expect(button('Copy the text')).not.toHaveFocus();
  });

  it('the focus goes to the text to paste after the press', async () => {
    const h = held();
    await toCheck({ 'brain:shareFolder': h['brain:shareFolder'] });
    await click('Share in Webshop - General');
    await act(async () => h.answers[0](shared));
    expect(button('Copy the text')).toHaveFocus();
  });
});
