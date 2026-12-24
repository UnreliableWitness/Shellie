import { describe, expect, it } from 'vitest';
import {
  formatTags,
  carriesTags,
  hasTag,
  isClaimMark,
  KIND_CLAIMS,
  parseTags,
  riskOf,
  sizeOf,
  claimIs,
  IMPLEMENTER_MARKS,
  IMPLEMENTER_OPS,
  IMPLEMENTER_TAGS,
  TRIAGE_OPS,
  withClaim,
  withFailed,
  withBuildEnd,
  withCheck,
  withoutWorking,
  withWorking,
  withTriage,
  withoutCheck,
  withoutClaim,
  withoutFailed,
} from './botTags';

describe('the hold of a build', () => {
  const mark = 'implementer-working-00c1a1';
  it('replaces what the check left, and leaves the item as it should', () => {
    const held = withWorking(
      [
        'a',
        'Implementer-Checking',
        'implementer-checking-beef00',
        'implementer-clear',
      ],
      '00c1a1',
    );
    expect(held).toEqual(['a', 'implementer-working', mark]);
    expect(withoutWorking(held)).toEqual(['a']);
    expect(withoutWorking(held, ['implementer-clear'])).toEqual([
      'a',
      'implementer-clear',
    ]);
    expect(withBuildEnd(held, 'done')).toEqual(['a', 'implementer-checked']);
    expect(withBuildEnd(held, 'failed')).toEqual([
      'a',
      'implementer-check-failed',
    ]);
  });
  it('has a mark that GitHub’s labels are cleaned of', () => {
    expect(isClaimMark(mark, KIND_CLAIMS)).toBe(true);
    expect(isClaimMark('implementer-working', KIND_CLAIMS)).toBe(false);
  });
});

describe('bot tags', () => {
  it('parses what people type', () => {
    expect(parseTags(' Triaged ; size-L;')).toEqual(['Triaged', 'size-L']);
    expect(parseTags(undefined)).toEqual([]);
    expect(parseTags('')).toEqual([]);
  });
  it('finds a tag whatever its case', () => {
    expect(hasTag(['Triaged'], 'triaged')).toBe(true);
    expect(hasTag(['not-triaged-yet'], 'triaged')).toBe(false);
  });
  it('reads size and risk', () => {
    expect(sizeOf(['x', 'Size-L'])).toBe('l');
    expect(sizeOf(['size-xl'])).toBeNull();
    expect(sizeOf(['ai'])).toBeNull();
    expect(riskOf(['Risk-Medium'])).toBe('medium');
    expect(riskOf(['risk-urgent'])).toBeNull();
  });
  it('claims once', () => {
    expect(withClaim(['a', 'Triaging', 'triaging-beef00'], '00c1a1')).toEqual([
      'a',
      'triaging',
      'triaging-00c1a1',
    ]);
    expect(withClaim(['a'], '00c1a1')).toEqual([
      'a',
      'triaging',
      'triaging-00c1a1',
    ]);
    expect(withoutClaim(['a', 'Triaging', 'Triaging-BEEF00'])).toEqual(['a']);
    // A tag a person made that only looks like it stays.
    expect(withoutClaim(['triaging-later', 'triaging-12345'])).toEqual([
      'triaging-later',
      'triaging-12345',
    ]);
    expect(claimIs(['triaging', 'triaging-00c1a1'], '00c1a1')).toBe(true);
    expect(claimIs(['triaging', 'triaging-beef00'], '00c1a1')).toBe(false);
    expect(claimIs(['triaging-00c1a1'], '00c1a1')).toBe(false);
    // Two computers' marks on one item: the smallest wins, in whatever order they are.
    const both = ['triaging', 'triaging-beef00', 'Triaging-00C1A1'];
    expect(claimIs(both, '00c1a1')).toBe(true);
    expect(claimIs(both, 'beef00')).toBe(false);
    expect(claimIs([...both].reverse(), '00c1a1')).toBe(true);
    expect(claimIs([...both].reverse(), 'beef00')).toBe(false);
    expect(TRIAGE_OPS.withoutMark(both, 'beef00')).toEqual([
      'triaging',
      'Triaging-00C1A1',
    ]);
  });
  it('finishes a triage', () => {
    expect(withTriage(['a', 'triaging'], { size: 'm', risk: 'high' })).toEqual([
      'a',
      'triaged',
      'size-m',
      'risk-high',
    ]);
  });
  it('keeps a size or risk a person set', () => {
    expect(
      withTriage(['size-s', 'triaging'], { size: 'l', risk: 'low' }),
    ).toEqual(['size-s', 'triaged', 'risk-low']);
    expect(withTriage(['Risk-High'], { size: 'l', risk: 'low' })).toEqual([
      'Risk-High',
      'triaged',
      'size-l',
    ]);
  });
  it('does not mark triaged twice', () => {
    const tags = withTriage(['Triaged'], { size: 's', risk: 'low' });
    expect(tags.filter((t) => /^triaged$/i.test(t))).toHaveLength(1);
  });
  it('a finished triage is no longer a failed one', () => {
    expect(withTriage(['triage-failed'], { size: 's', risk: 'low' })).toEqual([
      'triaged',
      'size-s',
      'risk-low',
    ]);
  });
  it('marks a failure', () => {
    expect(withFailed(['a', 'triaging'])).toEqual(['a', 'triage-failed']);
    expect(withFailed(['Triage-Failed'])).toEqual(['Triage-Failed']);
    expect(withoutFailed(['a', 'Triage-Failed'])).toEqual(['a']);
  });
  it('round-trips', () => {
    expect(parseTags(formatTags(['a', 'b c']))).toEqual(['a', 'b c']);
    expect(formatTags([])).toBe('');
  });

  it('knows a claim mark only under the exact claim tags it is given', () => {
    const claims = [...KIND_CLAIMS, 'scope-guard-checking'];
    expect(isClaimMark('triaging-3fa9c1', claims)).toBe(true);
    expect(isClaimMark('Brain-Checking-3FA9C1', claims)).toBe(true);
    expect(isClaimMark('scope-guard-checking-0a0b0c', claims)).toBe(true);
    for (const t of [
      'triaging',
      'brain-checking',
      'triaged',
      'triaging-3fa9c',
      'triaging-xyz123',
      'size-l',
      // A person's label shaped like a custom bot's mark, of no bot.
      'double-checking-abcdef',
    ])
      expect(isClaimMark(t, claims)).toBe(false);
  });
});

