import type { Look } from '../../../shared/look';

const CHOICES: { look: Look; name: string; says: string }[] = [
  { look: 'calm', name: 'Calm', says: 'Graphite, with one blue' },
  { look: 'loud', name: 'Loud', says: 'A band of colour on each page' },
  { look: 'classic', name: 'Classic', says: 'The greys from before' },
];

/** The looks side by side, each with a small drawing of a page in it (look-preview.css). */
export function LookPicker({
  value,
  disabled,
  onPick,
}: {
  value: Look;
  disabled: boolean;
  onPick: (look: Look) => void;
}) {
  return (
    <div className="looks" role="radiogroup" aria-label="Look">
      {CHOICES.map(({ look, name, says }) => (
        <label key={look} className="look">
          <input
            type="radio"
            name="look"
            aria-label={name}
            aria-describedby={`look-${look}-says`}
            checked={value === look}
            disabled={disabled}
            onChange={() => onPick(look)}
          />
          <span className="look-pic" data-pic={look} aria-hidden="true">
            <span className="look-pic-nav">
              <i />
              <i />
              <i />
            </span>
            <span className="look-pic-page">
              <b />
              <span>
                <i />
                <i />
                <em />
              </span>
            </span>
          </span>
          <span className="look-name">{name}</span>
          <span className="look-says" id={`look-${look}-says`}>
            {says}
          </span>
        </label>
      ))}
    </div>
  );
}
