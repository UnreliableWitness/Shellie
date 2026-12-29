import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type { BotsView } from '../../../shared/botView';
import type { BrainView } from '../../../shared/brain';
import { defaultDreaming } from '../../../shared/dreams';
import type { HomeSnapshot } from '../../../shared/home';
import type { Connection, TaskView } from '../../../shared/types';
import {
  type AppSettings,
  defaultSettings,
  type OfferId,
} from '../../../shared/usage';
import { offerNow } from '../../home/offers';
import { HomeScreen } from '../../screens/HomeScreen';
import { useStore } from '../../store';
import { botsView } from '../../test-helpers/botFixtures';
import { brainView } from '../../test-helpers/brainFixture';
import { viewOf } from '../../test-helpers/dreamFixtures';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { OfferBand } from './OfferBand';

const dreams = viewOf({ settings: defaultDreaming() });
const bots = botsView({ bots: [], addable: ['triage', 'keeper'] });
const item = (tags: string[] = [], originalEstimate: number | null = null) => ({
  id: '7',
  type: 'Issue',
  title: 'Login loop',
  state: 'To Do',
  areaPath: '',
  iterationPath: '',
  assignedTo: null,
  url: '',
  project: null,
  tags,
  remainingWork: null,
  originalEstimate,
  completedWork: null,
});
const facts = {
  project: { id: 'c1', name: 'Shellie' },
  hasBrain: true,
  toShare: 'b1' as string | null,
  isBrainAnswered: false,
  answered: ['colleague' as const] as OfferId[],
  finished: 1,
  items: [item()],
  dreams,
  bots,
};

describe('offerNow', () => {
  it('offers dreaming first, then the Triage bot, each until it is answered', () => {
    expect(offerNow(facts)?.id).toBe('dreaming');
    expect(
      offerNow({ ...facts, answered: ['colleague', 'dreaming'] })?.id,
    ).toBe('triage');
    expect(
      offerNow({ ...facts, answered: ['colleague', 'dreaming', 'triage'] }),
    ).toBeNull();
  });

  it('a project without a brain comes first, until it is answered for that project', () => {
    const none = {
      ...facts,
      hasBrain: false,
      toShare: null,
      answered: [],
    };
    expect(offerNow(none)).toEqual({
      id: 'brain',
      title: 'Shellie has no brain yet',
      text: 'Every task reads the brain of its project, and every finished task adds to it.',
      act: 'Create brain',
      to: { kind: 'brain-new', from: 'settings', connectionId: 'c1' },
    });
    // Without a brain there is none to share.
    expect(offerNow({ ...none, isBrainAnswered: true })?.id).not.toBe(
      'colleague',
    );
  });

  it('sharing comes with the first finished task, for a brain that is not shared', () => {
    const fresh = { ...facts, answered: [] };
    expect(offerNow(fresh)).toEqual({
      id: 'colleague',
      title: 'Work with colleagues?',
      text: 'They can use the same brain: what your tasks teach it helps theirs.',
      act: 'Share the brain',
      to: { kind: 'brain', brainId: 'b1', focus: 'home', share: true },
    });
    expect(offerNow({ ...fresh, finished: 0 })?.id).toBe('triage');
    expect(offerNow({ ...fresh, toShare: null })?.id).toBe('dreaming');
  });

  it('no dreaming without a finished task, without a brain, or when it was ever used', () => {
    const no = { ...facts, items: [] };
    expect(offerNow({ ...no, finished: 0 })).toBeNull();
    expect(offerNow({ ...no, dreams: null })).toBeNull();
    for (const patch of [
      { with: null },
      { settings: { ...defaultDreaming(), enabled: true } },
      {
        switchedOff: {
          at: '2026-12-01T00:00:00Z',
          repoId: '',
          chosen: 'a',
          answered: 'b',
        },
      },
      { running: { repoId: 'r1', startedAt: 1, step: 'reading' as const } },
    ])
      expect(offerNow({ ...no, dreams: { ...dreams, ...patch } })).toBeNull();
  });

  it('counts only items without a size and without an estimate', () => {
    const no = { ...facts, finished: 0 };
    expect(
      offerNow({
        ...no,
        items: [item(), item(['size-m']), item([], 4), item(['web'])],
      })?.title,
    ).toBe('2 items of yours in this sprint have no size');
    expect(offerNow({ ...no, items: [item(['size-s'])] })).toBeNull();
  });

  it('no Triage bot when the project has one, or no brain', () => {
    const no = { ...facts, finished: 0 };
    expect(offerNow({ ...no, bots: { ...bots, addable: [] } })).toBeNull();
    expect(offerNow({ ...no, bots: null })).toBeNull();
  });
});

const snapshot: HomeSnapshot = {
  version: 1,
  builtAt: '',
  connections: [
    {
      connectionId: 'c1',
      name: 'uw',
      project: 'Shellie',
      provider: 'azure-devops',
      status: 'ok',
      error: null,
      fetchedAt: null,
      sprints: [
        {
          iterationId: 'i1',
          name: 'Sprint 1',
          path: '',
          startDate: null,
          finishDate: null,
          items: [item()],
        },
      ],
      sprintsError: null,
      reviews: [],
      teamReviews: [],
      myPrs: [],
      prsError: null,
    },
  ],
};

