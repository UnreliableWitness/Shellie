import { describe, expect, it } from 'vitest';
import {
  BOT_READS,
  BOT_WRITES,
  checkBlocks,
  starterBlocks,
  type BotBlocks,
  type BotRead,
} from './bots';
import {
  draftProblems,
  fitBlocks,
  menuFor,
  MENU_STARTS,
  tagOf,
  whyNot,
  type MenuWrite,
} from './botMenu';

const subsets = <T>(all: readonly T[]): T[][] =>
  all.reduce<T[][]>((out, x) => [...out, ...out.map((s) => [...s, x])], [[]]);

describe('the bot menu', () => {
  it('says exactly what checkBlocks accepts, for every start and every choice of reads and writes', () => {
    for (const starts of MENU_STARTS) {
      const menu = menuFor(starts);
      for (const reads of subsets<BotRead>(BOT_READS))
        for (const writes of subsets<MenuWrite>(BOT_WRITES)) {
          const fits =
            writes.length > 0 &&
            BOT_READS.every((r) =>
              reads.includes(r)
                ? menu.reads[r] !== 'no'
                : menu.reads[r] !== 'always',
            ) &&
            BOT_WRITES.every((w) =>
              writes.includes(w)
                ? menu.writes[w] !== 'no'
                : menu.writes[w] !== 'always',
            );
          const checked = checkBlocks('some-bot', {
            starts,
            reads,
            writes,
            tags: writes.includes('tags') ? ['late'] : [],
            creature: 'crab',
          });
          expect(
            checked.ok,
            `${starts} reads ${reads.join(',')} writes ${writes.join(',')}`,
          ).toBe(fits);
        }
    }
  });

  it('does not offer the Implementer’s start, nor the Security auditor’s', () => {
    expect(MENU_STARTS).toContain('new-work-item');
    expect(MENU_STARTS).not.toContain('triaged-work-item');
    expect(MENU_STARTS).not.toContain('schedule');
  });

  it('gives a reason for every part a start cannot have, and none for one it can', () => {
    for (const starts of MENU_STARTS) {
      const menu = menuFor(starts);
      for (const read of BOT_READS)
        expect(whyNot(starts, { read }) === null).toBe(
          menu.reads[read] !== 'no',
        );
      for (const write of BOT_WRITES)
        expect(whyNot(starts, { write }) === null).toBe(
          menu.writes[write] !== 'no',
        );
    }
  });

  it('moves blocks to any start as blocks that can run', () => {
    const from: BotBlocks[] = [
      starterBlocks([]),
      {
        starts: 'closed-work-item',
        reads: ['work-items', 'brain', 'repos', 'pull-requests'],
        writes: ['comment', 'tags'],
        tags: ['late'],
        creature: 'crab',
      },
      {
        starts: 'failed-build',
        reads: ['build-log', 'repos'],
        writes: ['fix'],
        tags: [],
        creature: 'crab',
      },
    ];
    for (const b of from)
      for (const starts of MENU_STARTS) {
        const moved = fitBlocks(b, starts);
        expect(
          checkBlocks('some-bot', moved).ok,
          `${b.starts} to ${starts}`,
        ).toBe(true);
        expect(moved.creature).toBe(b.creature);
      }
  });

  it('keeps what the person chose when the new start may have it, and drops the tags with the tags', () => {
    const b: BotBlocks = {
      starts: 'new-work-item',
      reads: ['brain', 'work-items'],
      writes: ['tags'],
      tags: ['late'],
      creature: 'crab',
    };
    expect(fitBlocks(b, 'closed-work-item')).toEqual({
      ...b,
      starts: 'closed-work-item',
    });
    expect(fitBlocks(b, 'pull-request')).toEqual({
      starts: 'pull-request',
      reads: ['brain', 'work-items', 'pull-requests'],
      writes: ['pr-comment'],
      tags: [],
      creature: 'crab',
    });
  });

  it('writes a typed tag the way a bot’s tag is written', () => {
    expect(tagOf('  Needs Review! ')).toBe('needs-review');
    expect(tagOf('späť')).toBe('sp');
    expect(tagOf('---')).toBe('');
  });

  it('names what keeps a draft out of the crew, by field', () => {
    const blocks = starterBlocks([]);
    expect(
      draftProblems({ name: '', job: '', blocks }, 'new-bot', []).map(
        (p) => p.field,
      ),
    ).toEqual(['name', 'job']);
    expect(
      draftProblems({ name: ' triage ', job: 'x', blocks }, 'new-bot', [
        'Triage',
      ]),
    ).toEqual([
      { field: 'name', why: 'The project already has a bot called triage' },
    ]);
    expect(
      draftProblems(
        { name: 'A', job: 'x', blocks: { ...blocks, writes: [] } },
        'new-bot',
        [],
      ),
    ).toEqual([{ field: 'writes', why: 'Choose what the bot writes' }]);
    expect(
      draftProblems(
        { name: 'A', job: 'x', blocks: { ...blocks, writes: ['tags'] } },
        'new-bot',
        [],
      ),
    ).toEqual([{ field: 'tags', why: 'Name the tags the bot may set' }]);
    expect(
      draftProblems(
        {
          name: 'A',
          job: 'x',
          blocks: { ...blocks, writes: ['tags'], tags: ['size-s'] },
        },
        'new-bot',
        [],
      ),
    ).toEqual([
      { field: 'tags', why: 'A tag that is a bot’s own mark: size-s' },
    ]);
    expect(
      draftProblems({ name: 'A', job: 'x', blocks }, 'new-bot', []),
    ).toEqual([]);
  });
});
