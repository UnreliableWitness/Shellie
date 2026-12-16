import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ontologyReady, type BrainJob } from '../../../../shared/brain';
import { FIRST_AT } from '../../../../shared/brainOntology';
import type {
  OntologyKind,
  OntologyMap,
} from '../../../../shared/brainOntologyMap';
import { errorMessage } from '../../../../shared/errors';
import type { SentenceProblem } from '../../../../shared/ontologySentences';
import { plural } from '../../../../shared/text';
import { api } from '../../../api';
import { HelpTip } from '../../ui';
import { Failed, Loading, Stale } from '../../ui/LoadState';
import { trackBrain } from '../brainActions';
import { BusyBar } from '../BusyBar';
import {
  allPages,
  answerWords,
  CAP_PAUSE,
  firstDecision,
  kindWords,
  fitQuestions,
  MAX_QUESTIONS,
  ONTOLOGY_HELP,
  questionsProblem,
  TAG_ALL_HELP,
  TAG_UNFIT_HELP,
  unfitPages,
  type OntologyDecision,
} from './ontologyInfo';
import { OntologyKinds } from './OntologyKinds';
import { OntologyMeaning } from './OntologyMeaning';
import { OntologyProposal } from './OntologyProposal';
import { OntologySteps } from './OntologySteps';
import { SentenceEditor } from './SentenceEditor';
import { useOntologyText } from './useOntologyText';

/** Where a refusal is said: beside the header's buttons, in the questions editor, by Continue, or under Save. */
type Problem = { at: 'head' | 'editor' | 'continue' | 'save'; text: string };
/** What Shellie made of the draft: its lines to fix, or the brain as it would be. */
type Checked =
  | { problems: SentenceProblem[] }
  | { map: OntologyMap; stopFitting: number };

/** Below this width the right column goes under the text. */
const NARROW = 1100;
/** How long the text is left alone before Shellie checks it. */
const QUIET_MS = 400;
const NEW_KIND =
  'A new kind is a page, in files named new-kind-*.\n  Say here what it is.';
const NO_PROBLEMS: SentenceProblem[] = [];

/** The line (from 1) a kind's block starts at in `text`, or 0 when it is not there. */
function lineOf(text: string, sentences: string): number {
  const first = sentences.split('\n')[0];
  return first ? text.split('\n').indexOf(first) + 1 : 0;
}

