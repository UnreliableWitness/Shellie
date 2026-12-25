import { describe, expect, it } from 'vitest';
import type { BrainView } from '../../../../shared/brain';
import type { AzureStatus } from '../../../../shared/brainAzure';
import type {
  BrainRunChannel,
  BrainRunOutcome,
  BrainRunView,
} from '../../../../shared/brainRuns';
import type { BotCard, BotsView } from '../../../../shared/botView';
import type { DreamJournalEntry, DreamView } from '../../../../shared/dreams';
import { brainJob, brainView } from '../../../test-helpers/brainFixture';
import {
  headerCounts,
  type Loaded,
  SOURCE_GROUPS,
  type SourceId,
  type SourceRow,
  sourceRows,
  type SourcesInput,
  tiles,
} from './sourcesModel';

const now = new Date(2026, 11, 14, 12, 0);
const at = (daysAgo: number, hour = 9, minute = 0) =>
  new Date(2026, 11, 14 - daysAgo, hour, minute).toISOString();

const ok = <T>(value: T): Loaded<T> => ({ ok: true, value });
const failed = { ok: false } as const;

let runId = 0;
const run = (
  channel: BrainRunChannel,
  daysAgo: number,
  outcome: BrainRunOutcome = 'changed',
  counts: Record<string, number> = {},
): BrainRunView => ({
  id: `r${++runId}`,
  brainId: 'b1',
  channel,
  outcome,
  startedAt: null,
  at: at(daysAgo),
  sessionId: null,
  byHand: false,
  agent: false,
  counts,
  tokens: 0,
  costEur: 0,
});
/** The agent job a changing refresh (or another job) queued: same channel, `agent` true. */
const agentRun = (
  channel: BrainRunChannel,
  daysAgo: number,
  outcome: BrainRunOutcome = 'changed',
  hour = 10,
): BrainRunView => ({
  ...run(channel, daysAgo, outcome),
  at: at(daysAgo, hour),
  agent: true,
});
const runs = (...list: BrainRunView[]) =>
  ok({ since: list.length ? list[0].at : null, runs: list });

const entry = (
  over: Partial<DreamJournalEntry> & { repoId: string },
): DreamJournalEntry => ({
  dreamId: 'd1',
  at: at(2),
  model: 'sonnet',
  tokens: 0,
  outcome: 'proposed',
  reason: null,
  proposals: 2,
  removedByCheck: 0,
  closed: null,
  ...over,
});
const dreams = (
  journal: DreamJournalEntry[],
  brains: DreamView['brains'] = { r1: { id: 'b1', name: 'Acme' } },
) => ok({ brains, journal } as unknown as DreamView);

const keeperCard = { bot: { kind: 'keeper' } } as unknown as BotCard;
const bots = (over: Partial<BotsView> = {}) =>
  ok({
    brain: { id: 'b1', name: 'Acme', shared: false },
    bots: [keeperCard],
    proposals: [],
    questions: [],
    keeperUnreadable: false,
    ...over,
  } as unknown as BotsView);

const azureStatus = (over: Partial<AzureStatus> = {}): Loaded<AzureStatus> =>
  ok({
    az: 'ok',
    account: 'me@example.com',
    config: {
      environments: [
        {
          name: 'dev',
          subscriptionId: '00000000-0000-0000-0000-000000000000',
          subscriptionName: '',
          resourceGroups: ['rg-dev'],
        },
      ],
    },
    overviews: ['dev'],
    last: null,
    reading: null,
    ...over,
  });

const wiki: BrainView['wiki'] = {
  wikiId: 'w1',
  wikiName: 'Orders',
  type: 'projectWiki',
  repositoryId: 'repo',
  gitUrl: 'https://example.com/wiki',
  version: 'wikiMaster',
  mappedPath: '/',
  rootPath: '/Second brain',
};

const sharing = (
  over: Partial<NonNullable<BrainView['sharing']>> = {},
): BrainView['sharing'] => ({
  home: 'company',
  remoteUrl: 'https://dev.azure.com/acme/Brains/_git/acme',
  repositoryId: 'repo',
  homeOrganizationUrl: 'https://dev.azure.com/acme',
  homeProject: 'Brains',
  joinedAt: at(30),
  lastPullAt: at(0, 9, 40),
  lastPushAt: at(1, 18, 0),
  status: 'ok',
  heldFile: null,
  heldReason: null,
  ...over,
});

const input = (over: Partial<SourcesInput> = {}): SourcesInput => ({
  brain: brainView({ wiki, lastRefreshAt: at(0, 7, 12) }),
  lessonPages: 0,
  runs: runs(),
  dreams: dreams([]),
  bots: bots(),
  azure: azureStatus(),
  conflicts: 0,
  now,
  ...over,
});

const row = (rows: SourceRow[], id: SourceId): SourceRow => {
  const r = rows.find((x) => x.id === id);
  if (!r) throw new Error(`no row ${id}`);
  return r;
};
const rowOf = (over: Partial<SourcesInput>, id: SourceId) =>
  row(sourceRows(input(over)), id);
const line = (r: SourceRow, label: string) =>
  r.lines.find((l) => l.label === label)?.value;

