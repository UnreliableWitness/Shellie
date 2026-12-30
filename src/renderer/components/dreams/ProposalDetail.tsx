import {
  memo,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type {
  DreamDiffLine,
  DreamEvidence,
  DreamFileDiff,
  DreamFileTexts,
  DreamProposal,
  DreamResult,
} from '../../../shared/dreams';
import { errorMessage } from '../../../shared/errors';
import { api } from '../../api';
import { useStore } from '../../store';
import { DiffView } from '../review/DiffView';
import { DreamAsk, type AskDraft } from './DreamAsk';
import { DreamConflictClaims } from './DreamConflictClaims';
import { shortDate } from '../../../shared/time';
import { KIND_LABEL } from './dreamWords';
import type { DiffState } from './useProposalDiff';

const MINUS = String.fromCharCode(0x2212);

/** A quote's caption, by who Shellie found said it in the task's turns; a quote found nowhere says only where from. */
const WHO_CAPTION: Record<DreamEvidence['who'], string> = {
  you: 'You, in',
  agent: 'The agent, in',
  unknown: 'From',
  commit: 'Merged, in',
};

/**
 * One proposal of a dream: what it is, where it comes from, what it changes, and the box to ask for a change. `actions`
 * stands beside its title: what a person can say to it, which differs between a dream's page and the brain's Dreams tab.
 */
export function ProposalDetail({
  result,
  proposal: p,
  diff,
  done,
  actions,
  draft,
  onDraft,
  shownAsk,
  onShowAsk,
}: {
  result: DreamResult;
  proposal: DreamProposal;
  /** The ask whose own change `diff` is; null when it is the whole proposal's. */
  shownAsk: string | null;
  onShowAsk: (at: string | null) => void;
  diff: DiffState | null;
  /** Sent with its side, or added to the brain: it can no longer be dropped or changed. */
  done: boolean;
  actions: ReactNode;
  draft: AskDraft;
  onDraft: (update: (d: AskDraft) => AskDraft) => void;
}) {
  const tasks = useStore((s) => s.tasks);
  const openTask = useStore((s) => s.openTask);
  const id = useId();
  const pane = useRef<HTMLElement>(null);
  return (
    <section
      ref={pane}
      aria-labelledby={`${id}-title`}
      className="dream-detail"
    >
      <div className="dream-detail-head">
        <div className="dream-detail-claim">
          <span className="muted small">{KIND_LABEL[p.kind]}</span>
          <h2 id={`${id}-title`}>{p.title}</h2>
          <p className="dream-detail-why">{p.why}</p>
          {p.skipped && !done && (
            <p className="text-warn small">
              The page changed since; ask for a change or drop it
            </p>
          )}
        </div>
        {actions}
      </div>
      {p.way && (
        <section aria-labelledby={`${id}-way`} className="dream-detail-part">
          <h3 id={`${id}-way`}>The way of working it is made from</h3>
          <p>{p.way.title}</p>
          <p className="muted small mono">{p.way.page}</p>
        </section>
      )}
      {p.evidence.length > 0 && (
        <section aria-labelledby={`${id}-ev`} className="dream-detail-part">
          <h3 id={`${id}-ev`}>Where it comes from</h3>
          <div className="dream-quotes">
            {[
              ...p.evidence.filter((e) => e.who !== 'unknown'),
              ...p.evidence.filter((e) => e.who === 'unknown'),
            ].map((e, i) => (
              <figure key={i} className="dream-quote">
                {e.who !== 'commit' && (
                  <blockquote>{`“${e.quote}”`}</blockquote>
                )}
                {e.commit && (
                  <p className="dream-commit">{`Commit ${e.commit.sha.slice(0, 7)} · ${e.commit.subject}`}</p>
                )}
                <figcaption className="muted small">
                  <span>{WHO_CAPTION[e.who]}</span>
                  {tasks.some((t) => t.id === e.taskId) ? (
                    <button
                      type="button"
                      className="link"
                      onClick={() => openTask(e.taskId)}
                    >
                      {e.label}
                    </button>
                  ) : (
                    <span>{e.label}</span>
                  )}
                  <span>{shortDate(e.date)}</span>
                </figcaption>
              </figure>
            ))}
          </div>
        </section>
      )}
      {p.conflict ? (
        <DreamConflictClaims conflict={p.conflict} />
      ) : (
        <section aria-labelledby={`${id}-ch`} className="dream-detail-part">
          <div className="dream-detail-part-head">
            <h3 id={`${id}-ch`}>
              {shownAsk ? 'What this ask changed' : 'What it changes'}
            </h3>
            {shownAsk && (
              <div role="group" aria-label="Showing" className="dream-showing">
                <span className="muted small">Showing</span>
                <button
                  type="button"
                  className="btn btn-sm"
                  aria-pressed={false}
                  onClick={() => onShowAsk(null)}
                >
                  The whole proposal
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  aria-pressed={true}
                >
                  This ask
                </button>
              </div>
            )}
          </div>
          <Changes
            repoId={result.repoId}
            dreamId={result.id}
            proposalId={p.id}
            commit={p.commit}
            diff={diff}
            whole={shownAsk === null}
          />
        </section>
      )}
      {/* A conflict has no page to change (main refuses an ask about it), and one that is done cannot change. */}
      {!done && p.kind !== 'conflict' && (
        <DreamAsk
          result={result}
          proposal={p}
          draft={draft}
          onDraft={onDraft}
          scope={pane}
          shownAsk={shownAsk}
          onShowAsk={onShowAsk}
        />
      )}
    </section>
  );
}

/** A proposal's files as git gave them; memoised, so a re-render of the screen leaves the lines alone. */
const Changes = memo(function Changes({
  repoId,
  dreamId,
  proposalId,
  commit,
  diff,
  whole,
}: {
  repoId: string;
  dreamId: string;
  proposalId: string;
  /** The files are the whole proposal's (the full diff reads those), not one ask's own change. */
  whole: boolean;
  /** The proposal's commit: a file open in the full diff is read again when an ask changed it. */
  commit: string;
  diff: DiffState | null;
}) {
  const [full, setFull] = useState<{
    path: string;
    texts: DreamFileTexts | null;
    error: string | null;
  } | null>(null);
  const back = useRef<HTMLButtonElement>(null);
  const fullPath = full?.path ?? null;
  useEffect(() => {
    if (fullPath === null) return;
    back.current?.focus();
    let live = true;
    api()
      .invoke('dream:file', repoId, proposalId, fullPath)
      .then(
        (texts) => live && setFull({ path: fullPath, texts, error: null }),
        (e: unknown) =>
          live &&
          setFull({ path: fullPath, texts: null, error: errorMessage(e) }),
      );
    return () => {
      live = false;
    };
  }, [fullPath, repoId, proposalId, commit]);
  const open = useCallback(
    (path: string) => setFull({ path, texts: null, error: null }),
    [],
  );

  if (!diff) return <p className="muted">Loading the changes&hellip;</p>;
  if ('error' in diff)
    return (
      <p role="alert" className="text-red">
        {diff.error}
      </p>
    );
  if (diff.files.length === 0)
    return <p className="muted">No files changed.</p>;
  if (full) {
    const t = full.texts;
    return (
      <div className="dream-file">
        <div className="dream-file-head">
          <span className="mono small dream-file-path">{full.path}</span>
          <button
            ref={back}
            type="button"
            className="btn btn-sm"
            onClick={() => setFull(null)}
          >
            Back to the changes
          </button>
        </div>
        {full.error ? (
          <p role="alert" className="text-red dream-file-note">
            {full.error}
          </p>
        ) : !t ? (
          <p className="muted small dream-file-note">Loading&hellip;</p>
        ) : 'binary' in t ? (
          <p className="muted small dream-file-note">
            Binary file: no lines to show.
          </p>
        ) : 'tooLarge' in t ? (
          <p className="muted small dream-file-note">Too large to show here.</p>
        ) : (
          <div className="dream-fulldiff">
            <DiffView
              uriKey={`dream/${repoId}/${dreamId}/${proposalId}/${commit}/${full.path}`}
              before={t.before}
              after={t.after}
              // A new file has nothing on the left: inline shows it over the full width.
              sideBySide={t.before !== ''}
              ignoreWhitespace={false}
              hideUnchanged={false}
            />
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="dream-files">
      {diff.files.map((f) => (
        <FileChange key={f.path} file={f} onOpen={whole ? open : undefined} />
      ))}
    </div>
  );
});

const SIGN: Record<DreamDiffLine['kind'], string> = {
  context: ' ',
  add: '+',
  del: '-',
  note: '',
};

/** One file: its path, git's counts and git's lines, as main sent them. */
const FileChange = memo(function FileChange({
  file: f,
  onOpen,
}: {
  file: DreamFileDiff;
  /** Opens the file in the full diff; absent where there is none to open (one ask's own change). */
  onOpen?: (path: string) => void;
}) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="dream-file">
      <div className="dream-file-head">
        <span id={id} className="mono small dream-file-path">
          {f.path}
        </span>
        <span className="mono small text-green">{`+${f.added}`}</span>
        <span className="mono small text-red">{`${MINUS}${f.removed}`}</span>
        {!f.binary && onOpen && (
          <button
            type="button"
            className="btn btn-sm"
            aria-describedby={id}
            onClick={() => onOpen(f.path)}
          >
            Open in full diff
          </button>
        )}
      </div>
      {f.binary ? (
        <p className="muted small dream-file-note">
          Binary file: no lines to show.
        </p>
      ) : f.tooLarge ? (
        <p className="muted small dream-file-note">Too large to show here.</p>
      ) : (
        <div className="dream-diff">
          {f.hunks.map((h, k) => (
            <div key={k} className="dream-hunk">
              <div className="dream-line is-head">{h.header}</div>
              {h.lines.map((l, n) => (
                <div key={n} className={`dream-line is-${l.kind}`}>
                  <span className="dream-line-no">
                    {l.newNo ?? l.oldNo ?? ''}
                  </span>
                  <span className="dream-line-sign">{SIGN[l.kind]}</span>
                  <span className="dream-line-text">{l.text}</span>
                </div>
              ))}
            </div>
          ))}
          {f.truncated && (
            <p className="muted small dream-file-note">
              Showing the first 400 lines of this change. Open in full diff for
              the rest.
            </p>
          )}
        </div>
      )}
    </div>
  );
});
