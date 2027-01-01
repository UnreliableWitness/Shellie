import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  confirmSentence,
  defaultDreaming,
  type DreamingSettings,
  type DreamsWith,
  type DreamView,
} from '../../shared/dreams';
import { useStore } from '../store';
import { installFakeApi } from '../test-helpers/fakeApi';
import { DreamSetupScreen } from './DreamSetupScreen';
import { activateProject, PROJECT_ID } from '../test-helpers/project';

const MODEL = 'zai/glm-5.3';

const ready = (patch: Partial<DreamingSettings> = {}): DreamingSettings => ({
  ...defaultDreaming(),
  repos: { r1: { on: true, folders: ['.apm'], brain: false } },
  ...patch,
});

const BY: DreamsWith = {
  brainId: 'b1',
  brainName: 'Portal',
  model: MODEL,
  limit: { kind: 'tokens' as const, perDay: 5_000_000 },
};

const state = {
  overLimit: 0,
  ruledWays: [],
  ruledChanges: {},
  covered: {},
  sightings: [],
  rejections: [],
  failures: 0,
  lastFailureAt: null,
  lastFailure: null,
  lastDreamAt: null,
  lastOutcome: null,
  opened: null,
  brainSince: null,
  merged: {},
  result: null,
};

const viewOf = (
  settings: DreamingSettings,
  patch: Partial<DreamView> = {},
): DreamView => ({
  settings,
  with: BY,
  usage: { day: '2026-11-20', tokens: 0, eur: 0 },
  waiting: null,
  next: null,
  running: null,
  switchedOff: null,
  repos: [
    {
      id: 'r1',
      name: 'portal',
      suggestedFolders: ['.apm'],
      newSessions: 0,
      state,
    },
    {
      id: 'r2',
      name: 'billing',
      suggestedFolders: ['.apm'],
      newSessions: 0,
      state,
    },
    { id: 'r3', name: 'intranet', suggestedFolders: [], newSessions: 0, state },
  ],
  brains: {},
  brainNotice: false,
  journal: [],
  ...patch,
});

const open = (
  view: DreamView,
  extra: Parameters<typeof installFakeApi>[0] = {},
) =>
  installFakeApi({
    'dream:get': () => view,
    ...extra,
  });

/** The calls of a channel. A call about a project's setup must name the active project; what follows it is returned. */
const OF_PROJECT = ['dream:save', 'dream:switchOn', 'dream:switchOff'];
const callsOf = (
  calls: { channel: string; args: unknown[] }[],
  channel: string,
) =>
  calls
    .filter((c) => c.channel === channel)
    .map((c) => {
      if (!OF_PROJECT.includes(channel)) return c.args;
      expect(c.args[0]).toBe(PROJECT_ID);
      return c.args.slice(1);
    });

const tick = () => screen.getByRole('checkbox', { name: /I have read this/ });
const switchOn = () =>
  screen.getByRole('button', { name: 'Switch on dreaming' });
const panel = () =>
  screen.getByRole('complementary', { name: 'What you are switching on' });

beforeEach(() => {
  useStore.setState({
    screen: { kind: 'dream-setup' },
    previous: null,
    notices: [],
  });
});

