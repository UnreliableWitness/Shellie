import {
  act,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BuildLive, BuildLiveChange } from '../../../shared/buildLive';
import { FOLLOW_MS, type BuildView } from '../../../shared/buildView';
import { useStore } from '../../store';
import {
  BUILD_TASK,
  liveSamples,
  sampleBuild,
  type LiveSample,
} from '../../test-helpers/buildFixtures';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { BuildSteps } from './BuildSteps';
import { counted, lastOfAgent, quietWords } from './liveWords';
import { COUNT_MS, useChangedCounts } from './useBuildLive';

const P = 'c1';
const COUNTS = [
  { workspaceId: 'home', files: 1, added: 120, removed: 30 },
  { workspaceId: 'web', files: 1, added: 4, removed: 4 },
];

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => vi.useRealTimers());

const show = async (b: BuildView, live: BuildLive | null = null) => {
  const api = installFakeApi({
    ...(live ? { 'build:log': () => live } : {}),
    'review:counts': () => COUNTS,
  });
  const page = (x: BuildView) => (
    <BuildSteps project={P} b={x} clear={null} hasUse />
  );
  const { unmount, rerender } = render(page(b));
  await act(async () => {});
  return {
    ...api,
    unmount,
    turn: (x: BuildView) => rerender(page(x)),
    asked: () =>
      api.calls.filter((c) => c.channel === 'build:log').map((c) => c.args[2]),
    change: (c: Partial<BuildLiveChange>) =>
      act(() =>
        api.emit('build:live', {
          project: P,
          buildId: b.id,
          seq: 2,
          now: live?.now ?? null,
          lines: [],
          ...c,
        }),
      ),
  };
};
const showSample = (name: LiveSample) => {
  const { b, live } = liveSamples()[name];
  return show(b, live);
};
const log = () => screen.getByRole('region', { name: 'The lines of the log' });
const output = () => screen.queryByRole('region', { name: 'What it prints' });

