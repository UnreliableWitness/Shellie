import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BUILD_REFUSALS } from '../../../shared/buildView';
import { Shell } from '../../App';
import { FinishScreen } from '../../screens/FinishScreen';
import { useStore } from '../../store';
import { botsView, implementerCard } from '../../test-helpers/botFixtures';
import {
  BUILD_TASK,
  sampleBuild,
  sampleBuilding,
  sampleWork,
  type BuildSample,
} from '../../test-helpers/buildFixtures';
import {
  buildTask,
  buildTaskHandlers,
  showBuildTask,
} from '../../test-helpers/buildTask';
import {
  emptyTime,
  installFakeApi,
  type FakeHandlers,
} from '../../test-helpers/fakeApi';
import '../../test-helpers/pagesFirst';

vi.mock('../TerminalView', () => ({
  TerminalView: ({ terminalId }: { terminalId: string }) => (
    <div data-testid={`term-${terminalId}`} />
  ),
}));

beforeEach(() => showBuildTask());

const show = (name: BuildSample, extra: FakeHandlers = {}) => {
  useStore.setState({ botWork: sampleWork(name) });
  const api = installFakeApi({ ...buildTaskHandlers(name), ...extra });
  return { ...api, ...render(<Shell />) };
};

describe('the Bot view of a task', () => {
  it('is what a bot’s task opens on, with Take over, Stop and a Finish that waits', async () => {
    show('building');
    expect(
      await screen.findByRole('region', { name: 'The steps' }),
    ).toBeVisible();
    expect(screen.getByRole('tab', { name: 'Bot' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('button', { name: 'Take over' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Stop' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Open the task' })).toBeNull();
    const finish = screen.getByRole('button', { name: 'Finish' });
    expect(finish).toBeDisabled();
    expect(finish).toHaveAccessibleDescription(
      /Take the task over first, or wait until it is done/,
    );
  });

  it('warns not to work in the folder while the bot tidies up', async () => {
    show('tidying');
    expect(
      await screen.findByText(/Do not change anything in this folder now/),
    ).toBeVisible();
    expect(screen.queryByText(/finds and works around/)).toBeNull();
  });

  it('says what was put aside and how to get it back', async () => {
    show('tidiedBack');
    const kept = await screen.findByRole('region', {
      name: 'Kept from the tidying up',
    });
    expect(kept).toHaveTextContent('basket/my notes.txt');
    expect(kept).toHaveTextContent('basket/old-money.ts (was deleted)');
    expect(kept).toHaveTextContent('2 of these files were not committed');
    expect(kept).toHaveTextContent(
      'git checkout refs/shellie/aside/b1423/r-api -- basket/discount.ts',
    );
    expect(screen.getByText(/finds and works around/)).toBeVisible();
  });

  it('gives no command that a file name could change', async () => {
    const b = sampleBuild('tidiedBack');
    const [a] = b.aside;
    const one = (repo: string, files: string[]) => ({
      ...a,
      ref: `refs/shellie/aside/b/${repo}`,
      repo,
      files,
      gone: [],
      loose: 0,
    });
    const aside = [
      one('bad', ["it's $(id).ts", "it's `id`.ts", 'it’s $(id).ts']),
      one('mixed', ["it's $(id).ts", "it's.ts"]),
      one('spaced', ['$(id) x.ts']),
      one('staged', []),
    ];
    show('tidiedBack', {
      'bot:get': () =>
        botsView({
          bots: [implementerCard()],
          builds: [{ ...b, aside }],
          building: sampleBuilding([b]),
        }),
    });
    const kept = await screen.findByRole('region', {
      name: 'Kept from the tidying up',
    });
    const commands = [...kept.querySelectorAll('code')].map(
      (c) => c.textContent,
    );
    expect(commands).toEqual([
      'git branch kept-1423 refs/shellie/aside/b/bad',
      'git show "refs/shellie/aside/b/mixed:it\'s.ts"',
      'git checkout refs/shellie/aside/b/mixed -- "it\'s.ts"',
      'git branch kept-1423 refs/shellie/aside/b/mixed',
      "git show 'refs/shellie/aside/b/spaced:$(id) x.ts'",
      "git checkout refs/shellie/aside/b/spaced -- '$(id) x.ts'",
      'git branch kept-1423 refs/shellie/aside/b/spaced',
      'git branch kept-1423 refs/shellie/aside/b/staged',
    ]);
    expect(kept).toHaveTextContent('No file is different');
  });

  it('is not there for a person’s task', async () => {
    useStore.setState({ tasks: [{ ...buildTask, botBuild: undefined }] });
    const { calls } = installFakeApi(buildTaskHandlers('building'));
    render(<Shell />);
    await screen.findByRole('tab', { name: /Usage/ });
    await act(async () => {});
    expect(screen.queryByRole('tab', { name: 'Bot' })).toBeNull();
    expect(calls.map((c) => c.channel)).not.toContain('build:log');
  });

  it.each(['takenOver', 'letGo'] as const)(
    'is gone once the task is the person’s (%s)',
    async (name) => {
      const { calls } = show(name);
      await waitFor(() =>
        expect(calls.map((c) => c.channel)).toContain('bot:get'),
      );
      await act(async () => {});
      expect(screen.queryByRole('tab', { name: 'Bot' })).toBeNull();
    },
  );

  it('stays after the pull requests were opened', async () => {
    show('opened');
    await userEvent.click(await screen.findByRole('tab', { name: 'Bot' }));
    expect(
      await screen.findByRole('heading', { name: '2 pull requests are open' }),
    ).toBeVisible();
  });

  it('stays the tab that shows after its pull requests are opened in it', async () => {
    const now: { name: BuildSample } = { name: 'ready' };
    const { emit } = show('ready', {
      'bot:get': () => {
        const b = sampleBuild(now.name);
        return botsView({
          bots: [implementerCard()],
          builds: [b],
          building: sampleBuilding([b]),
        });
      },
      'build:openPulls': () => {
        now.name = 'opened';
        return { ok: true, pulls: [] };
      },
    });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Open 2 pull requests' }),
    );
    // The task's row lets go of the bot at once, before the build is read again.
    act(() => useStore.setState({ botWork: {} }));
    act(() => emit('bot:changed', undefined as never));
    expect(
      await screen.findByRole('heading', { name: '2 pull requests are open' }),
    ).toBeVisible();
    expect(screen.getByRole('tab', { name: 'Bot' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
  });

  it('can be read again when that failed', async () => {
    let isBroken = true;
    show('building', {
      'bot:get': () => {
        if (isBroken) throw new Error('no');
        const b = sampleBuild('building');
        return botsView({ bots: [implementerCard()], builds: [b] });
      },
    });
    const again = await screen.findByRole('button', { name: 'Try again' });
    isBroken = false;
    await userEvent.click(again);
    expect(
      await screen.findByRole('region', { name: 'The steps' }),
    ).toBeVisible();
  });

  it('gives the task back also when the project is not in Shellie any more', async () => {
    const { calls } = show('building', {
      'bot:get': () => {
        throw new Error('The project is not in Shellie any more');
      },
      'build:letGo': () => ({
        ok: true,
        taskStays: true,
        note: 'Nothing was changed on the work item.',
      }),
    });
    expect(
      await screen.findByRole('button', { name: 'Keep the task' }),
    ).toBeEnabled();
    expect(
      screen.getByText(
        'Keep the task gives you the task as it is now. Let it go removes the task if there is no work in it. When the project is not in Shellie any more, the work item stays as it is.',
      ),
    ).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Let it go' }));
    expect(screen.getByText('Let go of #1423?')).toBeVisible();
    await userEvent.click(
      screen.getAllByRole('button', { name: 'Let it go' }).at(-1)!,
    );
    await waitFor(() =>
      expect(calls.find((c) => c.channel === 'build:letGo')?.args).toEqual([
        'c1',
        'b1423',
      ]),
    );
    await waitFor(() =>
      expect(useStore.getState().notices.at(-1)?.message).toContain(
        'Nothing was changed on the work item.',
      ),
    );
  });

  it('keeps the task for good, at once, when the build cannot be shown', async () => {
    const { calls } = show('building', {
      'bot:get': () => {
        throw new Error('The project is not in Shellie any more');
      },
      'build:keep': () => ({
        ok: true,
        taskId: BUILD_TASK,
        terminalId: null,
        goesOn: false,
        tabError: null,
      }),
    });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Keep the task' }),
    );
    await waitFor(() =>
      expect(calls.find((c) => c.channel === 'build:keep')?.args).toEqual([
        'c1',
        'b1423',
      ]),
    );
    expect(calls.map((c) => c.channel)).not.toContain('build:takeOver');
  });

  it('shows the build when it can be read again as the task is kept', async () => {
    let isBroken = true;
    const { calls } = show('building', {
      'bot:get': () => {
        if (isBroken) throw new Error('no');
        return botsView({
          bots: [implementerCard()],
          builds: [sampleBuild('building')],
        });
      },
      'build:keep': () => ({ ok: false, reason: BUILD_REFUSALS.notTaken }),
    });
    const keep = await screen.findByRole('button', { name: 'Keep the task' });
    isBroken = false;
    await userEvent.click(keep);
    expect(
      await screen.findByRole('button', { name: 'Take over' }),
    ).toBeEnabled();
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
    expect(calls.filter((c) => c.channel === 'build:keep')).toHaveLength(1);
  });

  it('is loading while the build is not in the list yet', async () => {
    const { calls } = show('building', {
      'bot:get': () => botsView({ bots: [implementerCard()], builds: [] }),
    });
    await waitFor(() =>
      expect(calls.map((c) => c.channel)).toContain('bot:get'),
    );
    await act(async () => {});
    expect(screen.getByText('Loading…')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('says what is left open of a build that is ready, and lets Finish through', async () => {
    show('ready');
    expect(
      await screen.findByRole('region', {
        name: 'Could not check, or left open',
      }),
    ).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Finish' }));
    expect(useStore.getState().screen).toEqual({
      kind: 'finish',
      taskId: BUILD_TASK,
    });
  });

  it('follows the lines only while it is the tab that shows', async () => {
    const { calls } = show('building');
    await screen.findByRole('region', { name: 'The steps' });
    const logs = () =>
      calls.filter((c) => c.channel === 'build:log').map((c) => c.args[2]);
    expect(logs()).toEqual([true]);
    await userEvent.click(screen.getByRole('tab', { name: /Usage/ }));
    expect(logs()).toEqual([true, false]);
  });

  it('locks nothing else in the task', async () => {
    show('building');
    await screen.findByRole('region', { name: 'The steps' });
    for (const name of [/Changes/, /Usage/])
      expect(screen.getByRole('tab', { name })).toBeEnabled();
    expect(screen.getByRole('button', { name: /New terminal/ })).toBeEnabled();
  });
});

describe('Take over from the Bot view', () => {
  const taken = {
    ok: true as const,
    taskId: BUILD_TASK,
    terminalId: null,
    goesOn: true,
    tabError: null,
  };
  it.each([
    [false, 1],
    [true, 0],
  ])(
    'opens the task unless the person went elsewhere (%s)',
    async (left, n) => {
      const openTask = vi.fn();
      useStore.setState({ openTask });
      let done: (r: typeof taken) => void = () => undefined;
      show('building', {
        'build:takeOver': () => new Promise((r) => (done = r)),
      });
      await userEvent.click(
        await screen.findByRole('button', { name: 'Take over' }),
      );
      if (left)
        await userEvent.click(screen.getByRole('tab', { name: /Usage/ }));
      await act(async () => done(taken));
      expect(openTask).toHaveBeenCalledTimes(n);
    },
  );
});

describe('a task the bot still makes', () => {
  it('is kept for good, and not taken over', async () => {
    const { calls } = show('settingUp', {
      'build:keep': () => ({
        ok: true,
        taskId: BUILD_TASK,
        terminalId: null,
        goesOn: false,
        tabError: null,
      }),
    });
    await userEvent.click(
      await screen.findByRole('button', { name: 'Keep the task' }),
    );
    expect(screen.queryByRole('button', { name: 'Take over' })).toBeNull();
    await waitFor(() =>
      expect(calls.find((c) => c.channel === 'build:keep')?.args).toEqual([
        'c1',
        'b1423',
      ]),
    );
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});

describe('Finish of a bot’s task', () => {
  const finish = async (name: BuildSample) => {
    useStore.setState({
      botWork: sampleWork(name),
      screen: { kind: 'finish', taskId: BUILD_TASK },
    });
    installFakeApi({
      ...buildTaskHandlers(name),
      'tasks:finishChecks': () => ({
        uncommitted: [],
        unpushed: 0,
        runningTerminals: 0,
        workspaces: [],
      }),
      'time:task': () => emptyTime(BUILD_TASK),
    });
    render(<FinishScreen taskId={BUILD_TASK} />);
    return screen.findByRole('button', { name: 'Finish and clean up' });
  };
  it.each([
    [
      'building',
      'working here. Take the task over first, or wait until it is done.',
    ],
    [
      'stopped',
      'not done here. Take the task over, or let go of the item, first.',
    ],
  ] as const)('says why it waits (%s)', async (name, says) => {
    const button = await finish(name);
    expect(await screen.findByText(`The Implementer is ${says}`)).toBeVisible();
    expect(button).toBeDisabled();
    await userEvent.click(
      screen.getByRole('button', { name: 'See what it does' }),
    );
    expect(useStore.getState().screen).toEqual({ kind: 'task' });
    expect(useStore.getState().activeTab(BUILD_TASK)).toBe('bot');
  });
  it.each(['youHaveIt', 'youHaveReady'] as const)(
    'waits for the person who has the build (%s)',
    async (name) => {
      const button = await finish(name);
      expect(
        await screen.findByText(/Hand it back or keep it first\./),
      ).toBeVisible();
      expect(button).toBeDisabled();
    },
  );
  it('does not wait for a build that is ready', async () => {
    const button = await finish('ready');
    await waitFor(() => expect(button).toBeEnabled());
    expect(screen.queryByText(/Take the task over/)).toBeNull();
  });
});
