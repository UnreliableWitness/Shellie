import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrainSchema, type Brain } from '../../shared/brain';
import { brainPasses, startBrainScheduler } from './scheduler';

const idle = { run: async () => undefined, running: () => false };
const passes = (over: Partial<Parameters<typeof brainPasses>[0]> = {}) =>
  brainPasses({
    running: () => false,
    picture: idle,
    book: idle,
    reads: idle,
    tidy: idle,
    ...over,
  });

const wiki = {
  wikiId: 'w',
  wikiName: 'w',
  type: 'projectWiki' as const,
  repositoryId: 'r',
  gitUrl: 'https://dev.azure.com/o/p/_git/p.wiki',
  version: 'wikiMaster',
  mappedPath: '/',
  rootPath: '/',
};

const brain = (over: Partial<Brain>): Brain =>
  BrainSchema.parse({
    id: 'b',
    name: 'B',
    connectionId: 'c',
    project: 'p',
    path: '/x',
    createdAt: 't',
    ...over,
  });

describe('startBrainScheduler', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('refreshes stale mirrors and enqueues a Monday digest once', async () => {
    // Monday 2026-11-02, 09:00 local.
    let now = new Date(2026, 10, 2, 9, 0);
    const brains = [
      brain({
        id: 'stale',
        wiki,
        lastRefreshAt: new Date(2026, 10, 1, 8, 0).toISOString(),
      }),
      brain({
        id: 'fresh',
        wiki,
        lastRefreshAt: new Date(2026, 10, 2, 8, 0).toISOString(),
      }),
      brain({ id: 'never', wiki }),
      brain({
        id: 'confluence',
        confluence: {
          kind: 'confluence',
          siteUrl: 'https://acme.atlassian.net',
          spaceId: '1',
          spaceKey: 'HB',
          spaceName: 'Handbook',
          rootPageId: null,
          rootTitle: null,
        },
      }),
      brain({ id: 'nowiki' }),
      brain({
        id: 'digest',
        options: { weeklyDigest: true } as Brain['options'],
        lastDigestAt: new Date(2026, 9, 26, 9, 0).toISOString(),
      }),
      brain({
        id: 'busy',
        options: { weeklyDigest: true } as Brain['options'],
      }),
      brain({
        id: 'done',
        options: { weeklyDigest: true } as Brain['options'],
        lastDigestAt: new Date(2026, 10, 2, 0, 30).toISOString(),
      }),
    ];
    const refresh = vi.fn(async (_id: string) => undefined);
    const digest = vi.fn();
    const stop = startBrainScheduler({
      brains: () => brains,
      refresh,
      digest,
      running: (id) => id === 'busy',
      passes: passes(),
      automatic: () => true,
      now: () => now,
      tick: 1000,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(refresh.mock.calls.map((c) => c[0]).sort()).toEqual([
      'confluence',
      'never',
      'stale',
    ]);
    expect(digest.mock.calls).toEqual([['digest']]);

    // Next tick: the digest is not enqueued again although lastDigestAt did not change.
    refresh.mockClear();
    now = new Date(2026, 10, 2, 9, 15);
    await vi.advanceTimersByTimeAsync(1000);
    expect(digest).toHaveBeenCalledTimes(1);

    // Tuesday, same week: enqueued already this week, nothing again.
    digest.mockClear();
    now = new Date(2026, 10, 3, 9, 0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(digest).not.toHaveBeenCalled();

    stop();
    refresh.mockClear();
    await vi.advanceTimersByTimeAsync(5000);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('catches up a missed Monday digest on a later day of the week', async () => {
    // Tuesday 2026-11-03, 09:00 local; Monday was 2026-11-02.
    const now = new Date(2026, 10, 3, 9, 0);
    const digest = vi.fn();
    const stop = startBrainScheduler({
      brains: () => [
        brain({
          id: 'missed',
          options: { weeklyDigest: true } as Brain['options'],
          lastDigestAt: new Date(2026, 9, 27, 9, 0).toISOString(),
        }),
        brain({
          id: 'never',
          options: { weeklyDigest: true } as Brain['options'],
        }),
        brain({
          id: 'had',
          options: { weeklyDigest: true } as Brain['options'],
          lastDigestAt: new Date(2026, 10, 2, 10, 0).toISOString(),
        }),
        brain({ id: 'off', lastDigestAt: null }),
      ],
      refresh: vi.fn(async () => undefined),
      digest,
      running: () => false,
      passes: passes(),
      automatic: () => true,
      now: () => now,
      tick: 1000,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(digest.mock.calls.map((c) => c[0]).sort()).toEqual([
      'missed',
      'never',
    ]);
    stop();
  });

  it('asks for the new day on every check, also with no brain to look after', async () => {
    const error = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    const newDay = vi.fn(() => {
      throw new Error('boom');
    });
    const digest = vi.fn();
    const stop = startBrainScheduler({
      brains: () => [
        brain({ id: 'a', options: { weeklyDigest: true } as Brain['options'] }),
      ],
      refresh: vi.fn(async () => undefined),
      digest,
      running: () => false,
      passes: passes(),
      automatic: () => false,
      newDay,
      now: () => new Date(2026, 10, 3, 9, 0),
      tick: 1000,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(newDay).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(newDay).toHaveBeenCalledTimes(2);
    expect(digest).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
    stop();
  });

  it('does not refresh a brain again while its refresh is in flight', async () => {
    const now = new Date(2026, 10, 3, 9, 0);
    let finish: () => void = () => undefined;
    const refresh = vi.fn(() => new Promise<void>((r) => (finish = r)));
    const stop = startBrainScheduler({
      brains: () => [brain({ id: 'a', wiki })],
      refresh,
      digest: vi.fn(),
      running: () => false,
      passes: passes(),
      automatic: () => true,
      now: () => now,
      tick: 1000,
    });
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(refresh).toHaveBeenCalledTimes(1);
    finish();
    await vi.advanceTimersByTimeAsync(1000);
    expect(refresh).toHaveBeenCalledTimes(2);
    stop();
  });

  it('backs off a failed refresh for an hour, rejected or ok: false', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    let now = new Date(2026, 10, 3, 9, 0);
    const refresh = vi.fn(async (id: string) => {
      if (id === 'a') throw new Error('offline');
      return { ok: false, message: 'unauthorized' };
    });
    const stop = startBrainScheduler({
      brains: () => [brain({ id: 'a', wiki }), brain({ id: 'b', wiki })],
      refresh,
      digest: vi.fn(),
      running: () => false,
      passes: passes(),
      automatic: () => true,
      now: () => now,
      tick: 1000,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(refresh).toHaveBeenCalledTimes(2);
    now = new Date(2026, 10, 3, 9, 59);
    await vi.advanceTimersByTimeAsync(1000);
    expect(refresh).toHaveBeenCalledTimes(2);
    now = new Date(2026, 10, 3, 10, 0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(refresh.mock.calls.map((c) => c[0])).toEqual(['a', 'b', 'a', 'b']);
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
    stop();
  });
});

describe('a pass of the list', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('without due runs for every brain, keeps each pass in flight apart, and logs a failure by its name', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    let fail: (e: Error) => void = () => undefined;
    const one = vi.fn(() => new Promise<void>((_r, rej) => (fail = rej)));
    const two = vi.fn(() => new Promise<void>(() => undefined));
    const stop = startBrainScheduler({
      brains: () => [brain({ id: 'a' })],
      refresh: vi.fn(async () => undefined),
      digest: vi.fn(),
      running: () => false,
      passes: [
        { name: 'one', run: one, running: () => false },
        { name: 'two', run: two, running: () => false },
      ],
      automatic: () => true,
      tick: 1000,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(one).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2000);
    expect(one).toHaveBeenCalledTimes(1);
    expect(two).toHaveBeenCalledTimes(1);
    fail(new Error('disk'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(one).toHaveBeenCalledTimes(2);
    expect(two).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(
      '[brain] one pass failed',
      expect.any(Error),
    );
    log.mockRestore();
    stop();
  });
});

describe('archived brains', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('get no scheduled refresh or digest', async () => {
    vi.setSystemTime(new Date(2026, 10, 2, 9, 0));
    const refreshed: string[] = [];
    const digested: string[] = [];
    const stop = startBrainScheduler({
      brains: () => [
        brain({
          id: 'archived',
          wiki,
          archived: true,
          options: { weeklyDigest: true } as Brain['options'],
        }),
        brain({
          id: 'live',
          wiki,
          options: { weeklyDigest: true } as Brain['options'],
        }),
      ],
      refresh: async (id) => {
        refreshed.push(id);
        return { ok: true };
      },
      digest: (id) => digested.push(id),
      running: () => false,
      passes: passes(),
      automatic: () => true,
    });
    await vi.advanceTimersByTimeAsync(10);
    stop();
    expect(refreshed).toEqual(['live']);
    expect(digested).toEqual(['live']);
  });
});

describe('the one-time picture pass', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const started = {
    startedAt: 's',
    total: 2,
    sources: ['sources/a.md', 'sources/b.md'],
    done: [],
    failures: {},
    finishedAt: null,
  };

  it('starts or resumes it only for live brains on templates v6 with no pass job pending', async () => {
    const picturePass = vi.fn(async (_id: string) => undefined);
    const stop = startBrainScheduler({
      brains: () => [
        brain({ id: 'new', templatesVersion: 6 }),
        brain({ id: 'resume', templatesVersion: 6, picturePass: started }),
        brain({ id: 'v5', templatesVersion: 5 }),
        brain({ id: 'archived', templatesVersion: 6, archived: true }),
        brain({
          id: 'finished',
          templatesVersion: 6,
          picturePass: { ...started, finishedAt: 'f' },
        }),
        brain({ id: 'pending', templatesVersion: 6, picturePass: started }),
      ],
      refresh: vi.fn(async () => undefined),
      digest: vi.fn(),
      running: () => false,
      passes: passes({
        picture: { run: picturePass, running: (id) => id === 'pending' },
      }),
      automatic: () => true,
      tick: 1000,
    });
    // Not on the launch check: from the next tick on.
    await vi.advanceTimersByTimeAsync(0);
    expect(picturePass).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(picturePass.mock.calls.map((c) => c[0])).toEqual(['new', 'resume']);
    stop();
  });

  it('does not start it twice while a call is in flight, and logs a failure', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    let fail: (e: Error) => void = () => undefined;
    const picturePass = vi.fn(
      () => new Promise<void>((_r, rej) => (fail = rej)),
    );
    const stop = startBrainScheduler({
      brains: () => [brain({ id: 'a', templatesVersion: 6 })],
      refresh: vi.fn(async () => undefined),
      digest: vi.fn(),
      running: () => false,
      passes: passes({ picture: { run: picturePass, running: () => false } }),
      automatic: () => true,
      tick: 1000,
    });
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(picturePass).toHaveBeenCalledTimes(1);
    fail(new Error('git'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(picturePass).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
    stop();
  });
  it('starts the first arrangement from the second check on, only for live v8 brains under two failed attempts, none in flight', async () => {
    const bookPass = vi.fn(async (_id: string) => undefined);
    const stop = startBrainScheduler({
      brains: () => [
        brain({ id: 'new', templatesVersion: 8 }),
        brain({ id: 'one', templatesVersion: 8, bookPass: { attempts: 1 } }),
        brain({ id: 'v7', templatesVersion: 7 }),
        brain({ id: 'archived', templatesVersion: 8, archived: true }),
        brain({
          id: 'given-up',
          templatesVersion: 8,
          bookPass: { attempts: 2 },
        }),
        brain({ id: 'queued', templatesVersion: 8 }),
      ],
      refresh: vi.fn(async () => undefined),
      digest: vi.fn(),
      running: () => false,
      passes: passes({
        book: { run: bookPass, running: (id) => id === 'queued' },
      }),
      automatic: () => true,
      tick: 1000,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(bookPass).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(bookPass.mock.calls.map((c) => c[0])).toEqual(['new', 'one']);
    stop();
  });

  it('does not start the first arrangement again while its call is pending, and logs a failure', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    let fail: (e: Error) => void = () => undefined;
    const bookPass = vi.fn(() => new Promise<void>((_r, rej) => (fail = rej)));
    const stop = startBrainScheduler({
      brains: () => [brain({ id: 'a', templatesVersion: 8 })],
      refresh: vi.fn(async () => undefined),
      digest: vi.fn(),
      running: () => false,
      passes: passes({ book: { run: bookPass, running: () => false } }),
      automatic: () => true,
      tick: 1000,
    });
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(2000);
    expect(bookPass).toHaveBeenCalledTimes(1);
    fail(new Error('disk'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(bookPass).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
    stop();
  });

  it('looks for a long read from the second check on, only for live v10 brains with the switch on, none in flight', async () => {
    const on = { writeLongReads: true } as Brain['options'];
    const readsPass = vi.fn(async (_id: string) => undefined);
    const stop = startBrainScheduler({
      brains: () => [
        brain({ id: 'on', templatesVersion: 10, options: on }),
        brain({ id: 'off', templatesVersion: 10 }),
        brain({ id: 'v9', templatesVersion: 9, options: on }),
        brain({
          id: 'archived',
          templatesVersion: 10,
          options: on,
          archived: true,
        }),
        brain({ id: 'queued', templatesVersion: 10, options: on }),
      ],
      refresh: vi.fn(async () => undefined),
      digest: vi.fn(),
      running: () => false,
      passes: passes({
        reads: { run: readsPass, running: (id) => id === 'queued' },
      }),
      automatic: () => true,
      tick: 1000,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(readsPass).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(readsPass.mock.calls.map((c) => c[0])).toEqual(['on']);
    await vi.advanceTimersByTimeAsync(1000);
    expect(readsPass).toHaveBeenCalledTimes(2);
    stop();
  });

  it('starts nothing on its own for a brain this machine does not keep', async () => {
    // Monday 2026-11-02, 09:00 local.
    const now = new Date(2026, 10, 2, 9, 0);
    const all = {
      weeklyDigest: true,
      writeLongReads: true,
    } as Brain['options'];
    const refresh = vi.fn(async (_id: string) => undefined);
    const digest = vi.fn();
    const picturePass = vi.fn(async (_id: string) => undefined);
    const bookPass = vi.fn(async (_id: string) => undefined);
    const readsPass = vi.fn(async (_id: string) => undefined);
    const stop = startBrainScheduler({
      brains: () => [
        brain({ id: 'member', wiki, templatesVersion: 10, options: all }),
        brain({ id: 'keeper', wiki, templatesVersion: 10, options: all }),
      ],
      refresh,
      digest,
      running: () => false,
      passes: passes({
        picture: { run: picturePass, running: () => false },
        book: { run: bookPass, running: () => false },
        reads: { run: readsPass, running: () => false },
      }),
      automatic: (id) => id === 'keeper',
      now: () => now,
      tick: 1000,
    });
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(1000);
    for (const fn of [refresh, digest, picturePass, bookPass, readsPass])
      expect([...new Set(fn.mock.calls.map((c) => c[0]))]).toEqual(['keeper']);
    stop();
  });

  it('tidies from the second check on, only live v11 brains with the switch on that this computer runs, none in flight', async () => {
    const off = { tidyByItself: false } as Brain['options'];
    const tidyPass = vi.fn(async (_id: string) => undefined);
    const stop = startBrainScheduler({
      brains: () => [
        brain({ id: 'on', templatesVersion: 11 }),
        brain({ id: 'off', templatesVersion: 11, options: off }),
        brain({ id: 'v10', templatesVersion: 10 }),
        brain({ id: 'archived', templatesVersion: 11, archived: true }),
        brain({ id: 'queued', templatesVersion: 11 }),
        brain({ id: 'busy', templatesVersion: 11 }),
        brain({ id: 'member', templatesVersion: 11 }),
      ],
      refresh: vi.fn(async () => undefined),
      digest: vi.fn(),
      running: (id) => id === 'busy',
      passes: passes({
        running: (id) => id === 'busy',
        tidy: { run: tidyPass, running: (id) => id === 'queued' },
      }),
      automatic: (id) => id !== 'member',
      tick: 1000,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(tidyPass).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(tidyPass.mock.calls.map((c) => c[0])).toEqual(['on']);
    await vi.advanceTimersByTimeAsync(1000);
    expect(tidyPass).toHaveBeenCalledTimes(2);
    stop();
  });

  it('asks the ontology pass from the second check on, once per brain per tick, only live v18 brains this computer runs, none in flight', async () => {
    const ontologyPass = vi.fn(async (_id: string) => undefined);
    // The pass itself reads the option: it gates the proposal, not a back-fill.
    const off = { proposeOntology: false } as Brain['options'];
    const stop = startBrainScheduler({
      brains: () => [
        brain({ id: 'on', templatesVersion: 18 }),
        brain({ id: 'off', templatesVersion: 18, options: off }),
        brain({ id: 'v17', templatesVersion: 17 }),
        brain({ id: 'archived', templatesVersion: 18, archived: true }),
        brain({ id: 'queued', templatesVersion: 18 }),
        brain({ id: 'busy', templatesVersion: 18 }),
        brain({ id: 'member', templatesVersion: 18 }),
      ],
      refresh: vi.fn(async () => undefined),
      digest: vi.fn(),
      running: (id) => id === 'busy',
      passes: passes({
        running: (id) => id === 'busy',
        ontology: { run: ontologyPass, running: (id) => id === 'queued' },
      }),
      automatic: (id) => id !== 'member',
      tick: 1000,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(ontologyPass).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(ontologyPass.mock.calls.map((c) => c[0])).toEqual(['on', 'off']);
    await vi.advanceTimersByTimeAsync(1000);
    expect(ontologyPass).toHaveBeenCalledTimes(4);
    stop();
  });

  it('does not ask the ontology pass again while one is in flight', async () => {
    let settle = () => {};
    const ontologyPass = vi.fn(() => new Promise<void>((r) => (settle = r)));
    const stop = startBrainScheduler({
      brains: () => [brain({ id: 'on', templatesVersion: 18 })],
      refresh: vi.fn(async () => undefined),
      digest: vi.fn(),
      running: () => false,
      passes: passes({ ontology: { run: ontologyPass, running: () => false } }),
      automatic: () => true,
      tick: 1000,
    });
    await vi.advanceTimersByTimeAsync(2000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(ontologyPass).toHaveBeenCalledTimes(1);
    settle();
    await vi.advanceTimersByTimeAsync(1000);
    expect(ontologyPass).toHaveBeenCalledTimes(2);
    stop();
  });

  it('reads Azure from the second check on: a day after the last read, an hour after a failed one, only brains this computer runs, none in flight', async () => {
    let now = new Date(2026, 11, 12, 9, 0);
    const hoursAgo = (h: number) =>
      new Date(now.getTime() - h * 3600 * 1000).toISOString();
    const last = (ok: boolean, h: number) => ({
      ok,
      problem: ok ? null : ('signed-out' as const),
      at: hoursAgo(h),
      environments: [],
      committed: false,
    });
    const azurePass = vi.fn(
      async (id: string): Promise<{ ok: boolean } | null> =>
        id === 'none' ? null : { ok: id !== 'fails' },
    );
    const stop = startBrainScheduler({
      brains: () =>
        [
          brain({ id: 'never' }),
          brain({ id: 'stale', azureLast: last(true, 25) }),
          brain({ id: 'fresh', azureLast: last(true, 23) }),
          brain({ id: 'failedLong', azureLast: last(false, 2) }),
          brain({ id: 'failedJust', azureLast: last(false, 0.5) }),
          brain({ id: 'archived', archived: true }),
          brain({ id: 'member' }),
          brain({ id: 'busy' }),
          brain({ id: 'reading' }),
          brain({ id: 'fails' }),
          brain({ id: 'none' }),
        ]
          .map((b) => ({ ...b, templatesVersion: 17 }))
          // Skills before v17 would fold the Azure files into wiki pages: never read.
          .concat(brain({ id: 'v16', templatesVersion: 16 })),
      refresh: vi.fn(async () => undefined),
      digest: vi.fn(),
      running: (id) => id === 'busy',
      passes: passes(),
      azurePass,
      azurePassRunning: (id) => id === 'reading',
      automatic: (id) => id !== 'member',
      now: () => now,
      tick: 1000,
    });
    // Never on the launch check.
    await vi.advanceTimersByTimeAsync(0);
    expect(azurePass).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(azurePass.mock.calls.map((c) => c[0]).sort()).toEqual([
      'failedLong',
      'fails',
      'never',
      'none',
      'stale',
    ]);
    // A read that failed this run waits an hour; one with no environments is asked again (a file read, no az).
    azurePass.mockClear();
    now = new Date(now.getTime() + 15 * 60 * 1000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(azurePass.mock.calls.map((c) => c[0])).toContain('none');
    expect(azurePass.mock.calls.map((c) => c[0])).not.toContain('fails');
    azurePass.mockClear();
    now = new Date(now.getTime() + 61 * 60 * 1000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(azurePass.mock.calls.map((c) => c[0])).toContain('fails');
    stop();
  });

  it('reads Azure for a brain whose last read has an unreadable time, and a last read of the wrong shape reads as none', async () => {
    expect(
      brain({ azureLast: { ok: 'yes' } as unknown as Brain['azureLast'] })
        .azureLast,
    ).toBeNull();
    const azurePass = vi.fn(async (_id: string) => ({ ok: true }));
    const stop = startBrainScheduler({
      brains: () => [
        brain({
          id: 'odd',
          templatesVersion: 17,
          azureLast: {
            ok: true,
            problem: null,
            at: 'not a time',
            environments: [],
            committed: false,
          },
        }),
      ],
      refresh: vi.fn(async () => undefined),
      digest: vi.fn(),
      running: () => false,
      passes: passes(),
      azurePass,
      azurePassRunning: () => false,
      automatic: () => true,
      tick: 1000,
    });
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(azurePass).toHaveBeenCalledWith('odd');
    stop();
  });
});

describe('the weekly look at the ways', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  // Monday 2026-11-02 and the days around it, local.
  const sunday = new Date(2026, 10, 1, 23, 0).toISOString();
  const monday = new Date(2026, 10, 2, 0, 30).toISOString();
  const run = async (
    brains: Brain[],
    o: {
      now?: Date;
      running?: (id: string) => boolean;
      automatic?: (id: string) => boolean;
      pending?: (id: string) => boolean;
    } = {},
  ) => {
    const reflect = vi.fn(async (_id: string) => undefined);
    const running = o.running ?? (() => false);
    const stop = startBrainScheduler({
      brains: () => brains,
      refresh: vi.fn(async () => undefined),
      digest: vi.fn(),
      running,
      passes: passes({
        running,
        reflect: { run: reflect, running: o.pending ?? (() => false) },
      }),
      automatic: o.automatic ?? (() => true),
      now: () => o.now ?? new Date(2026, 10, 2, 9, 0),
      tick: 1000,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(reflect).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    stop();
    return reflect.mock.calls.map((c) => c[0]);
  };

  it('is due once a week from Monday, on skills 25, whatever the digest does', async () => {
    const v = { templatesVersion: 25 };
    const brains = [
      brain({ id: 'never', ...v }),
      brain({ id: 'before', ...v, lastReflectAt: sunday }),
      brain({ id: 'done', ...v, lastReflectAt: monday }),
      brain({ id: 'v24', templatesVersion: 24 }),
      brain({ id: 'archived', ...v, archived: true }),
    ];
    expect(await run(brains)).toEqual(['never', 'before']);
    // A Monday that was missed is made up for later that week.
    expect(await run(brains, { now: new Date(2026, 10, 5, 9, 0) })).toEqual([
      'never',
      'before',
    ]);
    // On the Sunday before, last week's still counts.
    expect(
      await run([brains[1]], { now: new Date(2026, 10, 1, 23, 30) }),
    ).toEqual([]);
  });

  it('waits while a job runs or one of its own is left, and is the keeper’s', async () => {
    const brains = ['busy', 'pending', 'colleague', 'free'].map((id) =>
      brain({ id, templatesVersion: 25 }),
    );
    expect(
      await run(brains, {
        running: (id) => id === 'busy',
        pending: (id) => id === 'pending',
        automatic: (id) => id !== 'colleague',
      }),
    ).toEqual(['free']);
  });
});