describe('sourceRows', () => {
  it('always seven rows in the fixed order with the group of each', () => {
    const rows = sourceRows(input());
    expect(rows.map((r) => [r.id, r.group, r.name])).toEqual([
      ['wiki', 'written', 'Azure DevOps wiki'],
      ['files', 'written', 'Files and notes you add'],
      ['dreams', 'written', 'Dreams'],
      ['team', 'written', 'Colleagues'],
      ['sessions', 'work', 'Task sessions'],
      ['keeper', 'work', 'Work items and pull requests'],
      ['azure', 'system', 'Azure'],
    ]);
    expect(SOURCE_GROUPS.map((g) => g.title)).toEqual([
      'Written knowledge',
      'The work',
      'The running system',
    ]);
  });

  it('every row states its state in words and every line has help', () => {
    for (const r of sourceRows(input())) {
      expect(r.state).not.toBe('');
      expect(r.story).not.toBe('');
      for (const l of r.lines) expect(l.help).not.toBe('');
    }
  });

  it('an input that failed marks only its row', () => {
    const rows = sourceRows(
      input({ dreams: failed, bots: failed, azure: failed }),
    );
    for (const id of ['dreams', 'keeper', 'azure'] as const) {
      const r = row(rows, id);
      expect(r.tone).toBe('bad');
      expect(r.state).toBe('Could not be read');
      expect(r.strip).toBeNull();
      expect(r.lines).toEqual([]);
      expect(r.needs).toBeNull();
    }
    expect(row(rows, 'wiki').state).toBe('Up to date');
    expect(row(rows, 'wiki').strip).toHaveLength(14);
  });

  it('a row that is not set up has no strip', () => {
    const rows = sourceRows(input());
    const off = rows.filter((r) => r.tone === 'off');
    expect(off.map((r) => r.id)).toEqual(['dreams', 'team', 'sessions']);
    for (const r of off) expect(r.strip).toBeNull();
    expect(row(rows, 'wiki').strip).toHaveLength(14);
  });

  it('runs not loaded: no strip anywhere, health lines stay', () => {
    const rows = sourceRows(input({ runs: failed }));
    for (const r of rows) expect(r.strip).toBeNull();
    const wikiRow = row(rows, 'wiki');
    expect(line(wikiRow, 'Pages')).toBe('12');
    expect(line(wikiRow, 'Changed this week')).toBeUndefined();
    expect(line(wikiRow, 'Refreshes')).toBeUndefined();
    const files = row(rows, 'files');
    expect(line(files, 'Not captured')).toBe('3');
    expect(line(files, 'Captures this week')).toBeUndefined();
    expect(row(rows, 'wiki').tone).toBe('ok');
  });

  it('another computer keeps it: wiki and sessions say where they run and have no strip, team keeps its strip', () => {
    const brain = brainView({
      wiki,
      lastRefreshAt: at(0),
      sharing: sharing(),
      keeper: { installId: 'i2', name: 'Anna', me: false, members: [] },
    });
    const rows = sourceRows(input({ brain }));
    for (const id of ['wiki', 'sessions'] as const) {
      expect(row(rows, id).elsewhere).toBe("Runs on Anna's Shellie");
      expect(row(rows, id).strip).toBeNull();
    }
    expect(row(rows, 'team').elsewhere).toBeNull();
    expect(row(rows, 'team').strip).toHaveLength(14);
    expect(row(rows, 'files').elsewhere).toBeNull();
  });

  it('this computer keeps it: nothing runs elsewhere', () => {
    const brain = brainView({
      sharing: sharing(),
      keeper: { installId: 'i1', name: 'Me', me: true, members: [] },
    });
    const rows = sourceRows(input({ brain, lessonPages: 2 }));
    expect(row(rows, 'wiki').elsewhere).toBeNull();
    expect(row(rows, 'sessions').strip).toHaveLength(14);
  });

  it('health null does not throw and files says its state without numbers', () => {
    const rows = sourceRows(input({ brain: brainView({ health: null }) }));
    const files = row(rows, 'files');
    expect(files.state).toBe('Not counted yet');
    expect(files.needs).toBeNull();
    expect(files.state).not.toMatch(/\d/);
    expect(line(files, 'Not captured')).toBeUndefined();
    expect(line(row(rows, 'wiki'), 'Pages')).toBeUndefined();
  });
});

