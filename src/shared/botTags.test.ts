import { describe, expect, it } from 'vitest';
import {
  formatTags,
  hasTag,
  parseTags,
  riskOf,
  sizeOf,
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
    expect(withClaim(['a', 'Triaging'])).toEqual(['a', 'Triaging']);
    expect(withClaim(['a'])).toEqual(['a', 'triaging']);
    expect(withoutClaim(['a', 'Triaging'])).toEqual(['a']);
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
});
