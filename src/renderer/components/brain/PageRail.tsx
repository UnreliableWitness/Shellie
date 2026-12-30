import type React from 'react';
import type { BrainPageRow } from '../../../shared/brain';
import { PageTags } from './PageCards';
import { sourceLabel } from './recent';

/** A heading of the page body, as the outline lists it. */
export type RailHeading = { id: string; text: string; level: 2 | 3 };

/** A section of the rail with links to pages or sources; nothing without any. */
function RailPages({
  label,
  paths,
  nameOf,
  onOpen,
}: {
  label: string;
  paths: string[];
  nameOf: (path: string) => string;
  onOpen: (path: string) => void;
}) {
  if (paths.length === 0) return null;
  return (
    <section className="brain-rail-section" aria-label={label}>
      <h3 className="brain-rail-label">{label}</h3>
      {paths.map((p) => (
        <button
          key={p}
          type="button"
          className="brain-rail-link"
          title={p}
          onClick={() => onOpen(p)}
        >
          {nameOf(p)}
        </button>
      ))}
    </section>
  );
}

/**
 * Details, beside a page in the Read view: its outline (h2/h3, a click scrolls there), the pages that link to it, the sources
 * it cites, then its labels (confidence, verified, updated) and Mark verified. A section with nothing in it is left out.
 */
export function PageRail({
  headings,
  row,
  titleOf,
  onOpen,
  onJump,
  verified,
  outlineLabel = 'On this page',
  current,
}: {
  headings: RailHeading[];
  row: BrainPageRow;
  titleOf: (path: string) => string;
  onOpen: (path: string) => void;
  onJump: (id: string) => void;
  /** The `VerifiedBar` for the page. */
  verified: React.ReactNode;
  /** The outline's title: "In this chapter" when the outline lists a chapter's sections. */
  outlineLabel?: string;
  /** The outline id being read, highlighted. */
  current?: string;
}) {
  return (
    <aside className="brain-rail" aria-label="About this page">
      {headings.length > 0 && (
        <section className="brain-rail-section" aria-label={outlineLabel}>
          <h3 className="brain-rail-label">{outlineLabel}</h3>
          {headings.map((h) => (
            <a
              key={h.id}
              href={`#${h.id}`}
              className={`brain-rail-link brain-rail-outline${h.level === 3 ? ' is-sub' : ''}${h.id === current ? ' is-current' : ''}`}
              aria-current={h.id === current ? 'location' : undefined}
              onClick={(e) => {
                e.preventDefault();
                onJump(h.id);
              }}
            >
              {h.text}
            </a>
          ))}
        </section>
      )}
      <RailPages
        label="Linked from"
        paths={row.linkedFrom}
        nameOf={titleOf}
        onOpen={onOpen}
      />
      <RailPages
        label="Sources"
        paths={row.sources}
        nameOf={sourceLabel}
        onOpen={onOpen}
      />
      <section className="brain-rail-section" aria-label="Checked">
        <h3 className="brain-rail-label">Checked</h3>
        <PageTags row={row} />
        {verified}
      </section>
    </aside>
  );
}
