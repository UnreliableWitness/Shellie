import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BuildView } from '../../../shared/buildView';
import { BotRunScreen } from '../../screens/BotRunScreen';
import { useStore } from '../../store';
import {
  implementerCard,
  implementRun,
  botsView,
} from '../../test-helpers/botFixtures';
import {
  BUILD_SAMPLES,
  BUILD_TASK,
  sampleBuild,
  sampleBuilding,
} from '../../test-helpers/buildFixtures';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { activateProject, PROJECT_ID } from '../../test-helpers/project';
import { buildButtons, buildHead, buttonWords } from './buildWords';

const P = PROJECT_ID;

beforeEach(() => {
  useStore.setState({
    screen: { kind: 'bot-run', runId: 'im1' },
    previous: null,
    notices: [],
    tasks: [],
    selectedTaskId: null,
    tabByTask: {},
  });
  activateProject();
});

type Extra = Parameters<typeof installFakeApi>[0];
/** Opens the page of the run; `listed` false: the build comes with its run only, as after a long time. */
const open = async (b: BuildView, extra: Extra = {}, listed = true) => {
  const now = { b };
  const api = installFakeApi({
    'bot:run': () => ({
      run: implementRun({ result: 'clear' }),
      bot: implementerCard().bot,
      itemUrl: 'https://dev.azure.com/acme/Shop/_workitems/edit/1423',
      build: now.b,
    }),
    'bot:get': () =>
      botsView({
        bots: [implementerCard()],
        builds: listed ? [now.b] : [],
        building: sampleBuilding([now.b]),
      }),
    'bot:log': () => ({
      log: 'model: x',
      truncated: false,
      output: '{}',
      outFiles: [],
    }),
    'bot:teamRun': () => ({
      itemId: 1423,
      title: 'x',
      comment: null,
      by: null,
      at: null,
      tags: ['triaged', 'implementer-working'],
      itemUrl: null,
    }),
    'shell:openExternal': () => undefined,
    'review:files': () => ({
      repos: ['home', 'web'].map((workspaceId, i) => ({
        workspaceId,
        name: workspaceId,
        base: null,
        commits: [],
        files: Array.from({ length: i === 0 ? 3 : 1 }, (_, n) => ({
          path: `f${n}`,
          status: 'M' as const,
          added: 1,
          removed: 0,
          binary: false,
          hash: `${n}`,
        })),
        uncommitted: 0,
        collapse: [],
      })),
    }),
    ...extra,
  });
  const drawn = render(<BotRunScreen runId="im1" />);
  await screen.findByRole('region', { name: 'Where it stands' });
  const called = (channel: string, last?: unknown) =>
    api.calls.filter(
      (c) =>
        c.channel === channel && (last === undefined || c.args.at(-1) === last),
    );
  return { ...api, ...drawn, now, called };
};
const press = (name: string) =>
  userEvent.click(screen.getByRole('button', { name }));

