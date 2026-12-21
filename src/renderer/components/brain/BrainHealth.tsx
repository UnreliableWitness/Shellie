import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  CONFLICT_KINDS,
  conflictIdOf,
  ontologyReady,
  picturesReady,
  tidyReady,
  type BrainFinding,
  type BrainJob,
  type BrainTidy,
  type BrainView,
  type PictureCounts,
} from '../../../shared/brain';
import type { OntologyStatus } from '../../../shared/brainOntologyMap';
import { errorMessage } from '../../../shared/errors';
import { api, tryInvoke } from '../../api';
import { dateTime } from '../../format';
import { useStore } from '../../store';
import { trackBrain } from './brainActions';
import { findingSentence, pageName, tidyCount } from './findingWords';
import { keeperElsewhere, sharedWarning } from './sharing';
import { interpreted, picturesJobComing } from './SourcePictures';
import { plural } from '../../../shared/text';
import { AgentSetupLine, JobFailure } from './JobFailure';

/** Findings listed on the card; the rest is a count (a brain with thousands of broken links must still render). */
const MAX_SHOWN = 50;

const when = (iso: string | null) => (iso ? dateTime(iso) : 'never');

/** `211 of 214 interpreted · 1 not interpreted · 2 never reached the agent`; null when there is nothing to say. */
function picturesFact(c: PictureCounts): string | null {
  if (c.total === 0 && c.dropped === 0) return null;
  const { done } = interpreted(c);
  return [
    `${done} of ${c.total} interpreted`,
    c.missing > 0 && `${c.missing} not interpreted`,
    c.dropped > 0 && `${c.dropped} never reached the agent`,
    c.accepted > 0 && `${c.accepted} accepted`,
  ]
    .filter(Boolean)
    .join(' · ');
}

/**
 * How the brain is doing, for someone who never saw its files: the facts, what Shellie is tidying by itself, what
 * needs a person (a conflict to settle, a source to read, pictures), and what Shellie left as it is. No finding
 * sends anyone to a terminal. The day's spend and the cap pause live in What runs by itself.
 */
