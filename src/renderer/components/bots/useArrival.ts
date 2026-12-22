import { useEffect, useState } from 'react';
import type { BotsView } from '../../../shared/botView';

/** How long a bot that was added may take to show up before the page gives up on it: its view may fail to load. */
const ARRIVES_MS = 2500;

/**
 * A bot that was just added, until the project's view has it: before that its page would say it is gone. Gives its id
 * while it is waited for, and `setAdded` to begin. `onLate`: it did not show up in time.
 */
export function useArrival(
  view: BotsView,
  onArrived: (botId: string) => void,
  onLate?: () => void,
): [added: string | null, setAdded: (botId: string) => void] {
  const [added, setAdded] = useState<string | null>(null);
  const arrived = added !== null && view.bots.some((b) => b.bot.id === added);
  useEffect(() => {
    if (added === null) return;
    if (arrived) return onArrived(added);
    const late = setTimeout(() => {
      setAdded(null);
      onLate?.();
    }, ARRIVES_MS);
    return () => clearTimeout(late);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- what to do is new each time the page is drawn
  }, [added, arrived]);
  return [added, setAdded];
}
