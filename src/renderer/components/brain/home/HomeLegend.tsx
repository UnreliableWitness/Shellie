import type { BrainPageType } from '../../../../shared/brain';
import { plural } from '../../../../shared/text';
import { useColorScheme } from '../../../colorScheme';
import {
  SKY_TYPE_COLOR,
  SKY_TYPE_COLOR_LIGHT,
  type Sky,
} from '../sky/skyLayout';
import { KIND_WORDS, LEGEND_KINDS } from './kindWords';

/** What the sky shows, in a sentence, and its colours: a button for each kind there is, which lights those stars. */
export function HomeLegend({
  name,
  sky,
  kind,
  onKind,
}: {
  /** The brain's name. */
  name: string;
  sky: Sky;
  /** The kind that is lit. */
  kind: BrainPageType | null;
  onKind(kind: BrainPageType | null): void;
}) {
  const palette =
    useColorScheme() === 'light' ? SKY_TYPE_COLOR_LIGHT : SKY_TYPE_COLOR;
  const kinds = LEGEND_KINDS.filter((k) => sky.stars.some((s) => s.type === k));
  const left = sky.total - (sky.apart?.ages.length ?? 0) - sky.stars.length;
  return (
    <div className="bhome-legend">
      <p className="muted">
        {sky.parts.length > 0
          ? `In the middle: the parts ${name} is made of. Around them, every star is a page.`
          : 'Every star is a page.'}{' '}
        Its colour says what kind it is.
        {left > 0 &&
          ` ${plural(left, 'page')} with few links ${left === 1 ? 'is' : 'are'} not shown.`}
      </p>
      <div role="group" aria-label="Kinds of page" className="bhome-kinds">
        {kinds.map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={k === kind}
            onClick={() => onKind(k === kind ? null : k)}
          >
            <span
              className="sky-dot"
              style={{ background: palette[k] }}
              aria-hidden="true"
            />
            {KIND_WORDS[k].many}
          </button>
        ))}
      </div>
    </div>
  );
}
