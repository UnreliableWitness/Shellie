import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Brain, BrainSharing } from '../../../../shared/brain';
import type {
  FolderInspect,
  TeamsBrain,
  TeamsLook,
} from '../../../../shared/brainShare';
import type { Connection, Repo } from '../../../../shared/types';
import { defaultSettings } from '../../../../shared/usage';
import { BrainJoinScreen } from '../../../screens/BrainJoinScreen';
import { useStore, type Screen } from '../../../store';
import { brainView, listedBrain } from '../../../test-helpers/brainFixture';
import {
  installFakeApi,
  type FakeHandlers,
} from '../../../test-helpers/fakeApi';
import { followJoins, forgetJoins, startJoin } from './joinRun';

const FOLDER = '/od/Webshop - General/Shellie brain - Webshop';
const brain = (over: Partial<TeamsBrain> = {}): TeamsBrain => ({
  path: FOLDER,
  name: 'Webshop',
  project: 'Webshop',
  connectionId: 'c1',
  alreadyHave: false,
  ready: true,
  ...over,
});
const other = (over: Partial<TeamsBrain> = {}) =>
  brain({
    path: '/od/Intranet - Dev/Shellie brain - Intranet',
    name: 'Intranet',
    project: 'Intranet',
    connectionId: 'c2',
    ...over,
  });
const BRINGING =
  "OneDrive is still bringing the folder's files. Shellie goes on when they are here.";
const HAVE =
  "You already have a brain for Webshop. To use your team's, archive your own first (Settings › Webshop › Brains), then join.";

let look: TeamsLook;
type Join = Extract<Screen, { kind: 'brain-join' }>;
const Host = () => {
  const s = useStore((x) => x.screen);
  return s.kind === 'brain-join' ? (
    <BrainJoinScreen
      link={s.link}
      folder={s.folder}
      way={s.way}
      via={s.via}
      from={s.from}
    />
  ) : (
    <p>elsewhere</p>
  );
};
const open = (route: Partial<Join> = {}, over: FakeHandlers = {}) => {
  const a = installFakeApi({
    'brain:teams:look': () => look,
    'brain:joinFolder': () => brainView({ id: 'joined' }),
    ...over,
  });
  useStore.setState({ screen: { kind: 'brain-join', ...route } });
  return { a, ...render(<Host />) };
};
const card = { folder: FOLDER, via: 'card' } as const;
const sharedIn = (folder: string): BrainSharing => ({
  home: 'folder',
  remoteUrl: '',
  repositoryId: '',
  homeOrganizationUrl: '',
  homeProject: '',
  joinedAt: '2026-12-18T09:00:00.000Z',
  lastPullAt: null,
  lastPushAt: null,
  status: 'ok',
  heldFile: null,
  folder: {
    path: folder,
    id: 'f1',
    installDir: 'anna',
    waiting: [],
    dirtySince: null,
    dirtyFile: null,
    missing: 0,
    wholeError: null,
    failedSince: null,
    left: 0,
    synced: true,
  },
});
const joinedBrain = (folder = FOLDER) =>
  listedBrain({ id: 'joined', project: 'Webshop', sharing: sharedIn(folder) });
const notices = () => useStore.getState().notices.map((n) => n.message);
const button = (name: string) => screen.getByRole('button', { name });
const click = async (name: string) =>
  userEvent.click(await screen.findByRole('button', { name }));
const openStep = () =>
  screen
    .getAllByRole('listitem')
    .find((i) => i.getAttribute('aria-current') === 'step');
/** The window shows again: the guide looks at once instead of after 3 s. */
const lookAgain = () =>
  act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
const argsOf = (
  a: { calls: { channel: string; args: unknown[] }[] },
  channel: string,
) => a.calls.filter((c) => c.channel === channel).map((c) => c.args[0]);
/** A join that ends when the test says so. */
const held = () => {
  let done!: (b: Brain) => void;
  let fail!: (e: Error) => void;
  const answer = () =>
    new Promise<Brain>((yes, no) => {
      done = yes;
      fail = no;
    });
  return { answer, done: (b: Brain) => done(b), fail: (e: Error) => fail(e) };
};

