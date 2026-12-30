import { beforeEach, describe, expect, it } from 'vitest';
import { readJson, readText, writeStored } from './localStorage';

const refusing = {
  getItem: () => {
    throw new Error('refused');
  },
  setItem: () => {
    throw new Error('full');
  },
  removeItem: () => {
    throw new Error('refused');
  },
} as unknown as Storage;

describe('what is kept in localStorage', () => {
  beforeEach(() => localStorage.clear());

  it('is kept as it was written, and removed by null', () => {
    writeStored('k', 'plain');
    expect(localStorage.getItem('k')).toBe('plain');
    expect(readText('k')).toBe('plain');
    writeStored('k', null);
    expect(readText('k')).toBeNull();
    expect(localStorage.length).toBe(0);
  });

  it('reads as JSON, null when there is none or it is broken', () => {
    expect(readJson('k')).toBeNull();
    writeStored('k', '{"a":[1]}');
    expect(readJson('k')).toEqual({ a: [1] });
    writeStored('k', '{"a":');
    expect(readJson('k')).toBeNull();
  });

  it('never throws where the browser refuses it', () => {
    expect(readText('k', refusing)).toBeNull();
    expect(readJson('k', refusing)).toBeNull();
    expect(() => writeStored('k', 'x', refusing)).not.toThrow();
    expect(() => writeStored('k', null, refusing)).not.toThrow();
  });
});