describe('the page of a build', () => {
  it.each(BUILD_SAMPLES)(
    '%s shows its words and only its buttons',
    async (n) => {
      const b = sampleBuild(n);
      await open(b);
      expect(
        screen.getByRole('heading', { name: buildHead(b).head }),
      ).toBeVisible();
      const { main, beside, top } = buildButtons(b);
      const acts = [
        'takeOver',
        'stop',
        'tryAgain',
        'letGo',
        'goOn',
        'openTab',
        'openPulls',
        'task',
        'changes',
      ] as const;
      for (const a of acts) {
        const is = a === main || beside.includes(a) || top.includes(a);
        expect(
          screen.queryAllByRole('button', { name: buttonWords(b, a) }),
        ).toHaveLength(is ? 1 : 0);
      }
      // One main button at most.
      expect(document.querySelectorAll('.btn-primary')).toHaveLength(
        main ? 1 : 0,
      );
    },
  );

  it('is found again when the build is too old for the list', async () => {
    await open(sampleBuild('opened'), {}, false);
    expect(
      screen.getByRole('heading', { name: '2 pull requests are open' }),
    ).toBeVisible();
  });

  it('shows the check as before when there is no build', async () => {
    installFakeApi({
      'bot:run': () => ({
        run: implementRun({ result: 'clear' }),
        bot: implementerCard().bot,
        itemUrl: null,
      }),
    });
    render(<BotRunScreen runId="im1" />);
    expect(
      await screen.findByRole('region', { name: 'What came of it' }),
    ).toBeVisible();
    expect(screen.queryByRole('region', { name: 'The steps' })).toBeNull();
  });

  it('says in the open what nobody checked, also when it is ready', async () => {
    await open(sampleBuild('ready'));
    const part = within(
      screen.getByRole('region', { name: 'Could not check, or left open' }),
    );
    expect(part.getByText(/was not looked at in a browser/)).toBeVisible();
    expect(part.getByText(/same rounding is written twice/)).toBeVisible();
    expect(
      screen.getByText('The review found no line that shows it.'),
    ).toBeVisible();
  });
  it.each([
    ['noTestCommand', /knows no test command in shop-api/],
    ['redBefore', /were red before the change, and fail in the same way/],
  ] as const)('says it of %s', async (name, words) => {
    await open(sampleBuild(name));
    expect(screen.getByText(words)).toBeVisible();
  });

  it('says what the figures are made of', async () => {
    await open(sampleBuild('building'));
    expect(screen.getByText('18.1M of 20M tokens')).toBeVisible();
    for (const label of [
      'What it used',
      'How long it worked',
      'Left for builds today',
    ])
      expect(
        screen.getByRole('button', { name: `Help: ${label}` }),
      ).toBeVisible();
  });

  it('counts the files that changed in each repository', async () => {
    await open(sampleBuild('ready'));
    expect(
      await screen.findByText('shop-api: 3 files · shop-web: 1 file'),
    ).toBeVisible();
  });
});

describe('what a person does', () => {
  it('opens the pull requests once, and says so while it does', async () => {
    let done: (r: { ok: true; pulls: [] }) => void = () => undefined;
    const { called, now, emit } = await open(sampleBuild('ready'), {
      'build:openPulls': () =>
        new Promise((resolve) => {
          done = resolve;
        }),
    });
    await press('Open 2 pull requests');
    const busy = screen.getByRole('button', { name: 'Opening…' });
    expect(busy).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Take over' })).toBeDisabled();
    await userEvent.click(busy);
    expect(called('build:openPulls').map((c) => c.args)).toEqual([
      [P, 'b1423'],
    ]);
    now.b = sampleBuild('opened');
    await act(async () => done({ ok: true, pulls: [] }));
    act(() => emit('bot:changed', undefined as never));
    const head = await screen.findByRole('heading', {
      name: '2 pull requests are open',
    });
    // The button is gone: the focus is on what came of it.
    expect(head).toHaveFocus();
    await press('shop-api, pull request 318');
    expect(called('shell:openExternal')[0].args[0]).toContain(
      '/pullrequest/318',
    );
    expect(screen.getByText(/It was there already/)).toBeVisible();
  });

  it('shows a refusal beside the button, which gets the focus back', async () => {
    await open(sampleBuild('ready'), {
      'build:openPulls': () => ({ ok: false, reason: 'The item is closed.' }),
    });
    await press('Open 2 pull requests');
    const card = within(
      screen.getByRole('region', { name: 'Where it stands' }),
    );
    expect(await card.findByRole('alert')).toHaveTextContent(
      'The item is closed.',
    );
    expect(
      card.getByRole('button', { name: 'Open 2 pull requests' }),
    ).toHaveFocus();
  });

  it('shows what a call failed with', async () => {
    await open(sampleBuild('building'), {
      'build:stop': () => {
        throw new Error('The project is gone.');
      },
    });
    await press('Stop');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The project is gone.',
    );
  });

  it('opens the task and its new tab after Take over', async () => {
    const openTab = vi.fn();
    useStore.setState({ openTab });
    await open(sampleBuild('stuck'), {
      'build:takeOver': () => ({
        ok: true,
        taskId: BUILD_TASK,
        terminalId: 't9',
        goesOn: true,
        tabError: null,
      }),
    });
    await press('Take over');
    await waitFor(() => expect(openTab).toHaveBeenCalledWith(BUILD_TASK, 't9'));
  });

  it('opens the task also when its terminal could not be opened', async () => {
    const openTask = vi.fn();
    useStore.setState({ openTask });
    await open(sampleBuild('stuck'), {
      'build:takeOver': () => ({
        ok: true,
        taskId: BUILD_TASK,
        terminalId: null,
        goesOn: false,
        tabError: 'Claude Code is not found.',
      }),
    });
    await press('Take over');
    await waitFor(() => expect(openTask).toHaveBeenCalledWith(BUILD_TASK));
    expect(useStore.getState().notices.at(-1)?.message).toContain(
      'Claude Code is not found.',
    );
  });

  it('asks before it lets go, and says what stays and what goes', async () => {
    const { called } = await open(sampleBuild('stuck'), {
      'build:letGo': () => ({ ok: true, taskStays: true }),
    });
    await press('Let it go');
    const bar = within(screen.getByRole('alertdialog'));
    expect(bar.getByText(/tags come off the item/)).toBeVisible();
    expect(bar.getByText(/unless there is work in it/)).toBeVisible();
    await userEvent.click(bar.getByRole('button', { name: 'Cancel' }));
    expect(called('build:letGo')).toEqual([]);
    expect(screen.getByRole('button', { name: 'Let it go' })).toHaveFocus();
    await press('Let it go');
    await userEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', {
        name: 'Let it go',
      }),
    );
    expect(called('build:letGo')).toHaveLength(1);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(
      screen.getByRole('heading', { name: 'Stuck after three rounds' }),
    ).toHaveFocus();
  });

  it('says why Try again must wait instead of offering it', async () => {
    await open(
      sampleBuild('stuck', {
        canTryAgain: false,
        tryAgainLater: 'Another build is going on this computer.',
      }),
    );
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(
      screen.getByText('Another build is going on this computer.'),
    ).toBeVisible();
  });
});

