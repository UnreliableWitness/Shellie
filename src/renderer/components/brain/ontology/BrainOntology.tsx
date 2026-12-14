import { useEffect, useMemo, useRef, useState } from 'react';
import { ontologyReady } from '../../../../shared/brain';
import type {
  OntologyKind,
  OntologyMap,
  OntologyQuestion,
} from '../../../../shared/brainOntologyMap';
import { HelpTip } from '../../ui';
import { Failed, Loading, Stale } from '../../ui/LoadState';
import { trackBrain } from '../brainActions';
import { MapCanvas, MapLegend, useMapWidth } from '../map/MapCanvas';
import type { MapCard } from '../system/systemLayout';
import { ontologyLook } from './ontologyIcons';
import { OntologyDetails, type OntologySubject } from './OntologyDetails';
import { layoutOntology } from './ontologyLayout';

const HELP =
  'Drawn from the brain’s ontology modules (ontology/*.yaml) and Shellie’s check of its pages; no AI runs to draw it. A page kind counts the pages of that type; a fact kind counts the entries listed in pages’ front matter. Missing counts those that break a rule of their module.';

type State = {
  /** The kind looked inside, or null for the map of kinds. */
  inside: string | null;
  /** A kind's name on the map, a page's path inside a kind. */
  selected: string | null;
  /** The chosen question's index. */
  question: number | null;
};

const START: State = { inside: null, selected: null, question: null };

/** `15 of 23 mapping items`: the answer to a question, from the validator's count. */
export function answerWords(map: OntologyMap, q: OntologyQuestion): string {
  const k = map.kinds.find((x) => x.name === q.kinds[0]);
  const what = `${q.kinds[0] ?? ''} ${k?.kind === 'page' ? 'pages' : 'items'}`;
  return q.total === 0
    ? `No ${what} yet`
    : `${q.failing} of ${q.total} ${what}`;
}

/** The state still fits the map (after a new read): a kind gone or empty is left, a question gone is let go. */
function settle(map: OntologyMap, s: State): State {
  let next = s;
  if (next.inside !== null) {
    const k = map.kinds.find((x) => x.name === next.inside);
    if (!k || k.proposed || k.inside.length === 0)
      next = { ...START, selected: k ? k.name : null };
  }
  if (next.question !== null && next.question >= map.questions.length)
    next = { ...next, question: null };
  return next;
}

/**
 * The brain's Ontology tab: its kinds in frames (core pages, core facts inside pages, the brain's own module), the
 * relations between them, the module's questions as a row of buttons, and inside a kind the pages that hold it, with
 * a details bar below. Built on the System map's canvas. Only reads: it opens pages through `onOpenPage`.
 */