describe('what goes on now', () => {
  it.each<[LiveSample, string, string]>([
    ['worktree', 'Making the worktree', 'Making the task'],
    ['setup', 'Running the project’s setup', 'Making the task'],
    [
      'testsBefore',
      'Running the tests before the change in shop-web',
      'Making the task',
    ],
    ['firstRound', 'The builder works', 'Building'],
    ['check', 'Running the tests in shop-api', 'Building'],
    ['tidy', 'Tidying up the change', 'Building'],
    ['review', 'Waiting for the reviewer’s first word', 'Reviewing'],
  ])('%s: is said in its step, with since when', async (name, says, step) => {
    await showSample(name);
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent(says);
    // Only the phase is read out, not the time that counts.
    expect(status).not.toHaveTextContent(/\d s|min/);
    const row = status.closest('li')!;
    expect(within(row).getByRole('heading', { level: 3 })).toHaveTextContent(
      step,
    );
    expect(within(row).getByText(/^\d+ (s|min \d\d s)/)).toBeVisible();
  });

  it('counts by itself, and says how long it may take', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-23T15:00:00.000Z') });
    await showSample('testsBefore');
    expect(screen.getByText('4 min 00 s, at most 30 min')).toBeVisible();
    act(() => vi.advanceTimersByTime(3000));
    expect(screen.getByText('4 min 03 s, at most 30 min')).toBeVisible();
  });

  it('says how long tidying up may take, what the agent said, and what is counted', async () => {
    await showSample('tidy');
    expect(screen.getByText(/min \d\d s, at most 20 min$/)).toBeVisible();
    expect(
      screen.getAllByText(/There is a helper that rounds/)[0],
    ).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: /What it used/ }));
    expect(screen.getByText(/^Building, with the tidying up:/)).toBeVisible();
  });

  it('says it when nothing new came, with what happens then', async () => {
    await showSample('quiet');
    expect(
      screen.getByText(
        'Nothing new for 3 min. After 10 min without a word Shellie stops the agent and tries again later.',
      ),
    ).toBeVisible();
    const now = liveSamples(0).quiet.live.now!;
    expect(
      quietWords({ ...now, heardAt: new Date(-59_000).toISOString() }, 0),
    ).toBeNull();
    expect(quietWords({ ...now, quietMs: null }, 0)).toBe(
      'Nothing new for 3 min. Shellie waits for what it runs, at most 60 min in all.',
    );
    expect(quietWords({ ...now, spoken: false }, 0)).toMatch(
      /After 10 min without a word/,
    );
    expect(quietWords({ ...now, what: 'direction' }, 0)).toMatch(
      /After 10 min without a word/,
    );
    // Making a worktree has a time of its own; what comes before it has that of the whole setup.
    expect(quietWords({ ...now, what: 'worktree', quietMs: 300_000 }, 0)).toBe(
      'Nothing new for 3 min. Git may take 5 min; then Shellie ends it and the build fails.',
    );
    expect(quietWords({ ...now, what: 'worktree', quietMs: null }, 0)).toBe(
      'Nothing new for 3 min. It may take 60 min; then Shellie ends it and the build fails.',
    );
  });

  it('has that also while it takes in what a person decided', () => {
    const { lines, now } = liveSamples(0).firstRound.live;
    const last = lastOfAgent(lines, now!);
    expect(last.did).not.toBeNull();
    expect(lastOfAgent(lines, { ...now!, what: 'direction' })).toEqual(last);
  });

  it('has what the agent did and said last', async () => {
    await showSample('firstRound');
    const box = screen.getByRole('status').closest('li')!;
    expect(
      within(box).getByText('npm test -- --run basket/discount.test.ts'),
    ).toBeVisible();
    expect(
      within(box).getByText(/^“The basket makes a new object/),
    ).toBeVisible();
  });

  it('is nothing for a build that waits or is over, of which nothing is asked', async () => {
    for (const name of ['waitsPaused', 'ready'] as const) {
      const { unmount } = await show(sampleBuild(name));
      expect(screen.queryByRole('status')).toBeNull();
      unmount();
    }
    const { asked } = await show(sampleBuild('ready'));
    expect(asked()).toEqual([]);
  });

  it('is about the pull requests while they are opened', async () => {
    const live = liveSamples().worktree.live;
    installFakeApi({
      'build:log': () => ({ ...live, now: { ...live.now, what: 'pulls' } }),
      'review:counts': () => COUNTS,
    });
    render(
      <BuildSteps
        project={P}
        b={sampleBuild('ready')}
        clear={null}
        isOpening
      />,
    );
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Opening the pull requests',
    );
  });
});

describe('its output', () => {
  it('is there with the command, live, and not read out', async () => {
    const { change } = await showSample('testsBefore');
    expect(screen.getByText('$ npm test')).toBeVisible();
    expect(output()).toHaveTextContent('src/basket/part-0.test.ts');
    expect(
      output()!.closest('[aria-live], [role=status], [role=log]'),
    ).toBeNull();
    change({
      output: { command: 'npm test', terminalId: null, lines: ['x 1'] },
    });
    expect(output()).toHaveTextContent(/^x 1$/);
    // Left out: as it was.
    change({ seq: 3 });
    expect(output()).toHaveTextContent(/^x 1$/);
    change({ seq: 4, output: null });
    expect(output()).toBeNull();
  });

  it('of the Setup tab opens that tab', async () => {
    const openTab = vi.fn();
    useStore.setState({ openTab });
    await showSample('setup');
    await userEvent.click(
      screen.getByRole('button', { name: 'Open the Setup tab' }),
    );
    expect(openTab).toHaveBeenCalledWith(BUILD_TASK, 'setup-tab');
  });

  it('stays at its end only while the reader is there', async () => {
    const { change } = await showSample('testsBefore');
    const el = output()!;
    Object.defineProperty(el, 'scrollHeight', { value: 1000 });
    Object.defineProperty(el, 'clientHeight', { value: 200 });
    const print = (seq: number) =>
      change({
        seq,
        output: { command: 'npm test', terminalId: null, lines: [`${seq}`] },
      });
    print(2);
    expect(el.scrollTop).toBe(1000);
    el.scrollTop = 300;
    act(() => void el.dispatchEvent(new Event('scroll', { bubbles: true })));
    print(3);
    expect(el.scrollTop).toBe(300);
    el.scrollTop = 800;
    act(() => void el.dispatchEvent(new Event('scroll', { bubbles: true })));
    print(4);
    expect(el.scrollTop).toBe(1000);
  });
});