describe('DreamSetupScreen: switching on', () => {
  it.each([
    [{ with: null }, /has no brain here/],
    [{ with: { ...BY, model: null } }, /Choose a model in the brain/],
    [
      { with: { ...BY, model: null, held: 'codex' } },
      /Dreams cannot run on Codex yet\. Give this brain a second model/,
    ],
    [{ settings: ready({ repos: {} }) }, /Tick a repo/],
  ] as const)('is disabled and says why: %j', async (patch, reason) => {
    open(viewOf(ready(), patch as Partial<DreamView>));
    render(<DreamSetupScreen />);
    await screen.findByRole('heading', { name: 'What you are switching on' });
    expect(switchOn()).toBeDisabled();
    // The box cannot be ticked while something is missing.
    expect(tick()).toBeDisabled();
    expect(within(panel()).getByText(reason)).toBeInTheDocument();
  });

  it('does not say that a brain on Codex has no model', async () => {
    open(viewOf(ready(), { with: { ...BY, model: null, held: 'codex' } }));
    render(<DreamSetupScreen />);
    expect(
      await screen.findByText(
        "The Portal brain's agent, model and daily limit: no model that dreams can use, 5 000 000 tokens a day.",
      ),
    ).toBeInTheDocument();
  });

  it('says that a brain on Codex dreams on its second model', async () => {
    const by = { ...BY, model: 'claude-code:haiku', isSecond: true as const };
    open(viewOf(ready(), { with: by }));
    render(<DreamSetupScreen />);
    expect(
      await screen.findByText(
        "The Portal brain's second model and daily limit: Claude Code · Haiku, 5 000 000 tokens a day.",
      ),
    ).toBeInTheDocument();
  });

  it('says what it runs on, and opens the settings of the brain', async () => {
    open(viewOf(ready(), { with: { ...BY, model: 'claude-code:sonnet' } }));
    render(<DreamSetupScreen />);
    expect(
      await screen.findByText(
        "The Portal brain's agent, model and daily limit: Claude Code · Sonnet, 5 000 000 tokens a day.",
      ),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', {
        name: 'Change them in the brain’s settings',
      }),
    );
    expect(useStore.getState().screen).toMatchObject({
      kind: 'settings',
      connectionId: PROJECT_ID,
      section: 'project-brains',
    });
  });

  it('offers to make a brain for a project without one', async () => {
    open(viewOf(ready(), { with: null }));
    render(<DreamSetupScreen />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Make a brain' }),
    );
    expect(useStore.getState().screen).toMatchObject({
      kind: 'brain-new',
      connectionId: PROJECT_ID,
    });
  });

  it('is disabled with all of it done until the box is ticked, and the box starts empty', async () => {
    open(viewOf(ready()));
    render(<DreamSetupScreen />);
    await screen.findByText(/Dreams run on OpenCode/);
    expect(tick()).not.toBeChecked();
    expect(switchOn()).toBeDisabled();
    await userEvent.click(tick());
    expect(switchOn()).toBeEnabled();
  });

  it('starts every mount with the box unticked', async () => {
    open(viewOf(ready()));
    const first = render(<DreamSetupScreen />);
    await userEvent.click(
      await screen.findByRole('checkbox', { name: /I have read this/ }),
    );
    first.unmount();
    render(<DreamSetupScreen />);
    expect(
      await screen.findByRole('checkbox', { name: /I have read this/ }),
    ).not.toBeChecked();
  });

  it('shows the exact sentence and updates it when a repo changes', async () => {
    open(viewOf(ready()));
    render(<DreamSetupScreen />);
    expect(
      await screen.findByText(confirmSentence(BY, ['portal'], [])),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('checkbox', { name: 'billing' }));
    expect(
      await screen.findByText(confirmSentence(BY, ['portal', 'billing'], [])),
    ).toBeInTheDocument();
  });

  it('ticking is blocked for a repo with no folder', async () => {
    open(viewOf(ready()));
    render(<DreamSetupScreen />);
    expect(
      await screen.findByRole('checkbox', { name: 'intranet' }),
    ).toBeDisabled();
    expect(screen.getByText(/No agent packages found/)).toBeInTheDocument();
  });

  it('calls dream:switchOn(true) and shows a refusal in words', async () => {
    const a = open(viewOf(ready()), {
      'dream:switchOn': () => {
        throw new Error('Choose a model first.');
      },
    });
    render(<DreamSetupScreen />);
    await userEvent.click(
      await screen.findByRole('checkbox', { name: /I have read this/ }),
    );
    await userEvent.click(switchOn());
    expect(callsOf(a.calls, 'dream:switchOn')).toEqual([[true]]);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Choose a model first.',
    );
  });
});

