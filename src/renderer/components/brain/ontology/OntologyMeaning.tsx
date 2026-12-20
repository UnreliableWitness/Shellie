import type { OntologyKind } from '../../../../shared/brainOntologyMap';
import { plural } from '../../../../shared/text';
import { HelpTip } from '../../ui';
import {
  ADD_HELP,
  kindLabel,
  kindTag,
  kindWords,
  MEANING_HELP,
} from './ontologyInfo';

/** The count of a kind as a sentence: pages for a page kind, facts and the pages that hold them for a fact kind. */
function countWords(k: OntologyKind): string {
  if (k.count === 0)
    return k.kind === 'page'
      ? 'No page of this kind yet.'
      : 'No fact of this kind yet.';
  const of =
    k.kind === 'page'
      ? `${plural(k.count, 'page')} of this kind.`
      : `${plural(k.count, 'fact')} of this kind, in ${plural(k.pages, 'page')}.`;
  if (k.missing === 0) return `${of} All fit.`;
  return `${of} ${k.missing} ${k.missing === 1 ? 'does' : 'do'} not fit yet.`;
}

/**
 * What the chosen kind's sentences mean for the brain's pages now: how many there are, and per page whether it fits
 * or what does not. For a proposed kind: what Shellie found. With `draft`, it is the brain as it would be after saving.
 */
export function OntologyMeaning({
  kind,
  draft,
  onOpenPage,
  onAdd,
}: {
  kind: OntologyKind | null;
  draft: boolean;
  onOpenPage: (path: string) => void;
  /** Writes a sentence that adds to the chosen built-in kind in the own text; null when the text cannot be edited. */
  onAdd: ((kind: OntologyKind) => void) | null;
}) {
  return (
    <section className="ontology-meaning" aria-label="What Shellie makes of it">
      <h3 className="ontology-label">
        What Shellie makes of it
        <HelpTip label="what this column counts">{MEANING_HELP}</HelpTip>
      </h3>
      {kind === null ? (
        <p className="muted">
          Choose a kind on the left to see what its sentences mean for your
          pages.
        </p>
      ) : (
        <>
          <p className="ontology-meaning-title">
            {kindLabel(kind.name)}{' '}
            <span className="muted">· {kindTag(kind)}</span>
          </p>
          <pre className="ontology-sentences">{kind.sentences}</pre>
          {onAdd && !kind.own && !kind.proposed && (
            <p className="ontology-meaning-add">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => onAdd(kind)}
              >
                Add to this kind
              </button>
              <HelpTip label="adding to a built-in kind">{ADD_HELP}</HelpTip>
            </p>
          )}
          <h3 className="ontology-label">
            {kind.proposed
              ? 'Shellie found'
              : draft
                ? 'As it would be after saving'
                : 'In this brain now'}
          </h3>
          {kind.proposed ? (
            <>
              <p>
                {plural(kind.count, 'time')} in {plural(kind.pages, 'page')}.
                {kind.sameAs
                  ? ` It looks the same as ${kindWords(kind.sameAs)}.`
                  : ''}
              </p>
              <ul className="ontology-pages">
                {kind.examples.map((e, i) => (
                  <li key={`${i}:${e.page}`}>
                    <button
                      type="button"
                      className="ontology-page"
                      onClick={() => onOpenPage(e.page)}
                    >
                      <span>“{e.text}”</span>
                      <span className="ontology-page-note">{e.page}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <>
              <p>{countWords(kind)}</p>
              <ul className="ontology-pages">
                {[...kind.inside]
                  .sort((a, b) => b.missing - a.missing)
                  .map((p) => (
                    <li key={p.page}>
                      <button
                        type="button"
                        className="ontology-page"
                        onClick={() => onOpenPage(p.page)}
                      >
                        <span>{p.title}</span>
                        <span
                          className={`ontology-page-note${p.missing > 0 ? ' is-missing' : ''}`}
                        >
                          {p.missing > 0
                            ? p.issues.join(' ') || 'does not fit'
                            : kind.kind === 'record'
                              ? `${plural(p.count, 'fact')}, ${p.count === 1 ? 'fits' : 'all fit'}`
                              : 'fits'}
                        </span>
                      </button>
                    </li>
                  ))}
              </ul>
            </>
          )}
        </>
      )}
    </section>
  );
}
