import { useId, useState } from 'react';

/** What is drawn at once: a space can hold thousands of pages. */
const SHOWN = 50;

export type SearchItem = {
  id: string;
  label: string;
  /** Said after the label, and searched too. */
  detail?: string;
  depth?: number;
};

/** One of many, found by typing: a field over a list. `first` is a choice of its own, there until something is typed. */
export function SearchList({
  label,
  listLabel,
  placeholder,
  items,
  first,
  value,
  onChange,
  disabled = false,
}: {
  label: string;
  listLabel: string;
  placeholder: string;
  items: SearchItem[];
  first?: SearchItem;
  value: string | null;
  onChange: (id: string) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const [typed, setTyped] = useState('');
  const wanted = typed.trim().toLowerCase();
  const found = wanted
    ? items.filter((i) =>
        `${i.label}\n${i.detail ?? ''}`.toLowerCase().includes(wanted),
      )
    : items;
  const shown = found.slice(0, SHOWN);
  const rows = first && !wanted ? [first, ...shown] : shown;
  return (
    <>
      <label htmlFor={id}>{label}</label>
      <div className="search-list">
        <input
          id={id}
          className="field"
          type="search"
          placeholder={placeholder}
          autoComplete="off"
          value={typed}
          disabled={disabled}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            // Inside a form, Enter in this field would send it.
            if (e.key === 'Enter') e.preventDefault();
          }}
        />
        {rows.length > 0 ? (
          <div
            className="search-list-rows"
            role="listbox"
            aria-label={listLabel}
          >
            {rows.map((i) => (
              <button
                key={i.id}
                type="button"
                role="option"
                aria-selected={i.id === value}
                className="search-list-row"
                disabled={disabled}
                // A found page has lost the rows above it, so its depth says nothing.
                style={
                  i.depth && !wanted
                    ? { paddingLeft: 8 + Math.min(i.depth, 8) * 16 }
                    : undefined
                }
                onClick={() => onChange(i.id)}
              >
                <span className="search-list-label">{i.label}</span>
                {i.detail ? (
                  <span className="small muted">{i.detail}</span>
                ) : null}
              </button>
            ))}
          </div>
        ) : (
          <div className="small muted">Nothing found.</div>
        )}
        {found.length > SHOWN ? (
          <div className="small muted">
            Showing {SHOWN} of {found.length}: type to narrow
          </div>
        ) : null}
      </div>
    </>
  );
}
