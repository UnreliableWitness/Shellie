import type { CSSProperties } from 'react';
import type { CardTitle } from './cardTitles';
import type { SkyPart } from './skyLayout';

/** What we do with a part, after its name; a part nobody gave a role has only its name. */
const ROLE_WORDS = {
  work: 'we work on it',
  reference: 'we look things up in it',
  sample: 'an example',
} as const;

/**
 * One drawing per role, one for a part that others get data from or depend on, and a plain box for one nobody said
 * anything about (24 px, one line).
 */
const ICONS = {
  work: 'M3 5h18v14H3zM3 9h18M6 7h.01M8.5 7h.01',
  needed: 'M4 5h16v6H4zM4 13h16v6H4zM7.5 8h.01M7.5 16h.01M11 8h6M11 16h6',
  reference: 'M4 5h16v4H4zM6 9v10h12V9M10 13h4',
  plain: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9',
  sample: 'M7 3h7l4 4v14H7zM14 3v4h4M10 12l-1.5 2 1.5 2M14 12l1.5 2-1.5 2',
} as const;

const iconOf = ({ role, needed }: SkyPart): keyof typeof ICONS =>
  role === 'reference' || role === 'sample'
    ? role
    : needed
      ? 'needed'
      : (role ?? 'plain');

function PartIcon({ icon }: { icon: keyof typeof ICONS }) {
  return (
    <svg
      data-icon={icon}
      aria-hidden="true"
      width={19}
      height={19}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={ICONS[icon]} />
    </svg>
  );
}

/** A repository of the project, as a card in the middle of the sky. */
export function PartCard({
  part,
  title,
  style,
  chosen,
  asked = false,
  lit,
  dim,
  onPick,
  onHover,
}: {
  part: SkyPart;
  /** What the card says; its tooltip and its name for a screen reader are the part's whole title. */
  title: CardTitle;
  /** Where it stands. */
  style?: CSSProperties;
  chosen: boolean;
  /** Shellie has a question about it: a ring, as a star has. */
  asked?: boolean;
  /** Under the pointer or the keyboard. */
  lit: boolean;
  /** Something else is lit that this part does not go with. */
  dim: boolean;
  onPick(): void;
  onHover(on: boolean): void;
}) {
  /** The start it shares with other parts, else what we do with it: the icon says that too, and the card is narrow. */
  const sub = title.group || (part.role ? ROLE_WORDS[part.role] : '');
  return (
    <button
      type="button"
      className={`sky-part${lit ? ' is-lit' : ''}${dim ? ' is-dim' : ''}${asked ? ' is-asked' : ''}`}
      aria-label={[
        part.title,
        part.role && ROLE_WORDS[part.role],
        asked && 'Shellie has a question about it',
      ]
        .filter(Boolean)
        .join(', ')}
      aria-pressed={chosen}
      title={part.title}
      style={style}
      onClick={onPick}
      onPointerEnter={() => onHover(true)}
      onPointerLeave={() => onHover(false)}
      onFocus={() => onHover(true)}
      onBlur={() => onHover(false)}
    >
      <PartIcon icon={iconOf(part)} />
      <span className="sky-part-text">
        <span className="sky-part-name">{title.name}</span>
        {sub && <span className="sky-part-sub">{sub}</span>}
      </span>
    </button>
  );
}
