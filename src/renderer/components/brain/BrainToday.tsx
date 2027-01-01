import { brainLimitOf, type BrainView } from '../../../shared/brain';
import { useStore } from '../../store';
import { healthUsed, shareOf, usedAlone } from '../cost/limitWords';

/** In the brain's header: what it cost today and how much of its daily limit that is; opens the page with all limits. */
export function BrainToday({
  brain,
}: {
  brain: Pick<BrainView, 'options' | 'health'>;
}) {
  const go = useStore((s) => s.go);
  if (!brain.health) return null;
  const used = healthUsed(brain.health);
  const share = shareOf(brainLimitOf(brain.options), used);
  const percent =
    share > 0 && share < 0.01 ? 'under 1' : Math.floor(share * 100);
  return (
    <button
      type="button"
      className={`link small${share >= 1 ? ' text-warn' : ''}`}
      title="This brain’s jobs, your questions to it and its project’s dreams, since midnight on this computer. Tokens leave out cached text that was read again."
      onClick={() => go({ kind: 'cost', tab: 'limits' })}
    >
      {usedAlone(used)} today, {percent}% of its limit
    </button>
  );
}