describe('a reader who scrolled up in the output', () => {
  const lines = (from: number) =>
    Array.from({ length: 200 }, (_, i) => `line ${from + i}`);
  const out = (from: number, command = 'npm test') => ({
    output: { command, terminalId: null, lines: lines(from) },
  });
  const scrollTo = (el: HTMLElement, top: number) => {
    el.scrollTop = top;
    act(() => void el.dispatchEvent(new Event('scroll', { bubbles: true })));
  };

  it('keeps the lines that are shown, and gets the new ones at the end', async () => {
    const { change } = await showSample('testsBefore');
    const el = output()!;
    Object.defineProperty(el, 'scrollHeight', { value: 1000 });
    Object.defineProperty(el, 'clientHeight', { value: 200 });
    change({ seq: 2, ...out(1) });
    scrollTo(el, 300);
    change({ seq: 3, ...out(51) });
    expect(el.textContent).toMatch(/^line 1\n/);
    expect(el.scrollTop).toBe(300);
    scrollTo(el, 800);
    expect(el.textContent).toMatch(/^line 51\n/);
    expect(el.scrollTop).toBe(1000);
  });

  it('is at the end again for the next command', async () => {
    const { change } = await showSample('testsBefore');
    const el = output()!;
    Object.defineProperty(el, 'scrollHeight', { value: 1000 });
    Object.defineProperty(el, 'clientHeight', { value: 200 });
    scrollTo(el, 300);
    change({ seq: 2, ...out(7, 'npm run lint') });
    expect(output()!.textContent).toMatch(/^line 7\n/);
  });
});

describe('the log', () => {
  it('is open while the build goes on, the newest last, and a change takes the place of its line', async () => {
    const { change } = await showSample('check');
    const rows = within(log()).getAllByRole('listitem');
    expect(rows[0]).toHaveTextContent(
      /^\d\d:\d\d:\d\dShellieMaking the worktree1 min 35 s$/,
    );
    expect(rows.at(-1)).toHaveTextContent(
      /Running the tests in shop-api.*now$/,
    );
    const last = liveSamples().check.live.lines.at(-1)!;
    change({
      lines: [
        {
          ...last,
          open: undefined,
          text: 'The tests in shop-api: 414 passed',
          ms: 65_000,
        },
        {
          ...last,
          n: last.n + 1,
          open: undefined,
          kind: 'mark',
          text: 'Round 1 passed the check',
        },
      ],
    });
    const after = within(log()).getAllByRole('listitem');
    expect(after).toHaveLength(rows.length + 1);
    expect(after.at(-2)).toHaveTextContent(/414 passed1 min 05 s$/);
  });

  it('that a person closed stays closed for that build', async () => {
    const first = await showSample('check');
    await userEvent.click(
      screen.getByRole('button', { name: 'Close the log' }),
    );
    first.unmount();
    await showSample('check');
    expect(
      screen.queryByRole('region', { name: 'The lines of the log' }),
    ).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Open the log' }));
    expect(log()).toBeVisible();
  });

  it('stays open when the build ends under who reads it', async () => {
    const { b, live } = liveSamples().check;
    const { turn } = await show(b, live);
    turn({ ...sampleBuild('ready'), id: b.id });
    await act(async () => {});
    expect(log()).toBeVisible();
  });

  it('of a build that is over is read when it is opened, once', async () => {
    const { lines } = liveSamples().check.live;
    const { asked } = await show(sampleBuild('ready'), {
      seq: 1,
      now: null,
      output: null,
      lines: lines.map((l) => ({ ...l, at: null })),
      going: false,
    });
    expect(asked()).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: 'Open the log' }));
    await waitFor(() => expect(log()).toBeVisible());
    expect(asked()).toEqual([undefined]);
    expect(screen.getByText(/^The lines without a time/)).toBeVisible();
  });
});

