import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Brain } from '../../../../shared/brain';
import type {
  FolderShareResult,
  TeamsLook,
} from '../../../../shared/brainShare';
import { defaultSettings } from '../../../../shared/usage';
import { BrainJoinScreen } from '../../../screens/BrainJoinScreen';
import { useStore } from '../../../store';
import { brainView } from '../../../test-helpers/brainFixture';
import {
  installFakeApi,
  type FakeHandlers,
} from '../../../test-helpers/fakeApi';
import { forgetJoins } from '../join/joinRun';
import { ShareDialog } from '../ShareDialog';
import { forgetShareWaiting } from '../share/shareWait';
import { forgetGuides } from './guideCount';

const CHANNEL = '/od/Webshop - General';
const FOLDER = `${CHANNEL}/Shellie brain - Webshop`;
const SHARED: FolderShareResult = {
  status: 'shared',
  folder: 'x',
  text: 'y',
  synced: true,
};
let look: TeamsLook;

beforeEach(() => {
  look = {
    oneDrive: 'ok',
    git: 'ok',
    gitVersion: '2.47.1',
    folders: [{ name: 'Webshop - General', path: CHANNEL, account: 'Contoso' }],
    brains: [],
  };
  forgetShareWaiting();
  forgetJoins();
  forgetGuides();
  useStore.setState({
    connections: [],
    askProgress: {},
    settings: { ...defaultSettings(), teamsSharing: true },
    screen: { kind: 'home' },
  });
});

const start = (over: FakeHandlers) => {
  const a = installFakeApi({ 'brain:teams:look': () => look, ...over });
  /** What was counted: `way kind step outcome`; also proves that no other property is sent. */
  return () =>
    a.tracked.flatMap((t) => {
      if (t.type !== 'event' || t.name !== 'brain.guide') return [];
      const { way, kind, step, outcome, ...rest } = t.props ?? {};
      expect(rest).toEqual({});
      return [[way, kind, step, outcome].join(' ')];
    });
};
const click = async (name: string) =>
  userEvent.click(await screen.findByRole('button', { name }));
const card = () =>
  render(
    <ShareDialog brain={brainView()} onClose={vi.fn()} onSources={vi.fn()} />,
  );
/** A call that ends when the test says so. */
const later = <T,>() => {
  let end!: (r: T) => void;
  let fail!: (e: Error) => void;
  const call = new Promise<T>((yes, no) => {
    end = yes;
    fail = no;
  });
  return { call, end, fail };
};
const toCheck = async () => {
  await click('Share through Teams');
  await click('Use this folder');
};

describe('where people stop in a guide', () => {
  it('the choice is no guide; changing over leaves one and opens the other', async () => {
    const counted = start({});
    const r = card();
    await screen.findByRole('button', { name: 'Share through Teams' });
    expect(counted()).toEqual([]);
    await toCheck();
    await click('Share through git instead');
    await screen.findByRole('button', { name: 'Continue' });
    r.unmount();
    expect(counted()).toEqual([
      'teams share onedrive opened',
      'teams share check left',
      'git share where opened',
      'git share where left',
    ]);
  });

  it('a share is done once, also when the card that shows it closes and opens', async () => {
    const counted = start({ 'brain:shareFolder': () => SHARED });
    const r = card();
    await toCheck();
    await click('Share in Webshop - General');
    await screen.findByText('Shared. Tell your colleagues');
    r.unmount();
    card().unmount();
    expect(counted()).toEqual([
      'teams share onedrive opened',
      'teams share check done',
    ]);
  });

  it('closed while the share goes on it counts when that ends', async () => {
    const { call, end } = later<FolderShareResult>();
    const counted = start({ 'brain:shareFolder': () => call });
    const r = card();
    await toCheck();
    await click('Share in Webshop - General');
    r.unmount();
    // opened on the share that goes on: the same opening
    card().unmount();
    expect(counted()).toEqual(['teams share onedrive opened']);
    await act(async () => end(SHARED));
    expect(counted()).toEqual([
      'teams share onedrive opened',
      'teams share check done',
    ]);
  });

  it('a share that fails while the card is closed was left; in an open card it goes on', async () => {
    const first = later<FolderShareResult>();
    const second = later<FolderShareResult>();
    const calls = [first.call, second.call];
    const counted = start({
      'brain:shareFolder': () => calls.shift() ?? SHARED,
    });
    const r = card();
    await toCheck();
    await click('Share in Webshop - General');
    await act(async () => first.fail(new Error('no')));
    expect(counted()).toEqual(['teams share onedrive opened']);
    await click('Share in Webshop - General');
    r.unmount();
    await act(async () => second.fail(new Error('no')));
    expect(counted()).toEqual([
      'teams share onedrive opened',
      'teams share check left',
    ]);
  });

  const join = () =>
    render(
      <BrainJoinScreen
        folder={FOLDER}
        way="teams"
        via="card"
        link={undefined}
      />,
    );
  const found = () => {
    look.brains = [
      {
        path: FOLDER,
        name: 'Webshop',
        project: 'Webshop',
        connectionId: 'c1',
        alreadyHave: false,
        ready: true,
      },
    ];
  };
  it('a join that ended well is done, though the guide goes at once', async () => {
    found();
    const counted = start({ 'brain:joinFolder': () => brainView() });
    const r = join();
    await click('Join');
    r.unmount();
    expect(counted()).toEqual([
      'teams join onedrive opened',
      'teams join join done',
    ]);
  });
  it('a join that fails after the person left was left, at the join', async () => {
    found();
    const { call, fail } = later<Brain>();
    const counted = start({ 'brain:joinFolder': () => call });
    const r = join();
    await click('Join');
    r.unmount();
    expect(counted()).toEqual(['teams join onedrive opened']);
    await act(async () => fail(new Error('Webshop is not here')));
    expect(counted()).toEqual([
      'teams join onedrive opened',
      'teams join join left',
    ]);
  });
  it('joining through git has its own steps', async () => {
    const counted = start({
      'brain:previewJoin': () => ({
        name: 'Acme',
        organizationUrl: 'https://dev.azure.com/acme',
        project: 'Shellie',
        connectionId: null,
        needsToken: false,
        alreadyHave: false,
      }),
    });
    const r = render(<BrainJoinScreen link="shellie://join?x" />);
    await screen.findByRole('button', { name: 'Add project' });
    r.unmount();
    expect(counted().at(-1)).toBe('git join project left');
    expect(counted()).toHaveLength(2);
  });
});