describe('wiki row of a brain that follows Confluence', () => {
  const confluence = {
    kind: 'confluence' as const,
    siteUrl: 'https://acme.atlassian.net',
    spaceId: '1',
    spaceKey: 'HB',
    spaceName: 'Handbook',
    rootPageId: '7',
    rootTitle: 'Build / run',
  };
  const brain = (over: Partial<BrainView> = {}) =>
    brainView({
      wiki: null,
      confluence,
      confluenceEmail: 'ann@acme.example',
      lastRefreshAt: at(0, 7, 12),
      ...over,
    });

  it('says what it follows, and how many pages it left out', () => {
    const r = rowOf(
      {
        brain: brain(),
        runs: runs(run('wiki', 0, 'nothing', { leftOut: 3 })),
      },
      'wiki',
    );
    expect(r.name).toBe('Confluence');
    expect(r.sub).toMatch(/^Handbook \/ Build \/ run · \d+ pages$/);
    expect(line(r, 'Left out')).toBe('3 pages');
    expect(r.lines.find((l) => l.label === 'Left out')?.help).toBe(
      'Pages that only some people may view in Confluence, and everything under them. Shellie does not copy those into any brain. Counted at the last refresh.',
    );
    expect(r.needs).toBeNull();
    expect(line(rowOf({}, 'wiki'), 'Left out')).toBeUndefined();
  });

  it('keeps the count of the last refresh that worked', () => {
    const r = rowOf(
      {
        brain: brain(),
        runs: runs(
          run('wiki', 1, 'nothing', { leftOut: 3 }),
          run('wiki', 0, 'failed'),
        ),
      },
      'wiki',
    );
    expect(line(r, 'Left out')).toBe('3 pages');
    expect(r.needs?.action).toBe('refresh-wiki');
  });

  it('asks whether many lost pages may go', () => {
    const r = rowOf(
      { brain: brain(), runs: runs(run('wiki', 0, 'failed', { lost: 38 })) },
      'wiki',
    );
    expect(r.tone).toBe('warn');
    expect(r.needs).toEqual({
      text: '38 pages can no longer be seen with this sign-in. Remove them from the brain, or check the sign-in?',
      button: 'Remove 38 pages',
      action: 'accept-lost',
      lost: 38,
      also: { button: 'Check the sign-in', action: 'connect-confluence' },
    });
  });

  it('asks for a new token when the sign-in no longer works', () => {
    const r = rowOf(
      { brain: brain(), runs: runs(run('wiki', 0, 'failed', { signIn: 1 })) },
      'wiki',
    );
    expect(r.tone).toBe('bad');
    expect(r.needs).toEqual({
      text: 'The sign-in to acme.atlassian.net no longer works. The copied pages stay as they are.',
      button: 'Enter a new token',
      action: 'connect-confluence',
    });
  });

  it('asks neither again once a newer sign-in was given, for this brain or another one', () => {
    const asked: Record<string, number>[] = [{ signIn: 1 }, { lost: 38 }];
    for (const counts of asked) {
      const failed = run('wiki', 1, 'failed', counts);
      const needs = (confluenceSignedInAt: string) =>
        rowOf(
          { brain: brain({ confluenceSignedInAt }), runs: runs(failed) },
          'wiki',
        ).needs?.action;
      expect(needs(at(0))).toBe('refresh-wiki');
      expect(needs(at(3))).not.toBe('refresh-wiki');
    }
  });

  it('asks to connect on a computer that never was, such as a new keeper’s', () => {
    const r = rowOf({ brain: brain({ confluenceEmail: null }) }, 'wiki');
    expect(r).toMatchObject({
      tone: 'warn',
      state: 'Not connected',
      needs: {
        text: 'Connect acme.atlassian.net to keep this wiki up to date.',
        button: 'Connect',
        action: 'connect-confluence',
      },
      action: null,
    });
    expect(
      rowOf({ brain: brain({ confluenceEmail: null, archived: true }) }, 'wiki')
        .needs,
    ).toBeNull();
  });

  it('on a colleague’s computer asks nothing and offers no refresh', () => {
    const r = rowOf(
      {
        brain: brain({
          confluenceEmail: null,
          sharing: sharing(),
          keeper: { installId: 'k', name: 'Anna', me: false, members: [] },
        }),
        runs: runs(run('wiki', 0, 'failed', { signIn: 1 })),
      },
      'wiki',
    );
    expect(r).toMatchObject({
      elsewhere: "Runs on Anna's Shellie",
      tone: 'ok',
      state: 'Up to date',
      needs: null,
      action: null,
    });
    expect(r.lines.map((l) => l.label)).toEqual(['Pages']);
  });
});

