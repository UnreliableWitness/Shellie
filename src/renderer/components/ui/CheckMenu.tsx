import {
  CheckboxChecked16Filled,
  CheckboxUnchecked16Regular,
  ChevronDown12Regular,
} from '@fluentui/react-icons';
import { useCallback, useState } from 'react';
import { PopupMenu } from './PopupMenu';

/** A button that opens a list of checkboxes, as Azure DevOps filters; nothing checked means no narrowing. */
export function CheckMenu({
  label,
  text,
  options,
  picked,
  onChange,
}: {
  /** The accessible name, such as "Filter by state". */
  label: string;
  /** What the button reads with nothing checked. */
  text: string;
  options: { value: string; label: string }[];
  picked: string[];
  onChange(picked: string[]): void;
}) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  // Stable: the menu moves focus to its first item whenever this changes.
  const close = useCallback(() => setOpen(false), []);
  const names = options
    .filter((o) => picked.includes(o.value))
    .map((o) => o.label);
  return (
    <>
      <button
        ref={setAnchor}
        type="button"
        className="field check-menu"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={names.length ? `${label}: ${names.join(', ')}` : label}
        title={names.length ? names.join(', ') : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        <span>
          {names.length === 0
            ? text
            : names.length === 1
              ? names[0]
              : `${text} (${names.length})`}
        </span>
        <ChevronDown12Regular aria-hidden="true" />
      </button>
      <PopupMenu
        label={label}
        anchor={anchor}
        open={open}
        onClose={close}
        align="start"
      >
        <div className="check-menu-list" role="group" aria-label={text}>
          {options.map((o) => {
            const on = picked.includes(o.value);
            return (
              <button
                key={o.value}
                type="button"
                role="menuitemcheckbox"
                aria-checked={on}
                className="menu-item check-menu-item"
                onClick={() =>
                  onChange(
                    on
                      ? picked.filter((v) => v !== o.value)
                      : [...picked, o.value],
                  )
                }
              >
                {on ? (
                  <CheckboxChecked16Filled aria-hidden="true" />
                ) : (
                  <CheckboxUnchecked16Regular aria-hidden="true" />
                )}
                <span>{o.label}</span>
              </button>
            );
          })}
        </div>
        <button
          type="button"
          role="menuitem"
          className="menu-item check-menu-clear"
          disabled={picked.length === 0}
          onClick={() => {
            onChange([]);
            close();
            anchor?.focus();
          }}
        >
          Clear
        </button>
      </PopupMenu>
    </>
  );
}
