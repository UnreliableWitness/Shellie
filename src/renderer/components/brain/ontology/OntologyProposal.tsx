import type { OntologyKind } from '../../../../shared/brainOntologyMap';
import { kindWords, type OntologyDecision } from './ontologyInfo';

/**
 * A waiting proposal as text: each proposed kind is a block of the sentences it would add, with Keep and Drop (and
 * Same as, where Shellie thinks it is a kind the brain already has). Nothing changes until Accept.
 */
export function OntologyProposal({
  kinds,
  decisions,
  selected,
  locked,
  onSelect,
  onDecide,
}: {
  kinds: OntologyKind[];
  decisions: Record<string, OntologyDecision>;
  selected: string | null;
  locked: boolean;
  onSelect: (name: string) => void;
  onDecide: (name: string, d: OntologyDecision) => void;
}) {
  return (
    <ul className="ontology-proposal" aria-label="Proposed kinds">
      {kinds.map((k) => {
        const d = decisions[k.name];
        const choice = (value: OntologyDecision, label: string) => (
          <button
            type="button"
            className="btn btn-sm"
            aria-pressed={d === value}
            disabled={locked}
            onClick={() => onDecide(k.name, value)}
          >
            {label}
          </button>
        );
        return (
          <li
            key={k.name}
            className={`ontology-proposed${selected === k.name ? ' is-selected' : ''}${d === 'keep' ? '' : ' is-dropped'}`}
          >
            <button
              type="button"
              className="ontology-proposed-text"
              aria-label={`Proposed kind ${kindWords(k.name)}`}
              aria-pressed={selected === k.name}
              onClick={() => onSelect(k.name)}
            >
              <pre className="ontology-sentences">{k.sentences}</pre>
            </button>
            <div
              className="ontology-proposed-choice"
              role="group"
              aria-label={`What to do with ${kindWords(k.name)}`}
            >
              {choice('keep', 'Keep')}
              {choice('drop', 'Drop')}
              {k.sameAs && choice('same', `Same as ${kindWords(k.sameAs)}`)}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