describe('wiki row', () => {
  it('not set up: the panel itself offers the choice, so nothing is asked twice', () => {
    const r = rowOf({ brain: brainView({ wiki: null }) }, 'wiki');
    expect(r.tone).toBe('off');
    expect(r.state).toBe('Not set up');
    expect(r.needs).toBeNull();
    expect(r.action).toBeNull();
  });

  it('needs you when the last refresh failed', () => {
    const r = rowOf(
      { runs: runs(run('wiki', 3, 'changed'), run('wiki', 0, 'failed')) },
      'wiki',
    );
    expect(r.tone).toBe('bad');
    expect(r.state).toBe('Last refresh failed');
    expect(r.needs).toEqual({
      text: 'The last refresh failed.',
      button: 'Refresh now',
      action: 'refresh-wiki',
    });
  });

  it("a refresh followed by its agent run shows the refresh's page count", () => {
    const r = rowOf(
      {
        runs: runs(
          run('wiki', 0, 'changed', { added: 2, changed: 3 }),
          agentRun('wiki', 0, 'changed'),
        ),
      },
      'wiki',
    );
    expect(r.tone).toBe('ok');
    expect(r.last).toBe('Today 07:12 · 5 pages changed');
    expect(line(r, 'Changed this week')).toBe('5 pages');
    expect(line(r, 'Refreshes')).toBe('1');
  });

  it('a failed agent run after the last refresh needs you, with no button', () => {
    const r = rowOf(
      {
        runs: runs(
          run('wiki', 0, 'changed', { added: 2 }),
          agentRun('wiki', 0, 'failed'),
        ),
      },
      'wiki',
    );
    expect(r.tone).toBe('warn');
    expect(r.needs).toEqual({
      text: 'The wiki was refreshed, but reading the changes into the brain failed.',
      button: '',
      action: 'none',
    });
    expect(r.last).toBe('Today 07:12 · 2 pages changed');
  });

  it('a last refresh that found nothing says nothing changed, one page is singular', () => {
    const none = rowOf({ runs: runs(run('wiki', 0, 'nothing')) }, 'wiki');
    expect(none.last).toBe('Today 07:12 · nothing changed');
    const one = rowOf(
      { runs: runs(run('wiki', 0, 'changed', { changed: 1 })) },
      'wiki',
    );
    expect(one.last).toBe('Today 07:12 · 1 page changed');
  });

  it('a failed agent run before the last refresh, or one that waited, changes nothing', () => {
    const earlier = rowOf(
      {
        runs: runs(agentRun('wiki', 1, 'failed'), run('wiki', 0, 'nothing')),
      },
      'wiki',
    );
    expect(earlier.tone).toBe('ok');
    expect(earlier.needs).toBeNull();
    const waited = rowOf(
      { runs: runs(run('wiki', 0, 'changed'), agentRun('wiki', 0, 'waited')) },
      'wiki',
    );
    expect(waited.tone).toBe('ok');
    expect(waited.needs).toBeNull();
  });

  it('a failed agent run is not a failed refresh', () => {
    const r = rowOf(
      { runs: runs(run('wiki', 1, 'changed'), agentRun('wiki', 1, 'failed')) },
      'wiki',
    );
    expect(r.state).not.toBe('Last refresh failed');
  });

  it('otherwise up to date, with the refresh time and what the last run changed', () => {
    const r = rowOf(
      {
        runs: runs(
          run('wiki', 9, 'changed', { added: 9 }),
          run('wiki', 3, 'changed', { added: 4 }),
          run('wiki', 0, 'changed', { added: 1, changed: 1, removed: 1 }),
        ),
      },
      'wiki',
    );
    expect(r.tone).toBe('ok');
    expect(r.state).toBe('Up to date');
    expect(r.last).toBe('Today 07:12 · 3 pages changed');
    expect(r.sub).toBe('Orders / Second brain · 12 pages');
    expect(r.needs).toBeNull();
    expect(r.action).toEqual({ button: 'Refresh now', action: 'refresh-wiki' });
    expect(r.strip?.at(-1)).toBe('changed');
  });

  it('lines: pages, changed this week and refreshes', () => {
    const r = rowOf(
      {
        runs: runs(
          run('wiki', 9, 'changed', { added: 9 }),
          run('wiki', 3, 'changed', { added: 4, pictures: 2 }),
          run('wiki', 1, 'nothing'),
          run('wiki', 0, 'changed', { changed: 2, removed: 1 }),
          run('wiki', 0, 'stopped'),
          agentRun('wiki', 0, 'changed'),
        ),
      },
      'wiki',
    );
    expect(r.lines.map((l) => [l.label, l.value])).toEqual([
      ['Pages', '12'],
      ['Changed this week', '7 pages'],
      ['Refreshes', '3'],
    ]);
  });

  it('a refresh yesterday is worded Yesterday, an older one by its date', () => {
    expect(
      rowOf({ brain: brainView({ wiki, lastRefreshAt: at(1, 18, 5) }) }, 'wiki')
        .last,
    ).toBe('Yesterday 18:05');
    expect(
      rowOf({ brain: brainView({ wiki, lastRefreshAt: at(5) }) }, 'wiki').last,
    ).toBe('9 Dec');
  });
});

describe('files row', () => {
  it('is never off: with nothing waiting it is up to date', () => {
    const brain = brainView();
    const r = rowOf(
      { brain: { ...brain, health: { ...brain.health!, uncaptured: 0 } } },
      'files',
    );
    expect(r.tone).toBe('ok');
    expect(r.state).toBe('Up to date');
    expect(r.needs).toBeNull();
    expect(r.action).toEqual({ button: 'Add files', action: 'add-files' });
  });

  it('needs you when files wait to be captured', () => {
    const r = rowOf({}, 'files');
    expect(r.tone).toBe('warn');
    expect(r.state).toBe('3 waiting to be captured');
    expect(r.needs).toEqual({
      text: '3 files were added but not yet read into pages.',
      button: 'Capture 3 files',
      action: 'capture',
    });
  });

  it('one file is worded as one', () => {
    const brain = brainView();
    const r = rowOf(
      { brain: { ...brain, health: { ...brain.health!, uncaptured: 1 } } },
      'files',
    );
    expect(r.needs?.text).toBe('1 file was added but not yet read into pages.');
    expect(r.needs?.button).toBe('Capture 1 file');
  });

  it('running while a capture or a sync is queued or running', () => {
    for (const [kind, status] of [
      ['capture', 'queued'],
      ['capture', 'running'],
      ['sync', 'queued'],
      ['sync', 'running'],
    ] as const) {
      const r = rowOf(
        {
          brain: brainView({ jobs: [brainJob({ kind, status })] }),
        },
        'files',
      );
      expect(r.tone).toBe('run');
      expect(r.state).toBe('Reading into pages now');
    }
    const done = rowOf(
      { brain: brainView({ jobs: [brainJob({ kind: 'capture' })] }) },
      'files',
    );
    expect(done.tone).toBe('warn');
  });

  it('lines: not captured, pictures described and captures this week', () => {
    const brain = brainView();
    const pictures = { ...brain.health!.pictures, total: 240, described: 212 };
    const r = rowOf(
      {
        brain: { ...brain, health: { ...brain.health!, pictures } },
        runs: runs(
          run('files', 10),
          run('files', 2),
          run('files', 1, 'nothing'),
          run('files', 1, 'failed'),
          run('files', 0, 'waited'),
          run('files', 0, 'stopped'),
          run('files', 0),
        ),
      },
      'files',
    );
    expect(r.lines.map((l) => [l.label, l.value])).toEqual([
      ['Not captured', '3'],
      ['Pictures described', '212 of 240'],
      ['Captures this week', '3'],
    ]);
  });
});

