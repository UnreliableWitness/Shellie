import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  LivePulse,
  LiveRunning,
  RunningService,
} from '../../shared/liveRunning';
import type { LiveDesign, LiveRecipe } from '../../shared/liveSteps';
import type { LiveBranch, LiveFacts } from '../../shared/liveView';
import type { LiveTold } from '../live/engine';
import type { Connection } from '../../shared/types';
import { useStore } from '../store';
import { type FakeHandlers, installFakeApi } from '../test-helpers/fakeApi';
import { LiveScreen } from './LiveScreen';

/** Drawing needs a graphics card, which a test has none of: this one only keeps what it was asked. */
const drawn = vi.hoisted(() => ({
  fails: null as Error | null,
  asked: [] as string[],
  branches: [] as unknown[],
  pulses: [] as unknown[],
  recipes: [] as unknown[],
  on: null as null | { told: (t: unknown) => void; lost: () => void },
}));
vi.mock('../live/engine', () => {
  class NoWebGpu extends Error {}
  const say =
    (what: string) =>
    (...args: unknown[]) =>
      void drawn.asked.push([what, ...args].join(' '));
  return {
    NoWebGpu,
    LiveEngine: {
      create: async (_a: unknown, _b: unknown, on: typeof drawn.on) => {
        if (drawn.fails?.message === 'no gpu') throw new NoWebGpu();
        if (drawn.fails) throw drawn.fails;
        drawn.on = on;
        return {
          setScene: () => say('scene')(),
          setPulse: (p: unknown) => drawn.pulses.push(p),
          setBranches: (b: unknown) => drawn.branches.push(b),
          follow: say('follow'),
          goTo: say('goTo'),
          showAll: say('all'),
          play: say('play'),
          seek: say('seek'),
          dispose: say('dispose'),
        };
      },
    },
  };
});
vi.mock('../live/scene', () => ({
  sceneOf: (f: unknown, _r: unknown, _w: unknown, recipe: unknown) => {
    drawn.recipes.push(recipe);
    return f;
  },
}));

const project = { id: 'c1', name: 'uw', project: 'Shop' } as Connection;
const facts = (over: Partial<LiveFacts> = {}) =>
  ({ stamp: '1', missing: [], ...over }) as LiveFacts;
const told: LiveTold = {
  status: '2 open branches.',
  tone: 'plain',
  where: '',
  at: null,
  part: 1,
  playing: false,
  canFollow: false,
  following: false,
  seesTraffic: true,
  seesBranches: true,
  codeOf: null,
};
const open = (over: FakeHandlers = {}) => {
  const { calls } = installFakeApi({
    'live:facts': async () => facts(),
    'live:branches': async () => [] as LiveBranch[],
    'live:running': async () => null,
    ...over,
  });
  return {
    ...render(<LiveScreen />),
    count: (channel: string) =>
      calls.filter((c) => c.channel === channel).length,
  };
};
const shown = async (over: Partial<LiveTold> = {}) => {
  await waitFor(() => expect(drawn.asked).toContain('scene'));
  act(() => drawn.on!.told({ ...told, ...over }));
};
const hide = (isHidden: boolean) => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(isHidden);
  document.dispatchEvent(new Event('visibilitychange'));
};

