import { describe, expect, it, vi } from 'vitest';
import {
  CHECK_INTERVAL_MS,
  FIRST_CHECK_DELAY_MS,
  MIN_WAKE_GAP_MS,
  STUCK_CHECK_MS,
  canAutoUpdate,
  fetchFeedState,
  needsMoveToApplications,
  releaseVersion,
  startAutoUpdate,
  updateFeedUrl,
  type AutoUpdateDeps,
  type Timers,
} from './autoUpdate';

function fakeTimers() {
  const timeouts = new Map<number, { fn: () => void; ms: number }>();
  const intervals = new Map<number, { fn: () => void; ms: number }>();
  let seq = 0;
  const timers: Timers = {
    setTimeout: (fn, ms) => {
      timeouts.set(++seq, { fn, ms });
      return seq;
    },
    clearTimeout: (h) => void timeouts.delete(h as number),
    setInterval: (fn, ms) => {
      intervals.set(++seq, { fn, ms });
      return seq;
    },
    clearInterval: (h) => void intervals.delete(h as number),
  };
  return { timers, timeouts, intervals };
}

function setup(over: Partial<AutoUpdateDeps> = {}) {
  const listeners = new Map<string, (...a: unknown[]) => void>();
  const updater = {
    setFeedURL: vi.fn(),
    checkForUpdates: vi.fn(),
    quitAndInstall: vi.fn(),
    on: vi.fn((event: string, fn: (...a: unknown[]) => void) => {
      listeners.set(event, fn);
    }),
  };
  const t = fakeTimers();
  const clock = { now: 1_000_000 };
  const deps: AutoUpdateDeps = {
    isPackaged: true,
    platform: 'win32',
    arch: 'x64',
    version: '1.2.3',
    argv: ['Shellie.exe'],
    enabled: undefined,
    updater,
    onReady: vi.fn(),
    onCheckFailed: vi.fn(),
    log: vi.fn(),
    timers: t.timers,
    now: () => clock.now,
    ...over,
  };
  const handle = startAutoUpdate(deps);
  const emit = (event: string, ...args: unknown[]) =>
    listeners.get(event)?.(...args);
  const tick = () => [...t.intervals.values()][0].fn();
  return { deps, updater, handle, emit, clock, tick, ...t };
}

describe('updateFeedUrl', () => {
  it('points at update.electronjs.org for this repo, platform-arch and version', () => {
    expect(updateFeedUrl('win32', 'x64', '1.2.3')).toBe(
      'https://update.electronjs.org/UnreliableWitness/Shellie/win32-x64/1.2.3',
    );
  });
});

describe('canAutoUpdate', () => {
  it('is on only for packaged Windows builds that did not turn it off', () => {
    const base = { isPackaged: true, platform: 'win32' as const };
    expect(canAutoUpdate({ ...base, enabled: undefined })).toBe(true);
    expect(canAutoUpdate({ ...base, enabled: true })).toBe(true);
    expect(canAutoUpdate({ ...base, enabled: false })).toBe(false);
    expect(
      canAutoUpdate({ ...base, isPackaged: false, enabled: undefined }),
    ).toBe(false);
  });

  it('is on for packaged Windows builds and packaged macOS builds in Applications', () => {
    expect(
      canAutoUpdate({
        isPackaged: true,
        platform: 'win32',
        enabled: undefined,
      }),
    ).toBe(true);
    expect(
      canAutoUpdate({
        isPackaged: true,
        platform: 'darwin',
        enabled: undefined,
        inApplicationsFolder: true,
      }),
    ).toBe(true);
    expect(
      canAutoUpdate({
        isPackaged: true,
        platform: 'darwin',
        enabled: undefined,
        inApplicationsFolder: false,
      }),
    ).toBe(false);
    expect(
      canAutoUpdate({
        isPackaged: true,
        platform: 'darwin',
        enabled: undefined,
      }),
    ).toBe(false);
    expect(
      canAutoUpdate({
        isPackaged: true,
        platform: 'darwin',
        enabled: false,
        inApplicationsFolder: true,
      }),
    ).toBe(false);
    expect(
      canAutoUpdate({
        isPackaged: false,
        platform: 'darwin',
        enabled: undefined,
        inApplicationsFolder: true,
      }),
    ).toBe(false);
    expect(
      canAutoUpdate({
        isPackaged: true,
        platform: 'linux',
        enabled: undefined,
        inApplicationsFolder: true,
      }),
    ).toBe(false);
  });
});