describe('dreams row', () => {
  it('not set up while no dream has changed this brain', () => {
    const r = rowOf(
      {
        dreams: dreams([
          entry({
            repoId: 'r2',
            closed: closedBrain(2),
          }),
          entry({ repoId: 'r1' }),
        ]),
      },
      'dreams',
    );
    expect(r.tone).toBe('off');
    expect(r.state).toBe('Nothing from dreams yet');
    expect(r.needs).toBeNull();
    expect(r.action).toEqual({ button: 'Open dreams', action: 'open-dreams' });
  });

  it('otherwise up to date, last is the latest entry for this brain', () => {
    const r = rowOf(
      {
        dreams: dreams(
          [
            entry({ repoId: 'r1', at: at(2), closed: closedBrain(1) }),
            entry({ repoId: 'r3', at: at(0), closed: closedBrain(5) }),
            entry({ repoId: 'r1', at: at(6), closed: closedBrain(3) }),
          ],
          { r1: { id: 'b1', name: 'Acme' }, r3: { id: 'b9', name: 'Other' } },
        ),
      },
      'dreams',
    );
    expect(r.tone).toBe('ok');
    expect(r.state).toBe('Up to date');
    expect(r.last).toMatch(/^12 Dec · 1 page added$/);
    expect(r.lines.map((l) => [l.label, l.value])).toEqual([
      ['Dreams that changed the brain', '2'],
      ['Pages added', '4'],
    ]);
  });

  it('never needs you', () => {
    const r = rowOf(
      { dreams: dreams([entry({ repoId: 'r1', closed: closedBrain(0) })]) },
      'dreams',
    );
    expect(r.needs).toBeNull();
  });
});

