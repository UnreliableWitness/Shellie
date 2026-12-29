/** The parts of a BrowserWindow that say whether the user could see it. */
export interface StallWindow {
  isDestroyed(): boolean;
  isFocused(): boolean;
  isMinimized(): boolean;
  isVisible(): boolean;
}

/** The part of Electron's powerMonitor read at a stall. */
export interface StallPower {
  isOnBatteryPower(): boolean;
}

/** When the screen was locked and the computer last woke, from powerMonitor's `lock-screen`, `unlock-screen` and `resume`. */
export class PowerTimes {
  private lockedAt: number | undefined;
  private resumedAt: number | undefined;

  constructor(private readonly now: () => number = Date.now) {}

  locked(): void {
    this.lockedAt = this.now();
  }

  unlocked(): void {
    this.lockedAt = undefined;
  }

  resumed(): void {
    this.resumedAt = this.now();
  }

  /** Seconds since the screen was locked, or undefined while it is not. */
  lockedS(): number | undefined {
    return this.lockedAt === undefined
      ? undefined
      : Math.round((this.now() - this.lockedAt) / 1000);
  }

  /** Seconds since the computer last woke from sleep, or undefined if it has not slept since the start. */
  sinceResumeS(): number | undefined {
    return this.resumedAt === undefined
      ? undefined
      : Math.round((this.now() - this.resumedAt) / 1000);
  }
}

export interface StallState {
  props: {
    windowState?: 'focused' | 'visible' | 'minimized' | 'hidden';
    screenLocked: boolean;
    onBattery?: boolean;
  };
  measurements: { lockedS?: number; sinceResumeS?: number };
}

/**
 * Whether the window could be seen and what the computer's power was doing at a stall, for `main.stall`: a minimized
 * window, a locked screen or a fresh wake let Windows throttle the app, which is a pause and not a block. Never throws;
 * a read that fails leaves its field out.
 */
export function stallState(
  win: StallWindow | null,
  power: StallPower,
  times: PowerTimes,
): StallState {
  const lockedS = times.lockedS();
  const sinceResumeS = times.sinceResumeS();
  const out: StallState = {
    props: { screenLocked: lockedS !== undefined },
    measurements: {
      ...(lockedS === undefined ? {} : { lockedS }),
      ...(sinceResumeS === undefined ? {} : { sinceResumeS }),
    },
  };
  try {
    out.props.windowState =
      !win || win.isDestroyed()
        ? 'hidden'
        : win.isMinimized()
          ? 'minimized'
          : !win.isVisible()
            ? 'hidden'
            : win.isFocused()
              ? 'focused'
              : 'visible';
  } catch {
    // A window being closed can throw; the event goes without it.
  }
  try {
    out.props.onBattery = power.isOnBatteryPower();
  } catch {
    // Same for the power read.
  }
  return out;
}
