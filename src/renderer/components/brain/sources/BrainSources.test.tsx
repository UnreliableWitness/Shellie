import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { BrainView } from '../../../../shared/brain';
import type {
  BrainRunOutcome,
  BrainRunView,
} from '../../../../shared/brainRuns';
import { shortDate } from '../../../format';
import { brainView } from '../../../test-helpers/brainFixture';
import { installFakeApi } from '../../../test-helpers/fakeApi';
import { BrainSources } from './BrainSources';
import type { SourceAction, SourceId } from './sourcesModel';

// The Azure section reads Azure through its own channels and the store: a marker stands in for it here.
vi.mock('../../../screens/settings/BrainAzureSection', () => ({
  BrainAzureSection: ({ onUpdateSkills }: { onUpdateSkills?: () => void }) => (
    <div data-testid="azure-section">
      <button type="button" onClick={onUpdateSkills}>
        Stub update skills
      </button>
    </div>
  ),
}));

const daysAgo = (n: number, hour = 9) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
};

// Its own tests hold what it does; here: when the panel offers it.
vi.mock('./WikiChoice', () => ({
  WikiChoice: () => <div data-testid="wiki-choice" />,
}));

let runId = 0;
const run = (
  channel: BrainRunView['channel'],
  ago: number,
  outcome: BrainRunOutcome = 'changed',
): BrainRunView => ({
  id: `r${++runId}`,
  brainId: 'b1',
  channel,
  outcome,
  startedAt: null,
  at: daysAgo(ago),
  sessionId: null,
  byHand: false,
  agent: false,
  counts: {},
  tokens: 0,
  costEur: 0,
});

type Handlers = Parameters<typeof installFakeApi>[0];

function setup({
  brain = brainView(),
  runs = { since: daysAgo(30), runs: [] as BrainRunView[] },
  handlers = {} as Handlers,
  onAction = vi.fn(),
  onRefreshAll = vi.fn(),
  lessonPages = 0,
}: {
  brain?: BrainView;
  runs?: { since: string | null; runs: BrainRunView[] };
  handlers?: Handlers;
  onAction?: (action: SourceAction, row: SourceId) => Promise<void> | void;
  onRefreshAll?: () => Promise<void> | void;
  lessonPages?: number;
} = {}) {
  const fake = installFakeApi({ 'brain:runs': () => runs, ...handlers });
  const view = render(
    <BrainSources
      brain={brain}
      lessonPages={lessonPages}
      conflicts={0}
      active
      onAction={onAction}
      onRefreshAll={onRefreshAll}
    />,
  );
  return { ...fake, ...view, onAction, onRefreshAll };
}

const rowOf = (el: HTMLElement) => el.closest('button') as HTMLElement;
const rowButton = (name: string) =>
  rowOf(screen.getByText(name, { selector: '.brain-sources-name' }));
const findRow = async (name: string) =>
  rowOf(await screen.findByText(name, { selector: '.brain-sources-name' }));