beforeEach(() => {
  forgetJoins();
  look = {
    oneDrive: 'ok',
    git: 'ok',
    gitVersion: '2.47.1',
    folders: [],
    brains: [brain()],
  };
  useStore.setState({
    screen: { kind: 'home' },
    previous: null,
    notices: [],
    connections: [],
    repos: [],
    settings: { ...defaultSettings(), teamsSharing: true },
  });
});
afterEach(() => vi.useRealTimers());

describe('the choice of how to join', () => {
  it('shows both ways and no field, without a link or a folder', async () => {
    open();
    expect(button('Join through Teams')).toHaveClass('btn-primary');
    expect(
      screen.getByText("A folder in your project's Teams channel."),
    ).toBeInTheDocument();
    expect(
      screen.getByText('A repo on GitHub, Azure DevOps or another git host.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).toBeNull();
    await click('Join through git');
    expect(
      screen.getByRole('textbox', { name: 'Join a shared brain' }),
    ).toHaveFocus();
    await click('Join through Teams instead');
    expect(
      screen.getByRole('list', { name: 'Join through Teams' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).toBeNull();
    await click('I have a link or a repo address instead');
    expect(
      screen.getByRole('textbox', { name: 'Join a shared brain' }),
    ).toBeInTheDocument();
  });
  it("with the setting off it is today's field, with no word of Teams and no look", async () => {
    useStore.setState({ settings: defaultSettings() });
    const { a, container } = open({ way: 'teams' });
    expect(
      screen.getByRole('textbox', { name: 'Join a shared brain' }),
    ).toBeInTheDocument();
    expect(container).not.toHaveTextContent(/Teams/);
    expect(argsOf(a, 'brain:teams:look')).toEqual([]);
  });
  it('a link opens the git guide', async () => {
    open(
      { link: 'shellie://join?x' },
      {
        'brain:previewJoin': () => ({
          name: 'Acme',
          organizationUrl: 'https://dev.azure.com/acme',
          project: 'Shellie',
          connectionId: 'c1',
          needsToken: false,
          alreadyHave: false,
        }),
      },
    );
    expect(
      await screen.findByRole('list', { name: 'Join through git' }),
    ).toBeInTheDocument();
    expect(button('Join through Teams instead')).toBeInTheDocument();
  });
});

describe('joining through Teams', () => {
  it('the card opens at the first step not done, and joins as the card', async () => {
    const { a } = open(card);
    await screen.findByRole('button', { name: 'Join' });
    expect(openStep()).toHaveTextContent(/^5Join/);
    expect(
      screen.getByText('Found “Shellie brain - Webshop” in Webshop - General.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('A first download can take a while.'),
    ).toBeInTheDocument();
    await click('Join');
    await waitFor(() =>
      expect(useStore.getState().screen).toEqual({
        kind: 'brain',
        brainId: 'joined',
      }),
    );
    expect(argsOf(a, 'brain:joinFolder')).toEqual([
      { folder: FOLDER, via: 'card' },
    ]);
  });
  it('ticks nothing before the first look', async () => {
    open(card, { 'brain:teams:look': () => new Promise(() => undefined) });
    expect(openStep()).toHaveTextContent('Looking…');
    expect(screen.queryByText('(Done)')).toBeNull();
  });
  it('the one brain found is picked by itself', async () => {
    const { a } = open({ way: 'teams' });
    await click('Join');
    expect(screen.queryByRole('radio')).toBeNull();
    expect(argsOf(a, 'brain:joinFolder')).toEqual([
      { folder: FOLDER, via: 'folder' },
    ]);
  });
  it('a brain that arrives while the guide waits moves it on, and leaves the focus', async () => {
    look.brains = [];
    open({ way: 'teams' });
    expect(
      await screen.findByText(/Wait here\. Shellie sees the folder/),
    ).toBeInTheDocument();
    expect(button('Open Teams')).toBeInTheDocument();
    look = { ...look, brains: [brain({ ready: false, connectionId: null })] };
    await lookAgain();
    expect(await screen.findByText(BRINGING)).toBeInTheDocument();
    expect(screen.queryByRole('radio')).toBeNull();
    look = { ...look, brains: [brain()] };
    await lookAgain();
    expect(
      await screen.findByRole('button', { name: 'Join' }),
    ).not.toHaveFocus();
  });
  it('several are radios, none chosen; the press moves on with the focus', async () => {
    look.brains = [brain(), other()];
    const { a } = open({ way: 'teams' });
    const group = await screen.findByRole('group', { name: 'Brain' });
    expect(within(group).getAllByRole('radio')).toHaveLength(2);
    expect(group.querySelector(':checked')).toBeNull();
    expect(button('Use this brain')).toBeDisabled();
    await userEvent.click(screen.getByRole('radio', { name: /Intranet/ }));
    await click('Use this brain');
    expect(button('Join')).toHaveFocus();
    await click('Choose another brain');
    expect(screen.getAllByRole('radio')).toHaveLength(2);
    await userEvent.click(screen.getByRole('radio', { name: /Intranet/ }));
    await click('Use this brain');
    await click('Join');
    expect(argsOf(a, 'brain:joinFolder')).toEqual([
      { folder: other().path, via: 'folder' },
    ]);
  });
  it('a card keeps to its folder when there are more', async () => {
    look.brains = [other(), brain()];
    open(card);
    await screen.findByRole('button', { name: 'Join' });
    expect(screen.queryByRole('radio')).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Choose another brain' }),
    ).toBeNull();
  });
  it('one that cannot be joined is not picked by itself', async () => {
    look.brains = [brain({ alreadyHave: true })];
    open({ way: 'teams' });
    expect(await screen.findAllByRole('radio')).toHaveLength(1);
    // Another brain's folder may still have to be added.
    expect(
      screen.getByText(/Wait here\. Shellie sees the folder/),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio'));
    await click('Use this brain');
    expect(screen.getByRole('alert')).toHaveTextContent(HAVE);
    expect(openStep()).toHaveTextContent(/Needs you/);
    expect(screen.queryByRole('button', { name: 'Join' })).toBeNull();
    useStore.setState({
      connections: [{ id: 'c1', project: 'Webshop' } as Connection],
    });
    await click("Open the project's brains");
    expect(useStore.getState().screen).toEqual({
      kind: 'settings',
      scope: 'project',
      connectionId: 'c1',
      section: 'project-brains',
    });
  });
  it('Add project connects and comes back to the same folder', async () => {
    look.brains = [other(), brain({ connectionId: null })];
    open({ way: 'teams', from: 'get-started' });
    await userEvent.click(
      await screen.findByRole('radio', { name: /Webshop/ }),
    );
    await click('Use this brain');
    expect(
      screen.getByText('Webshop is not connected on this computer yet.'),
    ).toBeInTheDocument();
    await click('Add project');
    const at = useStore.getState().screen;
    expect(at).toEqual({
      kind: 'connect',
      from: 'get-started',
      returnTo: { kind: 'brain-join', folder: FOLDER, from: 'get-started' },
    });
    look = { ...look, brains: [other(), brain()] };
    act(() =>
      useStore.getState().go(at.kind === 'connect' ? at.returnTo! : at),
    );
    expect(await screen.findByRole('button', { name: 'Join' })).toBeEnabled();
    expect(useStore.getState().screen).toMatchObject({ folder: FOLDER });
    // Not to the guide itself, which the store has as the screen before.
    await click('Back');
    expect(useStore.getState().screen).toEqual({ kind: 'get-started' });
  });
  it('a brain this Shellie cannot read is joined to learn why', async () => {
    look.brains = [brain({ project: null, connectionId: null })];
    open(card, {
      'brain:joinFolder': () => {
        throw new Error("A colleague's Shellie is newer: update Shellie.");
      },
    });
    await click('Join');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'update Shellie',
    );
    expect(screen.queryByRole('button', { name: 'Add project' })).toBeNull();
  });
  it.each([
    ['missing', /Install OneDrive from Microsoft/, null],
    ['stopped', /OneDrive isn't running/, 'Open OneDrive'],
    ['personalOnly', /personal account only/, 'Open OneDrive'],
  ] as const)('OneDrive %s: says what to do', async (oneDrive, text, press) => {
    look.oneDrive = oneDrive;
    const { a } = open(card);
    expect(await screen.findByText(text)).toBeInTheDocument();
    if (press) {
      await click(press);
      expect(argsOf(a, 'brain:teams:open')).toEqual(['onedrive']);
    }
  });
  it.each(['missing', 'old'] as const)('git %s opens setup', async (git) => {
    look.git = git;
    open(card);
    await click('Open setup');
    expect(useStore.getState().screen).toEqual({
      kind: 'settings',
      section: 'user-computer',
    });
  });

  describe('a folder by hand', () => {
    const saw = (over: Partial<FolderInspect>): FolderInspect => ({
      synced: true,
      brain: null,
      duplicateMarker: false,
      writable: true,
      ...over,
    });
    it.each([
      ['no brain', saw({}), 'There is no shared brain in this folder.'],
      [
        'two files',
        saw({ brain: brain(), duplicateMarker: true }),
        'This folder has two brain files. Ask the person who shared it to remove the copy.',
      ],
    ])('%s', async (_, seen, text) => {
      look.brains = [];
      open(
        { way: 'teams' },
        {
          'brain:pickFolder': () => '/x',
          'brain:teams:inspect': () => seen,
        },
      );
      await click('Choose the folder myself');
      expect(await screen.findByRole('alert')).toHaveTextContent(text);
      expect(screen.queryByRole('button', { name: 'Join' })).toBeNull();
    });
    it('joins the brain in it, and is asked again until it is ready', async () => {
      look.brains = [];
      let ready = false;
      const { a } = open(
        { way: 'teams' },
        {
          'brain:pickFolder': () => '/x',
          'brain:teams:inspect': () =>
            saw({
              brain: brain({
                path: '/x/Shellie brain - Webshop',
                ready,
                connectionId: ready ? 'c1' : null,
              }),
            }),
        },
      );
      await click('Choose the folder myself');
      expect(await screen.findByText(BRINGING)).toBeInTheDocument();
      ready = true;
      look = { ...look };
      await lookAgain();
      await click('Join');
      expect(argsOf(a, 'brain:joinFolder')).toEqual([
        { folder: '/x/Shellie brain - Webshop', via: 'folder' },
      ]);
    });
  });

  describe('the join belongs to the folder', () => {
    it('shows N of M only for more than one, and Leave', async () => {
      const h = held();
      const { a } = open(card, { 'brain:joinFolder': h.answer });
      await click('Join');
      expect(screen.getByText('Joining…')).toBeInTheDocument();
      expect(screen.getByText('The join goes on.')).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: /link or a repo address/ }),
      ).toBeNull();
      act(() =>
        a.emit('brain:joinProgress', { folder: FOLDER, read: 1, of: 1 }),
      );
      expect(screen.queryByText(/\d of \d/)).toBeNull();
      act(() =>
        a.emit('brain:joinProgress', { folder: '/else', read: 7, of: 9 }),
      );
      expect(screen.queryByText(/7 of 9/)).toBeNull();
      act(() =>
        a.emit('brain:joinProgress', { folder: FOLDER, read: 3, of: 12 }),
      );
      expect(screen.getByText('3 of 12')).toBeInTheDocument();
      // OneDrive stopping does not hide it.
      look = { ...look, oneDrive: 'stopped' };
      await lookAgain();
      await lookAgain();
      expect(screen.getByText('3 of 12')).toBeInTheDocument();
    });
    it('leaving keeps it; coming back shows it and starts no second one; it opens the brain only there', async () => {
      const h = held();
      useStore.setState({ previous: { kind: 'sprint' } });
      const { a } = open(card, { 'brain:joinFolder': h.answer });
      await click('Join');
      await click('Leave');
      expect(useStore.getState().screen).toEqual({ kind: 'sprint' });
      act(() =>
        a.emit('brain:joinProgress', { folder: FOLDER, read: 2, of: 5 }),
      );
      // Also from the choice, where no folder is named.
      act(() => useStore.getState().go({ kind: 'brain-join', way: 'teams' }));
      expect(screen.getByText('2 of 5')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Join' })).toBeNull();
      await click('Leave');
      await act(async () => h.done(brainView({ id: 'joined' })));
      expect(useStore.getState().screen).toEqual({ kind: 'sprint' });
      expect(notices()).toEqual(['You have joined the Acme brain.']);
      expect(argsOf(a, 'brain:joinFolder')).toHaveLength(1);
    });
    it('opens the brain when the person is back on the guide', async () => {
      const h = held();
      open(card, { 'brain:joinFolder': h.answer });
      await click('Join');
      await click('Leave');
      act(() => useStore.getState().go({ kind: 'brain-join', ...card }));
      await act(async () => h.done(brainView({ id: 'joined' })));
      expect(useStore.getState().screen).toEqual({
        kind: 'brain',
        brainId: 'joined',
      });
      expect(notices()).toEqual([]);
    });
    it('says why it failed as main says it, also to one who left; Try again joins', async () => {
      const h = held();
      const { a } = open(card, { 'brain:joinFolder': h.answer });
      await click('Join');
      await click('Leave');
      await act(async () => h.fail(new Error('Not here yet.')));
      act(() => useStore.getState().go({ kind: 'brain-join', ...card }));
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Not here yet.',
      );
      await click('Try again');
      expect(screen.queryByRole('alert')).toBeNull();
      expect(argsOf(a, 'brain:joinFolder')).toHaveLength(2);
      await act(async () => h.fail(new Error('Still not.')));
      await screen.findByRole('alert');
      // Seen: it does not come back.
      await click('Back');
      act(() => useStore.getState().go({ kind: 'brain-join', ...card }));
      await screen.findByRole('button', { name: 'Join' });
      expect(screen.queryByRole('alert')).toBeNull();
    });
    it('goes on with first-run setup', async () => {
      useStore.setState({ connections: [{ id: 'c1' } as Connection] });
      const s = defaultSettings();
      useStore.setState({
        settings: {
          ...s,
          teamsSharing: true,
          onboarding: { ...s.onboarding, agentsCheckedAt: '2026-10-22' },
        },
      });
      open({ ...card, from: 'get-started' });
      await click('Join');
      await waitFor(() =>
        expect(useStore.getState().screen).toEqual({
          kind: 'add-repo',
          from: 'get-started',
          connectionId: 'c1',
        }),
      );
      act(() =>
        useStore.setState({
          repos: [{ id: 'r' } as Repo],
          tasks: [{ id: 't' } as never],
          screen: { kind: 'brain-join', ...card, from: 'get-started' },
        }),
      );
      await click('Join');
      await waitFor(() =>
        expect(useStore.getState().screen).toEqual({
          kind: 'brain',
          brainId: 'joined',
        }),
      );
    });
  });

  describe('the brain the person joined', () => {
    it('after a join, Back in setup shows it as joined, with the way to it', async () => {
      const s = defaultSettings();
      useStore.setState({
        connections: [{ id: 'c1' } as Connection],
        settings: {
          ...s,
          teamsSharing: true,
          onboarding: { ...s.onboarding, agentsCheckedAt: '2026-10-22' },
        },
      });
      let mine: ReturnType<typeof joinedBrain>[] = [];
      open(
        { ...card, from: 'get-started' },
        {
          'brain:list': () => mine,
          'brain:joinFolder': () => {
            mine = [joinedBrain()];
            look = { ...look, brains: [brain({ alreadyHave: true })] };
            return mine[0];
          },
        },
      );
      await click('Join');
      await waitFor(() =>
        expect(useStore.getState().screen.kind).toBe('add-repo'),
      );
      act(() => useStore.getState().back());
      expect(
        await screen.findByText('You have joined this brain.'),
      ).toBeInTheDocument();
      expect(screen.queryByText(/archive your own/)).toBeNull();
      expect(screen.queryByRole('button', { name: 'Join' })).toBeNull();
      await click('Open the brain');
      expect(useStore.getState().screen).toEqual({
        kind: 'brain',
        brainId: 'joined',
      });
    });
    it('is a radio that says joined, whatever the case and separators on Windows', async () => {
      const at = 'C:\\Users\\An\\Webshop - General\\Shellie brain - Webshop';
      look.brains = [
        brain({ path: at, alreadyHave: true }),
        other({ alreadyHave: true }),
      ];
      open(
        { way: 'teams' },
        {
          'brain:list': () => [
            joinedBrain(
              'c:/users/an/Webshop - General/Shellie brain - Webshop/',
            ),
          ],
        },
      );
      expect(
        await screen.findByRole('radio', { name: /Webshop · joined/ }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('radio', { name: /you already have a brain for it/ }),
      ).toBeInTheDocument();
      await userEvent.click(screen.getByRole('radio', { name: /joined/ }));
      await click('Use this brain');
      expect(button('Open the brain')).toHaveFocus();
      expect(button('Choose another brain')).toBeInTheDocument();
    });
  });

  describe('a join this window did not start', () => {
    it('is taken up from its progress, and opens the brain when that is there', async () => {
      let mine: ReturnType<typeof joinedBrain>[] = [];
      const { a } = open(card, { 'brain:list': () => mine });
      await screen.findByRole('button', { name: 'Join' });
      act(() =>
        a.emit('brain:joinProgress', { folder: FOLDER, read: 2, of: 9 }),
      );
      expect(screen.getByText('2 of 9')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Join' })).toBeNull();
      mine = [joinedBrain()];
      await act(async () => a.emit('brain:changed', { brainId: 'joined' }));
      await waitFor(() =>
        expect(useStore.getState().screen).toEqual({
          kind: 'brain',
          brainId: 'joined',
        }),
      );
    });
    it('asks for the brains once, however much progress comes, which keeps it waiting', async () => {
      const { a } = open(card);
      await screen.findByRole('button', { name: 'Join' });
      const asked = () =>
        a.calls.filter((c) => c.channel === 'brain:list').length;
      const before = asked();
      vi.useFakeTimers({ shouldAdvanceTime: true });
      for (let read = 0; read < 50; read++)
        await act(async () => {
          a.emit('brain:joinProgress', { folder: FOLDER, read, of: 50 });
          await vi.advanceTimersByTimeAsync(60_000);
        });
      expect(asked() - before).toBe(1);
      expect(screen.getByText('49 of 50')).toBeInTheDocument();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10 * 60_000);
      });
      expect(screen.getByRole('alert')).toHaveTextContent(/did not hear/);
    });
    it('ends when a join fails here and its project is not known', async () => {
      const { a } = open(card, {
        'brain:joinFolder': () => {
          throw new Error('No room');
        },
      });
      await screen.findByRole('button', { name: 'Join' });
      act(() =>
        a.emit('brain:joinProgress', { folder: FOLDER, read: 2, of: 9 }),
      );
      await act(() =>
        startJoin(
          { way: 'git', link: 'l' },
          'Webshop',
          { connectionId: 'c1', project: 'Webshop' },
          () => Promise.reject(new Error('Access denied')),
        ),
      );
      expect(screen.getByRole('alert')).toHaveTextContent(
        'That join did not finish. Try again.',
      );
      expect(button('Try again')).toBeInTheDocument();
    });
    it('a last word about a join that ended does not start it again', async () => {
      const { a } = open(card);
      await click('Join');
      await waitFor(() =>
        expect(useStore.getState().screen.kind).toBe('brain'),
      );
      const off = followJoins();
      act(() =>
        a.emit('brain:joinProgress', { folder: FOLDER, read: 9, of: 9 }),
      );
      off();
      act(() => useStore.getState().go({ kind: 'brain-join', ...card }));
      expect(
        await screen.findByRole('button', { name: 'Join' }),
      ).toBeInTheDocument();
    });
    it("main's refusal is a running join, not an error; silence ends it", async () => {
      open(card, {
        'brain:joinFolder': () => {
          throw new Error('This brain is being joined already');
        },
      });
      await screen.findByRole('button', { name: 'Join' });
      vi.useFakeTimers({ shouldAdvanceTime: true });
      await act(async () => button('Join').click());
      expect(screen.getByText('Joining…')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).toBeNull();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10 * 60_000);
      });
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Shellie did not hear how this join ended. Try again.',
      );
      expect(button('Try again')).toBeInTheDocument();
    });
  });

  it('the way chosen on another page gives the first control the focus', async () => {
    look.brains = [];
    open({ way: 'teams' });
    expect(
      await screen.findByRole('button', { name: 'Open Teams' }),
    ).toHaveFocus();
  });
  it('git chosen on another page gives the field the focus', () => {
    open({ way: 'git' });
    expect(screen.getByRole('textbox')).toHaveFocus();
  });

  it('Back goes to where the person came from', async () => {
    open(card);
    act(() => useStore.setState({ previous: { kind: 'sprint' } }));
    await click('Back');
    expect(useStore.getState().screen).toEqual({ kind: 'sprint' });
  });
  it('a failed look shows its message', async () => {
    open(card, {
      'brain:teams:look': () => {
        throw new Error('No look');
      },
    });
    expect(await screen.findByText('No look')).toBeInTheDocument();
  });
});
