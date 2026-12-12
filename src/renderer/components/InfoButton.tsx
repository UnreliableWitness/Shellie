import { Info16Regular } from '@fluentui/react-icons';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';

const WIDTH = 320;
const EDGE = 8;

/**
 * The information button beside a figure: what the figure counts, what it leaves out and where it comes from, in
 * plain words (owner's rule, 2026-12-12: it is always clear what one is looking at). Opens on a click or with the
 * keyboard, never on hover alone; Escape or a click elsewhere closes it. The text is placed below the button and
 * kept inside the window, above it when there is no room below.
 */
export function InfoButton({
  label,
  children,
}: {
  /** The button's name: "What Total counts". */
  label: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const note = useRef<HTMLDivElement>(null);
  const id = useId();

  useLayoutEffect(() => {
    if (!open) return setAt(null);
    const place = () => {
      const b = button.current?.getBoundingClientRect();
      if (!b) return;
      const height = note.current?.offsetHeight ?? 0;
      const width = Math.min(WIDTH, window.innerWidth - 2 * EDGE);
      const below = b.bottom + 4;
      setAt({
        left: Math.max(
          EDGE,
          Math.min(b.left, window.innerWidth - width - EDGE),
        ),
        top:
          below + height > window.innerHeight - EDGE && b.top - 4 - height > 0
            ? b.top - 4 - height
            : below,
      });
    };
    place();
    window.addEventListener('resize', place);
    // Capture: a scroll of any pane the button sits in.
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!button.current?.contains(t) && !note.current?.contains(t))
        setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener('mousedown', outside);
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('mousedown', outside);
      document.removeEventListener('keydown', key, true);
    };
  }, [open]);

  return (
    <span className="info">
      <button
        ref={button}
        type="button"
        className="info-btn"
        aria-label={label}
        title={label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-describedby={open ? id : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        <Info16Regular aria-hidden="true" />
      </button>
      {open && (
        <div
          ref={note}
          id={id}
          role="note"
          className="info-note"
          // Hidden until placed, so it never flashes at the wrong spot.
          style={
            at
              ? { left: at.left, top: at.top }
              : { left: 0, top: 0, visibility: 'hidden' }
          }
        >
          {children}
        </div>
      )}
    </span>
  );
}
