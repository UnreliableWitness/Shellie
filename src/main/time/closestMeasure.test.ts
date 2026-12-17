import { describe, expect, it } from 'vitest';
import { closestMeasure } from './closestMeasure';

const m = { measured: 3000, realistic: 3600, wallClock: 7200 };

describe('closestMeasure', () => {
  it('names the measure the booked time is nearest to', () => {
    expect(closestMeasure(3050, m)).toBe('measured');
    expect(closestMeasure(3550, m)).toBe('realistic');
    expect(closestMeasure(7300, m)).toBe('wallClock');
  });
  it('is custom when the booked time is more than 5 minutes from all of them', () => {
    expect(closestMeasure(5000, m)).toBe('custom');
  });
  it('takes the nearer measure when two are within 5 minutes', () => {
    expect(closestMeasure(3400, m)).toBe('realistic');
    expect(closestMeasure(3250, m)).toBe('measured');
  });
  it('counts exactly 5 minutes away as still close', () => {
    expect(closestMeasure(3300, { ...m, realistic: 9000 })).toBe('measured');
  });
});