describe('the Implementer’s tags', () => {
  it('has names of its own for the lock and for what a check came to', () => {
    expect(IMPLEMENTER_TAGS).toEqual({
      claim: 'implementer-checking',
      done: 'implementer-checked',
      failed: 'implementer-check-failed',
    });
    expect(IMPLEMENTER_MARKS).toEqual({
      asked: 'implementer-asked',
      clear: 'implementer-clear',
      working: 'implementer-working',
    });
    expect(IMPLEMENTER_OPS.withClaim(['triaged'], '00c1a1')).toEqual([
      'triaged',
      'implementer-checking',
      'implementer-checking-00c1a1',
    ]);
  });

  it('says what a check came to, in place of the claim and an open question', () => {
    const claimed = [
      'triaged',
      'Implementer-Asked',
      'implementer-checking',
      'implementer-checking-00c1a1',
    ];
    expect(withCheck(claimed, 'asked')).toEqual([
      'triaged',
      'Implementer-Asked',
    ]);
    expect(withCheck(claimed, 'clear')).toEqual([
      'triaged',
      'implementer-clear',
    ]);
    expect(withCheck(claimed, 'failed')).toEqual([
      'triaged',
      'implementer-check-failed',
    ]);
    expect(withCheck(['triaged'], 'asked')).toEqual([
      'triaged',
      'implementer-asked',
    ]);
    // A try a person posted: what an earlier check came to is replaced.
    const all = [
      'triaged',
      'implementer-clear',
      'implementer-check-failed',
      'implementer-asked',
    ];
    expect(withCheck(all, 'asked')).toEqual(['triaged', 'implementer-asked']);
    expect(withCheck(all, 'clear')).toEqual(['triaged', 'implementer-clear']);
    expect(withCheck(all, 'failed')).toEqual([
      'triaged',
      'implementer-check-failed',
    ]);
  });

  it('takes off what a check came to, and nothing else', () => {
    const other = ['triaged', 'implementer-checked', 'implementer-working'];
    expect(
      withoutCheck([
        ...other,
        'Implementer-Asked',
        'implementer-clear',
        'implementer-check-failed',
      ]),
    ).toEqual(other);
  });

  it('knows its claim marks', () => {
    expect(KIND_CLAIMS).toContain('implementer-checking');
    expect(isClaimMark('implementer-checking-00c1a1', KIND_CLAIMS)).toBe(true);
  });
});

describe('carriesTags', () => {
  const o = { all: ['triaged', 'size-s'], none: ['implementer-checked'] };

  it.each([
    [['triaged', 'size-s'], true],
    [[' Triaged', 'SIZE-S', 'other'], true],
    [['triaged'], false],
    [['triaged', 'size-s', 'Implementer-Checked'], false],
  ])('%j: %s', (tags, expected) => {
    expect(carriesTags(tags, o)).toBe(expected);
  });
});
