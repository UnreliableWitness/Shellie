// src/renderer/components/ui/PopupMenu.tsx
import {
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';

/** What a button with a `PopupMenu` keeps: put `setAnchor` on the button as its ref. `close` stays the same function. */
export function usePopup<T extends HTMLElement = HTMLButtonElement>() {
  const [anchor, setAnchor] = useState<T | null>(null);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return { anchor, setAnchor, open, setOpen, close };
}

/** A menu under an anchor button: outside click and Escape close it, arrows move between items. */
export function PopupMenu({
  label,
  anchor,
  open,
  onClose,
  align = 'end',
  children,
}: {
  label: string;
  /** Which edge of the anchor the menu lines up with. */
  align?: 'start' | 'end';
  anchor: HTMLElement | SVGElement | null;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const focused = useRef(false);
  // After every render until there is an item: a menu may read its items when it opens.
  useEffect(() => {
    if (!open) focused.current = false;
    if (!open || focused.current) return;
    const item = '[role^="menuitem"]:not(:disabled)';
    const first =
      ref.current?.querySelector<HTMLElement>(`${item}[aria-checked="true"]`) ??
      ref.current?.querySelector<HTMLElement>(item);
    first?.focus();
    focused.current = first !== null && first !== undefined;
  });
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!ref.current?.contains(t) && !anchor?.contains(t)) onClose();
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('resize', onClose);
    };
  }, [open, anchor, onClose]);
  if (!open || !anchor) return null;
  const r = anchor.getBoundingClientRect();
  // Low in the window it opens upwards, so that a long menu is not cut off.
  const below = window.innerHeight - r.bottom;
  const isUp = below < 320 && r.top > below;
  const onKey = (e: KeyboardEvent) => {
    const items = [
      ...(ref.current?.querySelectorAll<HTMLElement>(
        '[role^="menuitem"]:not(:disabled)',
      ) ?? []),
    ];
    const i = items.indexOf(document.activeElement as HTMLElement);
    const move = (to: number) => {
      e.preventDefault();
      items[(to + items.length) % items.length]?.focus();
    };
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      anchor.focus();
    } else if (e.key === 'ArrowDown') move(i + 1);
    else if (e.key === 'ArrowUp') move(i < 0 ? -1 : i - 1);
    else if (e.key === 'Tab') onClose();
  };
  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label={label}
      className="menu popup-menu"
      style={{
        left: Math.max(
          4,
          align === 'start'
            ? Math.min(r.left, window.innerWidth - 244)
            : r.right - 240,
        ),
        ...(isUp
          ? { top: 'auto', bottom: window.innerHeight - r.top + 2 }
          : { top: r.bottom + 2 }),
        maxHeight: (isUp ? r.top : below) - 8 || undefined,
      }}
      onKeyDown={onKey}
    >
      {children}
    </div>,
    document.body,
  );
}