describe('the following', () => {
  it('begins with the page, is told again, and ends with it', async () => {
    vi.useFakeTimers();
    const { asked, unmount } = await showSample('check');
    expect(asked()).toEqual([true]);
    await act(async () => void vi.advanceTimersByTime(FOLLOW_MS / 2));
    expect(asked()).toEqual([true, true]);
    unmount();
    expect(asked()).toEqual([true, true, false]);
  });

  it('loses nothing that comes while it is read, and takes nothing of another build', async () => {
    const { b, live } = liveSamples().check;
    let answer: (l: BuildLive) => void = () => undefined;
    const api = installFakeApi({
      'build:log': () => new Promise<BuildLive>((r) => (answer = r)),
      'review:counts': () => COUNTS,
    });
    render(<BuildSteps project={P} b={b} clear={null} />);
    const line = { ...live.lines[0], n: 99, text: 'Came meanwhile' };
    const change = { project: P, buildId: b.id, now: live.now, lines: [line] };
    act(() => {
      api.emit('build:live', { ...change, seq: 2 });
      api.emit('build:live', {
        ...change,
        buildId: 'other',
        seq: 3,
        lines: [{ ...line, n: 100, text: 'Of another' }],
      });
    });
    await act(async () => answer(live));
    expect(log()).toHaveTextContent('Came meanwhile');
    expect(log()).not.toHaveTextContent('Of another');
  });
});

describe('what was done so far', () => {
  it('has the use, the files with + and − over all repos, and how long the finished steps took', async () => {
    const { calls } = await showSample('check');
    const text = screen.getByText('So far').parentElement!;
    expect(text).toHaveTextContent('1.9M tokens');
    expect(text).toHaveTextContent('2 files changed, +124 −34');
    // The lean count, never the whole Changes listing.
    expect(calls.some((c) => c.channel === 'review:files')).toBe(false);
    expect(
      screen.getByText(
        /worktree and setup 7 min, tests before the change 4 min/,
      ),
    ).toBeVisible();
  });

  it('has the largest context, with what it was in each part behind the ?', async () => {
    installFakeApi({ 'review:counts': () => COUNTS });
    const { b } = liveSamples().check;
    const peaks = { understand: 61_200, build: 142_400 };
    render(
      <BuildSteps
        project={P}
        b={{ ...b, used: { ...b.used, peaks } }}
        clear={null}
      />,
    );
    expect(screen.getByText('So far').parentElement!).toHaveTextContent(
      'largest context 142K tokens',
    );
    await userEvent.click(
      screen.getByRole('button', { name: /largest context/i }),
    );
    expect(
      screen.getByText('Finding the cause: 61K tokens. Building: 142K tokens.'),
    ).toBeVisible();
  });

  it('counts the files again after a while, and not out of sight', async () => {
    vi.useFakeTimers();
    const { calls } = await showSample('check');
    const counts = () =>
      calls.filter((c) => c.channel === 'review:counts').length;
    expect(counts()).toBe(1);
    await act(async () => void vi.advanceTimersByTime(COUNT_MS));
    expect(counts()).toBe(2);
    const seen = vi.spyOn(document, 'visibilityState', 'get');
    seen.mockReturnValue('hidden');
    await act(async () => void vi.advanceTimersByTime(COUNT_MS * 3));
    expect(counts()).toBe(2);
    seen.mockRestore();
  });

  it('counts once without ticks even when the window is hidden', async () => {
    installFakeApi({ 'review:counts': () => COUNTS });
    const seen = vi.spyOn(document, 'visibilityState', 'get');
    seen.mockReturnValue('hidden');
    const { result } = renderHook(() =>
      useChangedCounts('t1', '2:done', false),
    );
    await waitFor(() => expect(result.current).toEqual(COUNTS));
    seen.mockRestore();
  });
});

it('counts in seconds, minutes and hours', () => {
  expect([0, 42_400, 245_000, 3_840_000].map(counted)).toEqual([
    '0 s',
    '42 s',
    '4 min 05 s',
    '1 h 04 min',
  ]);
});
