import type { OntologyKind } from '../../../../shared/brainOntologyMap';
import type { CardLook } from '../map/MapCanvas';
import { familyOf } from './ontologyLayout';

/**
 * The icons of the Ontology tab (design/mockups/brain-ontology/Main.dc.html), 24 × 24 stroked paths. The core
 * module's kinds have the mock's own drawings, keyed by the names the core module's template declares; any other
 * kind gets its family's.
 */
const CORE: Record<string, string> = {
  account: 'M4 20V10l8-6 8 6v10 M9 20v-6h6v6',
  meeting:
    'M8 9a3 3 0 1 0 0.01 0 M17 10a2.5 2.5 0 1 0 0.01 0 M2 20c0-3 3-5 6-5s6 2 6 5 M15 15c3 0 6 1.5 6 5',
  decision: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z M8.5 12l2.5 2.5 4.5-5',
  component:
    'M12 3l8 4.5v9L12 21l-8-4.5v-9z M12 12l8-4.5 M12 12v9 M12 12L4 7.5',
  subject: 'M5 3h14v18H5z M8 8h8 M8 12h8 M8 16h5',
  scope: 'M12 3a9 9 0 1 0 0.01 0 M12 8a4 4 0 1 0 0.01 0 M12 12h.01',
  action: 'M4 4h16v16H4z M8 12l3 3 5-6',
  risk: 'M12 3l10 18H2z M12 10v5 M12 18h.01',
  question:
    'M12 3a9 9 0 1 0 0.01 0 M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 1-1 1.7 M12 17h.01',
  request: 'M4 5h16v11H9l-5 4z M8 9h8 M8 12h5',
};

/** A page (the mock's page card inside a kind). */
export const PAGE_ICON = 'M6 3h9l4 4v14H6z M15 3v4h4 M9 12h7 M9 16h7';

const FAMILY: Record<ReturnType<typeof familyOf>, string> = {
  page: PAGE_ICON,
  // A list of entries: facts inside a page.
  record: 'M9 6h11 M9 12h11 M9 18h11 M4.5 6h.01 M4.5 12h.01 M4.5 18h.01',
  // Rows of a table: the brain's own kinds.
  own: 'M3 5h18v4H3z M3 10h18v4H3z M3 15h18v4H3z M6 7h.01 M6 12h.01 M6 17h.01',
};

/** A kind's card: its icon in its family's colour; a page card inside a kind draws a page. */
export function ontologyLook(kind: OntologyKind, inside: boolean): CardLook {
  const family = familyOf(kind);
  const icon = inside
    ? PAGE_ICON
    : !kind.own && Object.hasOwn(CORE, kind.name)
      ? CORE[kind.name]
      : FAMILY[family];
  return { icon, family: `ontology-${family}` };
}
