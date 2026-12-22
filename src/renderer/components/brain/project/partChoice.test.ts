import { describe, expect, it } from 'vitest';
import { firstChoice, keptChoice } from './partChoice';

describe('firstChoice', () => {
  it('chooses the part asked for when it is there', () => {
    expect(firstChoice(['a', 'b', 'c'], new Set(['b']), 'c')).toBe('c');
  });
  it('chooses the first part with a flag, else the first', () => {
    expect(firstChoice(['a', 'b', 'c'], new Set(['c', 'b']))).toBe('b');
    expect(firstChoice(['a', 'b', 'c'], new Set())).toBe('a');
    expect(firstChoice(['a', 'b'], new Set(), 'gone')).toBe('a');
  });
  it('chooses nothing when there are no parts', () => {
    expect(firstChoice([], new Set())).toBeNull();
  });
});

describe('keptChoice', () => {
  it('keeps the chosen part while it exists, wherever it moved', () => {
    expect(keptChoice('b', ['a', 'b', 'c'], ['c', 'b'])).toBe('b');
  });
  it('moves to the next part in the list when the chosen one goes', () => {
    expect(keptChoice('b', ['a', 'b', 'c'], ['a', 'c'])).toBe('c');
  });
  it('moves to the one before when the last one goes', () => {
    expect(keptChoice('c', ['a', 'b', 'c'], ['a', 'b'])).toBe('b');
  });
  it('skips neighbours that went too', () => {
    expect(keptChoice('b', ['a', 'b', 'c', 'd'], ['a', 'd'])).toBe('d');
  });
  it('takes the first left when nothing near is left, and nothing when none is', () => {
    expect(keptChoice('b', ['a', 'b'], ['x'])).toBe('x');
    expect(keptChoice('b', ['a', 'b'], [])).toBeNull();
  });
});
