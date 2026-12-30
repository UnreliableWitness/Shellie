import { describe, expect, it } from 'vitest';
import { PowerTimes, stallState } from './stallState';

const window = (state: {
  focused?: boolean;
  minimized?: boolean;
  visible?: boolean;
}) => ({
  isDestroyed: () => false,
  isFocused: () => state.focused ?? false,
  isMinimized: () => state.minimized ?? false,
  isVisible: () => state.visible ?? true,
});

describe('stallState', () => {
  it('reports a minimized window, a locked screen, battery and the last resume', () => {
    let now = 10_000;
    const clock = new PowerTimes(() => now);
    clock.resumed();
    now = 20_000;
    clock.locked();
    now = 50_000;
    expect(
      stallState(
        window({ minimized: true }),
        { isOnBatteryPower: () => true },
        clock,
      ),
    ).toEqual({
      props: { windowState: 'minimized', screenLocked: true, onBattery: true },
      measurements: { lockedS: 30, sinceResumeS: 40 },
    });
  });

  it('tells focused, visible and hidden apart, and forgets a lock once unlocked', () => {
    const clock = new PowerTimes(() => 1000);
    expect(clock.sinceResumeS()).toBeUndefined();
    clock.locked();
    clock.unlocked();
    const power = { isOnBatteryPower: () => false };
    expect(stallState(window({ focused: true }), power, clock)).toEqual({
      props: { windowState: 'focused', screenLocked: false, onBattery: false },
      measurements: {},
    });
    expect(stallState(window({}), power, clock).props.windowState).toBe(
      'visible',
    );
    expect(
      stallState(window({ visible: false }), power, clock).props.windowState,
    ).toBe('hidden');
    expect(stallState(null, power, clock).props.windowState).toBe('hidden');
  });

  it('never throws: a failing window or monitor leaves its fields out', () => {
    const clock = new PowerTimes(() => 0);
    const broken = {
      isDestroyed: () => false,
      isFocused: () => {
        throw new Error('destroyed');
      },
      isMinimized: () => false,
      isVisible: () => true,
    };
    const power = {
      isOnBatteryPower: () => {
        throw new Error('no power');
      },
    };
    expect(stallState(broken, power, clock)).toEqual({
      props: { screenLocked: false },
      measurements: {},
    });
  });
});