describe('team row', () => {
  it('not shared', () => {
    const r = rowOf({}, 'team');
    expect(r.tone).toBe('off');
    expect(r.state).toBe('Not shared');
    expect(r.action).toBeNull();
    expect(r.needs).toBeNull();
    expect(r.story).toBe(
      'Shared, this brain gets what your colleagues add and sends them what you add: use Share with colleagues at the top of this brain.',
    );
  });

  it.each([
    [
      'held',
      { status: 'held', heldFile: 'sources/keys.md' },
      'warn',
      '',
      'none',
    ],
    [
      'unreachable',
      { status: 'unreachable', ahead: 2 },
      'bad',
      'Sync now',
      'sync',
    ],
    [
      'unauthorized',
      { status: 'unauthorized' },
      'bad',
      'Open settings',
      'open-settings',
    ],
    [
      'sign-in ended',
      {
        status: 'unauthorized',
        signIn: { kind: 'shellie', user: 'dries' },
        signInEnded: true,
      },
      'bad',
      '',
      'none',
    ],
    [
      'the account lost the repo',
      {
        status: 'unauthorized',
        signIn: { kind: 'shellie', user: 'dries' },
        signInEnded: false,
      },
      'bad',
      'Open settings',
      'open-settings',
    ],
  ] as const)('needs you when %s', (_, over, tone, button, action) => {
    const r = rowOf(
      { brain: brainView({ sharing: sharing(over as never) }) },
      'team',
    );
    expect(r.tone).toBe(tone);
    expect(r.needs?.text).toMatch(/\.$/);
    expect(r.needs?.button).toBe(button);
    expect(r.needs?.action).toBe(action);
  });

  it('the sentences of each problem', () => {
    const text = (over: object) =>
      rowOf({ brain: brainView({ sharing: sharing(over as never) }) }, 'team')
        .needs?.text;
    expect(text({ status: 'held', heldFile: 'sources/keys.md' })).toBe(
      'Sending is held: possible secret in sources/keys.md. Open Health to scrub it.',
    );
    expect(text({ status: 'held', heldReason: 'unchecked' })).toBe(
      "Sending is held: the changes couldn't be checked for secrets.",
    );
    expect(text({ status: 'held', heldReason: 'scrub' })).toBe(
      'Nothing is sent until you remove the secret again.',
    );
    expect(text({ status: 'unreachable', ahead: 2 })).toBe(
      "Shellie can't reach acme; 2 changes wait to be sent.",
    );
    expect(text({ status: 'unauthorized' })).toBe(
      "Shellie can't sign in to acme.",
    );
    expect(
      text({
        status: 'unauthorized',
        signIn: { kind: 'shellie', user: 'dries' },
        signInEnded: true,
      }),
    ).toBe(
      'Your GitHub sign-in ended. Use Sign in again at the top of this brain.',
    );
    expect(
      text({
        status: 'unauthorized',
        signIn: { kind: 'shellie', user: 'dries' },
        signInEnded: false,
      }),
    ).toBe('dries can no longer open this repo.');
  });

  it('needs you when differences wait to be settled', () => {
    const r = rowOf(
      { brain: brainView({ sharing: sharing() }), conflicts: 2 },
      'team',
    );
    expect(r.tone).toBe('warn');
    expect(r.state).toBe('2 differences to settle');
    expect(r.needs).toEqual({
      text: '2 differences wait to be settled.',
      button: 'Settle',
      action: 'open-settle',
    });
  });

  it('running while changes are being sent', () => {
    const r = rowOf(
      { brain: brainView({ sharing: sharing({ status: 'pending' }) }) },
      'team',
    );
    expect(r.tone).toBe('run');
    expect(r.state).toBe('Sending changes');
  });

  describe('through a Teams folder', () => {
    const SINCE = '2026-12-18T09:00:00.000Z';
    const row = (
      over: object = {},
      folder: object = {},
      more: Partial<SourcesInput> = {},
    ) =>
      rowOf(
        {
          brain: brainView({
            sharing: sharing({
              home: 'folder',
              folder: {
                path: '/od/Shellie brain - X',
                id: 'x',
                installDir: 'anna-1',
                waiting: [],
                dirtySince: null,
                dirtyFile: null,
                missing: 0,
                wholeError: null,
                failedSince: null,
                left: 0,
                synced: true,
                ...folder,
              },
              ...over,
            }),
          }),
          ...more,
        },
        'team',
      );
    it('says what the page says, with the step that helps', () => {
      const r = row({}, { missing: 1 });
      expect(r).toMatchObject({
        tone: 'warn',
        state: 'Files are gone from the Teams folder',
        teams: 'fill',
        needs: { text: 'Files are gone from the Teams folder.', button: '' },
      });
      expect(
        row({}, { waiting: [{ from: 'bert', since: SINCE }] }).state,
      ).toMatch(/^Waiting for a file from Bert, since /);
      expect(row({}, { left: 1 })).toMatchObject({
        teams: 'dismissLeft',
        needs: {
          text: '1 lost job was not run again. What it wrote can be added again by hand.',
        },
      });
      expect(
        row({ status: 'held', heldReason: 'secret', heldFile: 'sources/a.md' })
          .needs?.text,
      ).toBe('Held: possible secret in sources/a.md. Open Health to scrub it.');
    });
    it('is up to date with nothing missing', () => {
      const r = row({ lastPushAt: null });
      expect(r.tone).toBe('ok');
      expect(r.state).toBe('Shared through Teams · up to date');
      expect(r.needs).toBeNull();
      expect(r.teams).toBeUndefined();
    });
    it('says what it sends, or that it tries again', () => {
      expect(row({ status: 'pending', ahead: 2 })).toMatchObject({
        tone: 'run',
        state: 'Sending 2 changes',
        needs: null,
      });
      for (const ahead of [0, undefined])
        expect(row({ status: 'pending', ahead })).toMatchObject({
          tone: 'warn',
          state: 'Not in sync yet · trying again',
        });
    });
    it('says that an archived brain is not synced, with nothing to press', () => {
      const r = rowOf(
        {
          brain: brainView({
            archived: true,
            sharing: sharing({ home: 'folder', status: 'noFolder' }),
          }),
        },
        'team',
      );
      expect(r).toMatchObject({
        tone: 'off',
        state: 'Archived · not synced',
        needs: null,
        action: null,
      });
      expect(r.teams).toBeUndefined();
    });
    it('trouble comes before differences to settle, and those before all is well', () => {
      expect(row({ status: 'noFolder' }, { missing: 2 })).toMatchObject({
        tone: 'bad',
        state: "Can't find the Teams folder",
        teams: 'relink',
      });
      expect(row({}, { missing: 2 }, { conflicts: 1 }).state).toBe(
        'Files are gone from the Teams folder',
      );
      expect(row({}, {}, { conflicts: 1 }).state).toBe(
        '1 difference to settle',
      );
    });
  });

  it('otherwise in sync, last is the later of the last pull and push', () => {
    const r = rowOf({ brain: brainView({ sharing: sharing() }) }, 'team');
    expect(r.tone).toBe('ok');
    expect(r.state).toBe('In sync');
    expect(r.last).toBe('Today 09:40');
    expect(r.action).toEqual({ button: 'Sync now', action: 'sync' });
  });

  it('lines: received, sent, waiting to send and people', () => {
    const r = rowOf(
      {
        brain: brainView({
          sharing: sharing({ ahead: 1 }),
          keeper: {
            installId: 'i1',
            name: 'Me',
            me: true,
            members: [
              { installId: 'i2', name: 'Anna' },
              { installId: 'i3', name: 'Bob' },
            ],
          },
        }),
        runs: runs(
          run('team', 8, 'changed', { received: 1 }),
          run('team', 2, 'changed', { received: 1 }),
          run('team', 1, 'changed', { sent: 3 }),
          run('team', 0, 'changed', { received: 1 }),
        ),
      },
      'team',
    );
    expect(r.lines.map((l) => [l.label, l.value])).toEqual([
      ['Received this week', '2 times'],
      ['Sent this week', '3 changes'],
      ['Waiting to send', '1'],
      ['People', '3'],
    ]);
    expect(r.sub).toBe('Shared with 3 people · this computer keeps it');
  });
});

