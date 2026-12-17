import type { OntologyMap } from '../../../../shared/brainOntologyMap';
import { kindTag, kindWords } from './ontologyInfo';

/**
 * The brain's kinds as one list: those it has or that are its own, each marked built in, yours or a fact in a page,
 * with its count and what does not fit; below, folded, the built-in kinds it does not use yet and the relations.
 */
export function OntologyKinds({
  map,
  selected,
  onSelect,
  onNew,
}: {
  map: OntologyMap;
  selected: string | null;
  onSelect: (name: string) => void;
  /** Adds a block for a new kind to the text; null when the text cannot be edited now. */
  onNew: (() => void) | null;
}) {
  const real = map.kinds.filter((k) => !k.proposed);
  const used = real
    .filter((k) => k.used || k.own)
    .sort(
      (a, b) =>
        Number(a.kind === 'record') - Number(b.kind === 'record') ||
        b.count - a.count ||
        a.name.localeCompare(b.name),
    );
  const unused = real.filter((k) => !k.used && !k.own);
  const row = (name: string, tag: string, count: number, missing: number) => (
    <li key={name}>
      <button
        type="button"
        className="ontology-kind"
        aria-pressed={selected === name}
        onClick={() => onSelect(name)}
      >
        <span className="ontology-kind-name">{kindWords(name)}</span>
        {missing > 0 && (
          <span className="ontology-kind-warn">
            {missing} {missing === 1 ? 'doesn’t' : 'don’t'} fit
          </span>
        )}
        <span
          className={`ontology-kind-tag${tag.startsWith('yours') ? ' is-own' : ''}`}
        >
          {tag}
        </span>
        <span className="ontology-kind-count">{count}</span>
      </button>
    </li>
  );
  return (
    <nav className="ontology-kinds" aria-label="Kinds in this brain">
      <h3 className="ontology-label">Kinds in this brain</h3>
      <ul>{used.map((k) => row(k.name, kindTag(k), k.count, k.missing))}</ul>
      {unused.length > 0 && (
        <details className="ontology-fold">
          <summary>Built in, not used here yet · {unused.length}</summary>
          <ul>{unused.map((k) => row(k.name, kindTag(k), 0, 0))}</ul>
        </details>
      )}
      {map.relations.length > 0 && (
        <details className="ontology-fold">
          <summary>Relations · {map.relations.length}</summary>
          <ul className="ontology-relations">
            {map.relations.map((r) => (
              <li key={r.name}>
                {r.sentence}
                {r.own && (
                  <span className="ontology-kind-tag is-own"> yours</span>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
      {onNew && (
        <button type="button" className="btn btn-ghost btn-sm" onClick={onNew}>
          + New kind
        </button>
      )}
    </nav>
  );
}
