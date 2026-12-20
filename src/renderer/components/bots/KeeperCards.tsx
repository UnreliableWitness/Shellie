import { useMemo, useState } from 'react';
import type {
  BotsView,
  KeeperProposalView,
  KeeperQuestionView,
  KeeperResult,
} from '../../../shared/botView';
import type { KeeperEvidence } from '../../../shared/botKeeper';
import { api } from '../../api';
import { shortDate } from '../../format';
import { BotAvatar } from './BotAvatar';
import { ItemId } from './BotBits';
import { botError } from './useBotActions';
import { useTrackerWords } from './useBots';
import { wordDiff } from './wordDiff';

/** What a Brain keeper's run came to, for a row. */
export const KEEPER_SAID: Record<KeeperResult, string> = {
  proposal: 'Proposed a change to the brain',
  question: 'Asked a question',
  nothing: 'The brain already has it',
  skipped: 'Nothing left to read',
  duplicate: 'Already proposed',
};

export const pageName = (page: string) => page.replace(/^wiki\//, '');

function Evidence({ e }: { e: KeeperEvidence }) {
  const { item } = useTrackerWords();
  if (e.kind === 'pr') return <li>Pull request {e.id}</li>;
  if (e.kind === 'file')
    return (
      <li>
        <span className="mono">
          {e.repo}/{e.file}
        </span>
        {e.lines && (
          <span className="muted">
            {' '}
            lines {e.lines[0]}–{e.lines[1]}
          </span>
        )}
      </li>
    );
  return (
    <li>
      <span className="keeper-quote">“{e.quote}”</span>
      <span className="muted">
        {' '}
        {e.by ? `${e.by}, on the ${item}` : `the ${item}`}
      </span>
    </li>
  );
}

type Mode = 'read' | 'edit' | 'decline';

/** One proposal: what would change in which page, why, what it rests on, and the three answers. */
export function ProposalCard({
  project,
  p,
  inRow = false,
}: {
  project: string;
  p: KeeperProposalView;
  /** Opened from its row on the Bots page, which already shows the keeper and the page. */
  inRow?: boolean;
}) {
  const [mode, setMode] = useState<Mode>('read');
  const [after, setAfter] = useState(p.after);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  // An answer that came back "the page changed": from then on it can only be declined.
  const [stale, setStale] = useState(false);
  const fits = p.fits && !stale;
  const parts = useMemo(() => wordDiff(p.before, p.after), [p.before, p.after]);
  const isNew = p.before === '';
  const answer = async (a: Parameters<typeof send>[0]) => {
    if (busy) return;
    setBusy(true);
    setSaid(null);
    try {
      const r = await send(a);
      if (r === 'stale') {
        setStale(true);
        setMode('read');
      } else if (r === 'answered') setSaid('A colleague answered it first.');
    } catch (e) {
      setSaid(botError(e));
    } finally {
      setBusy(false);
    }
  };
  const send = (
    a: { accept: true; after?: string } | { accept: false; reason?: string },
  ) => api().invoke('bot:proposal', project, p.id, a);
  return (
    <article
      className={inRow ? 'keeper-card is-in-row' : 'card keeper-card'}
      aria-label={`Proposal for ${p.page}`}
    >
      <header className="keeper-head">
        {!inRow && <BotAvatar creature="snail" size={32} />}
        <div className="keeper-head-words">
          {!inRow && (
            <strong>
              {isNew ? 'A new page' : 'A change to'}{' '}
              <span className="keeper-page">
                {p.pageTitle ?? pageName(p.page)}
              </span>
              {p.section && p.section !== p.pageTitle && (
                <span className="muted"> › {p.section}</span>
              )}
            </strong>
          )}
          <span className="muted small">
            <span className="mono">{p.page}</span>
            {' · from '}
            {p.itemUrl ? (
              <a href={p.itemUrl} target="_blank" rel="noreferrer">
                <ItemId id={p.itemId} /> {p.itemTitle}
              </a>
            ) : (
              <>
                <ItemId id={p.itemId} /> {p.itemTitle}
              </>
            )}
            {' · '}
            {p.by.split(' ')[0]}&rsquo;s computer, {shortDate(p.at)}
          </span>
        </div>
      </header>
      <p className="keeper-why">{p.why}</p>
      {mode === 'edit' ? (
        <>
          <label htmlFor={`keeper-after-${p.id}`} className="muted small">
            The passage as it will be in the page. The rest of the page stays.
          </label>
          <textarea
            id={`keeper-after-${p.id}`}
            className="field keeper-edit"
            rows={Math.min(14, Math.max(4, after.split('\n').length + 2))}
            value={after}
            onChange={(e) => setAfter(e.target.value)}
          />
        </>
      ) : (
        <div className="keeper-diff" aria-label="What would change">
          {parts.map((part, i) =>
            part.kind === 'same' ? (
              <span key={i}>{part.text}</span>
            ) : part.kind === 'gone' ? (
              <del key={i}>{part.text}</del>
            ) : (
              <ins key={i}>{part.text}</ins>
            ),
          )}
        </div>
      )}
      <ul className="keeper-evidence small" aria-label="What it rests on">
        {p.evidence.map((e, i) => (
          <Evidence key={i} e={e} />
        ))}
      </ul>
      {!fits && (
        <p className="text-warn small" role="status">
          The page changed since this was proposed, so it no longer fits.
          Decline it; the keeper does not look at this item again.
        </p>
      )}
      {said && (
        <p className="text-warn small" role="alert">
          {said}
        </p>
      )}
      {mode === 'decline' && (
        <>
          <label htmlFor={`keeper-reason-${p.id}`} className="muted small">
            Why not? Optional; your colleagues see it.
          </label>
          <input
            id={`keeper-reason-${p.id}`}
            className="field"
            maxLength={300}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </>
      )}
      <div className="actions">
        {mode === 'read' && (
          <>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || !fits}
              onClick={() => void answer({ accept: true })}
            >
              Accept
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy || !fits}
              onClick={() => setMode('edit')}
            >
              Edit first
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => setMode('decline')}
            >
              Decline
            </button>
            <span className="muted small keeper-note">
              Accepting changes the page in the brain, for everyone.
            </span>
          </>
        )}
        {mode === 'edit' && (
          <>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || after.trim() === '' || after === p.before}
              onClick={() => void answer({ accept: true, after })}
            >
              Accept as edited
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => {
                setAfter(p.after);
                setMode('read');
              }}
            >
              Cancel
            </button>
          </>
        )}
        {mode === 'decline' && (
          <>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => void answer({ accept: false, reason })}
            >
              Decline it
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => setMode('read')}
            >
              Cancel
            </button>
          </>
        )}
      </div>
    </article>
  );
}

