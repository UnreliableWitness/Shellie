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
        },
      ],
    });
    const rows = newestFirst([...rowsOf(runs), ...triageRows(team, runs)]);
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

  it('the week of another bot: only its own, a colleague named where the tracker knows, own runs once', () => {
    const did = (over: Partial<BotTeamDid>): BotTeamDid => ({
      at: at(9, 0),
      botId: 'pr-reviewer',
      kind: 'reviewed',
      what: 'pull request 12, version 2: Retry uploads',
      by: 'Anna Peeters',
      url: 'https://ado.example/pr/12',
      target: { itemId: prKey(12), repo: null, version: 2 },
      ...over,
    });
    const week = {
      did: [
        did({}),
        did({
          target: { itemId: prKey(12), repo: null, version: 1 },
          url: 'u',
        }),
        did({ botId: 'ci-fixer', kind: 'build-read' }),
        did({ botId: null, kind: 'fix-opened', target: undefined }),
      ],
      unread: [],
      readAt: at(10, 0),
    };
    const mine = botRow({
      botId: 'pr-reviewer',
      itemId: prKey(12),
      pr: { version: 1 } as BotRunRow['pr'],
    });
    expect(weekRows(week, 'pr-reviewer', [mine])).toMatchObject([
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
    const item = did({
      botId: 'keeper',
      kind: 'item-checked',
      by: null,
      target: { itemId: 5, repo: null },
    });
    expect(weekRows({ ...week, did: [item] }, 'keeper', [])).toMatchObject([
      { said: 'Checked it', ranWith: 'A colleague’s computer' },
    ]);
    // A run that failed here does not hide a colleague's check; a build's mark is the run's whatever came of it.
    const lost = botRow({ botId: 'keeper', itemId: 5, ...failed });
    expect(weekRows({ ...week, did: [item] }, 'keeper', [lost])).toHaveLength(
      1,
    );
    const build = did({
      botId: 'ci-fixer',
      kind: 'build-read',
      target: { itemId: buildKey(31), repo: null },
    });
    const broke = botRow({
      botId: 'ci-fixer',
      itemId: buildKey(31),
      ...failed,
    });
    expect(weekRows({ ...week, did: [build] }, 'ci-fixer', [broke])).toEqual(
      [],
    );
  });

  it('offers Try again only where no newer run took care of it, and never for a build', () => {
    const rows = rowsOf(
      [
        botRow({ id: 'n', itemId: 413 }),
        botRow({ id: 'w', itemId: 413, repo: 'web', ...failed }),
        botRow({ id: 'o', itemId: 413, ...failed }),
        botRow({ id: 'g', itemId: 414, ...failed }),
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

  it('a newer run that is not in the list takes Try again away too', () => {
    const old = botRow({ id: 'o', startedAt: at(8, 0), ...failed });
    const newer = botRow({ id: 'n', startedAt: at(9, 0) });
    const v = botsView();
    expect(ownRows(v, [old])[0].retry).not.toBeNull();
    const known = knownRuns([old], [newer, old]);
    expect(known.map((r) => r.id)).toEqual(['n', 'o']);
    expect(ownRows(v, [old], known)[0].retry).toBeNull();
  });

  it('says what a run came to in its bot’s own words', () => {
    const custom = { nothing: false, tags: [] };
    const { diff: _diff, ...fix } = botFix();
    const said = (run: Partial<BotRunRow>) =>
      rowsOf([botRow({ ...none, ...run })])[0].said;
    expect(said({ botId: 'keeper', keeper: 'proposal' })).toBe(
      'Proposed a change to the brain',
    );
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
