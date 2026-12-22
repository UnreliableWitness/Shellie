import { describe, expect, it } from 'vitest';
import { guessType, SOURCE_TYPES } from './useBrainDrop';

describe('guessType', () => {
  it('gives mail for .eml and .msg', () => {
    expect(guessType('Offer.eml')).toBe('mail');
    expect(guessType('Offer.MSG')).toBe('mail');
    expect(guessType('a.vtt')).toBe('transcript');
    expect(guessType('a.pdf')).toBe('doc');
  });
  it('lets a person pick mail', () => {
    expect(SOURCE_TYPES).toContain('mail');
  });
});
