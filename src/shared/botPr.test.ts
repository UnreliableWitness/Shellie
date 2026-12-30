import { describe, expect, it } from 'vitest';
import { personOf } from './botPr';

describe('personOf', () => {
  it('reads whose computer a status is from', () => {
    expect(personOf('checked · Anna Peeters’s computer')).toBe('Anna Peeters');
    expect(personOf("failed 2 · Anna's computer")).toBe('Anna');
    expect(personOf('given back')).toBeNull();
  });
});