const BAND = 'What Shellie does with what comes in';
/** The detail panel: the one region that is not the band of tiles. */
const panel = () => screen.getByRole('region', { name: (n) => n !== BAND });

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe('BrainSources', () => {
  it('shows seven rows in three groups with their states in words', async () => {
    setup();
    await findRow('Wiki');
    const groups = screen.getAllByRole('group');
    expect(groups.map((g) => g.getAttribute('aria-label'))).toEqual([
      'Written knowledge',
      'The work',
      'The running system',
    ]);
    const names = (g: HTMLElement) =>
      within(g)
        .getAllByRole('button')
        .map((b) => b.querySelector('.brain-sources-name')?.textContent);
    expect(names(groups[0])).toEqual([
      'Wiki',
      'Files and notes you add',
      'Dreams',
      'Colleagues',
    ]);
    expect(names(groups[1])).toEqual([
      'Task sessions',
      'Work items and pull requests',
    ]);
    expect(names(groups[2])).toEqual(['Azure']);
    expect(rowButton('Files and notes you add')).toHaveTextContent(
      '3 waiting to be captured',
    );
    expect(rowButton('Wiki')).toHaveTextContent('Not set up');
    expect(rowButton('Colleagues')).toHaveTextContent('Not shared');
    expect(screen.getByText('1 needs you')).toBeInTheDocument();
    expect(screen.getByText('6 not set up')).toBeInTheDocument();
    expect(screen.queryByText(/up to date$/)).not.toBeInTheDocument();
    expect(
      screen.getByText(
        'Everything that flows into this brain, how fresh it is, and what needs you.',
      ),
    ).toBeInTheDocument();
  });

  it('selects the first row that needs you', async () => {
    setup();
    expect(await findRow('Files and notes you add')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(rowButton('Wiki')).toHaveAttribute('aria-pressed', 'false');
    expect(panel()).toHaveAccessibleName('Source: Files and notes you add');
    expect(within(panel()).getByText('Needs you')).toBeInTheDocument();
    expect(
      within(panel()).getByText(
        '3 files were added but not yet read into pages.',
      ),
    ).toBeInTheDocument();
  });

  it('clicking a row shows its story and lines', async () => {
    setup({ lessonPages: 4 });
    await userEvent.click(await findRow('Task sessions'));
    expect(rowButton('Task sessions')).toHaveAttribute('aria-pressed', 'true');
    expect(panel()).toHaveAccessibleName('Source: Task sessions');
    expect(panel()).toHaveTextContent(
      'When a task finishes, Shellie dreams about it: it reads what was said in its Claude Code and OpenCode sessions and proposes what is worth keeping. Most ways of working go in by themselves. You decide about the rest, and can take one back, on the Dreams tab.',
    );
    expect(panel()).toHaveTextContent('In the brain');
    expect(within(panel()).getByText('Lesson pages')).toBeInTheDocument();
    expect(within(panel()).getByText('4')).toBeInTheDocument();
  });

  it('keeps the selected row when the inputs are fetched again', async () => {
    const { emit, calls } = setup();
    await userEvent.click(await findRow('Task sessions'));
    act(() => emit('brain:changed', { brainId: 'b1' }));
    await waitFor(() =>
      expect(calls.filter((c) => c.channel === 'brain:runs')).toHaveLength(2),
    );
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(rowButton('Task sessions')).toHaveAttribute('aria-pressed', 'true');
    expect(panel()).toHaveAccessibleName('Source: Task sessions');
  });

  it('the needs-you button calls onAction with the row action and is disabled until it settles', async () => {
    const d = deferred();
    const onAction = vi.fn(() => d.promise);
    setup({ onAction });
    await findRow('Files and notes you add');
    const button = within(panel()).getByRole('button', {
      name: 'Capture 3 files',
    });
    await userEvent.click(button);
    await userEvent.click(button);
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction).toHaveBeenCalledWith('capture', 'files');
    expect(button).toBeDisabled();
    await act(async () => d.resolve());
    expect(button).toBeEnabled();
  });

  it('a needs-you with no button says its sentence only', async () => {
    // The Azure CLI missing: the step lives in the Azure section, not a button.
    setup({
      handlers: {
        'brain:azure:status': () => ({
          az: 'missing',
          account: null,
          config: {
            environments: [
              {
                name: 'dev',
                subscriptionId: 's',
                subscriptionName: '',
                resourceGroups: ['rg'],
              },
            ],
          },
          overviews: [],
          last: null,
          reading: null,
        }),
      },
      brain: brainView({ templatesVersion: 99, health: null }),
    });
    await userEvent.click(await findRow('Azure'));
    expect(panel()).toHaveTextContent(
      'Azure CLI is not installed on this computer.',
    );
    const needs = within(panel())
      .getByText('Needs you')
      .closest('.brain-sources-needs') as HTMLElement;
    expect(within(needs).queryByRole('button')).not.toBeInTheDocument();
  });

  it('Refresh all calls onRefreshAll once for two quick presses', async () => {
    const d = deferred();
    const onRefreshAll = vi.fn(() => d.promise);
    setup({ onRefreshAll });
    await findRow('Azure');
    const button = screen.getByRole('button', { name: 'Refresh all' });
    await userEvent.click(button);
    await userEvent.click(button);
    expect(onRefreshAll).toHaveBeenCalledTimes(1);
    expect(button).toBeDisabled();
    await act(async () => d.resolve());
    expect(button).toBeEnabled();
  });

  it('a row whose input failed says it could not be read while the others render', async () => {
    setup({
      handlers: {
        'dream:get': () => {
          throw new Error('no dreams');
        },
      },
    });
    expect(await findRow('Dreams')).toHaveTextContent('Could not be read');
    expect(rowButton('Files and notes you add')).toHaveTextContent(
      '3 waiting to be captured',
    );
  });

  it("the Azure row's panel mounts the Azure section", async () => {
    const onAction = vi.fn();
    setup({ onAction });
    await userEvent.click(await findRow('Azure'));
    expect(panel()).toHaveAccessibleName('Source: Azure');
    expect(within(panel()).getByTestId('azure-section')).toBeInTheDocument();
    expect(panel()).not.toHaveTextContent('In the brain');
    await userEvent.click(
      within(panel()).getByRole('button', { name: 'Stub update skills' }),
    );
    expect(onAction).toHaveBeenCalledWith('update-skills', 'azure');
  });

  it('shows Recorded since while the log is younger than 14 days and not after', async () => {
    const since = daysAgo(3);
    const young = setup({ runs: { since, runs: [] } });
    expect(
      await screen.findByText(`Recorded since ${shortDate(since)}`),
    ).toBeInTheDocument();
    expect(screen.getByText('nothing')).toBeInTheDocument();
    expect(screen.getByText('checked, no change')).toBeInTheDocument();
    expect(screen.getByText('brought something in')).toBeInTheDocument();
    expect(screen.getByText('failed')).toBeInTheDocument();
    young.unmount();

    setup({ runs: { since: daysAgo(20), runs: [] } });
    await findRow('Azure');
    expect(screen.queryByText(/Recorded since/)).not.toBeInTheDocument();
  });

  it('a strip has 14 marks and a sentence for screen readers', async () => {
    setup({
      runs: {
        since: daysAgo(30),
        runs: [run('files', 2), run('files', 1), run('files', 0, 'failed')],
      },
    });
    const row = await findRow('Files and notes you add');
    const strip = row.querySelector('.brain-sources-strip') as HTMLElement;
    expect(strip).toHaveAttribute('aria-hidden', 'true');
    const marks = strip.querySelectorAll('.brain-sources-mark');
    expect(marks).toHaveLength(14);
    expect(strip.querySelectorAll('.is-changed')).toHaveLength(2);
    expect(strip.querySelectorAll('.is-failed')).toHaveLength(1);
    expect(row).toHaveTextContent('Last 14 days: changed on 2, failed on 1');
  });

  it('a row that runs elsewhere says where and has no strip', async () => {
    const brain = brainView({
      sharing: {
        home: 'company',
        remoteUrl: 'https://dev.azure.com/acme/Brains/_git/acme',
        repositoryId: 'repo',
        homeOrganizationUrl: 'https://dev.azure.com/acme',
        homeProject: 'Brains',
        joinedAt: daysAgo(30),
        lastPullAt: null,
        lastPushAt: null,
        status: 'ok',
        heldFile: null,
        heldReason: null,
      },
      keeper: { installId: 'i2', name: 'Anna', me: false, members: [] },
    });
    setup({ brain });
    const row = await findRow('Task sessions');
    expect(row).toHaveTextContent("Runs on Anna's Shellie");
    expect(row.querySelector('.brain-sources-strip')).toBeNull();
    expect(
      rowButton('Files and notes you add').querySelector(
        '.brain-sources-strip',
      ),
    ).not.toBeNull();
    await userEvent.click(row);
    expect(panel()).toHaveTextContent("Runs on Anna's Shellie");
  });

  it('a row that is not set up draws no strip but keeps its place', async () => {
    setup();
    const row = await findRow('Colleagues');
    expect(row).toHaveTextContent('Not shared');
    expect(row.querySelector('.brain-sources-strip')).toBeNull();
    expect(row.querySelector('.brain-sources-nostrip')).not.toBeNull();
    expect(row).not.toHaveTextContent('Last 14 days');
  });

  it('says Reading… under the header until all four inputs have answered', async () => {
    setup({ handlers: { 'bot:get': () => new Promise<never>(() => {}) } });
    expect(await screen.findByText('Reading…')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Refresh all' })).toBeEnabled();
    expect(
      document.querySelector('.brain-sources-name'),
    ).not.toBeInTheDocument();
  });

  it('each line has a help tip', async () => {
    setup();
    await findRow('Files and notes you add');
    for (const label of [
      'Not captured',
      'Pictures described',
      'Captures this week',
    ]) {
      expect(within(panel()).getByText(label)).toBeInTheDocument();
      expect(
        within(panel()).getByRole('button', {
          name: `Help: what ${label} counts`,
        }),
      ).toBeInTheDocument();
    }
    const band = screen.getByRole('region', { name: BAND });
    expect(
      within(band).getByRole('button', {
        name: 'Help: what Daily limit counts',
      }),
    ).toBeInTheDocument();
  });
});

describe('the wiki of a brain that follows none', () => {
  const open = async () =>
    userEvent.click(await screen.findByRole('button', { name: /^Wiki/ }));

  it('is chosen in the panel', async () => {
    setup({ brain: brainView({ wiki: null }) });
    await open();
    expect(screen.getByTestId('wiki-choice')).toBeInTheDocument();
  });

  it('is not chosen on an archived brain', async () => {
    setup({ brain: brainView({ wiki: null, archived: true }) });
    await open();
    expect(screen.queryByTestId('wiki-choice')).toBeNull();
  });
});

describe('the wiki of a brain that follows Confluence', () => {
  const siteUrl = 'https://acme.atlassian.net';
  const following = (over: Partial<BrainView> = {}) =>
    brainView({
      wiki: null,
      confluence: {
        kind: 'confluence',
        siteUrl,
        spaceId: '1',
        spaceKey: 'HB',
        spaceName: 'Handbook',
        rootPageId: null,
        rootTitle: null,
      },
      confluenceEmail: 'ann@acme.example',
      ...over,
    });
  const open = async () => userEvent.click(await findRow('Confluence'));
  const failed = (counts: Record<string, number>) => ({
    since: daysAgo(30),
    runs: [{ ...run('wiki', 0, 'failed'), counts }],
  });

  it('lets lost pages go when the person says so', async () => {
    const { onAction } = setup({
      brain: following(),
      runs: failed({ lost: 38 }),
    });
    await open();
    await userEvent.click(
      screen.getByRole('button', { name: 'Remove 38 pages' }),
    );
    expect(onAction).toHaveBeenCalledWith('accept-lost', 'wiki', 38);
  });

  it('takes a new token in the panel, and refreshes at once', async () => {
    const { calls, onAction } = setup({
      brain: following(),
      runs: failed({ signIn: 1 }),
      handlers: {
        'confluence:connect': () => ({ siteUrl, email: 'ann@acme.example' }),
      },
    });
    await open();
    expect(screen.queryByText(/Signed in to/)).toBeNull();
    await userEvent.click(
      screen.getByRole('button', { name: 'Enter a new token' }),
    );
    expect(screen.getByLabelText('Site address')).toHaveAttribute('readonly');
    await userEvent.type(screen.getByLabelText('API token'), 'new{Enter}');
    await waitFor(() =>
      expect(onAction).toHaveBeenCalledWith('refresh-wiki', 'wiki'),
    );
    expect(calls.some((c) => c.channel === 'confluence:connect')).toBe(true);
    expect(screen.queryByLabelText('API token')).toBeNull();
  });

  it('says who is signed in, and signs out', async () => {
    const { calls } = setup({
      brain: following(),
      handlers: { 'confluence:signOut': () => undefined },
    });
    await open();
    expect(screen.queryByTestId('wiki-choice')).toBeNull();
    expect(
      screen.getByText('Signed in to acme.atlassian.net as ann@acme.example'),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(calls.find((c) => c.channel === 'confluence:signOut')?.args).toEqual(
      [siteUrl],
    );
  });

  it('shows no sign-in on a colleague’s computer', async () => {
    setup({
      brain: following({
        keeper: { installId: 'k', name: 'Anna', me: false, members: [] },
      }),
    });
    await open();
    expect(screen.queryByText(/Signed in to/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Refresh now' })).toBeNull();
  });
});