export function BrainHealth({
  brain,
  onOpen,
  onSettle,
  onHistory,
  onOntology,
  ontology = null,
  onOntologyChanged,
  scrubAsk,
}: {
  brain: BrainView;
  /** The ontology's status (`brain:ontology:status`): the pages tagging was unsure about, and whether Take back can run. */
  ontology?: OntologyStatus | null;
  /** Reads the status again after Take back. */
  onOntologyChanged?: () => void;
  /** Opens a source in Read (a picture finding's Open source). */
  onOpen?: (path: string) => void;
  /** Opens the Ontology tab: for a finding on a module file (which Read cannot show), or at the kind `page` does not fit. */
  onOntology?: (page?: string) => void;
  /** Opens the Settle view at a contradiction or scope change. */
  onSettle?: (conflictId: string) => void;
  /** Opens History (a tidy's What changed). */
  onHistory?: () => void;
  /** Opens the scrub form with the cursor in it; another number asks again. */
  scrubAsk?: number;
}) {
  const notify = useStore((s) => s.notify);
  const h = brain.health;
  // What a person acts on: conflicts, sources not read yet, pictures. What a tidy takes care of is in `h.tidy`.
  const findings = h?.findings ?? [];
  const shown = findings.slice(0, MAX_SHOWN);

  const reevaluate = (source: string) => {
    trackBrain('reevaluate');
    void tryInvoke(
      () => api().invoke('brain:run', brain.id, 'pictures', source),
      notify,
    );
  };
  const capture = (source: string) => {
    // A capture job: only Shellie's runner records a capture.
    trackBrain('capture');
    void tryInvoke(
      () => api().invoke('brain:run', brain.id, 'capture', source),
      notify,
    );
  };

  const pictures = h ? picturesFact(h.pictures) : null;
  // Only brain:get carries health; a view from a list has none.
  if (!h)
    return (
      <section className="brain-card" aria-labelledby="brain-health-h">
        <h2 id="brain-health-h">Health</h2>
        <p className="muted small">Loading</p>
      </section>
    );

  const tidying =
    h.tidy.fixable.length > 0 ||
    h.tidy.last !== null ||
    tidyJob(brain) !== null;
  const unsure =
    ontologyReady(brain) && ontology?.backfill ? ontology.backfill.unsure : [];
  const canTakeBack = ontologyReady(brain) && !!ontology?.canTakeBack;
  // An accepted ontology that can be taken back is no finding: Health still has nothing to do.
  const quiet =
    !tidying &&
    findings.length === 0 &&
    h.tidy.setAside.length === 0 &&
    unsure.length === 0;

  return (
    <section className="brain-card" aria-labelledby="brain-health-h">
      <h2 id="brain-health-h" tabIndex={-1}>
        Health
      </h2>
      {h.stateError && <p className="brain-error small">{h.stateError}</p>}
      {h.queueHeld && (
        <p className="small">
          <span className="tag tag-warn">held</span> {h.queueHeld}: Settings ›
          Project › Brains › Update skills.
        </p>
      )}
      <dl className="facts">
        <dt>Last check</dt>
        <dd>{when(h.state?.lastLintAt ?? null)}</dd>
        <dt>Wiki</dt>
        <dd>
          {h.pages} {h.pages === 1 ? 'page' : 'pages'}
        </dd>
        <dt>Uncaptured</dt>
        <dd>{h.uncaptured} uncaptured</dd>
        {pictures && (
          <>
            <dt>Pictures</dt>
            <dd>{pictures}</dd>
          </>
        )}
        <dt>Wiki mirror</dt>
        <dd>
          {h.mirrorPages} pages, refreshed {when(brain.lastRefreshAt)}
        </dd>
      </dl>
      {h.outsideEdits.length > 0 && (
        <div className="small">
          <strong>Edited outside the brain</strong>
          <ul>
            {h.outsideEdits.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}
      {quiet && <p className="muted small">Nothing to do</p>}
      {tidying && <Tidying brain={brain} tidy={h.tidy} onHistory={onHistory} />}
      {findings.length > 0 && (
        <>
          <h3 id="brain-needs-h">Needs you · {findings.length}</h3>
          <ul className="list brain-findings" aria-label="Health: needs you">
            {shown.map((f, i) => (
              <li key={`${f.kind}:${f.page}:${i}`} className="list-row">
                <div className="grow">
                  <span className="small">{findingSentence(f)}</span>
                </div>
                {f.kind === 'picture' ? (
                  <>
                    {f.detail.includes('not interpreted') &&
                      (!picturesReady(brain) ? (
                        <span className="muted small">
                          Update skills to re-evaluate
                        </span>
                      ) : picturesJobComing(brain.jobs, f.page) ? (
                        <button
                          type="button"
                          className="btn btn-sm"
                          aria-label={`Re-evaluating ${f.page}`}
                          disabled
                        >
                          Re-evaluating…
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-sm"
                          aria-label={`Re-evaluate ${f.page}`}
                          onClick={() => reevaluate(f.page)}
                        >
                          Re-evaluate
                        </button>
                      ))}
                    {f.code === 'pictures-dropped' && onOpen && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        aria-label={`Open source ${f.page}`}
                        onClick={() => {
                          trackBrain('open-page');
                          onOpen(f.page);
                        }}
                      >
                        Open source
                      </button>
                    )}
                  </>
                ) : CONFLICT_KINDS.has(f.kind) && onSettle ? (
                  <button
                    type="button"
                    className="btn btn-sm"
                    aria-label={`Settle: ${f.kind} on ${f.page}`}
                    onClick={() => onSettle(conflictIdOf(f))}
                  >
                    Settle
                  </button>
                ) : f.kind === 'uncaptured' ? (
                  <button
                    type="button"
                    className="btn btn-sm"
                    aria-label={`Capture ${f.page}`}
                    onClick={() => capture(f.page)}
                  >
                    Capture
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      )}
      {findings.length > shown.length && (
        <p className="muted small">
          {findings.length - shown.length} more not shown
        </p>
      )}
      {ontologyReady(brain) && h.ontology.length > 0 && (
        <OntologyFindings
          findings={h.ontology}
          onOpen={onOpen}
          onOntology={onOntology}
        />
      )}
      {(unsure.length > 0 || canTakeBack) && (
        <OntologyTagging
          brainId={brain.id}
          unsure={unsure}
          canTakeBack={canTakeBack}
          onOpen={onOpen}
          onChanged={onOntologyChanged}
        />
      )}
      {h.tidy.setAside.length > 0 && (
        <SetAside brainId={brain.id} findings={h.tidy.setAside} />
      )}
      <ScrubForm
        brainId={brain.id}
        warning={sharedWarning(brain.sharing)}
        ask={scrubAsk}
      />
    </section>
  );
}

const PENDING: ReadonlySet<BrainJob['status']> = new Set([
  'queued',
  'running',
  'paused',
]);
/** The tidy that is queued, running or paused; null when none is. `jobs` is newest first. */
const tidyJob = (brain: BrainView): BrainJob | null =>
  brain.jobs.find((j) => j.kind === 'tidy' && PENDING.has(j.status)) ?? null;

/** `ontology/<name>.yaml`: a module file, brain-relative with forward slashes. */
const isModuleFile = (path: string) => /^ontology\/[^/]+\.yaml$/.test(path);

/** What does not fit the ontology, apart from Needs you: one row per page (or module file), its details under it. */
function OntologyFindings({
  findings,
  onOpen,
  onOntology,
}: {
  findings: BrainFinding[];
  onOpen?: (path: string) => void;
  onOntology?: (page?: string) => void;
}) {
  const byPage = new Map<string, BrainFinding[]>();
  for (const f of findings)
    byPage.set(f.page, [...(byPage.get(f.page) ?? []), f]);
  // One of Shellie's own pages goes by its title (Health gives it), never its file name.
  const titleOf = (page: string) =>
    byPage.get(page)?.find((f) => f.title)?.title ?? pageName(page);
  const pages = [...byPage.entries()];
  return (
    <>
      <h3 id="brain-ontology-h">
        Doesn&apos;t fit the ontology · {findings.length}
      </h3>
      <ul
        className="list brain-findings is-ontology"
        aria-label="Health: doesn't fit the ontology"
      >
        {pages.slice(0, MAX_SHOWN).map(([page, found]) => {
          // A module file is not a page Read shows: its row opens the Ontology tab.
          const open = isModuleFile(page)
            ? onOntology && (() => onOntology())
            : onOpen &&
              (() => {
                trackBrain('open-page');
                onOpen(page);
              });
          return (
            <li key={page} className="list-row">
              <div className="grow">
                {open ? (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    aria-label={`Open ${page}`}
                    onClick={open}
                  >
                    {titleOf(page)}
                  </button>
                ) : (
                  <strong className="small">{titleOf(page)}</strong>
                )}
                {onOntology && !isModuleFile(page) && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    aria-label={`Open the kind of ${page}`}
                    onClick={() => onOntology(page)}
                  >
                    Open its kind
                  </button>
                )}
                <ul className="small">
                  {found.map((f, i) => (
                    <li key={i}>{f.detail}</li>
                  ))}
                </ul>
              </div>
            </li>
          );
        })}
      </ul>
      {pages.length > MAX_SHOWN && (
        <p className="muted small">{pages.length - MAX_SHOWN} more not shown</p>
      )}
    </>
  );
}

/**
 * What tagging the pages against the brain's own ontology left: the pages Shellie was unsure about, with why, each
 * opening its page; and Take back of the latest accept and its tags, asked once in place.
 */
function OntologyTagging({
  brainId,
  unsure,
  canTakeBack,
  onOpen,
  onChanged,
}: {
  brainId: string;
  unsure: { page: string; reason: string }[];
  canTakeBack: boolean;
  onOpen?: (path: string) => void;
  onChanged?: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // Where the focus goes once a step of Take back has rendered: the answer that takes it back, the button that asked,
  // or Health's heading once it is done (the line goes when the status is read again).
  const focusNext = useRef<'confirm' | 'ask' | 'heading' | null>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const askRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const to = focusNext.current;
    if (!to) return;
    focusNext.current = null;
    if (to === 'confirm') confirmRef.current?.focus();
    else if (to === 'ask') askRef.current?.focus();
    else document.getElementById('brain-health-h')?.focus();
  });
  const takeBack = async () => {
    setBusy(true);
    setProblem(null);
    try {
      await api().invoke('brain:ontology:takeBack', brainId);
      focusNext.current = 'heading';
      setAsking(false);
    } catch (e) {
      setProblem(errorMessage(e));
    } finally {
      setBusy(false);
      onChanged?.();
    }
  };
  return (
    <>
      {unsure.length > 0 && (
        <>
          <h3>Not tagged, Shellie was unsure · {unsure.length}</h3>
          <ul
            className="list brain-findings is-ontology"
            aria-label="Health: not tagged, Shellie was unsure"
          >
            {unsure.slice(0, MAX_SHOWN).map((u) => (
              <li key={u.page} className="list-row">
                <div className="grow">
                  {onOpen ? (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      aria-label={`Open ${u.page}`}
                      onClick={() => {
                        trackBrain('open-page');
                        onOpen(u.page);
                      }}
                    >
                      {pageName(u.page)}
                    </button>
                  ) : (
                    <strong className="small">{pageName(u.page)}</strong>
                  )}
                  <div className="small">{u.reason}</div>
                </div>
              </li>
            ))}
          </ul>
          {unsure.length > MAX_SHOWN && (
            <p className="muted small">
              {unsure.length - MAX_SHOWN} more not shown
            </p>
          )}
        </>
      )}
      {canTakeBack && (
        <div className="brain-tidy-line small">
          {asking ? (
            <>
              <span>Take back the ontology and the tags Shellie added?</span>
              <button
                ref={confirmRef}
                type="button"
                className="btn btn-sm"
                disabled={busy}
                onClick={() => void takeBack()}
              >
                Take back
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  focusNext.current = 'ask';
                  setAsking(false);
                  setProblem(null);
                }}
              >
                Keep
              </button>
            </>
          ) : (
            <>
              <span>This brain’s own ontology was accepted</span>
              <button
                ref={askRef}
                type="button"
                className="btn btn-ghost btn-sm"
                aria-label="Take back the ontology"
                onClick={() => {
                  focusNext.current = 'confirm';
                  setAsking(true);
                }}
              >
                Take back
              </button>
            </>
          )}
          {problem && (
            <span className="brain-error small" role="alert">
              {problem}
            </span>
          )}
        </div>
      )}
    </>
  );
}

/** A folded list of findings in plain words. */
function Sentences({
  label,
  findings,
}: {
  label: string;
  findings: BrainFinding[];
}) {
  return (
    <details className="brain-tidy-list">
      <summary className="small">{label}</summary>
      <ul className="small">
        {findings.slice(0, MAX_SHOWN).map((f, i) => (
          <li key={`${f.kind}:${f.page}:${i}`}>{findingSentence(f)}</li>
        ))}
        {findings.length > MAX_SHOWN && (
          <li className="muted">and {findings.length - MAX_SHOWN} more</li>
        )}
      </ul>
    </details>
  );
}

/**
 * What Shellie tidies by itself: the tidy that runs or waits, what waits for the next one (and who runs it), the
 * last one with What changed and Take back. One button at most for the person: Tidy now where nothing runs by
 * itself here, Update skills and tidy on skills from before `/tidy`.
 */
function Tidying({
  brain,
  tidy,
  onHistory,
}: {
  brain: BrainView;
  tidy: BrainTidy;
  onHistory?: () => void;
}) {
  const notify = useStore((s) => s.notify);
  const [busy, setBusy] = useState(false);
  const n = tidy.fixable.length;
  const job = tidyJob(brain);
  const newest = brain.jobs.find((j) => j.kind === 'tidy');
  const failed = newest?.status === 'failed' ? newest : null;
  const keeper = keeperElsewhere(brain);

  const act = async (
    action: 'tidy' | 'tidy-take-back',
    run: () => Promise<unknown>,
  ) => {
    trackBrain(action);
    setBusy(true);
    await tryInvoke(run, notify);
    setBusy(false);
  };
  const tidyNow = () => act('tidy', () => api().invoke('brain:tidy', brain.id));
  const button = (label: string, aria = label) => (
    <button
      type="button"
      className="btn btn-sm"
      aria-label={aria}
      disabled={busy}
      onClick={() => void tidyNow()}
    >
      {label}
    </button>
  );

  let line: React.ReactNode = null;
  if (job?.status === 'running')
    line = (
      <>
        <span>Shellie is fixing {tidyCount(n)}</span>
        <button
          type="button"
          className="btn btn-sm"
          aria-label="Stop the tidy"
          onClick={() => {
            trackBrain('stop-job');
            void tryInvoke(
              () => api().invoke('brain:stopJob', brain.id, job.id),
              notify,
            );
          }}
        >
          Stop
        </button>
      </>
    );
  else if (job)
    line = (
      <span>
        {tidyCount(n)} to tidy ·{' '}
        {job.status === 'paused'
          ? 'paused: daily token cap'
          : 'waiting its turn'}
      </span>
    );
  else if (n > 0 && !tidyReady(brain))
    line = brain.newerShellie ? (
      <span>
        {tidyCount(n)} Shellie can fix · Update Shellie to tidy this brain
      </span>
    ) : (
      <>
        <span>{tidyCount(n)} Shellie can fix</span>
        {button('Update skills and tidy')}
      </>
    );
  else if (n > 0 && failed)
    line = (
      <>
        <JobFailure
          job={failed}
          connectionId={brain.connectionId}
          lead="The last tidy did not finish."
        />
        {button('Try again', 'Try the tidy again')}
      </>
    );
  else if (n > 0 && keeper)
    line = (
      <>
        <span>
          {tidyCount(n)} to tidy · {keeper}&apos;s Shellie does this by itself
        </span>
        {button('Tidy now')}
      </>
    );
  else if (n > 0 && !brain.options.tidyByItself)
    line = (
      <>
        <span>{tidyCount(n)} to tidy</span>
        {button('Tidy now')}
      </>
    );
  else if (n > 0)
    line = (
      <span>
        {tidyCount(n)} to tidy · Shellie does this by itself, within a quarter
        of an hour
      </span>
    );

  return (
    <div className="brain-tidy">
      <h3>Tidying</h3>
      {line && <div className="brain-tidy-line small">{line}</div>}
      {/* Only where a tidy can be asked for here: before one starts, when the agent cannot run on this computer. */}
      {n > 0 && !job && !failed && (
        <AgentSetupLine agent={brain.options.agent} />
      )}
      {tidy.last && (
        <div className="brain-tidy-line small">
          <span>Tidied {when(tidy.last.at)}</span>
          {onHistory && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={onHistory}
            >
              What changed
            </button>
          )}
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            aria-label="Take the tidy back"
            disabled={busy}
            onClick={() => {
              const { commit } = tidy.last!;
              void act('tidy-take-back', () =>
                api().invoke('brain:tidyTakeBack', brain.id, commit),
              );
            }}
          >
            Take back
          </button>
        </div>
      )}
      {n > 0 && <Sentences label="Show them" findings={tidy.fixable} />}
    </div>
  );
}

/** What two tidies could not fix, or a person took back: nothing is asked of anyone; Try again hands it to the next tidy. */
function SetAside({
  brainId,
  findings,
}: {
  brainId: string;
  findings: BrainFinding[];
}) {
  const notify = useStore((s) => s.notify);
  const n = findings.length;
  return (
    <div className="brain-tidy">
      <div className="brain-tidy-line small">
        <span className="muted">
          Shellie left {n} {n === 1 ? 'thing as it is' : 'things as they are'}
        </span>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          aria-label="Try again on what was left"
          onClick={() => {
            trackBrain('tidy-retry');
            void tryInvoke(
              () => api().invoke('brain:tidyRetry', brainId),
              notify,
            );
          }}
        >
          Try again
        </button>
      </div>
      <Sentences label="Show them" findings={findings} />
    </div>
  );
}

/**
 * Redacts a value (a password, a token that slipped into a document) everywhere in the brain's text files. The
 * value goes to main and nowhere else; what comes back is a count.
 */
function ScrubForm({
  brainId,
  warning,
  ask = 0,
}: {
  brainId: string;
  /** The brain is shared: what a scrub cannot undo. */
  warning: string | null;
  /** Asked for from elsewhere: opens it and puts the cursor in it, again with each number. */
  ask?: number;
}) {
  const notify = useStore((s) => s.notify);
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  /** What the scrub could not undo: it stays until the person closes it. */
  const [note, setNote] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const [asked, setAsked] = useState(0);
  if (ask !== asked) {
    setAsked(ask);
    setOpen(true);
  }
  useEffect(() => {
    if (ask) field.current?.focus();
  }, [ask]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!value.trim() || busy) return;
    setBusy(true);
    try {
      const r = await api().invoke('brain:scrub', brainId, value);
      trackBrain('scrub');
      notify(
        'info',
        (r.released && r.skipped === 0
          ? 'Done. Nothing that waits holds it any more.'
          : r.files === 0
            ? 'No file held that value'
            : `Redacted in ${plural(r.files, 'file')}; git history still holds the old text`) +
          (r.skipped > 0
            ? ` (${plural(r.skipped, 'file')} over 20 MB not scanned)`
            : ''),
      );
      setNote(r.note ?? null);
      setValue('');
      setOpen(false);
    } catch (err) {
      notify('error', errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="brain-scrub">
      <button
        ref={toggle}
        type="button"
        className="btn btn-ghost btn-sm"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        Scrub a value…
      </button>
      {note && (
        <div className="brain-scrub-note small">
          <span role="status">{note}</span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            aria-label="Close note"
            onClick={() => {
              setNote(null);
              toggle.current?.focus();
            }}
          >
            Close
          </button>
        </div>
      )}
      {open && warning && <p className="small muted">{warning}</p>}
      {open && (
        <form className="brain-ask" onSubmit={(e) => void submit(e)}>
          <input
            ref={field}
            className="field"
            type="password"
            aria-label="Value to redact"
            placeholder="A password or token to replace with [REDACTED] everywhere"
            autoComplete="off"
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
          <button
            type="submit"
            className="btn btn-sm"
            disabled={busy || value.trim().length < 6}
          >
            Redact everywhere
          </button>
        </form>
      )}
    </div>
  );
}
