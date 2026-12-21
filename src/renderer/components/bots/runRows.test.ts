import { describe, expect, it } from 'vitest';
import { buildKey } from '../../../shared/botFix';
import { prKey } from '../../../shared/botPr';
import type { BotRunRow } from '../../../shared/botView';
import {
  botCard,
  botFix,
  botRow,
  botsView,
  botTeam,
  fixerCard,
  guardCard,
  keeperCard,
} from '../../test-helpers/botFixtures';
import { runRows } from './runRows';

const at = (h: number, m: number) => new Date(2026, 11, 5, h, m).toISOString();
const failed = { outcome: 'failed' as const, reason: 'No report' };
const none = { size: null, risk: null };
const rowsOf = (runs: BotRunRow[], over: Parameters<typeof botsView>[0] = {}) =>
  runRows(
    botsView({
      bots: [botCard(), keeperCard(), guardCard(), fixerCard()],
      runs,
      ...over,
    }),
    null,
  );

describe('the runs as rows', () => {
  it('this computer’s and the team’s, newest first, an item once', () => {
    const rows = runRows(
      botsView({
        runs: [
          botRow({ startedAt: at(9, 11), endedAt: at(9, 12) }),
          botRow({
            id: 'r0',
            itemId: 413,
            outcome: 'failed',
            reason: 'Could not post the comment',
            startedAt: at(8, 0),
            endedAt: at(8, 1),
          }),
        ],
      }),
      botTeam({
        claims: [
          {
            itemId: 418,
            title: 'Export fails',
            by: 'Anna Peeters',
            since: at(9, 41),
          },
        ],
        triaged: [
          {
            itemId: 415,
            title: 'Retry export uploads on a 503',
            by: 'Bram Claes',
            at: at(7, 0),
            size: 's',
            risk: 'low',
          },
          // This computer's own run, as the tracker has it: shown once.
          {
            itemId: 417,
            title: 'Rotate',
            by: 'Dries Hoebeke',
            at: at(9, 12),
            size: 'm',
            risk: 'high',
          },
        ],
      }),
    );
    expect(rows.map((r) => [r.itemId, r.ranOn, r.said])).toEqual([
      [418, 'Anna’s computer', 'Triaging…'],
      [417, 'This computer', null],
      [413, 'This computer', 'Could not post the comment'],
      [415, 'Bram’s computer', null],
    ]);
    expect(rows[0]).toMatchObject({ running: true, open: null });
    expect(rows[1]).toMatchObject({
      done: true,
      tokens: 9400,
      size: 'm',
      risk: 'high',
      open: { kind: 'bot-run', runId: 'r1' },
    });
    expect(rows[2]).toMatchObject({ failed: true, done: false, retry: true });
    expect(rows[3]).toMatchObject({
      done: true,
      size: 's',
      open: { kind: 'bot-run', itemId: 415 },
    });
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
    expect(rows.find((r) => r.key === 'run:w')?.repo).toBe('web');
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
