/**
 * Holds back work that only serves what is looked at: `run` calls `fn` now while the window is in sight, and once
 * when it shows again while it is minimized or covered. `stop` forgets what waits.
 */
export function whenSeen(fn: () => void): {
  run: () => void;
  stop: () => void;
} {
  let waits = false;
  const shown = () => {
    if (!waits || document.hidden) return;
    waits = false;
    fn();
  };
  document.addEventListener('visibilitychange', shown);
  return {
    run: () => {
      if (document.hidden) waits = true;
      else fn();
    },
    stop: () => {
      waits = false;
      document.removeEventListener('visibilitychange', shown);
    },
  };
}
