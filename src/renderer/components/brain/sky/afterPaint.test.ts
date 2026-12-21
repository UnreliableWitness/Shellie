import { afterEach, describe, expect, it, vi } from 'vitest';
import { whenIdleAfterPaint } from './afterPaint';

describe('whenIdleAfterPaint', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('waits for the next frame and then for the browser to be idle, with a timeout', () => {
    const frames: FrameRequestCallback[] = [];
    const idles: { cb: IdleRequestCallback; timeout?: number }[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) =>
      frames.push(cb),
    );
    vi.stubGlobal(
      'requestIdleCallback',
      (cb: IdleRequestCallback, o?: IdleRequestOptions) =>
        idles.push({ cb, timeout: o?.timeout }),
    );
    const fn = vi.fn();
    whenIdleAfterPaint(fn, 700);
    expect(idles).toHaveLength(0);
    frames[0](0);
    expect(fn).not.toHaveBeenCalled();
    expect(idles[0].timeout).toBe(700);
    idles[0].cb({ didTimeout: false, timeRemaining: () => 10 });
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('without requestIdleCallback, runs in a task after the frame', () => {
    vi.useFakeTimers();
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) =>
      frames.push(cb),
    );
    vi.stubGlobal('requestIdleCallback', undefined);
    const fn = vi.fn();
    whenIdleAfterPaint(fn);
    frames[0](0);
    expect(fn).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('runs nothing once cancelled', () => {
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', undefined);
    vi.stubGlobal('requestIdleCallback', undefined);
    const fn = vi.fn();
    whenIdleAfterPaint(fn)();
    vi.runAllTimers();
    expect(fn).not.toHaveBeenCalled();
  });
});