/** The line (from 1) of the kind in the own text: its block, or for a kind the text adds to, the first addition. */
function ownLineOf(text: string, k: OntologyKind): number {
  const block = lineOf(text, k.sentences);
  if (block > 0 || !k.extended) return block;
  const words = kindWords(k.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const about = new RegExp(
    `^(an? ${words} (must|may|is|has|\\w+s) |at least one thing .+ an? ${words}\\.$)`,
    'i',
  );
  // A longer kind name that starts with these words is another kind's first line, not an addition.
  const declares = / is a (page|fact)\b/i;
  return (
    text
      .split('\n')
      .findIndex((l) => about.test(l.trim()) && !declares.test(l)) + 1
  );
}

/**
 * The brain's Ontology tab (design/mockups/brain-ontology-text/Main.dc.html): the three steps of an ontology with
 * where the brain is in each, one list of its kinds, the ontology as sentences (the brain's own to edit, the built-in
 * ones to read), and what Shellie makes of the chosen kind. While the text is edited Shellie checks it after a pause
 * and the right column shows the brain as it would be; Save writes it. A waiting proposal is shown as text under the
 * own text, with Keep and Drop per kind; the choices stay here until Accept.
 */
export function BrainOntology({
  brainId,
  jobs,
  templatesVersion,
  map: saved,
  failed,
  onRetry,
  onChanged,
  onOpenPage,
  onUpdateSkills,
  kind,
  page,
}: {
  brainId: string;
  /** The brain's jobs, newest first: a proposal being made or pages being tagged show as busy. */
  jobs: BrainJob[];
  templatesVersion: number;
  /** The tab's data, loaded by the screen (`useOntologyMap`); null while loading. */
  map: OntologyMap | null;
  failed: boolean;
  onRetry: () => void;
  /** Reads the data again, after an action. */
  onChanged: () => void;
  onOpenPage: (path: string) => void;
  /** Where the brain's skills are updated. */
  onUpdateSkills: () => void;
  /** The kind to open on. */
  kind?: string;
  /** A page to open on: the kind it does not fit. */
  page?: string;
}) {
  const {
    text,
    failed: textFailed,
    reload: reloadText,
  } = useOntologyText(brainId);
  const rootRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const openerRef = useRef<HTMLButtonElement>(null);
  const [narrow, setNarrow] = useState(false);
  const [mapAt, setMapAt] = useState(() => new Date());
  useEffect(() => {
    if (saved) setMapAt(new Date());
  }, [saved]);
  const [selected, setSelected] = useState<string | null>(kind ?? null);
  const [tab, setTab] = useState<'own' | 'builtIn'>('own');
  const [showFile, setShowFile] = useState(false);
  const [question, setQuestion] = useState<number | null>(null);
  // The text as edited and not saved yet; null while it is the saved text.
  const [draft, setDraft] = useState<string | null>(null);
  // What the draft started from: the saved text then and its version, which Save names.
  const [base, setBase] = useState<{ text: string; version: number } | null>(
    null,
  );
  // The line the editor is asked to show: set when a kind is chosen, not while typing.
  const [reveal, setReveal] = useState<{ line: number } | undefined>();
  const [checked, setChecked] = useState<{ of: string; got: Checked } | null>(
    null,
  );
  const [confirm, setConfirm] = useState(false);
  const [savedNote, setSavedNote] = useState(false);
  const [saving, setSaving] = useState(false);
  const [tagOpen, setTagOpen] = useState(false);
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
  // The proposal (its id) an Accept or Dismiss went through for: its buttons stay locked until data without it.
  const [doneWith, setDoneWith] = useState<string | null>(null);
  // The questions editor's text; null while it is closed.
  const [questions, setQuestions] = useState<string | null>(null);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const measure = () =>
      setNarrow(el.clientWidth > 0 && el.clientWidth < NARROW);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [saved === null, text === null]);

  // The page a Health finding is about opens the kind it does not fit.
  const openedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!saved || !page || openedFor.current === page) return;
    openedFor.current = page;
    const k =
      saved.kinds.find((x) =>
        x.inside.some((p) => p.page === page && p.missing > 0),
      ) ?? saved.kinds.find((x) => x.inside.some((p) => p.page === page));
    if (k) setSelected(k.name);
  }, [saved, page]);
  useEffect(() => {
    if (kind) setSelected(kind);
  }, [kind]);

  // Opened on a kind (from Health): its text is shown once there is text to show.
  useEffect(() => {
    if (!text || !saved || reveal || selected === null) return;
    const k = saved.kinds.find((x) => x.name === selected);
    if (!k || k.proposed || (!text.sayable && text.yaml !== '')) return;
    const inOwn = ownLineOf(text.own, k);
    const next = inOwn > 0 || k.own ? 'own' : 'builtIn';
    setTab(next);
    setReveal({
      line: next === 'own' ? inOwn : lineOf(text.builtIn, k.sentences),
    });
    // Once per kind the page was opened on; choosing a kind in the list sets its own.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text === null, saved === null, selected]);

  // The file is edited as it is when it holds something the sentences cannot say.
  const asYaml = !!text && !text.sayable && text.yaml !== '';
  const original = text ? (asYaml ? text.yaml : text.own) : '';
  const value = draft ?? original;
  const dirty = draft !== null && draft !== original;

  // Shellie checks a draft once the text has been left alone for a moment; a later draft's answer wins.
  useEffect(() => {
    if (!dirty) return;
    let live = true;
    const timer = setTimeout(() => {
      api()
        .invoke('brain:ontology:check', brainId, value, asYaml)
        .then(
          (got) => live && setChecked({ of: value, got }),
          () => undefined,
        );
    }, QUIET_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [brainId, value, dirty, asYaml]);

  const check = dirty && checked?.of === value ? checked.got : null;
  const problems = check && 'problems' in check ? check.problems : NO_PROBLEMS;
  // The brain as the draft would make it, while there is one Shellie could read.
  const draftMap = check && 'map' in check ? check.map : null;
  const map = draftMap ?? saved;
  // The saved text changed (a colleague's edit, an accepted proposal) while this draft was being written.
  const moved = dirty && base !== null && base.text !== original;

  const review = !!map && map.proposal !== null && map.proposalInvalid === null;
  const decisions = useMemo(() => {
    if (!map || !review) return {};
    const mine = choices.at === map.proposal!.id ? choices.by : {};
    return Object.fromEntries(
      map.kinds
        .filter((k) => k.proposed)
        .map((k) => [k.name, mine[k.name] ?? firstDecision(k)]),
    ) as Record<string, OntologyDecision>;
  }, [map, review, choices]);

  if (!ontologyReady({ templatesVersion }))
    return (
      <div className="brain-ontology-empty">
        <p>Update skills to get the ontology</p>
        <p className="muted small">
          This brain’s skills are older than the ontology: they write pages
          without types or relations, so there is nothing to describe yet.
        </p>
        <button type="button" className="btn" onClick={onUpdateSkills}>
          Update skills
        </button>
      </div>
    );
  if (!map || !saved)
    return failed ? (
      <Failed what="The ontology could not be read." onRetry={onRetry} />
    ) : (
      <Loading />
    );
  if (map.kinds.length === 0)
    return (
      <div className="brain-ontology-empty">
        <p>This brain has no ontology Shellie could read.</p>
        <p className="muted small">
          Update skills brings the ontology that ships with Shellie.
        </p>
        <button type="button" className="btn" onClick={onUpdateSkills}>
          Update skills
        </button>
      </div>
    );

  const chosenKind = map.kinds.find((k) => k.name === selected) ?? null;
  const proposedKinds = map.kinds.filter((k) => k.proposed);
  const candidates = Object.keys(decisions);
  const kept = candidates.filter((n) => decisions[n] === 'keep').length;
  const at = map.proposal?.id ?? null;

  const select = (name: string) => {
    trackBrain('ontology-kind');
    setSelected(name);
    const k = map.kinds.find((x) => x.name === name);
    if (!k || k.proposed || !text || asYaml) return;
    const inOwn = ownLineOf(value, k);
    const next = inOwn > 0 || k.own ? 'own' : 'builtIn';
    setTab(next);
    setShowFile(false);
    setReveal({
      line: next === 'own' ? inOwn : lineOf(text.builtIn, k.sentences),
    });
  };

  /** One call: a refusal is said in place at `where`; the data is read again whatever happened. */
  const act = async (where: Problem['at'], call: () => Promise<void>) => {
    setBusy(true);
    setProblem(null);
    try {
      await call();
    } catch (e) {
      setProblem({ at: where, text: errorMessage(e) });
    } finally {
      setBusy(false);
      onChanged();
    }
  };
  const problemAt = (where: Problem['at']) =>
    problem?.at === where ? (
      <p className="brain-error small" role="alert">
        {problem.text}
      </p>
    ) : null;

  // A job of this machine queued or running; the back-fill's own flag covers one on any machine.
  const jobIs = (mode: 'propose' | 'apply', statuses: BrainJob['status'][]) =>
    jobs.some(
      (j) =>
        j.kind === 'ontology' &&
        statuses.includes(j.status) &&
        (j.target ?? 'propose') === mode,
    );
  const proposing = jobIs('propose', ['queued', 'running']);
  // Held by the brain's daily token cap: it waits for tomorrow (or a higher cap), nothing runs meanwhile.
  const proposePaused = jobIs('propose', ['paused']);
  const applying = jobIs('apply', ['queued', 'running']);
  const applyPaused = jobIs('apply', ['paused']);
  // A new proposal on its way: the waiting one stays, its review locked until the new one is there.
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
      reloadText();
      headingRef.current?.focus();
    });
  };
  const dismiss = () => {
    if (locked || at === null) return;
    return act('head', async () => {
      await api().invoke('brain:ontology:dismiss', brainId);
      setDoneWith(at);
      headingRef.current?.focus();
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
      headingRef.current?.focus();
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
      headingRef.current?.focus();
    });
  const tagPages = (which: 'unfit' | 'all') => {
    setTagOpen(false);
    trackBrain('ontology-tag');
    return act('continue', () =>
      api().invoke('brain:ontology:tag', brainId, which),
    );
  };

  const stopFitting = check && 'map' in check ? check.stopFitting : 0;
  // The text waits for Shellie's check of it: a save names how many pages it would stop fitting.
  const canSave = dirty && !busy && !review && check !== null && 'map' in check;
  const save = (sure: boolean) => {
    if (!canSave) return;
    if (stopFitting > 0 && !sure) {
      setConfirm(true);
      return;
    }
    setConfirm(false);
    setSavedNote(false);
    trackBrain('ontology-edit-save');
    setSaving(true);
    return act('save', async () => {
      try {
        await api().invoke(
          'brain:ontology:save',
          brainId,
          value,
          asYaml,
          base?.version ?? text?.version ?? 0,
        );
      } finally {
        setSaving(false);
      }
      setDraft(null);
      setChecked(null);
      setSavedNote(true);
      reloadText();
    });
  };
  const edit = (next: string) => {
    setSavedNote(false);
    setConfirm(false);
    setProblem((p) => (p?.at === 'save' ? null : p));
    if (draft === null && text)
      setBase({ text: original, version: text.version });
    setDraft(next === original ? null : next);
  };
  const loadNew = () => {
    setDraft(null);
    setChecked(null);
    setConfirm(false);
    setProblem((p) => (p?.at === 'save' ? null : p));
  };

  // Never proposed and nothing of its own: the first proposal is still to come.
  const firstTime =
    !map.proposedBefore && !review && !map.kinds.some((k) => k.own);
  const proposeLabel = firstTime ? 'Propose an ontology' : 'Propose again';

  const backfill = saved.backfill;
  const tagging = !!backfill?.running || applying || applyPaused;
  // A failed batch: Shellie waits a day before it tries again; Continue (where this machine keeps the brain) goes on now.
  const waiting = !!backfill?.waitingUntil && !tagging;
  const untagged =
    backfill && !tagging && !waiting ? backfill.total - backfill.offered : 0;
  const unfit = unfitPages(map).length;
  const total = allPages(saved);
  const keeperTags = map.keeper
    ? `${map.keeper}’s Shellie keeps this brain and tags its pages.`
    : 'The Shellie that keeps this brain tags its pages.';

  const ownKinds = map.kinds.filter((k) => k.own && !k.proposed).length;
  const addedTo = map.kinds.filter((k) => k.extended).length;
  const addedWords = `${plural(addedTo, 'built-in kind')} added to`;
  const describe = dirty
    ? 'Not saved yet'
    : ownKinds > 0
      ? `${plural(ownKinds, 'kind')} of your own${addedTo > 0 ? `, ${addedWords}` : ''}`
      : addedTo > 0
        ? addedWords
        : 'Only the built-in kinds so far';
  const checkWords =
    unfit === 0
      ? 'All pages fit'
      : unfit === 1
        ? '1 page doesn’t fit'
        : `${unfit} pages don’t fit`;
  const tagWords =
    applyPaused && !applying
      ? 'Waiting for the daily token cap'
      : tagging
        ? backfill
          ? `${backfill.offered} of ${backfill.total} pages done`
          : 'Tagging pages'
        : waiting
          ? 'Stopped after a problem'
          : untagged > 0
            ? `${plural(untagged, 'page')} not tagged yet`
            : !map.keptHere
              ? keeperTags
              : unfit > 0
                ? 'Nothing is being tagged'
                : 'Nothing to tag';
  // Tagging is against the brain's own kinds: without any (no back-fill state) there is nothing to tag.
  const canTag =
    map.keptHere &&
    backfill !== null &&
    !tagging &&
    !waiting &&
    !review &&
    !dirty &&
    total > 0;
  const tagAction = (
    <>
      {map.keptHere && (waiting || untagged > 0) && (
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={busy}
          onClick={() => void continueTagging()}
        >
          Continue
        </button>
      )}
      {canTag && (
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          aria-expanded={tagOpen}
          disabled={busy}
          onClick={() => setTagOpen((o) => !o)}
        >
          Tag pages
        </button>
      )}
      {canTag && tagOpen && (
        <span className="ontology-tag-choices">
          {unfit > 0 && (
            <span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void tagPages('unfit')}
              >
                {unfit === 1
                  ? 'The 1 page that doesn’t fit'
                  : `The ${unfit} pages that don’t fit`}
              </button>
              <HelpTip label="what tagging the pages that don’t fit reads">
                {TAG_UNFIT_HELP}
              </HelpTip>
            </span>
          )}
          <span>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void tagPages('all')}
            >
              All {plural(total, 'page')}
            </button>
            <HelpTip label="what tagging all pages reads">
              {TAG_ALL_HELP}
            </HelpTip>
          </span>
        </span>
      )}
    </>
  );

  const chosenQuestion = question !== null ? map.questions[question] : null;
  const fileShown = asYaml || showFile;

  return (
    <div
      ref={rootRef}
      className={`brain-ontology${narrow ? ' brain-ontology--narrow' : ''}`}
    >
      <div className="brain-ontology-head">
        <h2 ref={headingRef} tabIndex={-1}>
          Ontology
        </h2>
        <span className="muted">
          {review
            ? `Shellie read ${plural(map.proposal!.pagesRead, 'page')} and proposes these kinds. Nothing changes until you accept.`
            : 'what this brain holds, and how it hangs together'}
        </span>
        <HelpTip label="what the ontology is">{ONTOLOGY_HELP}</HelpTip>
        <span className="brain-ontology-spacer" />
        {map.proposalInvalid === null && (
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
        {review && (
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

      <OntologySteps
        describe={describe}
        check={checkWords}
        checkWarn={unfit > 0}
        tag={tagWords}
        tagAction={tagAction}
      />
      {problemAt('continue')}

      {(failed || textFailed) && (
        <Stale
          what="the ontology"
          at={mapAt}
          onRetry={() => {
            onRetry();
            reloadText();
          }}
        />
      )}
      {proposing && <BusyBar text="Reading the pages…" />}
      {proposePaused && !proposing && (
        <div role="status" className="brain-ontology-note small">
          Reading the pages · {CAP_PAUSE}
        </div>
      )}
      {applying && (
        <BusyBar
          text={
            backfill
              ? `Tagging pages, ${backfill.offered} of ${backfill.total}`
              : 'Tagging pages…'
          }
        />
      )}
      {map.proposeGaveUp &&
        !review &&
        !asking &&
        map.proposalInvalid === null && (
          <div role="status" className="brain-ontology-note small">
            Shellie could not propose an ontology. Propose again when you want
            it to try.
          </div>
        )}
      {firstTime && !asking && (
        <p className="brain-ontology-note muted small">
          Shellie proposes kinds of its own once this brain has {FIRST_AT}{' '}
          pages. You can also write them yourself below.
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
              setSkipped([]);
              headingRef.current?.focus();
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

      {map.questions.length > 0 && (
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
                onClick={() => {
                  if (question !== i) trackBrain('ontology-question');
                  setQuestion(question === i ? null : i);
                }}
              >
                {q.text}
              </button>
            ))}
          </div>
          <span className="brain-ontology-answer" aria-live="polite">
            {chosenQuestion ? answerWords(map, chosenQuestion) : ''}
          </span>
        </div>
      )}

      <div className="brain-ontology-body">
        <OntologyKinds
          map={map}
          selected={selected}
          onSelect={select}
          onNew={
            text && !asYaml && !review
              ? () => {
                  setTab('own');
                  setShowFile(false);
                  edit(
                    value.trim()
                      ? `${value.trimEnd()}\n\n${NEW_KIND}`
                      : NEW_KIND,
                  );
                }
              : null
          }
        />

        <section className="ontology-text" aria-label="The ontology as text">
          {!text ? (
            textFailed ? (
              <Failed
                what="The ontology’s text could not be read."
                onRetry={reloadText}
              />
            ) : (
              <Loading />
            )
          ) : (
            <>
              <div className="ontology-text-bar">
                {!fileShown && (
                  <div role="tablist" aria-label="Which text">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={tab === 'own'}
                      onClick={() => setTab('own')}
                    >
                      This brain’s own · yours
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={tab === 'builtIn'}
                      onClick={() => setTab('builtIn')}
                    >
                      Built in · read only
                    </button>
                  </div>
                )}
                {fileShown && <span className="muted">{text.ownFile}</span>}
                <span className="brain-ontology-spacer" />
                {!asYaml && text.yaml !== '' && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    aria-pressed={showFile}
                    onClick={() => {
                      if (!showFile) trackBrain('ontology-show-file');
                      setShowFile((s) => !s);
                    }}
                  >
                    Show the file
                  </button>
                )}
              </div>
              {asYaml && (
                <p className="brain-ontology-note small">
                  Some of this file cannot be written as sentences yet, so it is
                  edited as it is.
                </p>
              )}
              {moved && (
                <div role="status" className="brain-ontology-note small">
                  <span>
                    The ontology changed while you were editing. Your text is
                    kept here; saving it is refused so the change is not lost.
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={loadNew}
                  >
                    Load the new text
                  </button>
                </div>
              )}
              {review && !fileShown && tab === 'own' && (
                <p className="brain-ontology-note muted small">
                  Accept or dismiss the proposal to edit.
                </p>
              )}
              {!fileShown && tab === 'own' && !review && value === '' && (
                <p className="brain-ontology-note muted small">
                  Nothing of this brain’s own yet. Choose + New kind, write a
                  sentence like the ones under Built in, or add to a built-in
                  kind: choose it and then Add to this kind.
                </p>
              )}
              {fileShown ? (
                <SentenceEditor
                  key="file"
                  value={asYaml ? value : text.yaml}
                  onChange={asYaml ? edit : undefined}
                  readOnly={!asYaml || review}
                  problems={NO_PROBLEMS}
                  label={text.ownFile}
                  language="yaml"
                />
              ) : tab === 'own' ? (
                <SentenceEditor
                  key="own"
                  value={value}
                  onChange={edit}
                  readOnly={review}
                  problems={problems}
                  reveal={reveal}
                  label="This brain’s own ontology"
                />
              ) : (
                <SentenceEditor
                  key="builtIn"
                  value={text.builtIn}
                  readOnly
                  problems={NO_PROBLEMS}
                  reveal={reveal}
                  label="The built-in ontology"
                />
              )}
              {review && (
                <OntologyProposal
                  kinds={proposedKinds}
                  decisions={decisions}
                  selected={selected}
                  locked={locked}
                  onSelect={select}
                  onDecide={(name, d) =>
                    setChoices({ at, by: { ...decisions, [name]: d } })
                  }
                />
              )}
              {!review && (
                <div className="ontology-text-foot">
                  {confirm ? (
                    <>
                      <span>
                        {stopFitting === 1
                          ? '1 page will stop fitting. Save anyway?'
                          : `${stopFitting} pages will stop fitting. Save anyway?`}
                      </span>
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => void save(true)}
                      >
                        Save anyway
                      </button>
                      <button
                        type="button"
                        className="btn"
                        onClick={() => setConfirm(false)}
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={!canSave}
                        onClick={() => void save(false)}
                      >
                        Save
                      </button>
                      {dirty && (
                        <button
                          type="button"
                          className="btn btn-ghost"
                          disabled={busy}
                          onClick={() => edit(original)}
                        >
                          Undo changes
                        </button>
                      )}
                      <span className="muted small" role="status">
                        {saving
                          ? 'Saving…'
                          : savedNote
                            ? 'Saved'
                            : dirty && !asYaml
                              ? 'The right side follows what you type, before you save.'
                              : ''}
                      </span>
                    </>
                  )}
                </div>
              )}
              {problemAt('save')}
            </>
          )}
        </section>

        <OntologyMeaning
          kind={chosenKind}
          draft={draftMap !== null}
          onAdd={
            text && !asYaml && !review
              ? (k) => {
                  trackBrain('ontology-add-to-kind');
                  const words = kindWords(k.name);
                  const line = `${/^[aeiou]/.test(words) ? 'An' : 'A'} ${words} must also have a new field.`;
                  setTab('own');
                  setShowFile(false);
                  edit(value.trim() ? `${value.trimEnd()}\n\n${line}` : line);
                }
              : null
          }
          onOpenPage={(path) => {
            trackBrain('ontology-open-page');
            onOpenPage(path);
          }}
        />
      </div>
    </div>
  );
}
