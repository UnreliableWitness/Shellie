import { describe, expect, it } from 'vitest';
import {
  capital,
  escapeRegExp,
  orList,
  round6,
  sameName,
  spacedNumber,
} from './text';

describe('text', () => {
  it('orList joins with commas and one "or"', () => {
    expect(orList([])).toBe('');
    expect(orList(['a'])).toBe('a');
    expect(orList(['a', 'b'])).toBe('a or b');
    expect(orList(['a', 'b', 'c'])).toBe('a, b or c');
  });

  it('spacedNumber puts a space between thousands', () => {
    expect(spacedNumber(999)).toBe('999');
    expect(spacedNumber(5_000_000)).toBe('5 000 000');
  });

  it('round6 keeps six decimals', () => {
    expect(round6(0.1234567)).toBe(0.123457);
  });

  it('sameName looks past upper and lower case only', () => {
    expect(sameName('Contoso', 'contoso')).toBe(true);
    expect(sameName('Contoso', ' contoso')).toBe(false);
    expect(sameName('é', 'e')).toBe(false);
  });

  it('capital changes the first letter only', () => {
    expect(capital('work item ID')).toBe('Work item ID');
    expect(capital('')).toBe('');
  });

  it('escapeRegExp makes any text match itself', () => {
    const s = 'a.b*c+d?^${e}(f)|[g]\\h';
    expect(new RegExp(`^${escapeRegExp(s)}$`).test(s)).toBe(true);
    expect(new RegExp(`^${escapeRegExp('a.b')}$`).test('axb')).toBe(false);
  });
});
