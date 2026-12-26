import { describe, expect, it } from 'vitest';
import type { Build, Finding } from '../../../shared/botBuild';
import { findingsOf } from './findings';

const NOW = new Date('2026-12-27T09:00:00.000Z');
const finding = (id: string, over: Partial<Finding> = {}): Finding => ({
  id,
  kind: 'must-fix',
  criterion: null,
  repo: 'shop',
  file: 'src/a.ts',
  line: 3,
  says: `Says ${id}.`,
  ...over,
});
const build = (
  id: string,
  findings: Finding[],
  over: { startedAt?: string; answers?: string[]; itemId?: number } = {},
) =>
  ({
    id,
    project: 'c1',
    item: { repo: null, itemId: over.itemId ?? 7, title: `Item ${id}` },
    startedAt: over.startedAt ?? '2026-12-20T09:00:00.000Z',
    rounds: [
      { report: null, review: { findings } },
      {
        report: {
          result: 'done',
          answers: (over.answers ?? []).map((f) => ({
            finding: f,
            reason: 'It is so on purpose.',
          })),
        },
        review: null,
      },
    ],
  }) as unknown as Build;
const keys = (...builds: Build[]) =>
  findingsOf(builds, (b) => `item-${b.item.itemId}`, NOW).map((f) => f.key);

describe('findingsOf', () => {
  it('has what the builder had to follow about the code, with its file', () => {
    expect(
      findingsOf([build('a', [finding('1')])], () => 'item-7', NOW),
    ).toEqual([
      {
        key: 'a/1',
        work: 'item-7',
        title: 'Item a',
        text: 'Says 1. (on src/a.ts)',
      },
    ]);
    expect(
      keys(
        build(
          'a',
          [
            finding('1', { kind: 'note' }),
            finding('2', { criterion: 1 }),
            finding('3'),
            finding('4'),
          ],
          { answers: ['3'] },
        ),
      ),
    ).toEqual(['a/4']);
  });

  it('leaves out old builds and those of another brain, and takes few of one work item', () => {
    const many = Array.from({ length: 9 }, (_, i) => finding(`${i}`));
    expect(keys(build('a', many), build('b', many))).toHaveLength(6);
    expect(
      keys(
        build('a', [finding('1')], { startedAt: '2026-08-01T09:00:00.000Z' }),
      ),
    ).toEqual([]);
    expect(findingsOf([build('a', many)], () => null, NOW)).toEqual([]);
  });
});