beforeEach(() => {
  Object.assign(drawn, {
    fails: null,
    asked: [],
    branches: [],
    pulses: [],
    recipes: [],
    on: null,
  });
  useStore.setState({ connections: [project], connectionId: 'c1' });
  window.matchMedia ??= (() => ({ matches: false })) as never;
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('LiveScreen', () => {
  it('says what it does until the project is read, then what happens', async () => {
    open();
    expect(screen.getByRole('status')).toHaveTextContent(
      'Reading the project…',
    );
    await shown();
    expect(screen.getByText('2 open branches.')).toBeInTheDocument();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('asks for a project when there is none', () => {
    useStore.setState({ connections: [], connectionId: null });
    open();
    expect(
      screen.getByText('Add a project to see it live.'),
    ).toBeInTheDocument();
  });

  it('says so when the computer cannot draw it, and asks for nothing', async () => {
    drawn.fails = new Error('no gpu');
    const { count } = open();
    expect(await screen.findByText(/has no WebGPU/)).toBeInTheDocument();
    expect(count('live:facts')).toBe(0);
  });

  it('names a problem of the first reading', async () => {
    open({
      'live:facts': async () => {
        throw new Error('The repository is gone.');
      },
    });
    expect(
      await screen.findByText(/could not start\. The repository is gone\./),
    ).toBeInTheDocument();
  });

  it('says what it could not get, behind the question mark', async () => {
    open({
      'live:facts': async () => facts({ missing: ['No pull requests.'] }),
    });
    await shown();
    await userEvent.click(
      screen.getByRole('button', { name: /What is on it/ }),
    );
    expect(await screen.findByText('No pull requests.')).toBeInTheDocument();
  });

  it('offers to follow only while a bot is building', async () => {
    open();
    await shown();
    expect(screen.queryByRole('button', { name: 'Follow the bot' })).toBeNull();
    act(() => drawn.on!.told({ ...told, canFollow: true }));
    await userEvent.click(
      screen.getByRole('button', { name: 'Follow the bot' }),
    );
    expect(drawn.asked).toContain('follow');
  });

  it('plays, pauses and goes back to now', async () => {
    open();
    await shown();
    expect(screen.getByRole('button', { name: 'Now' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Play 5 days' }));
    act(() => drawn.on!.told({ ...told, playing: true, at: 1_700_000_000 }));
    await userEvent.click(screen.getByRole('button', { name: 'Pause' }));
    await userEvent.click(screen.getByRole('button', { name: 'Now' }));
    expect(drawn.asked).toEqual(
      expect.arrayContaining(['play true', 'play false', 'seek 1']),
    );
  });

  it('asks nothing while the window is hidden or after leaving', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { count, unmount } = open();
    await shown();
    await vi.advanceTimersByTimeAsync(3100);
    const seen = count('live:branches');
    expect(seen).toBeGreaterThan(1);
    hide(true);
    await vi.advanceTimersByTimeAsync(3100);
    const still = count('live:branches');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(count('live:branches')).toBe(still);
    hide(false);
    await vi.advanceTimersByTimeAsync(10);
    expect(count('live:branches')).toBe(still + 1);
    unmount();
    expect(drawn.asked).toContain('dispose');
    await vi.advanceTimersByTimeAsync(70_000);
    expect(count('live:branches')).toBe(still + 1);
    expect(count('live:facts')).toBe(2);
  });

  it('draws again only when the project changed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let stamp = '1';
    const { count } = open({ 'live:facts': async () => facts({ stamp }) });
    await shown();
    await vi.advanceTimersByTimeAsync(60_100);
    expect(count('live:facts')).toBe(2);
    expect(drawn.asked.filter((a) => a === 'scene')).toHaveLength(1);
    stamp = '2';
    await vi.advanceTimersByTimeAsync(60_100);
    expect(drawn.asked.filter((a) => a === 'scene')).toHaveLength(2);
  });

  it('asks for branches only at Now', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { count } = open();
    await shown({ at: 1_700_000_000 });
    const before = count('live:branches');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(count('live:branches')).toBe(before);
    act(() => drawn.on!.told(told));
    await vi.advanceTimersByTimeAsync(1);
    expect(count('live:branches')).toBe(before + 1);
  });

  it('asks for branches only while they are on the canvas, and at once when they are again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { count } = open();
    await shown({ seesBranches: false });
    const before = count('live:branches');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(count('live:branches')).toBe(before);
    act(() => drawn.on!.told(told));
    await vi.advanceTimersByTimeAsync(1);
    expect(count('live:branches')).toBe(before + 1);
    await vi.advanceTimersByTimeAsync(3100);
    expect(count('live:branches')).toBe(before + 2);
  });

  it('says which reading it has, and keeps it when there is no other', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const asked: unknown[] = [];
    open({
      'live:facts': async (_id, _fresh, have) => {
        asked.push(have);
        return have === '1' ? null : facts({ missing: ['No pull requests.'] });
      },
    });
    await shown();
    await vi.advanceTimersByTimeAsync(120_200);
    expect(asked).toEqual([null, '1', '1']);
    expect(drawn.asked.filter((a) => a === 'scene')).toHaveLength(1);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('says so when the graphics card stops, and lets go of it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { count } = open();
    await shown();
    act(() => drawn.on!.lost());
    expect(
      screen.getByText(/graphics card stopped drawing/),
    ).toBeInTheDocument();
    expect(drawn.asked).toContain('dispose');
    const before = count('live:facts');
    await vi.advanceTimersByTimeAsync(130_000);
    expect(count('live:facts')).toBe(before);
  });

  describe('with something that runs', () => {
    const runs = (over: Partial<LiveRunning> = {}): LiveRunning => ({
      brainId: 'b1',
      environments: [
        { slug: 'dev', name: 'dev' },
        { slug: 'prod', name: 'prod' },
      ],
      slug: 'prod',
      name: 'prod',
      asks: true,
      services: [],
      systems: [],
      missing: ['It shows 24 of 30.'],
      ...over,
    });
    const from = new Date(2026, 11, 30, 10, 5).getTime() / 1000;
    const pulse = (over: Partial<LivePulse> = {}): LivePulse => ({
      slug: 'prod',
      from,
      to: from + 600,
      services: {},
      routes: {},
      calls: {},
      problem: null,
      ...over,
    });
    beforeEach(() => localStorage.clear());

    it('says of when the figures are, and keeps to the environment that was chosen', async () => {
      const { calls } = installFakeApi({
        'live:facts': async () => facts(),
        'live:branches': async () => [] as LiveBranch[],
        'live:running': async (_id, slug) =>
          runs(slug ? { slug, name: slug } : {}),
        'live:pulse': async (_id, slug) => pulse({ slug }),
      });
      const { unmount } = render(<LiveScreen />);
      await shown();
      expect(
        await screen.findByText('Figures of 10:05 to 10:15.'),
      ).toBeInTheDocument();
      expect(drawn.pulses.at(-1)).toMatchObject({ slug: 'prod' });
      await userEvent.selectOptions(
        screen.getByRole('combobox', { name: 'Environment' }),
        'dev',
      );
      await waitFor(() =>
        expect(drawn.pulses.at(-1)).toMatchObject({ slug: 'dev' }),
      );
      unmount();
      render(<LiveScreen />);
      await waitFor(() =>
        expect(
          calls.filter((c) => c.channel === 'live:running').at(-1)!.args,
        ).toEqual(['c1', 'dev']),
      );
    });

    it('asks for no figures without a yes, and says where to give it', async () => {
      const { count } = open({
        'live:running': async () => runs({ asks: false }),
      });
      await shown();
      expect(screen.getByText(/is not read here/)).toBeInTheDocument();
      expect(count('live:pulse')).toBe(0);
      const go = vi.fn();
      useStore.setState({ go });
      await userEvent.click(
        screen.getByRole('button', { name: 'Read its traffic' }),
      );
      expect(go).toHaveBeenCalledWith({
        kind: 'brain',
        brainId: 'b1',
        focus: 'sources',
        source: 'azure',
      });
    });

    it('says why there are no figures and draws none', async () => {
      open({
        'live:running': async () => runs(),
        'live:pulse': async () =>
          pulse({ problem: 'This computer is not signed in to Azure.' }),
      });
      await shown();
      expect(
        await screen.findByText(/not signed in to Azure/),
      ).toBeInTheDocument();
      expect(drawn.pulses.at(-1)).toBeNull();
    });

    it('says of how many services nobody said whose code it is, and offers to', async () => {
      const service = (
        name: string,
        code: RunningService['code'],
      ): RunningService => ({
        key: `service ${name}`,
        name,
        usual: null,
        logs: true,
        routes: [],
        otherRoutes: 0,
        moreRoutes: [],
        page: null,
        calls: [],
        code,
      });
      open({
        'live:running': async () =>
          runs({
            services: [
              service('orders', { is: 'unknown' }),
              service('mailer', { is: 'not-ours' }),
            ],
          }),
        'live:pulse': async () => pulse(),
      });
      await shown();
      expect(
        screen.getByText('Nobody said yet which code runs in 1 service.'),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Say which code runs where' }),
      ).toBeInTheDocument();
      act(() => drawn.on!.told({ ...told, codeOf: 'orders' }));
      expect(
        screen.getByRole('button', { name: 'Say where the code of orders is' }),
      ).toBeInTheDocument();
    });

    it('says what stands out, goes there, and has the work behind a button', async () => {
      const usual = { perDay: 1440, ms: 50, fails: 1, quiet: false };
      open({
        'live:running': async () =>
          runs({
            services: [
              {
                key: 'service web',
                name: 'web',
                usual,
                logs: true,
                routes: [],
                otherRoutes: 0,
                moreRoutes: [],
                page: null,
                calls: [],
                code: { is: 'not-ours' },
              },
            ],
          }),
        'live:pulse': async () =>
          pulse({
            services: { 'service web': { times: 100, failed: 30, ms: 50 } },
          }),
      });
      await shown();
      await userEvent.click(
        await screen.findByRole('button', { name: /web fails more/ }),
      );
      expect(drawn.asked).toContain('goTo service web');
      expect(screen.queryByRole('slider')).toBeNull();
      await userEvent.click(
        screen.getByRole('button', { name: 'Show the work' }),
      );
      expect(screen.getByRole('slider')).toBeInTheDocument();
      expect(screen.queryByText('What stands out')).toBeNull();
    });

    describe('with a design', () => {
      const recipe = (at: string): LiveRecipe => ({
        version: 1,
        at,
        steps: [],
        names: {},
        knew: [],
      });
      const design = (over: Partial<LiveDesign> = {}): LiveDesign => ({
        ready: true,
        runsOn: 'Claude Code · Sonnet',
        work: null,
        problem: null,
        kept: null,
        made: null,
        since: { services: 0, routes: 0 },
        ...over,
      });
      const start = async (first: LiveDesign) => {
        let is = first;
        const asked: unknown[][] = [];
        const does =
          (what: string, next: () => LiveDesign) =>
          async (...args: unknown[]) => {
            asked.push([what, ...args]);
            is = next();
          };
        open({
          'live:running': async () => runs(),
          'live:pulse': async () => pulse(),
          'live:design': async () => is,
          'live:design:start': does('start', () => design({ work: 'running' })),
          'live:design:stop': does('stop', () => design()),
          'live:design:keep': does('keep', () => design({ kept: is.made })),
          'live:design:drop': does('drop', () => design({ kept: is.kept })),
          'live:design:off': does('off', () => design()),
        });
        await shown();
        return asked;
      };
      const press = async (name: string) =>
        userEvent.click(await screen.findByRole('button', { name }));

      it('says what it takes before an agent runs, and can stop it', async () => {
        const asked = await start(design());
        await press('Design this view');
        expect(asked).toEqual([]);
        expect(screen.getByText(/Claude Code · Sonnet reads/)).toBeVisible();
        await press('Start');
        expect(asked).toEqual([['start', 'c1', '']]);
        expect(
          await screen.findByText('An agent is designing this view…'),
        ).toBeInTheDocument();
        await press('Stop');
        expect(
          await screen.findByRole('button', { name: 'Design this view' }),
        ).toBeEnabled();
      });

      it('shows a new one beside how it was, and keeps the one that is seen', async () => {
        const asked = await start(
          design({ made: recipe('2'), kept: recipe('1') }),
        );
        await screen.findByText(/This is the new design/);
        await waitFor(() => expect(drawn.recipes.at(-1)).toEqual(recipe('2')));
        await press('Show how it was');
        await waitFor(() => expect(drawn.recipes.at(-1)).toEqual(recipe('1')));
        expect(screen.queryByRole('button', { name: 'Keep it' })).toBeNull();
        await press('Show the new design');
        await press('Keep it');
        expect(asked).toEqual([['keep', 'c1', '2']]);
        await screen.findByRole('button', { name: 'Design again' });
        expect(drawn.recipes.at(-1)).toEqual(recipe('2'));
        await press('Take it off');
        await waitFor(() => expect(drawn.recipes.at(-1)).toBeNull());
      });

      it('takes along what should be different, and tells what changed since', async () => {
        const asked = await start(
          design({ kept: recipe('1'), since: { services: 2, routes: 1 } }),
        );
        expect(
          await screen.findByText(
            'Since it was designed, 2 services came and 1 route went or got another name.',
          ),
        ).toBeInTheDocument();
        await press('Design again');
        await userEvent.type(
          screen.getByRole('textbox', { name: 'What should be different' }),
          'Split paying',
        );
        await press('Start');
        expect(asked).toEqual([['start', 'c1', 'Split paying']]);
      });

      it('says why there is none', async () => {
        await start(design({ ready: false, problem: 'It found no steps.' }));
        expect(
          await screen.findByRole('button', { name: 'Design this view' }),
        ).toBeDisabled();
        expect(screen.getByText('It found no steps.')).toBeInTheDocument();
        expect(screen.getByText(/update them first/)).toBeInTheDocument();
      });
    });

    it('asks for no code when it is known of every service', async () => {
      open({
        'live:running': async () => runs(),
        'live:pulse': async () => pulse(),
      });
      await shown();
      expect(screen.queryByText(/Nobody said yet/)).toBeNull();
    });

    it('shows the code when what runs cannot be read', async () => {
      open({
        'live:running': async () => {
          throw new Error('held');
        },
      });
      await shown();
      expect(screen.queryByText(/Figures/)).toBeNull();
    });
  });
});
