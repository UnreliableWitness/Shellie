import type { BrainActivityEntry } from '../../../../shared/brainShare';
import { arrivedText } from './history';

/**
 * Colleagues added to the brain since this person last looked: a spark that lights up in the header and says who
 * and how much. A click opens the history on Home. It lights up again each time more arrives. The chip may be cut
 * short in a narrow header: the tooltip says it whole.
 */
export function ArrivedChip({
  unseen,
  onOpen,
}: {
  unseen: BrainActivityEntry[];
  onOpen: () => void;
}) {
  if (unseen.length === 0) return null;
  const text = arrivedText(unseen);
  return (
    <button
      // Another arrival plays the light again.
      key={unseen[0].id}
      type="button"
      className="brain-arrived"
      title={`${text}. See what is new.`}
      onClick={onOpen}
    >
      <span className="brain-arrived-spark" aria-hidden="true" />
      <span role="status">{text}</span>
    </button>
  );
}