describe('sessions row', () => {
  it('not set up while no task has taught the brain', () => {
    const r = rowOf({}, 'sessions');
    expect(r.tone).toBe('off');
    expect(r.state).toBe('Nothing from tasks yet');
  });

  it('a sessions run alone is enough to be set up', () => {
    const r = rowOf({ runs: runs(run('sessions', 20)) }, 'sessions');
    expect(r.tone).toBe('ok');
  });

  it('never needs you', () => {
    expect(rowOf({ lessonPages: 3 }, 'sessions').needs).toBeNull();
  });

  it('running while a lessons job waits or runs', () => {
    const r = rowOf(
      {
        lessonPages: 3,
        brain: brainView({
          jobs: [brainJob({ kind: 'lessons', status: 'running' })],
        }),
      },
      'sessions',
    );
    expect(r.tone).toBe('run');
  });

  it('otherwise up to date with lesson pages and sessions read this week', () => {
    const r = rowOf(
      {
        lessonPages: 23,
        runs: runs(
          run('sessions', 12),
          run('sessions', 1),
          run('sessions', 1, 'failed'),
          run('sessions', 0, 'waited'),
          run('sessions', 0, 'nothing'),
        ),
      },
      'sessions',
    );
    expect(r.tone).toBe('ok');
    expect(r.state).toBe('Up to date');
    expect(r.last).toBe('Today 09:00');
    expect(r.lines.map((l) => [l.label, l.value])).toEqual([
      ['Lesson pages', '23'],
      ['Sessions read this week', '2'],
    ]);
  });
});

describe('keeper row', () => {
  it('not set up when the bots are of another brain or there is no keeper bot', () => {
    expect(
      rowOf(
        { bots: bots({ brain: { id: 'b9', name: 'Other', shared: false } }) },
        'keeper',
      ).state,
    ).toBe('Not set up');
    const r = rowOf({ bots: bots({ bots: [] }) }, 'keeper');
    expect(r.tone).toBe('off');
    expect(r.state).toBe('Not set up');
  });

  it('says why when the project has no bots on purpose, else could not be read', () => {
    const why = 'The project has no bots here on purpose.';
    const r = rowOf({ bots: { ok: false, why } }, 'keeper');
    expect(r).toMatchObject({ tone: 'off', state: why, action: null });
    expect(rowOf({ bots: { ok: false } }, 'keeper')).toMatchObject({
      tone: 'bad',
      state: 'Could not be read',
    });
  });

  it('needs you when proposals wait', () => {
    const proposals = [
      { state: 'open' },
      { state: 'open' },
    ] as unknown as BotsView['proposals'];
    const r = rowOf({ bots: bots({ proposals }) }, 'keeper');
    expect(r.tone).toBe('warn');
    expect(r.state).toBe('2 proposals wait for you');
    expect(r.needs).toEqual({
      text: '2 proposed page changes wait for your yes or no.',
      button: 'Review 2 proposals',
      action: 'open-dreams',
    });
  });

  it('open questions count with the proposals', () => {
    const proposals = [{ state: 'open' }] as unknown as BotsView['proposals'];
    const questions = [
      { state: 'open' },
      { state: 'answered' },
      { state: 'open' },
    ] as unknown as BotsView['questions'];
    const r = rowOf({ bots: bots({ proposals, questions }) }, 'keeper');
    expect(r.tone).toBe('warn');
    expect(r.state).toBe('3 proposals and questions wait for you');
    expect(r.needs?.text).toBe('3 proposals and questions wait for you.');
    expect(r.needs?.action).toBe('open-bots');
  });

  it('a keeper file this Shellie cannot read', () => {
    const r = rowOf({ bots: bots({ keeperUnreadable: true }) }, 'keeper');
    expect(r.tone).toBe('bad');
    expect(r.state).toBe('Could not be read');
  });

  it('otherwise up to date with this week’s answers', () => {
    const r = rowOf(
      {
        runs: runs(
          run('keeper', 9, 'changed', { accepted: 1 }),
          run('keeper', 2, 'changed', { accepted: 1 }),
          run('keeper', 1, 'nothing', { declined: 1 }),
          run('keeper', 0, 'changed', { accepted: 1 }),
        ),
      },
      'keeper',
    );
    expect(r.tone).toBe('ok');
    expect(r.state).toBe('Up to date');
    expect(r.action).toEqual({ button: 'Open bots', action: 'open-bots' });
    expect(r.lines.map((l) => [l.label, l.value])).toEqual([
      ['Answered this week', '3'],
      ['Accepted', '2'],
      ['Declined', '1'],
    ]);
  });
});

