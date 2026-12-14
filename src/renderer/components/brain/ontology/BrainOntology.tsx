import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ontologyReady, type BrainJob } from '../../../../shared/brain';
import { FIRST_AT } from '../../../../shared/brainOntology';
import type {
  OntologyKind,
  OntologyMap,
  OntologyQuestion,
} from '../../../../shared/brainOntologyMap';
import { errorMessage } from '../../../../shared/errors';
import { plural } from '../../../../shared/text';
import { api } from '../../../api';
import { HelpTip } from '../../ui';
import { Failed, Loading, Stale } from '../../ui/LoadState';
import { trackBrain } from '../brainActions';
import { BusyBar } from '../BusyBar';
import { MapCanvas, MapLegend, useMapWidth } from '../map/MapCanvas';
import type { MapCard } from '../system/systemLayout';
import { ontologyLook } from './ontologyIcons';
import { OntologyDetails, type OntologySubject } from './OntologyDetails';
import {
  firstDecision,
  layoutOntology,
  type OntologyDecision,
} from './ontologyLayout';

export const ONTOLOGY_HELP =
  'Drawn from what this brain says it holds (its ontology) and Shellie’s check of its pages; no AI runs to draw it. A kind of page counts the pages of that kind; a kind of fact counts the facts the pages list. Missing counts those that break one of the ontology’s rules.';

type State = {
  /** The kind looked inside, or null for the map of kinds. */
  inside: string | null;
  /** A kind's name on the map, a page's path inside a kind. */
  selected: string | null;
  /** The chosen question's index. */
  question: number | null;
};

const START: State = { inside: null, selected: null, question: null };

/** What main's Propose again takes (`cleanQuestions` in src/main/brain/ontology/accept.ts): checked here first. */
const MAX_QUESTIONS = 5;
const MAX_QUESTION_LENGTH = 200;

/**
 * The editor's text kept to five questions of 200 characters, cut as typed. As in main, a question is a line that is
 * not blank once trimmed: blank lines between them cost nothing; a sixth question and what follows it is cut.
 */
function fitQuestions(text: string): string {
  const out: string[] = [];
  let asked = 0;
  for (const line of text.split('\n')) {
    if (line.trim()) {
      if (asked === MAX_QUESTIONS) break;
      asked++;
    }
    out.push(line.slice(0, MAX_QUESTION_LENGTH));
  }
  return out.join('\n');
}

