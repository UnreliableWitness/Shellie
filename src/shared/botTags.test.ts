import { describe, expect, it } from 'vitest';
import {
  formatTags,
  hasTag,
  isClaimMark,
  KIND_CLAIMS,
  parseTags,
  riskOf,
  sizeOf,
  claimIs,
  TRIAGE_OPS,
  withClaim,
  withFailed,
  withTriage,
  withoutClaim,
  withoutFailed,
} from './botTags';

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