describe('needsMoveToApplications', () => {
  it('asks to move only packaged macOS builds outside Applications that would update', () => {
    expect(
      needsMoveToApplications({
        isPackaged: true,
        platform: 'darwin',
        enabled: undefined,
        inApplicationsFolder: false,
      }),
    ).toBe(true);
    expect(
      needsMoveToApplications({
        isPackaged: true,
        platform: 'darwin',
        enabled: undefined,
        inApplicationsFolder: true,
      }),
    ).toBe(false);
    expect(
      needsMoveToApplications({
        isPackaged: true,
        platform: 'darwin',
        enabled: false,
        inApplicationsFolder: false,
      }),
    ).toBe(false);
    expect(
      needsMoveToApplications({
        isPackaged: false,
        platform: 'darwin',
        enabled: undefined,
        inApplicationsFolder: false,
      }),
    ).toBe(false);
    expect(
      needsMoveToApplications({
        isPackaged: true,
        platform: 'win32',
        enabled: undefined,
        inApplicationsFolder: false,
      }),
    ).toBe(false);
  });
});

describe('startAutoUpdate', () => {
  it('does nothing in dev, on macOS outside Applications or when turned off', () => {
    for (const over of [
      { isPackaged: false },
      { platform: 'darwin' as const, arch: 'arm64' },
      {
        platform: 'darwin' as const,
        arch: 'arm64',
        inApplicationsFolder: false,
      },
      { enabled: false },
    ]) {
      const { handle, updater, timeouts, intervals } = setup(over);
      expect(handle).toBeNull();
      expect(updater.setFeedURL).not.toHaveBeenCalled();
      expect(timeouts.size + intervals.size).toBe(0);
    }
  });

  it('on macOS in Applications: sets the darwin-arm64 feed and checks after the first delay', () => {
    const { updater, timeouts } = setup({
      platform: 'darwin',
      arch: 'arm64',
      version: '1.2.0',
      inApplicationsFolder: true,
    });
    expect(updater.setFeedURL).toHaveBeenCalledWith({
      url: updateFeedUrl('darwin', 'arm64', '1.2.0'),
    });
    const [first] = [...timeouts.values()];
    expect(first.ms).toBe(FIRST_CHECK_DELAY_MS);
    first.fn();
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
  });

  it('sets the feed, checks after a short delay and then every interval', () => {
    const { updater, timeouts, intervals, emit, tick } = setup();
    expect(updater.setFeedURL).toHaveBeenCalledWith({
      url: 'https://update.electronjs.org/UnreliableWitness/Shellie/win32-x64/1.2.3',
    });
    expect(updater.checkForUpdates).not.toHaveBeenCalled();
    const [first] = [...timeouts.values()];
    expect(first.ms).toBe(FIRST_CHECK_DELAY_MS);
    first.fn();
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
    emit('checking-for-update');
    emit('update-not-available');
    const [every] = [...intervals.values()];
    expect(every.ms).toBe(CHECK_INTERVAL_MS);
    tick();
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(2);
  });

  it('checks every 10 minutes, the interval update.electronjs.org documents', () => {
    expect(CHECK_INTERVAL_MS).toBe(10 * 60 * 1000);
  });

  it('skips the start-up check on a Squirrel first run but keeps the periodic one', () => {
    const { timeouts, intervals } = setup({
      argv: ['Shellie.exe', '--squirrel-firstrun'],
    });
    expect(timeouts.size).toBe(0);
    expect(intervals.size).toBe(1);
  });

  it('logs check errors without a notice', () => {
    const { emit, deps, updater, timeouts } = setup();
    emit('error', new Error('offline'));
    updater.checkForUpdates.mockImplementation(() => {
      throw new Error('not installed by Squirrel');
    });
    [...timeouts.values()][0].fn();
    expect(deps.log).toHaveBeenCalledTimes(2);
    expect(deps.onReady).not.toHaveBeenCalled();
  });

  it('reports a failed check once per launch', () => {
    const { emit, deps } = setup();
    emit('error', new Error('offline'));
    emit('error', new Error('offline'));
    expect(deps.onCheckFailed).toHaveBeenCalledTimes(1);
  });

  it('keeps checking after errors', () => {
    const { emit, updater, tick } = setup();
    for (let i = 0; i < 3; i++) {
      tick();
      emit('checking-for-update');
      emit('error', new Error('offline'));
    }
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(3);
  });

  it('on download: reports it ready once per version and installs only when asked', () => {
    const { emit, deps, updater, handle } = setup();
    expect(handle?.install()).toBe(false);
    emit('update-downloaded', {}, '', '1.3.0');
    emit('update-downloaded', {}, '', '1.3.0');
    expect(deps.onReady).toHaveBeenCalledTimes(1);
    expect(deps.onReady).toHaveBeenCalledWith('1.3.0');
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
    expect(handle?.install()).toBe(true);
    expect(updater.quitAndInstall).toHaveBeenCalledTimes(1);
  });

  it('keeps checking after a download, so a newer release replaces the waiting one (#126)', () => {
    const { emit, deps, updater, intervals, tick } = setup();
    tick();
    emit('checking-for-update');
    emit('update-available');
    emit('update-downloaded', {}, '', '1.3.0');
    expect(intervals.size).toBe(1);
    tick();
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(2);
    emit('checking-for-update');
    emit('update-available');
    emit('update-downloaded', {}, '', '1.4.0');
    expect(deps.onReady).toHaveBeenCalledTimes(2);
    expect(deps.onReady).toHaveBeenLastCalledWith('1.4.0');
  });

  it('does not start a check while one runs (a slow download), until it looks stuck', () => {
    const { emit, deps, updater, clock, tick } = setup();
    tick();
    emit('checking-for-update');
    emit('update-available');
    clock.now += CHECK_INTERVAL_MS;
    tick();
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
    clock.now += STUCK_CHECK_MS;
    tick();
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(2);
    expect(deps.log).toHaveBeenCalledWith(expect.stringContaining('no result'));
  });

  it('a check that throws frees the next one', () => {
    const { updater, tick } = setup();
    updater.checkForUpdates.mockImplementationOnce(() => {
      throw new Error('not installed by Squirrel');
    });
    tick();
    tick();
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(2);
  });

  it('wake() checks after a resume or unlock, at most once per 5 minutes', () => {
    const { emit, updater, handle, clock } = setup();
    expect(MIN_WAKE_GAP_MS).toBe(5 * 60 * 1000);
    handle?.wake();
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
    emit('checking-for-update');
    emit('update-not-available');
    clock.now += MIN_WAKE_GAP_MS - 1;
    handle?.wake();
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
    clock.now += 1;
    handle?.wake();
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(2);
  });

  it('stop() cancels the timers and later wakes', () => {
    const { handle, timeouts, intervals, updater } = setup();
    handle?.stop();
    expect(timeouts.size + intervals.size).toBe(0);
    handle?.wake();
    expect(updater.checkForUpdates).not.toHaveBeenCalled();
  });
});

