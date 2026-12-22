import { describe, expect, it } from 'vitest';
import { buildKey } from '../../../shared/botFix';
import { prKey } from '../../../shared/botPr';
import { botModelLabel } from '../../../shared/bots';
import type { BotRunRow, BotTeamDid } from '../../../shared/botView';
import {
  botCard,
  botFix,
  botRow,
  botsView,
  botTeam,
  fixerCard,
  guardCard,
  implementerCard,
  implementSaid,
  keeperCard,
  MODEL,
} from '../../test-helpers/botFixtures';
import {
  knownRuns,
  newestFirst,
  ownRows,
  triageRows,
  weekRows,
} from './runRows';

const at = (h: number, m: number) => new Date(2026, 11, 5, h, m).toISOString();
const failed = { outcome: 'failed' as const, reason: 'No report' };
const none = { size: null, risk: null };
const rowsOf = (runs: BotRunRow[], over: Parameters<typeof botsView>[0] = {}) =>
  ownRows(
    botsView({
      bots: [botCard(), keeperCard(), guardCard(), fixerCard()],
      ...over,
    }),
    runs,
  );

describe('the runs as rows', () => {
  it('this computer’s and Triage’s on colleagues’ computers, newest first, an item once and nobody named', () => {
    const runs = [
      botRow({ startedAt: at(9, 11), endedAt: at(9, 12) }),
      botRow({
        id: 'r0',
        itemId: 413,
        startedAt: at(8, 0),
        endedAt: at(8, 1),
        ...failed,
      }),
    ];
    const by = 'Anna Peeters';
    const team = botTeam({
      claims: [{ itemId: 418, title: 'Export fails', by, since: at(9, 41) }],
      triaged: [
        {
          itemId: 415,
          title: 'Retry',
          by,
          at: at(7, 0),
          size: 's',
          risk: 'low',
        },
        // This computer's own run, as the tracker has it: shown once.
        {
          itemId: 417,
          title: 'Rotate',
          by,
          at: at(9, 12),
          size: 'm',
          risk: 'high',
          mine: true,
        },
      ],
    });
    const rows = newestFirst([...rowsOf(runs), ...triageRows(team)]);
    expect(rows.map((r) => [r.itemId, r.ranWith, r.said, r.state])).toEqual([
      [418, 'A colleague’s computer', 'Triaging…', 'running'],
      [417, botModelLabel(MODEL), null, 'posted'],
      [413, botModelLabel(MODEL), 'No report', 'failed'],
      [415, 'A colleague’s computer', null, 'posted'],
    ]);
    expect(rows[0].open).toBeNull();
    expect(rows[1]).toMatchObject({
      tokens: 9400,
      eur: 0.03,
      size: 'm',
      risk: 'high',
      took: '1 min',
      open: { kind: 'bot-run', runId: 'r1' },
    });
    expect(rows[3]).toMatchObject({
      size: 's',
      eur: null,
      open: { kind: 'bot-run', itemId: 415 },
    });
  });

  it('the week of another bot: only its own, less what this computer did, a colleague named where the tracker knows', () => {
    const did = (over: Partial<BotTeamDid>): BotTeamDid => ({
      at: at(9, 0),
      botId: 'pr-reviewer',
      kind: 'reviewed',
      what: 'pull request 12, version 2: Retry uploads',
      by: 'Anna Peeters',
      url: 'https://ado.example/pr/12',
      ...over,
    });
    const week = {
      did: [
        did({}),
        did({ url: 'u', mine: true }),
        did({ botId: 'ci-fixer', kind: 'build-read' }),
        did({ botId: null, kind: 'fix-opened' }),
        did({ botId: 'keeper', kind: 'item-checked', by: null }),
      ],
      unread: [],
      readAt: at(10, 0),
    };
    expect(weekRows(week, 'pr-reviewer')).toMatchObject([
      {
        itemId: null,
        title: 'Pull request 12, version 2: Retry uploads',
        said: 'Read it',
        ranWith: 'Anna’s computer',
        url: 'https://ado.example/pr/12',
        eur: null,
        open: null,
      },
    ]);
    expect(weekRows(week, 'keeper')).toMatchObject([
      { said: 'Checked it', ranWith: 'A colleague’s computer' },
    ]);
  });

  it('offers Try again only where no newer run took care of it, and never for a build', () => {
    const rows = rowsOf(
      [
        botRow({ id: 'n', itemId: 413 }),
        botRow({ id: 'w', itemId: 413, repo: 'web', ...failed }),
        botRow({ id: 'o', itemId: 413, newer: true, ...failed }),
        botRow({ id: 'g', itemId: 414, ...failed }),
        // Its page starts a try; giving it back would take its question off.
        botRow({ id: 't', itemId: 415, byTry: true, ...failed }),
        // A build stays marked, so a try is the way.
        botRow({
          id: 'b',
          botId: 'ci-fixer',
          itemId: buildKey(31),
          ...failed,
        }),
      ],
      {
        // Working again on 414, before its run has a row.
        running: {
          runId: null,
          botId: 'triage',
          itemId: 414,
          itemTitle: null,
          startedAt: null,
          kind: 'run',
          step: null,
        },
      },
    );
    expect(rows.filter((r) => r.retry).map((r) => r.key)).toEqual(['run:w']);
    expect(rows.find((r) => r.key === 'run:w')?.retry).toEqual({
      itemId: 413,
      repo: 'web',
    });
  });

  it('the same runs from two reads are one list, newest first', () => {
    const old = botRow({ id: 'o', startedAt: at(8, 0) });
    const newer = botRow({ id: 'n', startedAt: at(9, 0) });
    expect(knownRuns([old], [newer, old]).map((r) => r.id)).toEqual(['n', 'o']);
  });

  it('says what a run of the Implementer came to', () => {
    const said = (run: Partial<BotRunRow>) =>
      rowsOf([botRow({ ...none, botId: 'implementer', ...run })], {
        bots: [implementerCard()],
      })[0].said;
    const came = (over: Parameters<typeof implementSaid>[0]) =>
      said({ implement: implementSaid(over) });
    expect(came({})).toBe('Asked');
    expect(came({ result: 'too-big' })).toBe('Asked');
    expect(came({ result: 'clear' })).toBe('Clear');
    expect(came({ result: 'feature' })).toBe('Left to a person');
    const practice = { outcome: 'tried', shadow: true } as const;
    expect(
      said({ ...practice, implement: implementSaid({ asked: false }) }),
    ).toBe('Practice run: it would ask two questions');
    expect(
      said({ ...practice, implement: implementSaid({ result: 'clear' }) }),
    ).toBe('Practice run: Clear');
    expect(said({ outcome: 'tried', implement: implementSaid() })).toBe(
      'Tried, nothing posted',
    );
    const reason = 'The item changed during the run, so nothing was posted';
    expect(said({ outcome: 'lost-claim', reason })).toBe(reason);
    expect(said({ outcome: 'running' })).toBe('Reading…');
  });

  it('says what a run came to in its bot’s own words', () => {
    const custom = { nothing: false, tags: [] };
    const { diff: _diff, ...fix } = botFix();
    const said = (run: Partial<BotRunRow>) =>
      rowsOf([botRow({ ...none, ...run })])[0].said;
    expect(said({ botId: 'keeper', keeper: 'proposal' })).toBe(
      'Proposed a change to the brain',
    );
    const proposed = { botId: 'keeper', keeper: 'proposal' as const };
    const by = { by: 'Jan Maes', at: '2026-12-21T10:00:00.000Z' };
    const after = (keeperAnswer: BotRunRow['keeperAnswer']) =>
      said({ ...proposed, keeperAnswer });
    expect(after({ id: 'p1', state: 'open' })).toBe(
      'Proposed a change to the brain · waits for an answer',
    );
    expect(after({ id: 'p1', state: 'accepted', ...by })).toBe(
      'Proposed a change to the brain · accepted by Jan Maes, 21 Dec',
    );
    expect(
      after({ id: 'p1', state: 'declined', ...by, reason: 'Not decided.' }),
    ).toBe(
      'Proposed a change to the brain · declined by Jan Maes, 21 Dec: Not decided.',
    );
    expect(after({ id: 'p1', state: 'gone' })).toBe(
      'Proposed a change to the brain · not in the brain any more',
    );
    expect(
      said({
        botId: 'keeper',
        keeper: 'question',
        keeperAnswer: { id: 'q1', state: 'dismissed', ...by },
      }),
    ).toBe('Asked a question · set aside by Jan Maes, 21 Dec');
    expect(said({ botId: 'keeper', keeper: 'nothing' })).toBe(
      'The brain already has it',
    );
    const guard = { botId: 'scope-guard' };
    expect(
      said({ ...guard, custom: { nothing: false, tags: ['scope-out'] } }),
    ).toBe('Tagged scope-out');
    // A practice run says what it would have done, to judge it by.
    expect(
      said({
        ...guard,
        outcome: 'tried',
        shadow: true,
        custom: { nothing: false, tags: ['scope-out'] },
      }),
    ).toBe('Practice run: Tagged scope-out');
    expect(said({ outcome: 'tried', shadow: true })).toBe(
      'Practice run, nothing posted',
    );
    expect(said({ ...guard, custom: { nothing: true, tags: [] } })).toBe(
      'Nothing to say',
    );
    expect(said({ ...guard, outcome: 'running' })).toBe('Reading…');
    expect(said({ outcome: 'running' })).toBe('Triaging…');
    expect(
      said({
        custom,
        itemId: prKey(12),
        pr: {
          findings: [{ file: 'a.ts', line: 1, says: 'x' }],
        } as unknown as BotRunRow['pr'],
      }),
    ).toBe('A summary and 1 comment on lines');
    expect(
      said({
        custom,
        wiki: {
          change: { page: '/Uploads', kind: 'replace', why: 'x' },
        } as unknown as BotRunRow['wiki'],
      }),
    ).toBe('A change to the wiki page /Uploads');
    expect(said({ botId: 'ci-fixer', custom, fix })).toBe(
      'A fix waits for you',
    );
  });
});
