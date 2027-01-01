import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  currentLook,
  currentPaint,
  firstLook,
  onPaintChange,
  setLook,
} from './look';

afterEach(() => {
  delete document.documentElement.dataset.look;
  sessionStorage.clear();
});

describe('setLook', () => {
  it('marks the document and tells each listener once per change', () => {
    const changed = vi.fn();
    const off = onPaintChange(changed);
    setLook('classic');
    setLook('classic');
    expect(document.documentElement.dataset.look).toBe('classic');
    expect(changed).toHaveBeenCalledTimes(1);
    off();
    setLook('loud');
    expect(changed).toHaveBeenCalledTimes(1);
  });
  it('starts in the look given along, and after a reload in the one the window had', () => {
    expect(firstLook('loud')).toBe('loud');
    setLook('classic');
    expect(firstLook('loud')).toBe('classic');
  });
  it('is Calm until one is set', () => {
    expect(currentLook()).toBe('calm');
    expect(currentPaint()).toMatch(/^syntax-/);
    setLook('classic');
    expect(currentPaint()).toMatch(/^classic-/);
  });
});