describe('DreamSetupScreen: changes while off and on', () => {
  it('saves at once while dreaming is off', async () => {
    const a = open(viewOf(ready()));
    render(<DreamSetupScreen />);
    await userEvent.click(
      await screen.findByRole('checkbox', { name: 'billing' }),
    );
    await waitFor(() => expect(callsOf(a.calls, 'dream:save')).toHaveLength(1));
    expect(callsOf(a.calls, 'dream:save')[0][1]).toBe(false);
  });

  it('holds a widening change while on until the sentence is confirmed', async () => {
    const a = open(viewOf(ready({ enabled: true })));
    render(<DreamSetupScreen />);
    await userEvent.click(
      await screen.findByRole('checkbox', { name: 'billing' }),
    );
    const confirm = await screen.findByRole('button', {
      name: 'Confirm the change',
    });
    expect(callsOf(a.calls, 'dream:save')).toHaveLength(0);
    expect(tick()).not.toBeChecked();
    expect(confirm).toBeDisabled();
    expect(
      screen.getByRole('heading', { name: 'Confirm the change' }),
    ).toHaveFocus();
    await userEvent.click(tick());
    await userEvent.click(confirm);
    const next = ready({
      enabled: true,
      repos: {
        r1: { on: true, folders: ['.apm'], brain: false },
        r2: { on: true, folders: ['.apm'], brain: false },
      },
    });
    await waitFor(() =>
      expect(callsOf(a.calls, 'dream:save')).toEqual([[next, true]]),
    );
  });

  it('saves nothing when the screen is left with a change unconfirmed, and Undo drops it', async () => {
    const a = open(viewOf(ready({ enabled: true })));
    const { unmount } = render(<DreamSetupScreen />);
    await userEvent.click(
      await screen.findByRole('checkbox', { name: 'billing' }),
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(screen.getByRole('checkbox', { name: 'billing' })).not.toBeChecked();
    await userEvent.click(screen.getByRole('checkbox', { name: 'billing' }));
    unmount();
    expect(callsOf(a.calls, 'dream:save')).toHaveLength(0);
  });

  it('saves a narrowing change at once while on', async () => {
    const a = open(viewOf(ready({ enabled: true })));
    render(<DreamSetupScreen />);
    await userEvent.click(
      await screen.findByRole('checkbox', { name: 'portal' }),
    );
    await waitFor(() =>
      expect(callsOf(a.calls, 'dream:save')).toEqual([
        [
          ready({
            enabled: true,
            repos: { r1: { on: false, folders: ['.apm'], brain: false } },
          }),
          false,
        ],
      ]),
    );
  });
});

const ACME = {
  r1: { id: 'b1', name: 'Acme' },
  r2: { id: 'b1', name: 'Acme' },
};
const repoRow = (repo: string) =>
  screen
    .getByRole('checkbox', { name: repo })
    .closest('.dream-repo') as HTMLElement;

describe('DreamSetupScreen: the brain tick', () => {
  it('shows the brain tick only for a repo whose project has a brain', async () => {
    open(
      viewOf(ready(), { brains: { r1: { id: 'b1', name: 'Acme' }, r2: null } }),
    );
    render(<DreamSetupScreen />);
    await screen.findByRole('checkbox', { name: 'portal' });
    expect(
      within(repoRow('portal')).getByRole('checkbox', {
        name: /Also propose brain updates/,
      }),
    ).toBeInTheDocument();
    expect(
      within(repoRow('portal')).getByText(
        'Acme brain: fixes, new pages and decisions, for you to review',
      ),
    ).toBeInTheDocument();
    expect(
      within(repoRow('billing')).queryByRole('checkbox', {
        name: /Also propose brain updates/,
      }),
    ).toBeNull();
  });

  it('ticking a repo ticks its brain box', async () => {
    const a = open(viewOf(ready(), { brains: ACME }));
    render(<DreamSetupScreen />);
    await userEvent.click(
      await screen.findByRole('checkbox', { name: 'billing' }),
    );
    await waitFor(() => expect(callsOf(a.calls, 'dream:save')).toHaveLength(1));
    expect(
      (callsOf(a.calls, 'dream:save')[0][0] as DreamingSettings).repos.r2,
    ).toEqual({
      on: true,
      folders: ['.apm'],
      brain: true,
    });
  });

  it('turning the brain on while dreaming holds it as a widening', async () => {
    const a = open(viewOf(ready({ enabled: true }), { brains: ACME }));
    render(<DreamSetupScreen />);
    await screen.findByRole('checkbox', { name: 'portal' });
    await userEvent.click(
      within(repoRow('portal')).getByRole('checkbox', {
        name: /Also propose brain updates/,
      }),
    );
    expect(
      await screen.findByText(/may now also propose updates to the Acme brain/),
    ).toBeInTheDocument();
    expect(callsOf(a.calls, 'dream:save')).toHaveLength(0);
    await userEvent.click(tick());
    await userEvent.click(
      screen.getByRole('button', { name: 'Confirm the change' }),
    );
    await waitFor(() =>
      expect(callsOf(a.calls, 'dream:save')[0][1]).toBe(true),
    );
    expect(
      (callsOf(a.calls, 'dream:save')[0][0] as DreamingSettings).repos.r1.brain,
    ).toBe(true);
  });

  it('a tick confirmed for another brain waits for the confirmation again', async () => {
    const a = open(
      viewOf(
        ready({
          enabled: true,
          repos: {
            r1: { on: true, folders: ['.apm'], brain: true, brainId: 'b0' },
          },
        }),
        { brains: ACME },
      ),
    );
    render(<DreamSetupScreen />);
    expect(
      await screen.findByRole('heading', { name: 'Confirm the change' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('portal may now also propose updates to the Acme brain'),
    ).toBeInTheDocument();
    await userEvent.click(tick());
    await userEvent.click(
      screen.getByRole('button', { name: 'Confirm the change' }),
    );
    await waitFor(() =>
      expect(callsOf(a.calls, 'dream:save')[0][1]).toBe(true),
    );
    expect(
      (callsOf(a.calls, 'dream:save')[0][0] as DreamingSettings).repos.r1.brain,
    ).toBe(true);
  });

  it('undoing a tick that waits for its confirmation turns it off', async () => {
    const a = open(
      viewOf(
        ready({
          enabled: true,
          repos: { r1: { on: true, folders: ['.apm'], brain: true } },
        }),
        { brains: ACME },
      ),
    );
    render(<DreamSetupScreen />);
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(callsOf(a.calls, 'dream:save')).toHaveLength(1));
    expect(callsOf(a.calls, 'dream:save')[0][1]).toBe(false);
    expect(
      (callsOf(a.calls, 'dream:save')[0][0] as DreamingSettings).repos.r1.brain,
    ).toBe(false);
  });

  it('the sentence names the brain', async () => {
    open(
      viewOf(
        ready({
          repos: { r1: { on: true, folders: ['.apm'], brain: true } },
        }),
        { brains: ACME },
      ),
    );
    render(<DreamSetupScreen />);
    expect(
      await screen.findByText(/And the pages of the Acme brain\./),
    ).toBeInTheDocument();
  });

  it('the notice shows until the setup was opened', async () => {
    const a = open(
      viewOf(ready({ enabled: true }), { brains: ACME, brainNotice: true }),
    );
    render(<DreamSetupScreen />);
    expect(
      await screen.findByText(
        'Dreams can now update the brain. Turn it on per repo.',
      ),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(callsOf(a.calls, 'dream:brainNoticeSeen')).toHaveLength(1),
    );
  });
});

describe('DreamSetupScreen: steps', () => {
  it('refuses a folder with the reason in words and saves a good one', async () => {
    const a = open(viewOf(ready()));
    render(<DreamSetupScreen />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Add folder for portal' }),
    );
    const field = screen.getByLabelText('Folder for portal');
    for (const [bad, why] of [
      ['.', /whole repo/],
      ['/etc', /absolute/],
      ['../x', /\.\./],
      ['.opencode/agents', /an agent's own settings/],
      ['a/hooks', /folder of hooks/],
      ['.husky', /folder of hooks/],
    ] as const) {
      await userEvent.clear(field);
      await userEvent.type(field, `${bad}{Enter}`);
      expect(await screen.findByRole('alert')).toHaveTextContent(why);
    }
    expect(callsOf(a.calls, 'dream:save')).toHaveLength(0);
    await userEvent.clear(field);
    await userEvent.type(field, 'AGENTS.md{Enter}');
    await waitFor(() =>
      expect(callsOf(a.calls, 'dream:save')[0][0]).toMatchObject({
        repos: {
          r1: { on: true, folders: ['.apm', 'AGENTS.md'], brain: false },
        },
      }),
    );
  });

  it('warns once when the folder is not in the repo with that spelling, and adds it on a second Add', async () => {
    const a = open(viewOf(ready()), {
      'dream:folderExists': (_repo, folder) => folder === 'AGENTS.md',
    });
    render(<DreamSetupScreen />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Add folder for portal' }),
    );
    const field = screen.getByLabelText('Folder for portal');
    await userEvent.type(field, 'agents.md{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'agents.md was not found in portal. Check upper and lower case.',
    );
    expect(callsOf(a.calls, 'dream:folderExists')).toEqual([
      ['r1', 'agents.md'],
    ]);
    expect(callsOf(a.calls, 'dream:save')).toHaveLength(0);
    // A dream may create it: the same folder again is added.
    await userEvent.type(field, '{Enter}');
    await waitFor(() =>
      expect(callsOf(a.calls, 'dream:save')[0][0]).toMatchObject({
        repos: {
          r1: { on: true, folders: ['.apm', 'agents.md'], brain: false },
        },
      }),
    );
  });

  it.each([
    [
      '.agents/skills',
      'This is a link to .agents/skills. Allow .agents/skills instead.',
    ],
    [
      null,
      'This is a link to a place that a dream may not change. Choose another folder.',
    ],
  ])(
    'refuses a folder that is a link to %s, also on a second Add',
    async (link, words) => {
      const a = open(viewOf(ready()), {
        'dream:folderExists': () => ({ link }),
      });
      render(<DreamSetupScreen />);
      await userEvent.click(
        await screen.findByRole('button', { name: 'Add folder for portal' }),
      );
      const field = screen.getByLabelText('Folder for portal');
      await userEvent.type(field, '.claude/skills{Enter}');
      expect(await screen.findByRole('alert')).toHaveTextContent(words);
      await userEvent.type(field, '{Enter}');
      await waitFor(() =>
        expect(callsOf(a.calls, 'dream:folderExists')).toHaveLength(2),
      );
      expect(screen.getByRole('alert')).toHaveTextContent(words);
      expect(callsOf(a.calls, 'dream:save')).toHaveLength(0);
    },
  );

  it('says so when the folder a link leads to is allowed already', async () => {
    open(viewOf(ready()), {
      'dream:folderExists': () => ({ link: '.apm/skills' }),
    });
    render(<DreamSetupScreen />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Add folder for portal' }),
    );
    await userEvent.type(
      screen.getByLabelText('Folder for portal'),
      '.claude/skills{Enter}',
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /^This is a link to \.apm\/skills, which is allowed already\.$/,
    );
  });

  it('accepts minutes from 1 to 120 only', async () => {
    const a = open(viewOf(ready()));
    render(<DreamSetupScreen />);
    const minutes = await screen.findByLabelText('Minutes idle');
    await userEvent.clear(minutes);
    await userEvent.type(minutes, '121{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent(/1 to 120/);
    expect(callsOf(a.calls, 'dream:save')).toHaveLength(0);
    await userEvent.clear(minutes);
    await userEvent.type(minutes, '45{Enter}');
    await waitFor(() =>
      expect(callsOf(a.calls, 'dream:save')[0][0]).toMatchObject({
        idleMinutes: 45,
      }),
    );
  });

  it('follows dream:changed', async () => {
    let current = viewOf(ready({ repos: {} }));
    const a = open(current, { 'dream:get': () => current });
    render(<DreamSetupScreen />);
    await screen.findByText(/Not ready to switch on yet/);
    current = viewOf(ready());
    act(() => a.emit('dream:changed', {}));
    expect(
      await screen.findByText(/Dreams run on OpenCode/),
    ).toBeInTheDocument();
  });

  it('empties the box after Switch on, and again when dreaming is switched off elsewhere', async () => {
    let current = viewOf(ready());
    const a = open(current, {
      'dream:get': () => current,
      'dream:switchOn': () => ready({ enabled: true }),
    });
    render(<DreamSetupScreen />);
    await userEvent.click(
      await screen.findByRole('checkbox', { name: /I have read this/ }),
    );
    await userEvent.click(switchOn());
    expect(
      await screen.findByRole('heading', { name: 'Dreaming is on' }),
    ).toBeInTheDocument();
    // A view that differs from the one before Switch on, so that it is applied.
    current = viewOf(ready({ enabled: false, idleMinutes: 11 }));
    act(() => a.emit('dream:changed', {}));
    expect(
      await screen.findByRole('heading', { name: 'What you are switching on' }),
    ).toBeInTheDocument();
    expect(tick()).not.toBeChecked();
    expect(switchOn()).toBeDisabled();
  });

  it('drops a held change when the settings change elsewhere, and says so', async () => {
    let current = viewOf(ready({ enabled: true }));
    const a = open(current, { 'dream:get': () => current });
    render(<DreamSetupScreen />);
    await userEvent.click(
      await screen.findByRole('checkbox', { name: 'billing' }),
    );
    await screen.findByRole('button', { name: 'Confirm the change' });
    current = viewOf(ready({ enabled: true, idleMinutes: 45 }));
    act(() => a.emit('dream:changed', {}));
    expect(
      await screen.findByText(
        'The settings changed elsewhere. Your unconfirmed change was dropped.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Confirm the change' }),
    ).toBeNull();
    expect(callsOf(a.calls, 'dream:save')).toHaveLength(0);
  });

  it('does not let a stale view undo a newer saved state', async () => {
    const older = viewOf(ready());
    const a = open(older, { 'dream:get': () => older });
    render(<DreamSetupScreen />);
    await userEvent.click(
      await screen.findByRole('checkbox', { name: 'billing' }),
    );
    await screen.findByText(/for 2 repos/);
    act(() => a.emit('dream:changed', {}));
    await new Promise((r) => setTimeout(r, 250));
    expect(screen.getByText(/for 2 repos/)).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'billing' })).toBeChecked();
  });

  it('says when Dreams could not be loaded and tries again', async () => {
    let fail = true;
    installFakeApi({
      'dream:get': () => {
        if (fail) throw new Error('boom');
        return viewOf(ready());
      },
    });
    render(<DreamSetupScreen />);
    expect(
      await screen.findByText('Dreams could not be loaded'),
    ).toBeInTheDocument();
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(
      await screen.findByText(/Dreams run on OpenCode/),
    ).toBeInTheDocument();
  });

  it('clears the tick when a second folder is added to a held draft', async () => {
    open(viewOf(ready({ enabled: true })));
    render(<DreamSetupScreen />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Add folder for portal' }),
    );
    await userEvent.type(
      screen.getByLabelText('Folder for portal'),
      'X{Enter}',
    );
    await userEvent.click(
      await screen.findByRole('checkbox', { name: /I have read this/ }),
    );
    expect(tick()).toBeChecked();
    await userEvent.click(
      screen.getByRole('button', { name: 'Add folder for portal' }),
    );
    await userEvent.type(
      screen.getByLabelText('Folder for portal'),
      'Y{Enter}',
    );
    await waitFor(() => expect(tick()).not.toBeChecked());
    expect(
      screen.getByRole('button', { name: 'Confirm the change' }),
    ).toBeDisabled();
  });

  it('lists what a held change adds, one line each', async () => {
    open(viewOf(ready({ enabled: true })));
    render(<DreamSetupScreen />);
    await userEvent.click(
      await screen.findByRole('checkbox', { name: 'billing' }),
    );
    expect(
      await within(panel()).findByText(
        'Adds repo billing, which may change .apm',
      ),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'Add folder for portal' }),
    );
    await userEvent.type(
      screen.getByLabelText('Folder for portal'),
      'AGENTS.md{Enter}',
    );
    expect(
      await within(panel()).findByText('portal may now also change AGENTS.md'),
    ).toBeInTheDocument();
  });

  it('commits a number once when Enter is followed by leaving the field', async () => {
    const a = open(viewOf(ready()), {
      'dream:save': () => new Promise(() => undefined),
    });
    render(<DreamSetupScreen />);
    const minutes = await screen.findByLabelText('Minutes idle');
    await userEvent.clear(minutes);
    await userEvent.type(minutes, '45{Enter}');
    await userEvent.tab();
    expect(callsOf(a.calls, 'dream:save')).toHaveLength(1);
  });
});

// Dreams belong to a project: every test here has one active.
beforeEach(() => {
  activateProject();
});
