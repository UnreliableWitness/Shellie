import type { OntologyKind } from '../../../../shared/brainOntologyMap';
import type { CardLook } from '../map/MapCanvas';
import { familyOf } from './ontologyLayout';

/**
 * The icons a module may give its types (`icon:` in `ontology/*.yaml`), named for what they draw: 24 × 24 stroked
 * paths from design/mockups/brain-ontology/Main.dc.html. A kind with no icon, or a name not listed here, gets its
 * family's.
 */
export const ONTOLOGY_ICONS: Readonly<Record<string, string>> = {
  house: 'M4 20V10l8-6 8 6v10 M9 20v-6h6v6',
  people:
    'M8 9a3 3 0 1 0 0.01 0 M17 10a2.5 2.5 0 1 0 0.01 0 M2 20c0-3 3-5 6-5s6 2 6 5 M15 15c3 0 6 1.5 6 5',
  'shield-check':
    'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z M8.5 12l2.5 2.5 4.5-5',
  cube: 'M12 3l8 4.5v9L12 21l-8-4.5v-9z M12 12l8-4.5 M12 12v9 M12 12L4 7.5',
  document: 'M5 3h14v18H5z M8 8h8 M8 12h8 M8 16h5',
  target: 'M12 3a9 9 0 1 0 0.01 0 M12 8a4 4 0 1 0 0.01 0 M12 12h.01',
  'check-square': 'M4 4h16v16H4z M8 12l3 3 5-6',
  warning: 'M12 3l10 18H2z M12 10v5 M12 18h.01',
  question:
    'M12 3a9 9 0 1 0 0.01 0 M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 1-1 1.7 M12 17h.01',
  speech: 'M4 5h16v11H9l-5 4z M8 9h8 M8 12h5',
  'dashed-square': 'M4 4h6 M14 4h6v6 M20 14v6h-6 M10 20H4v-6 M4 10V4',
  arrows: 'M4 8h13 M13 4l4 4-4 4 M20 16H7 M11 12l-4 4 4 4',
  rows: 'M3 5h18v4H3z M3 10h18v4H3z M3 15h18v4H3z M6 7h.01 M6 12h.01 M6 17h.01',
  page: 'M6 3h9l4 4v14H6z M15 3v4h4 M9 12h7 M9 16h7',
  list: 'M9 6h11 M9 12h11 M9 18h11 M4.5 6h.01 M4.5 12h.01 M4.5 18h.01',
};

/** A family's icon: a page, a list of entries (facts inside a page), rows of a table (the brain's own). */
const FAMILY: Record<ReturnType<typeof familyOf>, string> = {
  page: ONTOLOGY_ICONS.page,
  record: ONTOLOGY_ICONS.list,
  own: ONTOLOGY_ICONS.rows,
};

/** A kind's card: its module's icon (else its family's) in its family's colour; a page card inside a kind draws a page. */
export function ontologyLook(kind: OntologyKind, inside: boolean): CardLook {
  const family = familyOf(kind);
  const icon = inside
    ? ONTOLOGY_ICONS.page
    : kind.icon !== null && Object.hasOwn(ONTOLOGY_ICONS, kind.icon)
      ? ONTOLOGY_ICONS[kind.icon]
      : FAMILY[family];
  return { icon, family: `ontology-${family}` };
}
