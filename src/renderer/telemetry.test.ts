import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  installErrorTracking,
  isBenignResizeObserverError,
  LongTasks,
  reportLongFrame,
} from './telemetry';

describe('installErrorTracking', () => {
  const track = vi.fn();
  let original: typeof window.shellie;

  beforeEach(() => {
    original = window.shellie;
    (window as { shellie: unknown }).shellie = { track };
    track.mockReset();
  });

  afterEach(() => {
    (window as { shellie: unknown }).shellie = original;
  });

  function fire(target: EventTarget, message: string, error?: Error): void {
    target.dispatchEvent(new ErrorEvent('error', { message, error }));
  }

  it('ignores the harmless ResizeObserver loop notice', () => {
    const target = new EventTarget();
    installErrorTracking(target as unknown as Window);
    fire(
      target,
      'ResizeObserver loop completed with undelivered notifications.',
    );
    fire(target, 'ResizeObserver loop limit exceeded');
    expect(track).not.toHaveBeenCalled();
  });

  it('reports an ordinary error', () => {
    const target = new EventTarget();
    installErrorTracking(target as unknown as Window);
    fire(target, 'boom', new TypeError('boom'));
    expect(track).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'exception',
        errorType: 'TypeError',
        message: 'boom',
        props: { source: 'window.onerror' },
      }),
    );
  });
});

describe('isBenignResizeObserverError', () => {
  it('matches only the ResizeObserver loop wording', () => {
    expect(
      isBenignResizeObserverError(
        'ResizeObserver loop completed with undelivered notifications.',
      ),
    ).toBe(true);
    expect(
      isBenignResizeObserverError('ResizeObserver loop limit exceeded'),
    ).toBe(true);
    expect(isBenignResizeObserverError('TypeError: x is undefined')).toBe(
      false,
    );
    expect(isBenignResizeObserverError(undefined)).toBe(false);
  });
});

describe('LongTasks', () => {
  it('sums the stalls since the last take, then starts over', () => {
    const t = new LongTasks();
    expect(t.take()).toBeNull();
    t.add(60.4);
    t.add(250);
    expect(t.take()).toEqual({
      count: 2,
      totalMs: 310,
      maxMs: 250,
      over200: 1,
    });
    expect(t.take()).toBeNull();
  });
});

describe('reportLongFrame', () => {
  const track = vi.fn();
  let original: typeof window.shellie;
  beforeEach(() => {
    original = window.shellie;
    (window as { shellie: unknown }).shellie = { track };
    track.mockReset();
  });
  afterEach(() => {
    (window as { shellie: unknown }).shellie = original;
  });
  const script = (duration: number, sourceFunctionName: string) => ({
    duration,
    sourceFunctionName,
    invokerType: 'event-listener',
    sourceURL: 'file:///C:/Users/jo/app/index-abc.js?v=1',
  });

  it('reports a frame that froze the page, with the script that held it longest and no folder', () => {
    reportLongFrame({
      startTime: 4200,
      duration: 1500.4,
      blockingDuration: 1400,
      scripts: [script(100, 'small'), script(1300, 'big')],
    });
    expect(track).toHaveBeenCalledWith({
      type: 'event',
      name: 'renderer.stall',
      props: {
        function: 'big',
        file: 'index-abc.js',
        invokerType: 'event-listener',
      },
      measurements: { ms: 1500, blockingMs: 1400, scriptMs: 1300, pageS: 4 },
    });
  });

  it('leaves shorter frames to renderer.longTasks', () => {
    reportLongFrame({
      startTime: 0,
      duration: 5000,
      blockingDuration: 900,
      scripts: [],
    });
    expect(track).not.toHaveBeenCalled();
  });
});
