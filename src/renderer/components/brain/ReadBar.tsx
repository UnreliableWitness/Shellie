import { useCallback, useState, type ReactNode } from 'react';
import { PopupMenu } from '../ui/PopupMenu';
import { TEXT_SIZES } from './textSize';

/** What the Read view lets a reader set from the bar above a page. */
export type ReadControls = {
  /** Whether the contents stand beside the page. */
  contents: boolean;
  onContents: () => void;
  /** Whether the page's details (outline, links, sources, labels) stand beside it. */
  details: boolean;
  onDetails: () => void;
  /** The text size in px. */
  size: number;
  onSize: (px: number) => void;
};

/** Aa: the text size. */
function TextSize({
  size,
  onSize,
}: {
  size: number;
  onSize: (px: number) => void;
}) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      <button
        ref={setAnchor}
        type="button"
        className="btn btn-ghost btn-sm"
        aria-label="Text size"
        title="Text size"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        Aa
      </button>
      <PopupMenu label="Text size" anchor={anchor} open={open} onClose={close}>
        {TEXT_SIZES.map((s) => (
          <button
            key={s.px}
            type="button"
            role="menuitemradio"
            aria-checked={s.px === size}
            className="menu-item"
            onClick={() => {
              onSize(s.px);
              close();
              anchor?.focus();
            }}
          >
            {s.label}
          </button>
        ))}
      </PopupMenu>
    </>
  );
}

/**
 * The bar above a page: back, forward and where the page is (`children`). In the Read view (`read`) it stays in sight
 * while reading and also has Contents, the text size and, for a page that has them, Details.
 */
export function ReadBar({
  canBack,
  canForward,
  onBack,
  onForward,
  read,
  hasDetails = false,
  children,
}: {
  canBack: boolean;
  canForward: boolean;
  onBack: () => void;
  onForward: () => void;
  read?: ReadControls;
  hasDetails?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={`brain-page-bar${read ? ' is-reading' : ''}`}>
      {read && (
        <button
          type="button"
          className="btn btn-sm"
          aria-expanded={read.contents}
          onClick={read.onContents}
        >
          Contents
        </button>
      )}
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        aria-label="Back"
        disabled={!canBack}
        onClick={onBack}
      >
        ‹ Back
      </button>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        aria-label="Forward"
        disabled={!canForward}
        onClick={onForward}
      >
        Forward ›
      </button>
      <span className="brain-crumbs muted small" aria-label="Location">
        {children}
      </span>
      {read && (
        <span className="brain-page-bar-end">
          <TextSize size={read.size} onSize={read.onSize} />
          {hasDetails && (
            <button
              type="button"
              className="btn btn-sm"
              aria-expanded={read.details}
              onClick={read.onDetails}
            >
              Details
            </button>
          )}
        </span>
      )}
    </div>
  );
}