describe('OfferBand', () => {
  const settings = (): AppSettings => {
    const s = defaultSettings();
    return {
      ...s,
      offersAnswered: ['colleague'],
      onboarding: { ...s.onboarding, dismissedAt: '2026-12-01T00:00:00Z' },
    };
  };
  let kept: AppSettings;
  const brain = brainView({ id: 'b1', connectionId: 'c1', project: 'Shellie' });
  const show = (
    over: { bots?: BotsView; page?: boolean; brains?: BrainView[] } = {},
  ) => {
    installFakeApi({
      'brain:list': () => over.brains ?? [brain],
      'settings:get': () => kept,
      'settings:save': (next) => {
        kept = next as AppSettings;
        return kept;
      },
      'home:get': () => snapshot,
      'dream:get': () => dreams,
      'bot:get': () => over.bots ?? bots,
    });
    return render(
      over.page ? <HomeScreen /> : <OfferBand snapshot={snapshot} />,
    );
  };
  beforeEach(() => {
    kept = settings();
    useStore.setState({
      settings: kept,
      connections: [
        {
          id: 'c1',
          provider: 'azure-devops',
          project: 'Shellie',
        } as Connection,
      ],
      connectionId: 'c1',
      repos: [],
      tasks: [
        { id: 't1', connectionId: 'c1', repoId: 'r1', status: 'done' },
      ] as TaskView[],
      screen: { kind: 'home' },
    });
  });

  it('Not now is kept, and no other offer takes its place on this visit', async () => {
    const { unmount } = show();
    await screen.findByText('Your first task is finished');
    await userEvent.click(screen.getByRole('button', { name: 'Not now' }));
    await waitFor(() =>
      expect(kept.offersAnswered).toEqual(['colleague', 'dreaming']),
    );
    expect(screen.queryByRole('button', { name: 'Not now' })).toBeNull();
    expect(useStore.getState().screen).toEqual({ kind: 'home' });
    unmount();
    // The next visit has the next one, and it never says the first again.
    show();
    await screen.findByText('1 item of yours in this sprint has no size');
    await userEvent.click(screen.getByRole('button', { name: 'Open Bots' }));
    expect(useStore.getState().screen).toEqual({ kind: 'bots' });
    await waitFor(() =>
      expect(kept.offersAnswered).toEqual(['colleague', 'dreaming', 'triage']),
    );
  });

  it('its button opens the setup and starts nothing', async () => {
    show();
    await userEvent.click(
      await screen.findByRole('button', { name: 'Set up dreaming' }),
    );
    expect(useStore.getState().screen).toEqual({ kind: 'dream-setup' });
    await waitFor(() =>
      expect(kept.offersAnswered).toEqual(['colleague', 'dreaming']),
    );
  });

  it('offers a brain per project: an answer for one says nothing of another', async () => {
    kept = { ...kept, brainOfferAnswered: ['c9'] };
    useStore.setState({ settings: kept });
    show({ brains: [] });
    await screen.findByText('Shellie has no brain yet');
    await userEvent.click(screen.getByRole('button', { name: 'Not now' }));
    await waitFor(() => expect(kept.brainOfferAnswered).toEqual(['c9', 'c1']));
    expect(kept.offersAnswered).toEqual(['colleague']);
  });

  it('an archived brain is a brain, and there is none to share', async () => {
    kept = { ...kept, offersAnswered: [] };
    useStore.setState({ settings: kept });
    show({ brains: [{ ...brain, archived: true }] });
    expect(
      await screen.findByText('Your first task is finished'),
    ).toBeInTheDocument();
  });

  it('offers no brain when the brains could not be read', async () => {
    installFakeApi({
      'brain:list': () => {
        throw new Error('no');
      },
      'dream:get': () => dreams,
      'bot:get': () => bots,
    });
    render(<OfferBand snapshot={snapshot} />);
    await act(async () => {});
    expect(screen.queryByText(/has no brain yet/)).toBeNull();
  });

  it('says nothing until it knows whether there is a brain', async () => {
    let answer: (b: BrainView[]) => void = () => undefined;
    installFakeApi({
      'brain:list': () =>
        new Promise<BrainView[]>((resolve) => {
          answer = resolve;
        }),
      'dream:get': () => dreams,
      'bot:get': () => bots,
    });
    render(<OfferBand snapshot={snapshot} />);
    await act(async () => {});
    expect(screen.queryByRole('button', { name: 'Not now' })).toBeNull();
    await act(async () => answer([brain]));
    expect(
      await screen.findByText('Your first task is finished'),
    ).toBeInTheDocument();
  });

  it('waits until the first steps are done or put away', async () => {
    kept = { ...kept, onboarding: { ...kept.onboarding, dismissedAt: null } };
    useStore.setState({ settings: kept });
    show({ page: true });
    await screen.findByRole('region', { name: 'Get started' });
    expect(screen.queryByRole('button', { name: 'Not now' })).toBeNull();
    // Put away: the offer takes its place.
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(
      await screen.findByRole('button', { name: 'Not now' }),
    ).toBeInTheDocument();
  });
});