describe('the live lines', () => {
  it('come while the page is there, and stop with it', async () => {
    const { called, emit, unmount } = await open(sampleBuild('building'), {
      'build:log': () => ({
        lines: ['Reading basket/basket.ts'],
        of: 'builder',
        going: true,
      }),
    });
    expect(called('build:log', true)).toHaveLength(1);
    expect(screen.getByText('Editing basket/discount.ts')).toBeVisible();
    await press('Run log Building');
    expect(await screen.findByText('Reading basket/basket.ts')).toBeVisible();
    act(() =>
      emit('build:line', {
        project: P,
        buildId: 'b1423',
        doing: { says: 'Running npm test', before: [] },
      }),
    );
    expect(
      screen.getByRole('region', { name: 'What the builder did' }),
    ).toHaveTextContent('Running npm test');
    unmount();
    expect(called('build:log').at(-1)?.args).toEqual([P, 'b1423', false]);
  });
  it('are not asked for when nothing works', async () => {
    const { called } = await open(sampleBuild('ready'));
    expect(called('build:log')).toEqual([]);
  });
});

it('opens what is behind a step', async () => {
  await open(sampleBuild('ready'));
  await press('Open Reviewed');
  expect(
    within(screen.getByRole('region', { name: 'Review, round 1' })).getByText(
      /An empty basket throws/,
    ),
  ).toBeVisible();
  await press('Close Reviewed');
  expect(screen.queryByRole('region', { name: 'Review, round 1' })).toBeNull();
  await press('Open Clear');
  expect(await screen.findByText('Run log')).toBeVisible();
  expect(
    screen.getByText('Keep the code with the basket, as the checkout does.'),
  ).toBeVisible();
});

