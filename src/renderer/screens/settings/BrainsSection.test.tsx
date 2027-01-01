import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentsDetected } from '../../../shared/agents';
import {
  type AdoWiki,
  type BrainView,
  NEWER_AGENT_WORDS,
} from '../../../shared/brain';
import { DREAMS_NOT_ON_CODEX } from '../../../shared/dreams';
import type { Connection } from '../../../shared/types';
import { forgetLook } from '../../components/models/useAgents';
import { useStore } from '../../store';
import { installFakeApi } from '../../test-helpers/fakeApi';
import { SharingControls } from '../../components/brain/SharingControls';
import { BrainsForConnection, CreateBrainForm } from './BrainsSection';

const conn: Connection = {
  id: 'c1',
  name: 'acme-org',
  organizationUrl: 'https://dev.azure.com/acme-org',
  project: 'Acme',
  user: 'Dries',
  status: 'ok',
  checkedAt: '2026-10-14T10:00:00.000Z',
  userUniqueName: null,
  provider: 'azure-devops' as const,
  workItemOnStart: {
    moveToInProgress: true,
    assignToMe: true,
    stateOverrides: {},
  },
};

const wiki: AdoWiki = {
  id: 'w1',
  name: 'Acme.wiki',
  type: 'projectWiki',
  repositoryId: 'r1',
  version: 'wikiMaster',
  mappedPath: '/',
  gitUrl: 'https://example/_git/Acme.wiki',
};

const brain = {
  id: 'b1',
  name: 'Acme brain',
  connectionId: 'c1',
  project: 'Acme',
  path: '/data/brains/b1',
  wiki: null,
  options: {
    contextInTaskMd: true,
    addDirForClaude: true,
    syncAfterRefresh: false,
    weeklyDigest: false,
    dailyTokenCap: 500000,
    openBrainTerminalOnStart: false,
    model: 'sonnet',
    agent: 'claude',
    opencodeModel: null,
  },
  templatesVersion: 7,
  health: null,
  jobs: [],
  keeper: null,
  newerShellie: false,
} as unknown as BrainView;

/** `codex`: its version; null when it is not here. */
const detected = (
  claude: boolean,
  opencode: boolean,
  codex: string | null = null,
): AgentsDetected => {
  const probe = (found: boolean) => ({ found, version: null, path: null });
  return {
    checkedAt: '2026-11-07T10:00:00.000Z',
    agents: {
      claude: probe(claude),
      copilot: probe(false),
      opencode: probe(opencode),
      codex: { ...probe(codex !== null), version: codex },
    },
    shell: { label: 'zsh' },
  };
};
const onOpenCode = (over: object = {}) =>
  ({
    ...brain,
    options: { ...brain.options, agent: 'opencode' },
    ...over,
  }) as unknown as BrainView;
const NONE =
  "This computer has no agent for a brain yet. Install Claude Code, OpenCode, or Codex 0.180.0 or later; until then the brain's jobs fail.";

beforeEach(() => useStore.setState({ connections: [conn] }));

