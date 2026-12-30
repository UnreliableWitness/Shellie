import { isDeepStrictEqual } from 'node:util';
import type { Build } from '../../../shared/botBuild';

/** How often the windows hear of what an agent uses, which it tells with every message. */
export const TELL_USE_MS = 5_000;

/** The build without what grows with every message of an agent, and what no window shows. */
const withoutUse = (b: Build): unknown => ({
  ...b,
  rounds: b.rounds.map((r) => ({
    ...r,
    tokens: 0,
    eur: 0,
    reviewTokens: 0,
    reviewEur: 0,
    stretches: null,
    mark: null,
  })),
});

/**
 * Tells the windows, which then ask for everything again, that a build changed: at once, but what it used only every
 * `everyMs`. The last tokens are told too, at the end of that time or with the next other change.
 */
export function tellChanges(changed: () => void, everyMs = TELL_USE_MS) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let isBehind = false;
  let isOver = false;

  const now = (): void => {
    clearTimeout(timer);
    isBehind = false;
    timer = isOver
      ? undefined
      : setTimeout(() => {
          timer = undefined;
          if (isBehind) now();
        }, everyMs);
    timer?.unref();
    changed();
  };

  return {
    now,
    saved: (was: Build | null, kept: Build): void => {
      const isUse =
        was !== null && isDeepStrictEqual(withoutUse(was), withoutUse(kept));
      if (isUse && timer) isBehind = true;
      else now();
    },
    /** No timer is left, and none is set any more. */
    end: (): void => {
      isOver = true;
      clearTimeout(timer);
      timer = undefined;
    },
  };
}