describe('azure row', () => {
  const ready = brainView({ templatesVersion: 17 });
  const env = (
    name: string,
    resources: number,
    notRefreshed: 'forbidden' | null = null,
  ) => ({
    name,
    resources,
    changed: 0,
    added: 0,
    removed: 0,
    notRefreshed,
    failed: [],
    notReadable: [],
    genericOnly: [],
  });
  const lastRead = (ok: boolean, environments: ReturnType<typeof env>[]) => ({
    ok,
    problem: ok ? null : ('forbidden' as const),
    at: at(0, 7, 30),
    environments,
    committed: ok,
  });

  it('environments that could not be read need you, with no button and no resource count', () => {
    const r = rowOf(
      {
        brain: ready,
        azure: azureStatus({
          last: lastRead(true, [env('dev', 41), env('QA', 0, 'forbidden')]),
        }),
      },
      'azure',
    );
    expect(r.tone).toBe('warn');
    expect(r.state).toBe('1 environment could not be read');
    expect(r.needs).toEqual({
      text: '1 environment could not be read.',
      button: '',
      action: 'none',
    });
    expect(r.sub).toBe('1 environment');
    const two = rowOf(
      {
        brain: ready,
        azure: azureStatus({
          last: lastRead(true, [
            env('dev', 0, 'forbidden'),
            env('QA', 0, 'forbidden'),
          ]),
        }),
      },
      'azure',
    );
    expect(two.state).toBe('2 environments could not be read');
  });

  it('a failed read shows no resource count', () => {
    const r = rowOf(
      {
        brain: ready,
        azure: azureStatus({ last: lastRead(false, [env('dev', 41)]) }),
      },
      'azure',
    );
    expect(r.sub).toBe('1 environment');
  });

  it('not set up without environments', () => {
    const r = rowOf(
      {
        brain: ready,
        azure: azureStatus({ config: { environments: [] }, az: 'unknown' }),
      },
      'azure',
    );
    expect(r.tone).toBe('off');
    expect(r.state).toBe('Not set up');
    expect(r.lines).toEqual([]);
  });

  it('skills below 17 need an update, with no button (the Azure section offers it)', () => {
    const r = rowOf({}, 'azure');
    expect(r.tone).toBe('warn');
    expect(r.needs).toEqual({
      text: "This brain's skills are older than reading Azure needs.",
      button: '',
      action: 'none',
    });
  });

  it.each([
    ['missing', 'Azure CLI is not installed on this computer.'],
    ['signed-out', 'This computer is not signed in to Azure.'],
  ] as const)('needs you when az is %s, with no button', (az, text) => {
    const r = rowOf({ brain: ready, azure: azureStatus({ az }) }, 'azure');
    expect(r.tone).toBe('warn');
    expect(r.needs).toEqual({ text, button: '', action: 'none' });
  });

  it('the last read failed', () => {
    const r = rowOf(
      {
        brain: ready,
        azure: azureStatus({
          last: {
            ok: false,
            problem: 'forbidden',
            at: at(0),
            environments: [],
            committed: false,
          },
        }),
      },
      'azure',
    );
    expect(r.tone).toBe('bad');
    expect(r.state).toBe('Last read failed');
    expect(r.needs?.text).toBe('The last read failed.');
  });

  it('running while a read is on', () => {
    const r = rowOf(
      {
        brain: ready,
        azure: azureStatus({
          reading: { environment: 'production', done: 31, total: 48 },
        }),
      },
      'azure',
    );
    expect(r.tone).toBe('run');
    expect(r.state).toBe('Reading production');
    expect(r.last).toBe('31 of 48 resources');
  });

  it('otherwise up to date with environments and resources', () => {
    const r = rowOf(
      {
        brain: ready,
        azure: azureStatus({
          last: {
            ok: true,
            problem: null,
            at: at(0, 7, 30),
            environments: [env('dev', 41), env('QA', 42)],
            committed: true,
          },
        }),
      },
      'azure',
    );
    expect(r.tone).toBe('ok');
    expect(r.state).toBe('Up to date');
    expect(r.last).toBe('Today 07:30');
    expect(r.sub).toBe('1 environment · 83 resources');
    expect(r.lines).toEqual([]);
    expect(r.action).toBeNull();
  });
});

describe('headerCounts', () => {
  it('counts a mixed list', () => {
    const rows = ['ok', 'ok', 'run', 'warn', 'bad', 'off', 'off'].map(
      (tone) => ({ tone }) as SourceRow,
    );
    expect(headerCounts(rows)).toEqual({
      ok: 2,
      running: 1,
      needsYou: 2,
      notSetUp: 2,
    });
  });
});

describe('tiles', () => {
  it('four tiles with health', () => {
    const brain = brainView();
    const health = {
      ...brain.health!,
      tokensToday: 182_000,
      pictures: {
        ...brain.health!.pictures,
        total: 240,
        described: 212,
        skipped: 6,
        missing: 20,
        dropped: 2,
      },
    };
    const t = tiles(
      input({
        brain: { ...brain, health },
        runs: runs(
          run('tidy', 9, 'changed'),
          run('tidy', 2, 'changed'),
          run('tidy', 1, 'nothing'),
          run('tidy', 0, 'changed'),
        ),
      }),
    );
    expect(t.map((x) => [x.label, x.value])).toEqual([
      ['Waiting to be captured', '3 files'],
      ['Pictures described', '212 of 240'],
      ['Tidied by Shellie this week', '2 times'],
      ['Agent tokens today', '182k of 500k'],
    ]);
    expect(t[0].share).toBeNull();
    expect(t[1].share).toBeCloseTo(212 / 240);
    expect(t[1].note).toBe('22 left; 6 skipped with a reason');
    expect(t[2].note).toBe('1 finding left to tidy');
    expect(t[3].share).toBeCloseTo(0.364);
    for (const x of t) expect(x.help).not.toBe('');
  });

  it('without health the values are … and no share', () => {
    const t = tiles(input({ brain: brainView({ health: null }) }));
    expect(t).toHaveLength(4);
    for (const i of [0, 1, 3]) {
      expect(t[i].value).toBe('…');
      expect(t[i].share).toBeNull();
    }
  });

  it('runs not loaded: the tidy tile has no figure', () => {
    expect(tiles(input({ runs: failed }))[2].value).toBe('…');
  });
});

function closedBrain(added: number): DreamJournalEntry['closed'] {
  return {
    as: 'brain',
    kept: added,
    dropped: 0,
    taskName: null,
    brain: { added, skipped: 0 },
  };
}
