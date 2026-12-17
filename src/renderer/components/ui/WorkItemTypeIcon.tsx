import { useStore } from '../../store';
import { useTypeMeta } from '../../workItemTypes';

/** ADO's default type colors, used until the real icons are fetched from the project. */
const TYPE_COLOR: Record<string, string> = {
  bug: '#CC293D',
  task: '#F2CB1D',
  'user story': '#009CCC',
  'product backlog item': '#009CCC',
  feature: '#773B93',
  epic: '#FF7B00',
  issue: '#B4009E',
};

/** GitHub's color for an open issue. */
const GITHUB_OPEN = '#1A7F37';

const typeColor = (type: string): string =>
  TYPE_COLOR[type.toLowerCase()] ?? '#888';

/** GitHub has no type icons: Shellie's own, drawn like the app's Fluent icons (16 px, 1 px line). */
function OwnIcon({
  type,
  color,
  size,
}: {
  type: string;
  color: string;
  size: number;
}) {
  const bug = type.toLowerCase() === 'bug';
  return (
    <svg
      className={`wit-icon ${bug ? 'wit-own-bug' : 'wit-own-issue'}`}
      role="img"
      aria-label={type}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1}
      strokeLinecap="round"
      style={{ color }}
    >
      <title>{type}</title>
      {bug ? (
        <>
          <path d="M6 5.5a2 2 0 0 1 4 0" />
          <path d="M5 7.5a3 3 0 0 1 6 0v2.5a3 3 0 0 1-6 0z" />
          <path d="M8 8v4.5M3 7l2 1M13 7l-2 1M2.5 10H5M13.5 10H11M3 13l2-1.5M13 13l-2-1.5M6 2.5l.8 1.4M10 2.5l-.8 1.4" />
        </>
      ) : (
        <>
          <circle cx="8" cy="8" r="6.5" />
          <circle cx="8" cy="8" r="1.5" fill="currentColor" stroke="none" />
        </>
      )}
    </svg>
  );
}

/**
 * The work item type icon: ADO's own icon (a data URL, given or looked up for `connectionId`), else for a GitHub
 * project Shellie's own, else a square in the type color.
 */
export function WorkItemTypeIcon({
  type,
  connectionId,
  iconUrl: givenIcon,
  color: givenColor,
  size = 16,
}: {
  type: string;
  connectionId?: string | null;
  iconUrl?: string | null;
  color?: string | null;
  size?: number;
}) {
  const meta = useTypeMeta(connectionId, type);
  const github = useStore(
    (s) =>
      !!connectionId &&
      s.connections.find((c) => c.id === connectionId)?.provider === 'github',
  );
  const iconUrl = givenIcon ?? meta?.icon;
  const color = givenColor ?? meta?.color;
  if (github && !iconUrl)
    return (
      <OwnIcon
        type={type}
        size={size}
        color={
          color ?? (type.toLowerCase() === 'bug' ? TYPE_COLOR.bug : GITHUB_OPEN)
        }
      />
    );
  if (iconUrl)
    return (
      <img
        className="wit-icon"
        src={iconUrl}
        width={size}
        height={size}
        alt={type}
        title={type}
      />
    );
  return (
    <span
      className="wit-icon wit-fallback"
      role="img"
      aria-label={type}
      title={type}
      style={{ width: size, height: size }}
    >
      <span style={{ background: color ?? typeColor(type) }} />
    </span>
  );
}
