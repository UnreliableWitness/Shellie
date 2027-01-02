import { describe, expect, it } from 'vitest';
import { slugify } from './naming';
import { freeTaskName, TASK_NAMES } from './taskNames';

describe('TASK_NAMES', () => {
  it('has at least 100, each once', () => {
    expect(TASK_NAMES.length).toBeGreaterThanOrEqual(100);
    expect(new Set(TASK_NAMES).size).toBe(TASK_NAMES.length);
  });
  it('has names that are a branch and a folder as they are, of one to three words', () => {
    for (const name of TASK_NAMES) {
      expect(slugify(name)).toBe(name);
      expect(name.split('-').length, name).toBeLessThanOrEqual(3);
    }
  });
  it('has nobody’s name and nothing rude', () => {
    for (const name of ['schrodingers-test', 'turing-tarpit', 'byte-me'])
      expect(TASK_NAMES).not.toContain(name);
  });
  it('has the ones the owner was shown', () => {
    for (const name of ['rubber-duck', 'heisenbug', 'yak-shave', 'off-by-one'])
      expect(TASK_NAMES).toContain(name);
  });
});

describe('freeTaskName', () => {
  it('never gives one that is taken', () => {
    const taken = new Set(TASK_NAMES.filter((n) => n !== 'heisenbug'));
    expect(freeTaskName(taken)).toBe('heisenbug');
  });
  it('puts a number behind it once all are taken', () => {
    const taken = new Set(TASK_NAMES);
    const second = freeTaskName(taken, () => 0);
    expect(second).toBe(`${TASK_NAMES[0]}-2`);
    for (const n of TASK_NAMES) taken.add(`${n}-2`);
    expect(freeTaskName(taken, () => 0)).toBe(`${TASK_NAMES[0]}-3`);
  });
  it('differs from one time to the next', () => {
    expect(freeTaskName(new Set(), () => 0)).not.toBe(
      freeTaskName(new Set(), () => 0.99),
    );
  });
});