/** Why the questions cannot be sent (a backtick or `@` on a line), or null when they can. */
export function questionsProblem(text: string): string | null {
  const bad = text
    .split('\n')
    .flatMap((l, i) => (/[`@]/.test(l) ? [i + 1] : []));
  if (!bad.length) return null;
  const which =
    bad.length === 1
      ? `Line ${bad[0]} has`
      : `Lines ${bad.slice(0, -1).join(', ')} and ${bad[bad.length - 1]} have`;
  return `${which} a backtick or @, which Shellie cannot pass on.`;
}

/** Why an ontology job waits: the runner pauses the brain's jobs once its tokens today reach its cap. */
const CAP_PAUSE = 'paused: this brain reached its daily token cap';

/** Where a refusal is said: beside the header's buttons, in the questions editor, or by Continue. */
type Problem = { at: 'head' | 'editor' | 'continue'; text: string };

/**
 * The answer to a question, from the validator's count, saying what it counts by the question's rule: `15 of 23
 * mapping items have no decidedBy` (missing), `9 of 58 field items have none` (incoming: nothing points at them),
 * `All 5 risk items have one.` when none fails. Names come from the data.
 */
export function answerWords(map: OntologyMap, q: OntologyQuestion): string {
  const name = q.kinds[0] ?? '';
  const page = map.kinds.find((x) => x.name === name)?.kind === 'page';
  const unit = (n: number) =>
    `${name} ${page ? 'page' : 'item'}${n === 1 ? '' : 's'}`;
  if (q.total === 0) return `No ${unit(2)} yet`;
  if (q.failing === 0)
    return q.total === 1
      ? `The one ${unit(1)} has one.`
      : `All ${q.total} ${unit(q.total)} have one.`;
  const verb = q.failing === 1 ? 'has' : 'have';
  const what = q.rule === 'missing' ? `no ${q.about}` : 'none';
  return `${q.failing} of ${q.total} ${unit(q.total)} ${verb} ${what}`;
}

/**
 * Where the map's scroll area goes so a box (`top`, `height` in its content) is in view: unchanged when it already is,
 * else its bottom just in view, its top first when it is taller than the view; 16px of room around it.
 */
export function scrollToShow(
  top: number,
  height: number,
  scrollTop: number,
  view: number,
): number {
  const room = 16;
  if (top >= scrollTop && top + height <= scrollTop + view) return scrollTop;
  const bottomIn = top + height + room - view;
  return Math.max(0, Math.min(top - room, bottomIn));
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
 * a details bar below. Built on the System map's canvas. A waiting proposal is drawn on the same map
 * (design/mockups/brain-ontology/Proposal.dc.html): its candidates as dashed cards, Keep, Drop or Same as in the
 * details bar, Dismiss and Accept in the header. The choices stay here until Accept.
 */
export function BrainOntology({
  brainId,
  jobs,
  templatesVersion,
  map,
  failed,
  onRetry,
  onChanged,
  onOpenPage,
  onUpdateSkills,
}: {
  brainId: string;
  /** The brain's jobs, newest first: a proposal being made shows as busy. */
  jobs: BrainJob[];
  templatesVersion: number;
  /** The map, loaded by the screen (`useOntologyMap`); null while loading. */
  map: OntologyMap | null;
  failed: boolean;
  onRetry: () => void;
  /** Reads the map again, after an action. */
  onChanged: () => void;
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
  // The person's choices on the proposal `at` (its id); another proposal starts from its first choices.
  const [choices, setChoices] = useState<{
    at: string | null;
    by: Record<string, OntologyDecision>;
  }>({ at: null, by: {} });
  const [skipped, setSkipped] = useState<{ name: string; reason: string }[]>(
    [],
  );
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  // The proposal (its id) an Accept or Dismiss went through for: its buttons stay locked until a map without it.
  const [doneWith, setDoneWith] = useState<string | null>(null);
  // The questions editor's text; null while it is closed.
  const [questions, setQuestions] = useState<string | null>(null);
  const openerRef = useRef<HTMLButtonElement>(null);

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

  const review = !!map && map.proposal !== null && map.proposalInvalid === null;
  // A proposal newly on the map (on opening the tab, or arriving while it is open) starts as the mock's first state:
  // the map of kinds, its first candidate selected and its frame scrolled into view.
  // A proposal is known by its id (a hash of its file): a new one may carry the same time.
  const proposalAt = review ? map.proposal!.id : null;
  const seenProposal = useRef<string | null>(null);
  // The map a proposal was first seen on: its frame is scrolled into view while that map is drawn (its layout changes
  // once the width is measured), once per proposal; a map read again does not scroll back to it.
  const scrollFor = useRef<OntologyMap | null>(null);
  if (proposalAt !== seenProposal.current) {
    seenProposal.current = proposalAt;
    scrollFor.current = proposalAt !== null ? map : null;
    if (proposalAt !== null) {
      if (current !== START) {
        current = START;
        setState(START);
      }
    }
  }
  const decisions = useMemo(() => {
    if (!map || !review) return {};
    const mine = choices.at === map.proposal!.id ? choices.by : {};
    return Object.fromEntries(
      map.kinds
        .filter((k) => k.proposed)
        .map((k) => [k.name, mine[k.name] ?? firstDecision(k)]),
    ) as Record<string, OntologyDecision>;
  }, [map, review, choices]);
  // While a proposal waits, the first candidate is selected until the person picks a card (as the mock opens).
  const shownSelected =
    current.selected ??
    (review && current.inside === null
      ? (Object.keys(decisions)[0] ?? null)
      : null);

  const layout = useMemo(
    () =>
      map
        ? layoutOntology(
            map,
            { inside: current.inside },
            shownSelected,
            current.question,
            decisions,
            width,
          )
        : null,
    [map, current.inside, current.question, shownSelected, decisions, width],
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

  // Until the person picks a card, the proposed frame is kept in view: the layout changes once the map's width is
  // measured and the details bar takes its height, so this runs again then, after the browser has laid it out. Only
  // on the map the proposal arrived with: a map read again leaves the scroll where the person has it.
  const keepProposalInView =
    proposalAt !== null &&
    current.selected === null &&
    current.inside === null &&
    scrollFor.current === map;
  useEffect(() => {
    if (!keepProposalInView || !layout) return;
    const frame = layout.frames.find((f) => f.dashed);
    if (!frame) return;
    const raf = requestAnimationFrame(() => {
      const canvas = canvasRef.current;
      const scroller = canvas?.parentElement;
      if (!canvas || !scroller) return;
      const canvasTop =
        canvas.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top +
        scroller.scrollTop;
      scroller.scrollTop = scrollToShow(
        canvasTop + frame.y,
        frame.h,
        scroller.scrollTop,
        scroller.clientHeight,
      );
    });
    return () => cancelAnimationFrame(raf);
  }, [keepProposalInView, layout]);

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
        <p>This brain has no ontology Shellie could read.</p>
        <p className="muted small">
          Update skills brings the ontology that ships with Shellie.
        </p>
        <button type="button" className="btn" onClick={onUpdateSkills}>
          Update skills
        </button>
      </div>
    );

  const { inside, question } = current;
  const selected = shownSelected;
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
  // The proposed kind the details bar is about, when there is one to choose for.
  const candidate =
    review && subject.kind === 'kind' && subject.of.proposed
      ? subject.of.name
      : null;
  const candidates = Object.keys(decisions);
  const kept = candidates.filter((n) => decisions[n] === 'keep').length;
  const decide = (name: string, d: OntologyDecision) =>
    setChoices({
      at: map.proposal?.id ?? null,
      by: { ...decisions, [name]: d },
    });

  /** One of the proposal's calls: a refusal is said in place at `at`; the map is read again whatever happened. */
  const act = async (at: Problem['at'], call: () => Promise<void>) => {
    setBusy(true);
    setProblem(null);
    try {
      await call();
    } catch (e) {
      setProblem({ at, text: errorMessage(e) });
    } finally {
      setBusy(false);
      onChanged();
    }
  };
  /** After an action that takes its button away: back to the map, the heading focused. */
  const toHeading = () => {
    focusNext.current = { card: null };
    setState(START);
  };
  // A job of this machine queued or running; the back-fill's own flag covers one on any machine.
  const ontologyJob = (mode: 'propose' | 'apply') =>
    jobs.some(
      (j) =>
        j.kind === 'ontology' &&
        (j.status === 'queued' || j.status === 'running') &&
        (j.target ?? 'propose') === mode,
    );
  // Held by the brain's daily token cap: it waits for tomorrow (or a higher cap), nothing runs meanwhile.
  const pausedJob = (mode: 'propose' | 'apply') =>
    jobs.some(
      (j) =>
        j.kind === 'ontology' &&
        j.status === 'paused' &&
        (j.target ?? 'propose') === mode,
    );
  const proposePaused = pausedJob('propose');
  const applyPaused = pausedJob('apply');
  const proposing = ontologyJob('propose');
  const at = map.proposal?.id ?? null;
  // A new proposal on its way: the waiting one stays on the map, its review locked until the new one is there.
  const asking = proposing || proposePaused;
  const locked = busy || asking || (at !== null && doneWith === at);
  const accept = () => {
    if (locked || at === null) return;
    setSkipped([]);
    return act('head', async () => {
      const r = await api().invoke(
        'brain:ontology:accept',
        brainId,
        decisions,
        at,
      );
      setDoneWith(at);
      setSkipped(r.skipped);
      toHeading();
    });
  };
  const dismiss = () => {
    if (locked || at === null) return;
    return act('head', async () => {
      await api().invoke('brain:ontology:dismiss', brainId);
      setDoneWith(at);
      toHeading();
    });
  };
  const asked = (questions ?? '')
    .split('\n')
    .map((q) => q.trim())
    .filter(Boolean);
  const questionsWrong =
    questions === null ? null : questionsProblem(questions);
  const proposeAgain = (e: FormEvent) => {
    e.preventDefault();
    if (busy || questionsWrong) return;
    void act('editor', async () => {
      await api().invoke('brain:ontology:proposeAgain', brainId, asked);
      setQuestions(null);
      toHeading();
    });
  };
  const openEditor = () => {
    setProblem(null);
    setQuestions((q) =>
      q !== null
        ? null
        : fitQuestions(map.questions.map((x) => x.text).join('\n')),
    );
  };
  const closeEditor = () => {
    setQuestions(null);
    setProblem(null);
    openerRef.current?.focus();
  };
  const continueTagging = () =>
    act('continue', async () => {
      await api().invoke('brain:ontology:continue', brainId);
      // Its line goes once the map is read again: the heading takes the focus.
      focusNext.current = { card: null };
    });
  // Never proposed and nothing of its own: the first proposal is still to come.
  const firstTime =
    !map.proposedBefore && !review && !map.kinds.some((k) => k.own);
  const proposeLabel = firstTime ? 'Propose an ontology' : 'Propose again';

  const backfill = map.backfill;
  const tagging = !!backfill?.running || ontologyJob('apply') || applyPaused;
  // A failed batch: Shellie waits a day before it tries again; Continue (where this machine keeps the brain) goes on now.
  const waiting = !!backfill?.waitingUntil && !tagging;
  const untagged =
    backfill && !tagging && !waiting ? backfill.total - backfill.offered : 0;
  const problemAt = (at: Problem['at']) =>
    problem?.at === at ? (
      <p className="brain-error small" role="alert">
        {problem.text}
      </p>
    ) : null;

  const questionsRow =
    inside === null && !review && map.questions.length > 0 ? (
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
    ) : null;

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
              : review
                ? 'a proposal is waiting'
                : 'what this brain holds, and how it hangs together'}
          </span>
        </nav>
        <HelpTip label="what the map shows">{ONTOLOGY_HELP}</HelpTip>
        <span className="brain-system-spacer" />
        {inside === null && map.proposalInvalid === null && (
          <button
            ref={openerRef}
            type="button"
            className="btn btn-ghost btn-sm"
            aria-expanded={questions !== null}
            disabled={asking}
            onClick={openEditor}
          >
            {proposeLabel}
          </button>
        )}
        {inside === null && review && (
          <>
            <button
              type="button"
              className="btn"
              disabled={locked}
              onClick={() => void dismiss()}
            >
              Dismiss
            </button>
            {kept === 0 && (
              <span className="muted small">Keep at least one kind</span>
            )}
            <button
              type="button"
              className="btn btn-primary"
              disabled={locked || kept === 0}
              onClick={() => void accept()}
            >
              Accept {kept}
            </button>
          </>
        )}
      </div>
      {problemAt('head')}

      {failed && <Stale what="the Ontology map" at={mapAt} onRetry={onRetry} />}
      {proposing && <BusyBar text="Reading the pages…" />}
      {proposePaused && !proposing && (
        <div role="status" className="brain-ontology-note small">
          Reading the pages · {CAP_PAUSE}
        </div>
      )}
      {tagging &&
        (applyPaused && !ontologyJob('apply') ? (
          <div role="status" className="brain-ontology-note small">
            {backfill
              ? `Tagging pages, ${backfill.offered} of ${backfill.total}`
              : 'Tagging pages'}{' '}
            · {CAP_PAUSE}
          </div>
        ) : (
          <BusyBar
            text={
              backfill
                ? `Tagging pages, ${backfill.offered} of ${backfill.total}`
                : 'Tagging pages…'
            }
          />
        ))}
      {map.proposeGaveUp &&
        !review &&
        !proposing &&
        !proposePaused &&
        map.proposalInvalid === null && (
          <div role="status" className="brain-ontology-note small">
            Shellie could not propose an ontology. Propose again when you want
            it to try.
          </div>
        )}
      {firstTime && !asking && (
        <p className="brain-ontology-note muted small">
          Shellie proposes kinds of its own once this brain has {FIRST_AT}{' '}
          pages.
        </p>
      )}
      {map.proposalInvalid !== null && (
        <div role="status" className="brain-ontology-note small">
          {map.keptHere ? (
            <>
              <span>{map.proposalInvalid}</span>
              <button
                ref={openerRef}
                type="button"
                className="btn btn-sm"
                aria-expanded={questions !== null}
                disabled={asking}
                onClick={openEditor}
              >
                Propose again
              </button>
            </>
          ) : (
            // Only the Shellie that keeps the brain proposes: no button that would be refused.
            <span>
              {map.proposalInvalid.replace(/ Propose again\.$/, '')}{' '}
              {map.keeper
                ? `${map.keeper}’s Shellie keeps this brain and can propose again.`
                : 'The Shellie that keeps this brain can propose again.'}
            </span>
          )}
        </div>
      )}
      {waiting && (
        <div role="status" className="brain-ontology-note small">
          <span className="muted">
            Tagging stopped after a problem.{' '}
            {map.keptHere
              ? 'Shellie tries again tomorrow.'
              : map.keeper
                ? `${map.keeper}’s Shellie keeps this brain and tries again tomorrow.`
                : 'The Shellie that keeps this brain tries again tomorrow.'}
          </span>
          {map.keptHere && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={busy}
              onClick={() => void continueTagging()}
            >
              Continue
            </button>
          )}
        </div>
      )}
      {untagged > 0 && (
        <div role="status" className="brain-ontology-note small">
          <span className="muted">
            {untagged === 1
              ? '1 page is not tagged yet.'
              : `${untagged} pages are not tagged yet.`}
          </span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={busy}
            onClick={() => void continueTagging()}
          >
            Continue
          </button>
        </div>
      )}
      {/* Said whether or not the line is still there once the map is read again. */}
      {problemAt('continue')}
      {skipped.length > 0 && (
        <div role="status" className="brain-ontology-note small">
          <ul className="brain-ontology-skipped">
            {skipped.map((x) => (
              <li key={x.name}>
                Left out: {x.name} ({x.reason})
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              focusNext.current = { card: null };
              setSkipped([]);
            }}
          >
            Hide
          </button>
        </div>
      )}
      {questions !== null && (
        <form
          className="brain-ontology-editor"
          aria-label="Propose again"
          onSubmit={proposeAgain}
        >
          <label className="small" htmlFor="brain-ontology-questions">
            Questions this brain should answer
          </label>
          <textarea
            id="brain-ontology-questions"
            className="field"
            rows={3}
            value={questions}
            aria-invalid={questionsWrong !== null}
            aria-describedby="brain-ontology-questions-hint"
            onChange={(e) => setQuestions(fitQuestions(e.target.value))}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                closeEditor();
              }
            }}
          />
          <p
            id="brain-ontology-questions-hint"
            className={`small ${questionsWrong ? 'brain-error' : 'muted'}`}
          >
            {questionsWrong ??
              `One per line, at most ${MAX_QUESTIONS}. With questions, Shellie proposes only what they need.`}
          </p>
          {problemAt('editor')}
          <div className="actions">
            <button
              type="submit"
              className="btn btn-primary btn-sm"
              disabled={busy || questionsWrong !== null}
            >
              Propose again
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={closeEditor}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      <MapCanvas
        above={questionsRow}
        wordBreaks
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
        {inside === null && review && (
          <p className="brain-ontology-proposal">
            <b>
              Shellie read {plural(map.proposal!.pagesRead, 'page')} and
              proposes {plural(candidates.length, 'kind')} of its own for this
              brain.
            </b>{' '}
            <span className="muted">Nothing changes until you accept.</span>
          </p>
        )}
      </MapCanvas>

      <MapLegend
        items={[
          ['relation', 'a relation one kind may have to another'],
          ['missing', 'missing: a rule of the ontology is not met'],
          review
            ? ['proposed', 'dashed card: proposed']
            : ['own', 'icon colour: pages, facts, this brain’s own'],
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
        decision={candidate ? (decisions[candidate] ?? null) : null}
        onDecide={candidate ? (d) => decide(candidate, d) : null}
        locked={asking}
      />
    </div>
  );
}