describe('what is behind the steps', () => {
  const lines = (of: 'builder' | 'reviewer', going: boolean): Extra => ({
    'build:log': () => ({ lines: ['Reading src/basket.ts'], of, going }),
  });

  it('has the live lines under the step that is busy, and only there', async () => {
    await open(sampleBuild('reviewing'), lines('reviewer', true));
    await press('Open Built');
    await press('Run log Reviewing');
    expect(
      await screen.findByRole('region', { name: 'What the reviewer did' }),
    ).toBeVisible();
    expect(screen.getAllByText('Reading src/basket.ts')).toHaveLength(2);
  });

  it('has the builder’s lines of a new round though the last ones were the reviewer’s', async () => {
    const log = { of: 'reviewer' as 'reviewer' | 'builder', line: 'Reading a' };
    const { emit } = await open(sampleBuild('building'), {
      'build:log': () => ({ lines: [log.line], of: log.of, going: true }),
    });
    await press('Run log Building');
    await act(async () => {});
    expect(screen.queryByText('Reading a')).toBeNull();
    log.of = 'builder';
    log.line = 'Reading b';
    act(() =>
      emit('build:line', {
        project: P,
        buildId: 'b1423',
        doing: { says: 'Reading b', before: [] },
      }),
    );
    expect(
      await screen.findByRole('region', { name: 'What the builder did' }),
    ).toHaveTextContent('Reading b');
  });

  it('has the lines of a review that was not done under the review', async () => {
    await open(sampleBuild('reviewNotDone'), lines('reviewer', false));
    await press('Open Built');
    expect(screen.queryByText('Reading src/basket.ts')).toBeNull();
    await press('Open Review');
    expect(
      await screen.findByRole('region', { name: 'What the reviewer did last' }),
    ).toBeVisible();
    expect(screen.queryByText('The review had nothing to say.')).toBeNull();
  });

  it('says what the builder did for each point', async () => {
    await open(sampleBuild('ready'), lines('reviewer', false));
    await press('Open Built');
    const last = within(
      screen.getByRole('region', { name: 'Building, round 2' }),
    );
    expect(last.getByText('The basket keeps its code.')).toBeVisible();
    expect(
      within(
        screen.getByRole('region', { name: 'Building, round 1' }),
      ).queryByText('The basket keeps its code.'),
    ).toBeNull();
  });

  it('explains the minutes of a step by that step', async () => {
    await open(sampleBuild('stopped'));
    await press('Help: the minutes of Building');
    expect(
      await screen.findByText(/how long the builder worked in round 1/),
    ).toBeVisible();
  });
});

describe('what no longer holds', () => {
  it('a refusal goes when the build is in another state', async () => {
    const { now, emit } = await open(sampleBuild('ready'), {
      'build:openPulls': () => ({ ok: false, reason: 'The item is closed.' }),
    });
    await press('Open 2 pull requests');
    expect(await screen.findByRole('alert')).toBeVisible();
    now.b = sampleBuild('letGo');
    act(() => emit('bot:changed', undefined as never));
    await screen.findByRole('heading', { name: 'Let go' });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('the question before Let it go goes when that is not possible any more', async () => {
    const { now, emit } = await open(sampleBuild('stuck'));
    await press('Let it go');
    expect(screen.getByRole('alertdialog')).toBeVisible();
    now.b = sampleBuild('takenOver');
    act(() => emit('bot:changed', undefined as never));
    const head = await screen.findByRole('heading', { name: 'Taken over' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await waitFor(() => expect(head).toHaveFocus());
  });

  it('says the reason of a refusal once', async () => {
    const { now, emit } = await open(sampleBuild('ready'), {
      'build:openPulls': () => ({
        ok: false,
        reason: 'The connection was lost.',
      }),
    });
    await press('Open 2 pull requests');
    await screen.findByRole('alert');
    now.b = sampleBuild('halfOpened');
    act(() => emit('bot:changed', undefined as never));
    await screen.findByRole('heading', {
      name: '1 of 2 pull requests is made',
    });
    expect(screen.getAllByText('The connection was lost.')).toHaveLength(1);
  });

  it.each([
    ['readyNoTask', 'Let it go, and the bot can take the item again.'],
    [
      'stuckNoTask',
      'Its task is gone. Let it go, and the bot can take the item again.',
    ],
  ] as const)('says what to do when the task is gone (%s)', async (n, says) => {
    await open(sampleBuild(n));
    expect(screen.getAllByText(/the bot can take the item again/)).toEqual([
      screen.getByText(says),
    ]);
    expect(screen.getByRole('button', { name: 'Let it go' })).toBeEnabled();
  });
});