describe('releaseVersion', () => {
  it('finds the version in a release name, or gives null', () => {
    expect(releaseVersion('Shellie v1.0.3 (unsigned)')).toBe('1.0.3');
    expect(releaseVersion('1.2.0-beta.1')).toBe('1.2.0-beta.1');
    expect(releaseVersion('')).toBeNull();
    expect(releaseVersion(undefined)).toBeNull();
  });
});

describe('the feed check before Update.exe (Windows)', () => {
  const checks = (updater: { checkForUpdates: unknown }) =>
    (updater.checkForUpdates as ReturnType<typeof vi.fn>).mock.calls.length;
  const launch = (probeFeed: AutoUpdateDeps['probeFeed']) => {
    const s = setup({ probeFeed });
    return s;
  };
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it('asks the feed for this version and does not start Update.exe when it is current', async () => {
    const probeFeed = vi.fn(async () => ({ upToDate: true, version: null }));
    const { updater, tick } = launch(probeFeed);
    tick();
    await settle();
    expect(probeFeed).toHaveBeenCalledWith(
      updateFeedUrl('win32', 'x64', '1.2.3'),
    );
    expect(checks(updater)).toBe(0);
  });

  it('checks again on the next tick after a current answer', async () => {
    const probeFeed = vi.fn(async () => ({ upToDate: true, version: null }));
    const { tick } = launch(probeFeed);
    tick();
    await settle();
    tick();
    await settle();
    expect(probeFeed).toHaveBeenCalledTimes(2);
  });

  it('starts Update.exe when the feed offers a newer version', async () => {
    const { updater, tick } = launch(async () => ({
      upToDate: false,
      version: '1.3.0',
    }));
    tick();
    await settle();
    expect(checks(updater)).toBe(1);
  });

  it('does not start Update.exe for the version already downloaded', async () => {
    const { updater, tick, emit } = launch(async () => ({
      upToDate: false,
      version: '1.3.0',
    }));
    emit('update-downloaded', {}, '', 'Shellie v1.3.0 (unsigned)');
    tick();
    await settle();
    expect(checks(updater)).toBe(0);
  });

  it('starts Update.exe for a version newer than the one downloaded', async () => {
    const { updater, tick, emit } = launch(async () => ({
      upToDate: false,
      version: '1.4.0',
    }));
    emit('update-downloaded', {}, '', 'Shellie v1.3.0 (unsigned)');
    tick();
    await settle();
    expect(checks(updater)).toBe(1);
  });

  // The updater's own check answers "nothing new" for an update it already has, and then refuses to install it.
  it.each(['win32', 'darwin'] as const)(
    'on %s: leaves an update that waits for its restart alone, also when the feed cannot be asked',
    async (platform) => {
      const probeFeed = vi.fn(
        async (): Promise<{ upToDate: boolean; version: string | null }> => ({
          upToDate: false,
          version: '1.3.0',
        }),
      );
      const s = setup({ platform, inApplicationsFolder: true, probeFeed });
      s.tick();
      await settle();
      s.emit('update-downloaded', {}, '', 'Shellie v1.3.0');
      s.tick();
      await settle();
      probeFeed.mockRejectedValueOnce(new Error('offline'));
      s.tick();
      await settle();
      probeFeed.mockResolvedValueOnce({ upToDate: false, version: null });
      s.tick();
      await settle();
      expect(probeFeed).toHaveBeenCalledTimes(4);
      expect(s.updater.checkForUpdates).toHaveBeenCalledTimes(1);
      expect(s.handle?.install()).toBe(true);
    },
  );

  it('an update the updater let go of is not installed but fetched again', () => {
    const { deps, updater, handle, emit, tick } = setup();
    tick();
    emit('update-downloaded', {}, '', 'Shellie v1.3.0');
    tick();
    emit('update-not-available');
    expect(handle?.install()).toBe(false);
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
    // A new feed makes the updater forget what it downloaded, so that it does not answer "nothing new" again.
    expect(updater.setFeedURL).toHaveBeenCalledTimes(2);
    tick();
    emit('update-downloaded', {}, '', 'Shellie v1.3.0');
    expect(deps.onReady).toHaveBeenCalledTimes(2);
    expect(handle?.install()).toBe(true);
  });

  it('falls back to the full check when the feed cannot be asked', async () => {
    const { updater, tick } = launch(async () => {
      throw new Error('offline');
    });
    tick();
    await settle();
    expect(checks(updater)).toBe(1);
  });

  it('starts nothing when stopped during the feed check', async () => {
    const { updater, tick, handle } = launch(async () => ({
      upToDate: false,
      version: '1.3.0',
    }));
    tick();
    handle!.stop();
    await settle();
    expect(checks(updater)).toBe(0);
  });
});

describe('fetchFeedState', () => {
  const answer = (status: number, body?: string) => async () =>
    new Response(body ?? null, { status });

  it('reads 204 as up to date', async () => {
    await expect(fetchFeedState(answer(204), 'u')).resolves.toEqual({
      upToDate: true,
      version: null,
    });
  });

  it('reads the version of a newer release from its name', async () => {
    await expect(
      fetchFeedState(
        answer(200, JSON.stringify({ name: 'Shellie v1.3.0 (unsigned)' })),
        'u',
      ),
    ).resolves.toEqual({ upToDate: false, version: '1.3.0' });
  });

  it('gives no version for a body it cannot read', async () => {
    await expect(fetchFeedState(answer(200, 'nope'), 'u')).resolves.toEqual({
      upToDate: false,
      version: null,
    });
  });

  it('rejects any other status, so the caller falls back', async () => {
    await expect(fetchFeedState(answer(503), 'u')).rejects.toThrow();
  });
});