describe('BrainsForConnection', () => {
  it('creates a brain with the picked wiki', async () => {
    const { calls, tracked } = installFakeApi({
      'brain:wikis': () => [wiki],
      'brain:wikiPages': () => [
        { path: '/Customers', gitItemPath: '/Customers.md' },
      ],
      'brain:create': () => brain,
    });
    render(<CreateBrainForm connection={conn} />);
    const user = userEvent.setup();
    expect(screen.getByLabelText('Name')).toHaveValue('Acme brain');
    await user.selectOptions(
      await screen.findByLabelText('Wiki'),
      'Acme.wiki (project wiki)',
    );
    await user.selectOptions(
      await screen.findByLabelText('Root page'),
      '/Customers',
    );
    await user.click(screen.getByRole('button', { name: 'Create brain' }));
    await waitFor(() =>
      expect(calls.map((c) => c.channel)).toContain('brain:create'),
    );
    const create = calls.find((c) => c.channel === 'brain:create');
    expect(create?.args[0]).toEqual({
      name: 'Acme brain',
      connectionId: 'c1',
      project: 'Acme',
      path: null,
      agent: 'claude',
      wiki: {
        wikiId: 'w1',
        wikiName: 'Acme.wiki',
        type: 'projectWiki',
        repositoryId: 'r1',
        gitUrl: wiki.gitUrl,
        version: 'wikiMaster',
        mappedPath: '/',
        rootPath: '/Customers',
      },
    });
    await waitFor(() =>
      expect(tracked).toContainEqual(
        expect.objectContaining({
          name: 'settings.brain',
          props: { action: 'create' },
        }),
      ),
    );
  });

  it('disables the wiki picker until the typed project settles', async () => {
    installFakeApi({ 'brain:wikis': () => [wiki] });
    render(<CreateBrainForm connection={conn} />);
    const user = userEvent.setup();
    const picker = await screen.findByLabelText('Wiki');
    await waitFor(() => expect(picker).toBeEnabled());
    await user.type(screen.getByLabelText('Project'), ' Two');
    expect(screen.getByLabelText('Wiki')).toBeDisabled();
    await waitFor(() => expect(screen.getByLabelText('Wiki')).toBeEnabled());
  });

  it('offers a GitHub project Confluence, and asks nothing before it is wanted', async () => {
    const gh: Connection = {
      ...conn,
      organizationUrl: 'https://github.com/acme',
      provider: 'github',
    };
    useStore.setState({ connections: [gh] });
    const { calls } = installFakeApi({
      'brain:wikis': () => [wiki],
      'brain:create': () => brain,
      'confluence:sites': () => [
        { siteUrl: 'https://acme.atlassian.net', email: 'a@b.c' },
      ],
      'confluence:spaces': () => [{ id: '1', key: 'HB', name: 'Handbook' }],
      'confluence:pages': () => [],
    });
    render(<CreateBrainForm connection={gh} />);
    const user = userEvent.setup();
    expect(await screen.findByRole('radio', { name: 'No wiki' })).toBeChecked();
    expect(
      calls.some((c) => /^(brain:wikis|confluence:)/.test(c.channel)),
    ).toBe(false);
    await user.click(screen.getByRole('radio', { name: 'Confluence' }));
    await user.click(await screen.findByRole('option', { name: /Handbook/ }));
    await user.click(screen.getByRole('button', { name: 'Create brain' }));
    await waitFor(() =>
      expect(
        calls.find((c) => c.channel === 'brain:create')?.args[0],
      ).toMatchObject({ wiki: { kind: 'confluence', spaceName: 'Handbook' } }),
    );
    expect(calls.some((c) => c.channel === 'brain:wikis')).toBe(false);
  });

  it('picks a folder and shows a wikis error', async () => {
    const { calls } = installFakeApi({
      'brain:wikis': () => {
        throw new Error('Missing Code scope');
      },
      'brain:pickFolder': () => '/my/folder',
      'brain:create': () => brain,
    });
    render(<CreateBrainForm connection={conn} />);
    const user = userEvent.setup();
    expect(await screen.findByText(/Missing Code scope/)).toBeInTheDocument();
    expect(screen.getByText('Default location')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Choose…' }));
    expect(await screen.findByText('/my/folder')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Create brain' }));
    await waitFor(() =>
      expect(calls.find((c) => c.channel === 'brain:create')?.args[0]).toEqual(
        expect.objectContaining({ path: '/my/folder', wiki: null }),
      ),
    );
  });

  it('says which part of Confluence a brain follows', async () => {
    const confluence = {
      kind: 'confluence' as const,
      siteUrl: 'https://acme.atlassian.net',
      spaceId: '1',
      spaceKey: 'HB',
      spaceName: 'Handbook',
      rootPageId: null,
      rootTitle: null,
    };
    installFakeApi({
      'brain:list': () => [
        { ...brain, confluence },
        {
          ...brain,
          id: 'b2',
          confluence: { ...confluence, rootPageId: '7', rootTitle: 'Runbook' },
        },
      ],
    });
    render(<BrainsForConnection connection={conn} />);
    expect(await screen.findByText('Handbook, whole space')).toBeVisible();
    expect(screen.getByText('Handbook, Runbook')).toBeVisible();
  });

  it('lists a brain, updates an option, and leads to where its model is chosen', async () => {
    const { calls } = installFakeApi({
      'brain:list': () => [brain],
      'brain:update': () => brain,
    });
    render(<BrainsForConnection connection={conn} />);
    const user = userEvent.setup();
    expect(await screen.findByText('/data/brains/b1')).toBeInTheDocument();
    expect(screen.getByText('No wiki')).toBeInTheDocument();
    // The brain terminal never opens by itself any more: its switch is gone.
    expect(
      screen.queryByLabelText('Open the brain terminal when a task starts'),
    ).toBeNull();
    await user.click(
      screen.getByLabelText(
        'Run /sync after a wiki refresh that changed pages',
      ),
    );
    await waitFor(() =>
      expect(calls.find((c) => c.channel === 'brain:update')?.args).toEqual([
        'b1',
        { options: { syncAfterRefresh: true } },
      ]),
    );
    expect(screen.getByText('Claude Code · Sonnet')).toBeVisible();
    await user.click(
      screen.getByRole('button', { name: `Change what ${brain.name} runs on` }),
    );
    expect(useStore.getState().screen).toEqual({ kind: 'cost', tab: 'order' });
  });

  it('the card no longer shows the Azure section and links to the Sources page', async () => {
    const { calls } = installFakeApi({
      'brain:list': () => [{ ...brain, templatesVersion: 99 } as BrainView],
    });
    render(<BrainsForConnection connection={conn} />);
    expect(
      await screen.findByText("Azure is on this brain's Sources page."),
    ).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Azure' })).toBeNull();
    expect(calls.map((c) => c.channel)).not.toContain('brain:azure:status');
    await userEvent.click(screen.getByRole('button', { name: 'Open Sources' }));
    expect(useStore.getState().screen).toEqual({
      kind: 'brain',
      brainId: 'b1',
      focus: 'sources',
      source: 'azure',
    });
  });

  it('updates skills from the template diff', async () => {
    const { calls } = installFakeApi({
      'brain:list': () => [brain],
      'brain:templateDiff': () => [
        { path: 'a.md', status: 'changed' },
        { path: 'b.md', status: 'same' },
        { path: 'c.md', status: 'missing' },
      ],
    });
    render(<BrainsForConnection connection={conn} />);
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole('button', { name: 'Update skills' }),
    );
    expect(await screen.findByText('c.md')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() =>
      expect(
        calls.find((c) => c.channel === 'brain:updateTemplates')?.args,
      ).toEqual(['b1', ['a.md', 'c.md']]),
    );
  });

  it('deletes after confirming, optionally with the folder', async () => {
    const { calls } = installFakeApi({ 'brain:list': () => [brain] });
    render(<BrainsForConnection connection={conn} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    expect(screen.getByText('Delete this brain?')).toBeInTheDocument();
    await user.click(screen.getByLabelText('Also delete the folder'));
    await user.click(screen.getByRole('button', { name: 'Delete brain' }));
    await waitFor(() =>
      expect(calls.find((c) => c.channel === 'brain:delete')?.args).toEqual([
        'b1',
        true,
      ]),
    );
  });

  it('opens the folder', async () => {
    const { calls } = installFakeApi({ 'brain:list': () => [brain] });
    render(<BrainsForConnection connection={conn} />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Open folder' }),
    );
    expect(calls.find((c) => c.channel === 'brain:openFolder')?.args).toEqual([
      'b1',
    ]);
  });

  it('sends one delete on a double click', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const { calls } = installFakeApi({
      'brain:list': () => [brain],
      'brain:delete': () => gate as Promise<undefined>,
    });
    render(<BrainsForConnection connection={conn} />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    const confirm = screen.getByRole('button', { name: 'Delete brain' });
    await user.dblClick(confirm);
    expect(confirm).toBeDisabled();
    release();
    await waitFor(() =>
      expect(calls.filter((c) => c.channel === 'brain:delete')).toHaveLength(1),
    );
  });

  it('disables the toggles while an update is pending', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<BrainView>((r) => {
      release = () => r(brain);
    });
    installFakeApi({
      'brain:list': () => [brain],
      'brain:update': () => gate,
    });
    render(<BrainsForConnection connection={conn} />);
    const user = userEvent.setup();
    const toggle = await screen.findByLabelText(
      'Run /sync after a wiki refresh that changed pages',
    );
    await user.click(toggle);
    await waitFor(() => expect(toggle).toBeDisabled());
    release();
    await waitFor(() => expect(toggle).toBeEnabled());
  });

  it('queries wikis once after the project field settles', async () => {
    const { calls } = installFakeApi({ 'brain:wikis': () => [wiki] });
    render(<CreateBrainForm connection={conn} />);
    await waitFor(() =>
      expect(calls.filter((c) => c.channel === 'brain:wikis')).toHaveLength(1),
    );
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({
        advanceTimers: (ms) => vi.advanceTimersByTime(ms),
      });
      const input = screen.getByLabelText('Project');
      await user.clear(input);
      await user.type(input, 'Foo');
      expect(calls.filter((c) => c.channel === 'brain:wikis')).toHaveLength(1);
      await act(async () => {
        vi.advanceTimersByTime(500);
      });
    } finally {
      vi.useRealTimers();
    }
    await waitFor(() =>
      expect(
        calls.filter((c) => c.channel === 'brain:wikis').map((c) => c.args[1]),
      ).toEqual(['Acme', 'Foo']),
    );
  });
});