export function BrainOntology({
  templatesVersion,
  map,
  failed,
  onRetry,
  onOpenPage,
  onUpdateSkills,
}: {
  templatesVersion: number;
  /** The map, loaded by the screen (`useOntologyMap`); null while loading. */
  map: OntologyMap | null;
  failed: boolean;
  onRetry: () => void;
  onOpenPage: (path: string) => void;
  /** Where the brain's skills are updated. */
  onUpdateSkills: () => void;
}) {
  const [state, setState] = useState<State>(START);
  const { ref: mapRef, width } = useMapWidth();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  // Set with a change that removes the focused element; carried out once it has rendered.
  const focusNext = useRef<{ card: string | null } | null>(null);
  const [mapAt, setMapAt] = useState(() => new Date());
  useEffect(() => {
    if (map) setMapAt(new Date());
  }, [map]);

  let current = state;
  if (map) {
    const settled = settle(map, current);
    if (settled !== current) {
      current = settled;
      setState(current);
    }
  }

  // Escape goes one level back. On the document: the card that had the focus is gone once the level changes.
  const backRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (
        t?.closest?.('input, textarea, select, [role="dialog"], [role="menu"]')
      )
        return;
      if (document.querySelector('[role="tooltip"]')) return;
      backRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const layout = useMemo(
    () =>
      map
        ? layoutOntology(
            map,
            { inside: current.inside },
            current.selected,
            current.question,
            {},
            width,
          )
        : null,
    [map, current, width],
  );

  // A selected card a new read took away is let go.
  if (
    layout &&
    current.selected !== null &&
    !layout.cards.some((c) => c.id === current.selected)
  ) {
    current = { ...current, selected: null };
    setState(current);
  }

  useEffect(() => {
    const target = focusNext.current;
    if (!target) return;
    focusNext.current = null;
    const card =
      target.card === null
        ? undefined
        : [
            ...(canvasRef.current?.querySelectorAll<HTMLElement>(
              '[data-card]',
            ) ?? []),
          ].find((el) => el.dataset.card === target.card);
    (card ?? headingRef.current)?.focus();
  });

  if (!ontologyReady({ templatesVersion }))
    return (
      <div className="brain-system-empty">
        <p>Update skills to get the ontology</p>
        <p className="muted small">
          This brain’s skills are older than the ontology: they write pages
          without types or relations, so there is no map to draw yet.
        </p>
        <button type="button" className="btn" onClick={onUpdateSkills}>
          Update skills
        </button>
      </div>
    );
  if (!map || !layout)
    return failed ? (
      <Failed what="The Ontology map could not be read." onRetry={onRetry} />
    ) : (
      <Loading />
    );
  if (map.kinds.length === 0)
    return (
      <div className="brain-system-empty">
        <p>This brain has no ontology module Shellie could read.</p>
      </div>
    );

  const { inside, selected, question } = current;
  const byName = (name: string | null) =>
    name === null ? undefined : map.kinds.find((k) => k.name === name);
  const insideKind = byName(inside);

  const goIn = (k: OntologyKind) => {
    if (k.proposed || k.inside.length === 0) return;
    trackBrain('ontology-look-inside');
    focusNext.current = { card: null };
    setState({ inside: k.name, selected: null, question: null });
  };
  /** Back to the map of kinds, the kind just left selected and focused. */
  const back = () => {
    if (inside === null) return;
    focusNext.current = { card: inside };
    setState({ inside: null, selected: inside, question: null });
  };
  backRef.current = back;
  const pick = (card: MapCard) => {
    if (inside !== null) {
      setState({ ...current, selected: card.id });
      return;
    }
    const k = byName(card.id);
    if (k && selected === card.id && card.opens) goIn(k);
    else setState({ ...current, selected: card.id, question: null });
  };
  const choose = (i: number) => {
    if (question !== i) trackBrain('ontology-question');
    setState({ ...current, question: question === i ? null : i });
  };

  let subject: OntologySubject = { kind: 'map' };
  if (insideKind) {
    const page = insideKind.inside.find((p) => p.page === selected);
    subject = page
      ? { kind: 'page', of: insideKind, page }
      : { kind: 'kind', of: insideKind, inside: true };
  } else {
    const k = byName(selected);
    if (k) subject = { kind: 'kind', of: k, inside: false };
  }
  const lookable =
    subject.kind === 'kind' &&
    !subject.inside &&
    !subject.of.proposed &&
    subject.of.inside.length > 0
      ? subject.of
      : null;
  const chosen = question !== null ? map.questions[question] : null;
  const proposed = map.kinds.some((k) => k.proposed);

  return (
    <div className="brain-system brain-ontology">
      <div className="brain-system-head">
        <nav className="brain-system-trail" aria-label="Where you are">
          {inside !== null && (
            <span className="brain-system-trail-step">
              <button type="button" onClick={back}>
                Ontology
              </button>
              <span aria-hidden="true">›</span>
            </span>
          )}
          <h2 ref={headingRef} tabIndex={-1}>
            {inside ?? 'Ontology'}
          </h2>
          <span className="brain-system-here-kind">
            {inside !== null
              ? 'look inside'
              : map.proposal
                ? 'a proposal is waiting'
                : 'what this brain holds, and how it hangs together'}
          </span>
        </nav>
        <HelpTip label="what the map shows">{HELP}</HelpTip>
      </div>

      {failed && <Stale what="the Ontology map" at={mapAt} onRetry={onRetry} />}
      <MapCanvas
        layout={layout}
        selected={selected}
        look={(c) => {
          const k = insideKind ?? byName(c.kindKey);
          return k
            ? ontologyLook(k, insideKind !== undefined)
            : { icon: '', family: 'ontology-page' };
        }}
        onPick={pick}
        onOpen={(c) => {
          const k = byName(c.id);
          if (inside === null && k) goIn(k);
        }}
        onSelectFrame={() => undefined}
        mapRef={mapRef}
        canvasRef={canvasRef}
      >
        {inside === null && map.questions.length > 0 && (
          <div className="brain-ontology-questions">
            <span className="brain-ontology-questions-label" aria-hidden="true">
              This brain answers
            </span>
            <div
              className="brain-ontology-question-list"
              role="group"
              aria-label="This brain answers"
            >
              {map.questions.map((q, i) => (
                <button
                  key={`${i}:${q.text}`}
                  type="button"
                  aria-pressed={question === i}
                  onClick={() => choose(i)}
                >
                  {q.text}
                </button>
              ))}
            </div>
            <span className="brain-ontology-answer" aria-live="polite">
              {chosen ? answerWords(map, chosen) : ''}
            </span>
          </div>
        )}
      </MapCanvas>

      <MapLegend
        items={[
          ['relation', 'a relation one kind may have to another'],
          ['missing', 'missing: a rule of the ontology is not met'],
          ['own', 'icon colour: pages, facts, this brain’s own'],
          ...(proposed
            ? ([['proposed', 'dashed card: proposed']] as const)
            : []),
          ['twice', 'click a card twice to look inside'],
        ]}
      />

      <OntologyDetails
        map={map}
        subject={subject}
        canBack={inside !== null}
        onLookInside={lookable ? () => goIn(lookable) : null}
        onOpenPage={(path) => {
          trackBrain('ontology-open-page');
          onOpenPage(path);
        }}
        onBack={back}
      />
    </div>
  );
}