/** One question the keeper could not answer from anything it read. */
export function QuestionCard({
  project,
  q,
  inRow = false,
}: {
  project: string;
  q: KeeperQuestionView;
  /** Opened from its row on the Bots page, which already shows the keeper. */
  inRow?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const send = async (a: { answer: string } | { dismiss: true }) => {
    if (busy) return;
    setBusy(true);
    setSaid(null);
    try {
      const r = await api().invoke('bot:question', project, q.id, a);
      if (r === 'answered') setSaid('A colleague answered it first.');
    } catch (e) {
      setSaid(botError(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <article
      className={inRow ? 'keeper-card is-in-row' : 'card keeper-card'}
      aria-label="A question"
    >
      <header className="keeper-head">
        {!inRow && <BotAvatar creature="snail" size={32} />}
        <div className="keeper-head-words">
          <strong>{q.question}</strong>
          <span className="muted small">
            {'A question from '}
            {q.itemUrl ? (
              <a href={q.itemUrl} target="_blank" rel="noreferrer">
                <ItemId id={q.itemId} /> {q.itemTitle}
              </a>
            ) : (
              <>
                <ItemId id={q.itemId} /> {q.itemTitle}
              </>
            )}
            {' · '}
            {q.by.split(' ')[0]}&rsquo;s computer, {shortDate(q.at)}
          </span>
        </div>
      </header>
      {open && (
        <>
          <label htmlFor={`keeper-answer-${q.id}`} className="muted small">
            Your answer is kept with the question in the brain. It does not
            change a page by itself.
          </label>
          <textarea
            id={`keeper-answer-${q.id}`}
            className="field keeper-edit"
            rows={3}
            maxLength={2000}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </>
      )}
      {said && (
        <p className="text-warn small" role="alert">
          {said}
        </p>
      )}
      <div className="actions">
        {open ? (
          <>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || text.trim() === ''}
              onClick={() => void send({ answer: text })}
            >
              Save the answer
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => setOpen(false)}
            >
              Cancel
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => setOpen(true)}
            >
              Answer
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => void send({ dismiss: true })}
            >
              Not a question for us
            </button>
          </>
        )}
      </div>
    </article>
  );
}

/** Everything the keeper waits for a person with: the proposals, then the questions. Nothing when there is none. */
export function KeeperWaiting({
  project,
  view,
}: {
  project: string;
  view: BotsView;
}) {
  if (
    view.proposals.length === 0 &&
    view.questions.length === 0 &&
    !view.keeperUnreadable
  )
    return null;
  return (
    <div className="keeper-waiting">
      {view.keeperUnreadable && (
        <p className="muted small" role="status">
          The Brain keeper&rsquo;s proposals were written by a newer Shellie.
          Update Shellie to see and answer them.
        </p>
      )}
      {view.proposals.map((p) => (
        <ProposalCard key={p.id} project={project} p={p} />
      ))}
      {view.questions.map((q) => (
        <QuestionCard key={q.id} project={project} q={q} />
      ))}
    </div>
  );
}