describe('archiving', () => {
  it('archives from the card, and lists an archived brain apart with Restore', async () => {
    const { calls } = installFakeApi({ 'brain:list': () => [brain] });
    render(<BrainsForConnection connection={conn} />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Archive' }),
    );
    await waitFor(() =>
      expect(calls).toContainEqual({
        channel: 'brain:update',
        args: ['b1', { archived: true }],
      }),
    );
  });

  it('shows an archived brain under its own heading with Restore', async () => {
    const { calls } = installFakeApi({
      'brain:list': () => [{ ...brain, archived: true }],
    });
    render(<BrainsForConnection connection={conn} />);
    expect(await screen.findByLabelText('Archived brains')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Restore' }));
    await waitFor(() =>
      expect(calls).toContainEqual({
        channel: 'brain:update',
        args: ['b1', { archived: false }],
      }),
    );
  });

  it('pre-selects Claude Code when it is found, labelling what was found', async () => {
    installFakeApi({ 'agents:detect': () => detected(true, true) });
    render(<CreateBrainForm connection={conn} />);
    const agent = await screen.findByLabelText('Agent');
    await waitFor(() => expect(agent).toHaveValue('claude'));
    expect(
      screen.getByRole('option', { name: 'Claude Code (found)' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('option', { name: 'OpenCode (found)' }),
    ).toBeInTheDocument();
    expect(screen.queryByText(NONE)).not.toBeInTheDocument();
    expect(
      within(agent)
        .getAllByRole('option')
        .map((o) => (o as HTMLOptionElement).value),
    ).toEqual(['claude', 'opencode', 'codex']);
    expect(screen.queryByText(DREAMS_NOT_ON_CODEX)).not.toBeInTheDocument();
  });

  it('pre-selects OpenCode when only it is found', async () => {
    installFakeApi({ 'agents:detect': () => detected(false, true) });
    render(<CreateBrainForm connection={conn} />);
    const agent = await screen.findByLabelText('Agent');
    await waitFor(() => expect(agent).toHaveValue('opencode'));
    expect(
      screen.getByRole('option', {
        name: 'Claude Code (not on this computer)',
      }),
    ).toBeInTheDocument();
    expect(screen.queryByText(NONE)).not.toBeInTheDocument();
  });

  it('makes a brain where only Codex is, and says that its dreams wait', async () => {
    const { calls } = installFakeApi({
      'agents:detect': () => detected(false, false, '0.180.0'),
      'brain:create': () => brain,
    });
    render(<CreateBrainForm connection={conn} />);
    const agent = await screen.findByLabelText('Agent');
    await waitFor(() => expect(agent).toHaveValue('codex'));
    expect(screen.getByRole('option', { name: 'Codex (found)' })).toBeEnabled();
    expect(screen.queryByText(NONE)).not.toBeInTheDocument();
    expect(screen.getByText(DREAMS_NOT_ON_CODEX)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Create brain' }));
    await waitFor(() =>
      expect(
        calls.find((c) => c.channel === 'brain:create')?.args[0],
      ).toMatchObject({ agent: 'codex' }),
    );
  });

  it('says so when Codex lists no models for the new brain', async () => {
    let list: string[] | null = null;
    const api = installFakeApi({
      'agents:detect': () => detected(true, true, '0.180.0'),
      'agents:codexModels': () => list,
    });
    render(<CreateBrainForm connection={conn} />);
    await screen.findByRole('option', { name: 'Codex (found)' });
    const noList = 'Open Codex once, so that it lists its models';
    expect(api.calls.map((c) => c.channel)).not.toContain('agents:codexModels');
    expect(screen.queryByText(noList)).toBeNull();
    await userEvent.selectOptions(screen.getByLabelText('Agent'), 'codex');
    expect(await screen.findByText(noList)).toBeVisible();
    list = ['gpt-6.3-astra'];
    fireEvent.focus(window);
    await waitFor(() => expect(screen.queryByText(noList)).toBeNull());
  });

  it.each([
    ['0.179.0', 'Codex (Needs Codex 0.180.0 or later)'],
    [null, 'Codex (not on this computer)'],
  ])('offers no Codex that is %s, and says why', async (codex, name) => {
    installFakeApi({ 'agents:detect': () => detected(false, false, codex) });
    render(<CreateBrainForm connection={conn} />);
    expect(await screen.findByRole('option', { name })).toBeDisabled();
    expect(screen.getByLabelText('Agent')).toHaveValue('claude');
    expect(screen.getByText(NONE)).toBeInTheDocument();
  });

  it('sees a Codex that was just installed', async () => {
    forgetLook();
    installFakeApi({
      'agents:detect': (force) =>
        detected(true, true, force ? '0.180.0' : null),
    });
    render(<CreateBrainForm connection={conn} />);
    expect(
      await screen.findByRole('option', {
        name: 'Codex (not on this computer)',
      }),
    ).toBeDisabled();
    act(() => screen.getByLabelText('Agent').focus());
    expect(
      await screen.findByRole('option', { name: 'Codex (found)' }),
    ).toBeEnabled();
  });

  it.each([
    [{ agent: 'codex' }, 1],
    [{ agent: 'codex', secondModel: 'claude-code:haiku' }, 0],
    [{}, 0],
  ])('the card of a brain with %o says that dreams wait: %i', async (o, n) => {
    installFakeApi({
      'brain:list': () => [
        { ...brain, options: { ...brain.options, ...o } } as BrainView,
      ],
    });
    render(<BrainsForConnection connection={conn} />);
    await screen.findByText('/data/brains/b1');
    expect(screen.queryAllByText(DREAMS_NOT_ON_CODEX)).toHaveLength(n);
  });

  it('pre-selects Claude Code and says so when none is found', async () => {
    installFakeApi({ 'agents:detect': () => detected(false, false) });
    render(<CreateBrainForm connection={conn} />);
    expect(await screen.findByText(NONE)).toBeInTheDocument();
    expect(screen.getByLabelText('Agent')).toHaveValue('claude');
  });

  it('creates a brain on the agent the user picked', async () => {
    const { calls } = installFakeApi({
      'agents:detect': () => detected(true, true),
      'brain:create': () => brain,
    });
    render(<CreateBrainForm connection={conn} />);
    const user = userEvent.setup();
    await user.selectOptions(await screen.findByLabelText('Agent'), 'opencode');
    await user.click(screen.getByRole('button', { name: 'Create brain' }));
    await waitFor(() =>
      expect(calls.find((c) => c.channel === 'brain:create')?.args[0]).toEqual(
        expect.objectContaining({ agent: 'opencode' }),
      ),
    );
  });

  it('calls onCreated with the new brain', async () => {
    installFakeApi({ 'brain:create': () => brain });
    const onCreated = vi.fn();
    render(<CreateBrainForm connection={conn} onCreated={onCreated} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Create brain' }));
    await waitFor(() =>
      expect(onCreated).toHaveBeenCalledWith(brain, 'claude'),
    );
  });

  it('offers "Write long reads" only once the skills can write them', async () => {
    const label = 'Write long reads in the background, at most two a day';
    const { calls } = installFakeApi({
      'brain:list': () => [
        brain,
        {
          ...brain,
          id: 'b2',
          path: '/data/brains/b2',
          templatesVersion: 10,
          options: { ...brain.options, writeLongReads: false },
        },
      ],
      'brain:update': () => brain,
    });
    render(<BrainsForConnection connection={conn} />);
    await screen.findByText('/data/brains/b2');
    await userEvent.click(screen.getByLabelText(label));
    await waitFor(() =>
      expect(calls.find((c) => c.channel === 'brain:update')?.args).toEqual([
        'b2',
        { options: { writeLongReads: true } },
      ]),
    );
  });

  it('offers "Send to my phone" only with a phone connected, or to switch it off', async () => {
    const label = 'Send long reads and letters to my phone';
    const sending = {
      ...brain,
      id: 'b2',
      path: '/data/brains/b2',
      options: { ...brain.options, sendToPhone: true },
    };
    installFakeApi({ 'brain:list': () => [brain, sending] });
    const first = render(<BrainsForConnection connection={conn} />);
    await screen.findByText('/data/brains/b2');
    // Not connected: only the brain that has it on shows the switch.
    expect(screen.getAllByLabelText(label)).toHaveLength(1);
    expect(screen.getByLabelText(label)).toBeChecked();
    first.unmount();

    const { calls } = installFakeApi({
      'brain:list': () => [brain],
      'brain:update': () => brain,
      'reader:status': () => ({
        connected: true,
        url: 'https://reader.example',
        lastPush: null,
        refused: false,
      }),
    });
    render(<BrainsForConnection connection={conn} />);
    await userEvent.click(await screen.findByLabelText(label));
    await waitFor(() =>
      expect(calls.find((c) => c.channel === 'brain:update')?.args).toEqual([
        'b1',
        { options: { sendToPhone: true } },
      ]),
    );
  });

  it('hints "Update skills first" for an OpenCode brain below skills version 7', async () => {
    installFakeApi({
      'brain:list': () => [onOpenCode({ templatesVersion: 6 })],
    });
    render(<BrainsForConnection connection={conn} />);
    expect(await screen.findByText('Update skills first')).toBeInTheDocument();
  });

  it('says that a brain runs on an agent this Shellie does not know', async () => {
    installFakeApi({
      'brain:list': () => [
        {
          ...brain,
          options: { ...brain.options, newerAgent: 'codex-next' },
        } as unknown as BrainView,
      ],
    });
    render(<BrainsForConnection connection={conn} />);
    expect(await screen.findByText(NEWER_AGENT_WORDS)).toBeInTheDocument();
    expect(screen.queryByText('Update skills first')).not.toBeInTheDocument();
    expect(screen.getByText('an unknown agent')).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('Claude Code · Sonnet');
  });

  it('has no hint for a ready OpenCode brain or a Claude one below version 7', async () => {
    installFakeApi({
      'brain:list': () => [
        onOpenCode({ templatesVersion: 7 }),
        { ...brain, id: 'b2', templatesVersion: 3 },
      ],
    });
    render(<BrainsForConnection connection={conn} />);
    await screen.findAllByText('/data/brains/b1');
    expect(screen.queryByText('Update skills first')).not.toBeInTheDocument();
  });
});

describe('BrainsForConnection, shared brains', () => {
  const shared = (me: boolean) =>
    ({
      ...brain,
      sharing: {
        home: 'company',
        remoteUrl: 'u',
        repositoryId: 'r',
        homeOrganizationUrl: 'https://dev.azure.com/acme',
        homeProject: 'Brains',
        joinedAt: '2026-11-13T09:00:00.000Z',
        lastPullAt: null,
        lastPushAt: null,
        status: 'ok',
        heldFile: null,
      },
      keeper: {
        installId: me ? 'me' : 'k',
        name: 'Dries',
        me,
        members: [{ installId: 'm2', name: 'Anna' }],
      },
    }) as unknown as BrainView;

  it("shows Runs on <keeper>'s Shellie instead of the automatic switches for a member", async () => {
    installFakeApi({ 'brain:list': () => [shared(false)] });
    render(<BrainsForConnection connection={conn} />);
    // The two switches this brain offers (long reads need newer skills).
    expect(await screen.findAllByText("Runs on Dries's Shellie")).toHaveLength(
      2,
    );
    expect(
      screen.queryByRole('checkbox', {
        name: 'Write a weekly digest on Mondays while the app is open',
      }),
    ).not.toBeInTheDocument();
  });
  it('says where to delete the repo of a brain shared with a GitHub project', async () => {
    const b = shared(true);
    installFakeApi({
      'brain:list': () => [
        {
          ...b,
          sharing: {
            ...b.sharing!,
            home: 'customer',
            homeOrganizationUrl: 'https://github.com/acme',
          },
          keeper: { ...b.keeper!, members: [] },
        },
      ],
    });
    render(<BrainsForConnection connection={conn} />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Stop sharing' }),
    );
    expect(
      screen.getByText(
        /The repo stays; delete it on GitHub to end it for everyone\./,
      ),
    ).toBeInTheDocument();
  });
  it.each([
    ['the keeper, on GitHub', true, 'customer', 'https://github.com/acme', 1],
    ['a member', false, 'customer', 'https://github.com/acme', 0],
    ['Azure DevOps', true, 'customer', 'https://dev.azure.com/acme', 0],
    ['a pasted address', true, 'repo', 'https://github.com/acme', 0],
  ] as const)(
    'Give people access opens the list of people: %s',
    async (_, me, home, homeOrganizationUrl, shown) => {
      const b = shared(me);
      const a = installFakeApi({
        'brain:list': () => [
          { ...b, sharing: { ...b.sharing!, home, homeOrganizationUrl } },
        ],
      });
      render(<BrainsForConnection connection={conn} />);
      await screen.findByRole('button', {
        name: me ? 'Stop sharing' : 'Leave',
      });
      const give = screen.queryAllByRole('button', {
        name: 'Give people access',
      });
      expect(give).toHaveLength(shown);
      expect(a.calls.some((c) => c.channel === 'brain:access')).toBe(false);
      if (!shown) return;
      await userEvent.click(give[0]);
      expect(
        await screen.findByText('Who can use this brain'),
      ).toBeInTheDocument();
      expect(a.calls).toContainEqual({ channel: 'brain:access', args: ['b1'] });
      await userEvent.click(screen.getByRole('button', { name: 'Not now' }));
      expect(screen.queryByText('Who can use this brain')).toBeNull();
    },
  );
  const onGithub = (me: boolean) => {
    const b = shared(me);
    return {
      ...b,
      sharing: {
        ...b.sharing!,
        home: 'customer' as const,
        homeOrganizationUrl: 'https://github.com/acme',
      },
    };
  };
  it('the list of people closes when a colleague takes over', async () => {
    installFakeApi({});
    const { rerender } = render(<SharingControls brain={onGithub(true)} />);
    await userEvent.click(
      screen.getByRole('button', { name: 'Give people access' }),
    );
    expect(screen.getByText('Who can use this brain')).toBeInTheDocument();
    rerender(<SharingControls brain={onGithub(false)} />);
    expect(screen.queryByText('Who can use this brain')).toBeNull();
  });
  it('nothing beside the list of people closes it while access is being given', async () => {
    installFakeApi({
      'brain:access': () => ({
        status: 'ok',
        rows: [
          {
            id: 'user:anna',
            kind: 'person',
            name: 'anna-k',
            writes: ['shop'],
            reads: [],
            has: null,
          },
        ],
        partial: false,
        pageUrl: '',
      }),
      'brain:giveAccess': () => new Promise(() => undefined),
    });
    render(<SharingControls brain={onGithub(true)} />);
    await userEvent.click(
      screen.getByRole('button', { name: 'Give people access' }),
    );
    await userEvent.click(
      await screen.findByRole('button', { name: 'Give access to 1' }),
    );
    expect(screen.getByRole('button', { name: 'Stop sharing' })).toBeDisabled();
  });
  it('lets the keeper hand over to a member and stop sharing', async () => {
    const a = installFakeApi({
      'brain:list': () => [shared(true)],
      'brain:handOver': () => undefined,
      'brain:stopSharing': () => undefined,
    });
    render(<BrainsForConnection connection={conn} />);
    await userEvent.selectOptions(
      await screen.findByLabelText('Hand over to'),
      'Anna',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Hand over' }));
    await waitFor(() =>
      expect(a.calls).toContainEqual({
        channel: 'brain:handOver',
        args: ['b1', 'm2'],
      }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Stop sharing' }));
    // Colleagues joined: first the question to hand over.
    await userEvent.click(screen.getByRole('button', { name: 'Stop anyway' }));
    expect(
      screen.getByText(
        /The repo stays; delete it in Azure DevOps to end it for everyone\./,
      ),
    ).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'Stop sharing this brain' }),
    );
    await waitFor(() =>
      expect(a.calls).toContainEqual({
        channel: 'brain:stopSharing',
        args: ['b1'],
      }),
    );
  });
  describe('through a Teams folder', () => {
    const inTeams = (me: boolean) => {
      const b = shared(me);
      return {
        ...b,
        sharing: { ...b.sharing, home: 'folder', remoteUrl: '' },
        keeper: { ...b.keeper, members: [] },
      } as BrainView;
    };
    it('says so and who keeps it; stopping leaves the folder', async () => {
      installFakeApi({ 'brain:list': () => [inTeams(true)] });
      render(<BrainsForConnection connection={conn} />);
      expect(
        await screen.findByText('Shared through a Teams folder, kept by you.'),
      ).toBeInTheDocument();
      await userEvent.click(
        screen.getByRole('button', { name: 'Stop sharing' }),
      );
      expect(
        screen.getByText(
          /The Teams folder stays; delete it in Teams to end it for everyone\./,
        ),
      ).toBeInTheDocument();
    });
    it('leaving keeps the copy here and leaves the folder', async () => {
      installFakeApi({ 'brain:list': () => [inTeams(false)] });
      render(<BrainsForConnection connection={conn} />);
      expect(
        await screen.findByText(
          'Shared through a Teams folder, kept by Dries.',
        ),
      ).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Leave' }));
      expect(
        screen.getByText(
          'Leave this brain? Your copy stays on this computer, archived, unless you delete it. The Teams folder stays as it is, and colleagues keep the brain.',
        ),
      ).toBeInTheDocument();
      expect(
        screen.getByLabelText(
          "Also delete the brain's folder on this computer",
        ),
      ).toBeInTheDocument();
    });
  });
  it('lets a member take over after confirming', async () => {
    const a = installFakeApi({
      'brain:list': () => [shared(false)],
      'brain:takeOver': () => undefined,
    });
    render(<BrainsForConnection connection={conn} />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Take over' }),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Take over as keeper' }),
    );
    await waitFor(() =>
      expect(a.calls).toContainEqual({
        channel: 'brain:takeOver',
        args: ['b1'],
      }),
    );
  });
  it('asks the keeper to hand over before archiving, and archives anyway when asked', async () => {
    const a = installFakeApi({
      'brain:list': () => [shared(true)],
      'brain:update': () => shared(true),
      'brain:handOver': () => undefined,
    });
    render(<BrainsForConnection connection={conn} />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Archive' }),
    );
    expect(a.calls.some((c) => c.channel === 'brain:update')).toBe(false);
    expect(
      screen.getByText(/You keep this brain\. Hand over first/),
    ).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('New keeper'), 'Anna');
    await userEvent.click(
      within(screen.getByText(/You keep this brain/).closest('div')!).getByRole(
        'button',
        { name: 'Hand over' },
      ),
    );
    await waitFor(() =>
      expect(a.calls).toContainEqual({
        channel: 'brain:handOver',
        args: ['b1', 'm2'],
      }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Archive' }));
    await userEvent.click(
      screen.getByRole('button', { name: 'Archive anyway' }),
    );
    await waitFor(() =>
      expect(a.calls).toContainEqual({
        channel: 'brain:update',
        args: ['b1', { archived: true }],
      }),
    );
  });
  it('asks the keeper to hand over before deleting, then confirms the delete', async () => {
    installFakeApi({ 'brain:list': () => [shared(true)] });
    render(<BrainsForConnection connection={conn} />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Delete' }),
    );
    await userEvent.click(
      screen.getByRole('button', { name: 'Delete anyway' }),
    );
    expect(screen.getByText('Delete this brain?')).toBeInTheDocument();
  });
  it('lets a member leave, archiving or deleting their copy, instead of Archive and Delete', async () => {
    const a = installFakeApi({
      'brain:list': () => [shared(false)],
      'brain:leave': () => undefined,
    });
    render(<BrainsForConnection connection={conn} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Leave' }));
    expect(
      screen.queryByRole('button', { name: 'Archive' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Delete' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Stop sharing' }),
    ).not.toBeInTheDocument();
    await userEvent.click(
      screen.getByRole('button', { name: 'Leave and archive' }),
    );
    await waitFor(() =>
      expect(a.calls).toContainEqual({
        channel: 'brain:leave',
        args: ['b1', 'archive'],
      }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Leave' }));
    await userEvent.click(screen.getByLabelText('Also delete the folder'));
    await userEvent.click(
      screen.getByRole('button', { name: 'Leave and delete' }),
    );
    await waitFor(() =>
      expect(a.calls).toContainEqual({
        channel: 'brain:leave',
        args: ['b1', 'delete', true],
      }),
    );
  });
  it('says Update skills on a shared brain updates them for everyone', async () => {
    installFakeApi({
      'brain:list': () => [shared(true)],
      'brain:templateDiff': () => [{ path: 'SCHEMA.md', status: 'changed' }],
    });
    render(<BrainsForConnection connection={conn} />);
    await userEvent.click(
      await screen.findByRole('button', { name: 'Update skills' }),
    );
    expect(
      await screen.findByText(
        'This brain is shared: applying updates the skills for everyone who shares it.',
      ),
    ).toBeInTheDocument();
  });
});
