/**
 * Runs `fn` once the page has painted and the browser is idle, or `timeout` ms after the paint at the latest: work
 * that can wait (the sky's scene) does not hold up the first look at a view. Where there is no `requestIdleCallback`,
 * a task after the next frame. Returns what cancels it.
 */
export function whenIdleAfterPaint(fn: () => void, timeout = 500): () => void {
  let cancelled = false;
  const run = () => {
    if (!cancelled) fn();
  };
  const afterFrame = () => {
    if (cancelled) return;
    if (typeof requestIdleCallback === 'function')
      requestIdleCallback(run, { timeout });
    else setTimeout(run, 0);
  };
  if (typeof requestAnimationFrame === 'function')
    requestAnimationFrame(afterFrame);
  else setTimeout(afterFrame, 0);
  return () => {
    cancelled = true;
  };
}
