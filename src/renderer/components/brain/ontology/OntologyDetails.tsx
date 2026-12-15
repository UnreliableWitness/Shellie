import type {
  OntologyKind,
  OntologyMap,
} from '../../../../shared/brainOntologyMap';
import { plural } from '../../../../shared/text';
import { relationWords, type OntologyDecision } from './ontologyLayout';

/** What the details bar is about: the map, a kind (on the map or looked inside), or a page inside a kind. */
export type OntologySubject =
  | { kind: 'map' }
  | { kind: 'kind'; of: OntologyKind; inside: boolean }
  | { kind: 'page'; of: OntologyKind; page: OntologyKind['inside'][number] };

/** The module file a kind is declared in. */
export const moduleFile = (k: OntologyKind) =>
  k.proposed ? 'proposed, not written yet' : `ontology/${k.module}.yaml`;

/** A kind's relations in words, as seen from it: `decided in meeting`, `question answered by this`. */
export function relationsOf(map: OntologyMap, name: string): string[] {
  return [
    ...map.lines
      .filter((l) => l.from === name)
      .map((l) => `${relationWords(l.name)} ${l.to === name ? 'this' : l.to}`),
    ...map.lines
      .filter((l) => l.to === name && l.from !== name)
      .map((l) => `${l.from} ${relationWords(l.name)} this`),
  ];
}

function kindWords(k: OntologyKind): string {
  return (
    (k.kind === 'page' ? 'a kind of page' : 'a kind of fact inside a page') +
    (k.proposed ? ' · proposed' : k.own ? ' · this brain’s own' : ' · core')
  );
}

/**
 * The bar under the map: what the selected kind is, where it is declared, its relations and what is missing; for a
 * page inside a kind, the page and what on it is missing. Its buttons go inside, open the page or go back; for a
 * proposed kind they are the person's choice: Keep, Drop, or Same as the kind it looks like.
 */
export function OntologyDetails({
  map,
  subject,
  canBack,
  onLookInside,
  onOpenPage,
  onBack,
  decision = null,
  onDecide = null,
  locked = false,
}: {
  map: OntologyMap;
  subject: OntologySubject;
  canBack: boolean;
  /** Null when the subject cannot be looked inside. */
  onLookInside: (() => void) | null;
  onOpenPage: (path: string) => void;
  onBack: () => void;
  /** The choice made on the proposed kind shown; null for any other subject. */
  decision?: OntologyDecision | null;
  onDecide?: ((d: OntologyDecision) => void) | null;
  /** The choices are shown but cannot be made (a new proposal is on its way). */
  locked?: boolean;
}) {
  let title: string;
  let kind: string;
  let where: string;
  let facts: string;
  let links: string;
  let missing = false;
  let page: string | null = null;
  let choices: [OntologyDecision, string][] = [];
  switch (subject.kind) {
    case 'map': {
      const files = [
        ...new Set(
          map.kinds.filter((k) => !k.proposed).map((k) => moduleFile(k)),
        ),
      ];
      title = 'Ontology';
      kind = 'what this brain holds';
      where = files.join(' · ');
      facts = `${plural(map.kinds.length, 'kind')} · ${plural(map.lines.length, 'relation')} drawn`;
      links =
        'Choose a card to see what it is, its relations and what is missing.';
      break;
    }
    case 'kind': {
      const k = subject.of;
      const rel = relationsOf(map, k.name);
      title = k.name;
      kind = subject.inside ? 'where this brain holds them' : kindWords(k);
      where = moduleFile(k);
      facts = [k.description.trim(), ...(subject.inside ? [] : rel)]
        .filter(Boolean)
        .join('  ·  ');
      if (k.proposed && !subject.inside)
        choices = [
          ['keep', 'Keep'],
          ['drop', 'Drop'],
          ...(k.sameAs
            ? ([['same', `Same as ${k.sameAs}`]] as [
                OntologyDecision,
                string,
              ][])
            : []),
        ];
      if (k.proposed)
        links = k.examples.length
          ? `Shellie found: ${k.examples.map((e) => `"${e.text}"`).join(' · ')}`
          : `Shellie found about ${k.count}.`;
      else if (k.missing > 0) {
        missing = true;
        links = `Missing: ${k.issues.length ? k.issues.join(' · ') : `${k.missing} do not meet a rule`}`;
      } else links = 'Everything of this kind fits.';
      break;
    }
    case 'page': {
      const { of: k, page: p } = subject;
      title = p.title;
      kind = k.kind === 'page' ? k.name : `a page holding ${k.name}`;
      where = p.page;
      page = p.page;
      facts = k.kind === 'page' ? k.description : `${p.count} on this page`;
      missing = p.missing > 0;
      links = missing
        ? k.kind === 'page'
          ? 'Missing: this page does not meet a rule of its kind'
          : `Missing: ${p.missing} of them do not meet a rule`
        : 'Everything on this page fits.';
      break;
    }
  }

  return (
    <section className="brain-system-strip" aria-label="Details">
      <div className="brain-system-strip-text">
        <h3 className="brain-system-strip-title">
          <span>{title}</span>{' '}
          <span className="brain-system-strip-kind">{kind}</span>
        </h3>
        <div className="brain-system-strip-where">{where}</div>
        {facts && <div className="brain-system-strip-facts">{facts}</div>}
        <div
          className={`brain-ontology-strip-links${missing ? ' is-missing' : ''}`}
        >
          {links}
        </div>
      </div>
      <div className="brain-system-strip-actions">
        {onDecide &&
          choices.map(([d, label]) => (
            <button
              key={d}
              type="button"
              className={`btn${decision === d ? ' btn-primary' : ''}`}
              aria-pressed={decision === d}
              disabled={locked}
              onClick={() => onDecide(d)}
            >
              {label}
            </button>
          ))}
        {onLookInside && (
          <button
            type="button"
            className="btn btn-primary"
            onClick={onLookInside}
          >
            Look inside
          </button>
        )}
        {page !== null && (
          <button
            type="button"
            className="btn"
            onClick={() => onOpenPage(page)}
          >
            Open in the brain
          </button>
        )}
        {canBack && (
          <button type="button" className="btn" onClick={onBack}>
            Back one level
          </button>
        )}
      </div>
    </section>
  );
}
