import { useEffect, useRef, useState } from 'react';
import { blocksOf } from '../../../../shared/bots';
import { BOT_REFUSALS } from '../../../../shared/botView';
import type { BotCard, BotsView } from '../../../../shared/botView';
import { api } from '../../../api';
import { shortDate } from '../../../format';
import { useStore } from '../../../store';
import { Refused } from '../BotBits';
import { BotAsk, draftIsStale, JobDiff } from '../BotAsk';
import { useBotActions } from '../useBotActions';

/** A job being edited by hand: the text, and the job it began from, so a newer one is not written over unread. */
export type JobEdit = { text: string; from: string };

/**
 * The job as the team wrote it: read, changed by hand or by asking. What an ask changes is a draft on this computer,
 * shown over the job until it is saved for the team or discarded.
 */
export function JobTab({
  project,
  view,
  card,
  typed,
  onType,
  held = false,
}: {
  project: string;
  view: BotsView;
  card: BotCard;
  /** The job as it is being edited by hand, kept by the page so that another tab does not lose it; null when it is not. */
  typed: JobEdit | null;
  onType: (edit: JobEdit | null) => void;
  /** Something else was asked for while this edit is open: it says to finish the edit first. */
  held?: boolean;
}) {
  const go = useStore((s) => s.go);
  const { run, busy, error, setError } = useBotActions(project);
  const field = useRef<HTMLTextAreaElement>(null);
  const jobText = useRef<HTMLDivElement>(null);
  const [starting, setStarting] = useState(false);
  useEffect(() => {
    if (!starting) return;
    field.current?.focus();
    setStarting(false);
  }, [starting]);
  const b = card.bot;
  // What the asks on this computer made of the bot, not saved for the team yet.
  const drafted = card.draft?.text ?? null;
  const asking = view.asking?.botId === b.id;
  const page = {
    name: b.name,
    job: b.job,
    ...(b.kind === 'custom' ? { blocks: blocksOf(b) } : {}),
  };
  const save = async () => {
    if (typed === null) return;
    if (typed.text.trim() === '') return setError(BOT_REFUSALS.emptyJob);
    const { text, from } = typed;
    if (await run(() => api().invoke('bot:saveJob', project, b.id, text, from)))
      onType(null);
  };
  const editing = drafted === null && typed !== null;
  // The team has another job than the one this edit began from.
  const newer =
    editing &&
    typed.from.trim() !== b.job.trim() &&
    typed.text.trim() !== b.job.trim();
  return (
    <div className={`bot-job-cols${editing && !newer ? ' is-editing' : ''}`}>
      <article className="card bot-job-card" aria-label="The job">
        <div className="bot-job-head">
          <h2 className="home-band-title">
            {drafted ? 'Your draft of the job' : 'The job, in plain words'}
          </h2>
          {/* One way at a time: a draft is changed by asking, saved or discarded. */}
          {!drafted && !editing && !asking && (
            <button
              type="button"
              className="btn"
              onClick={() => {
                onType({ text: b.job, from: b.job });
                setStarting(true);
              }}
            >
              Edit the job
            </button>
          )}
        </div>
        <p className="muted small">
          This is what the agent is told to do, the same for the whole team. It
          is kept as <span className="mono">bots/{b.id}.md</span> in the{' '}
          {view.brain?.name ?? 'project’s'} brain
          {card.changed &&
            `, last changed by ${card.changed.by.split(' ')[0]}, ${shortDate(card.changed.at)}`}
          .
        </p>
        {drafted ? (
          <>
            <div ref={jobText}>
              <JobDiff
                page={page}
                draft={drafted}
                base={card.draft?.base ?? null}
              />
            </div>
            <div className="bot-draft-bar" aria-label="Your draft">
              <span>
                Only you see this draft. The team&rsquo;s bot stays as it was
                until you save.
                {draftIsStale(card.draft, page) && (
                  <span className="text-warn">
                    {' '}
                    The team changed this bot since you started: the marks show
                    what saving would change now.
                  </span>
                )}
              </span>
              <div className="actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy || asking}
                  onClick={() =>
                    void run(() => api().invoke('bot:draftSave', project, b.id))
                  }
                >
                  Save for the team
                </button>
                {b.kind !== 'keeper' && b.kind !== 'auditor' && (
                  <button
                    type="button"
                    className="btn"
                    disabled={asking}
                    onClick={() =>
                      go({ kind: 'bot-try', botId: b.id, draft: true })
                    }
                  >
                    Try it first
                  </button>
                )}
                <button
                  type="button"
                  className="btn"
                  disabled={busy || asking}
                  onClick={() =>
                    void run(() => api().invoke('bot:draftDrop', project, b.id))
                  }
                >
                  Discard draft
                </button>
              </div>
            </div>
          </>
        ) : editing ? (
          <>
            {held && (
              <p role="status" className="text-warn small">
                Save or cancel your edit of the job first.
              </p>
            )}
            <label htmlFor="bot-job" className="muted small">
              Your colleagues&rsquo; computers follow it as soon as their brain
              has it. Nobody has to allow the bot again.
            </label>
            <textarea
              id="bot-job"
              ref={field}
              className="field bot-job-field"
              rows={16}
              value={typed.text}
              onChange={(e) => onType({ ...typed, text: e.target.value })}
            />
            <div className="actions">
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || newer || typed.text.trim() === b.job.trim()}
                onClick={() => void save()}
              >
                Save for the team
              </button>
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => {
                  onType(null);
                  setError(null);
                }}
              >
                Cancel
              </button>
            </div>
          </>
        ) : (
          // As it is written, blank lines and all: a draft shows over the very same lines.
          <div className="bot-job-text" ref={jobText}>
            {b.job}
          </div>
        )}
        <Refused why={error} />
      </article>
      {newer && (
        <section className="card bot-job-card" aria-labelledby="bot-newer-job">
          <h2 id="bot-newer-job" className="home-band-title">
            The newer job
          </h2>
          <p className="text-warn">
            The job changed since you began to edit it. Take over in your text
            what you need: saving puts yours in the place of this one.
          </p>
          <div className="bot-job-text">{b.job}</div>
          <div className="actions">
            <button
              type="button"
              className="btn"
              onClick={() => {
                onType({ ...typed, from: b.job });
                setError(null);
              }}
            >
              I have read it, keep mine
            </button>
          </div>
        </section>
      )}
      {!editing && (
        <div className="card bot-job-card">
          <BotAsk project={project} view={view} card={card} scope={jobText} />
        </div>
      )}
    </div>
  );
}
