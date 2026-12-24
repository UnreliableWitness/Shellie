import { useEffect, useId, useRef, useState } from 'react';
import type { BrainAgent } from '../../../../shared/brain';
import { reasonSentence } from '../../../../shared/brainJobReason';
import { plural } from '../../../../shared/text';
import type { TrainingSurvey, WaysView } from '../../../../shared/ways';
import { api } from '../../../api';
import { NO_SUBSCRIBE, useLiveQuery } from '../../../hooks/useLiveQuery';
import { HelpTip } from '../../ui/HelpTip';
import { JobFixButton } from '../JobFailure';
import { Failed, Loading } from '../../ui/LoadState';
import { reviewRows, type ReviewRow } from './reviewRows';
import { useWaysAct } from './useWays';
import { whenLine } from './WayCard';

type Act = ReturnType<typeof useWaysAct>;

/** Why a training paused, in plain words. */
const pausedWords = (
  reason: NonNullable<WaysView['training']['reason']>,
  agent: BrainAgent,
): string =>
  reason === 'sign-in'
    ? reasonSentence('not-signed-in', agent)
    : reason === 'usage'
      ? reasonSentence('out-of-usage', agent)
      : 'The last task could not be read. The details are in Activity.';

/**
 * The initial training on the sessions of this computer: what it would read, how far it is, and what it found, for a
 * person to look at before it goes into the brain.
 */
export function Training({
  brainId,
  view,
  agent,
  shown,
  reread,
}: {
  brainId: string;
  view: WaysView;
  /** The brain's agent, which reads the sessions. */
  agent: BrainAgent;
  shown: boolean;
  reread: () => Promise<void>;
}) {
  const { state, done, of, reason } = view.training;
  const looks = view.staged.length > 0;
  const at = Math.min(done + 1, of);
  const act = useWaysAct(reread);
  const title = useRef<HTMLHeadingElement>(null);
  const id = useId();
  // The button that was pressed goes away with the state it was in: the keyboard goes to the card's heading, unless
  // it is somewhere else by then. Once the training was read again in the same state, no later change is its doing.
  const shows = `${state}${looks ? ' look' : ''}`;
  const pressed = useRef<string | null>(null);
  const { busy, clear } = act;
  useEffect(() => {
    if (pressed.current === null) return;
    if (pressed.current !== shows) {
      if (document.activeElement === document.body) title.current?.focus();
      pressed.current = null;
    } else if (!busy) pressed.current = null;
  }, [shows, busy]);
  useEffect(() => clear(), [state, clear]);
  const press: Act['run'] = async (action, call) => {
    if (busy) return false;
    pressed.current = shows;
    return act.run(action, call);
  };
  const readTip = (
    <HelpTip label={`Reading task ${at} of ${of}`}>
      <p>
        How many of this training&apos;s tasks have been read. A task is the
        sessions of one work item or branch.
      </p>
    </HelpTip>
  );
  const stop = (
    <button
      type="button"
      className="btn btn-sm"
      aria-disabled={act.busy !== null || undefined}
      onClick={() =>
        void press('ways-stop', () => api().invoke('brain:ways:stop', brainId))
      }
    >
      Stop
    </button>
  );

  return (
    <section className="brain-card" aria-labelledby={id}>
      <h2 id={id} ref={title} tabIndex={-1}>
        Train on the sessions on this computer
      </h2>
      {state === 'idle' && (
        <Idle
          brainId={brainId}
          shown={shown}
          act={act}
          press={press}
          reread={reread}
        />
      )}
      {state === 'running' && (
        <div className="brain-ways-line">
          <span>
            <span role="status">{`Reading task ${at} of ${of}`}</span>
            {readTip}
          </span>
          {stop}
        </div>
      )}
      {state === 'paused' && (
        <>
          <p role="status">
            {`Paused at task ${at} of ${of}.`}
            {reason && ` ${pausedWords(reason, agent)}`}
            {reason === 'sign-in' && (
              <>
                {' '}
                <JobFixButton fix="sign-in" />
              </>
            )}
          </p>
          <div className="brain-ways-line">
            <button
              type="button"
              className="btn btn-sm btn-primary"
              aria-disabled={act.busy !== null || undefined}
              onClick={() =>
                void press('ways-train', () =>
                  api().invoke('brain:ways:train', brainId),
                )
              }
            >
              Go on
            </button>
            {stop}
          </div>
        </>
      )}
      {looks && (
        <Review
          {...reviewRows(view.staged, view.ways)}
          busy={act.busy !== null}
          onAccept={(keep, drop) =>
            void press('ways-accept', () =>
              api().invoke('brain:ways:accept', brainId, keep, drop),
            )
          }
        />
      )}
      {act.error && (
        <p className="brain-error small" role="alert">
          {act.error}
        </p>
      )}
    </section>
  );
}

/** "24 November", with the year when it is not this one. */
const dayMonth = (day: string): string => {
  const d = new Date(`${day}T00:00:00`);
  return d.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
  });
};

const surveyWords = (s: TrainingSurvey): string => {
  const keeps = `Claude Code keeps sessions for ${
    s.claudeKeepsDays === null
      ? 'about 30 days'
      : plural(s.claudeKeepsDays, 'day')
  }.`;
  if (s.work > 0) {
    const sessions = plural(s.sessions.claude + s.sessions.opencode, 'session');
    const from = s.from ? `, back to ${dayMonth(s.from)}` : '';
    return `${plural(s.work, 'task')} in ${sessions}${from}. ${keeps}`;
  }
  return s.alreadyRead > 0
    ? `Nothing new to read: ${plural(s.alreadyRead, 'task was', 'tasks were')} read before. ${keeps}`
    : `No sessions of this project were found. ${keeps}`;
};

/** Before the training: what it would read, the folders nobody placed, and Start. */
function Idle({
  brainId,
  shown,
  act,
  press,
  reread,
}: {
  brainId: string;
  shown: boolean;
  act: Act;
  press: Act['run'];
  reread: () => Promise<void>;
}) {
  // It lists every session on the computer: asked when the tab shows, not on every change of the brain.
  const survey = useLiveQuery<TrainingSurvey>(
    shown ? () => api().invoke('brain:ways:survey', brainId) : null,
    NO_SUBSCRIBE,
    [brainId, shown],
  );
  // Back on the tab it asks again: what it said before stays until then.
  const last = useRef<TrainingSurvey | null>(null);
  if (survey.value) last.current = survey.value;
  const s = survey.value ?? last.current;
  const placing = useWaysAct(reread);
  /** The folder last said to be this project's or not: why it could not be shows beside it. */
  const [placed, setPlaced] = useState<string | null>(null);
  const busy = act.busy !== null || placing.busy !== null;
  const start = () =>
    !busy &&
    void press('ways-train', async () => {
      const { work } = await api().invoke('brain:ways:train', brainId);
      // Nothing was left to read after all: what is said here is old.
      if (work === 0) await survey.reread();
    });
  const place = (folder: string, mine: boolean) => {
    if (busy) return;
    setPlaced(folder);
    void placing.run('ways-place', async () => {
      await api().invoke('brain:ways:place', brainId, folder, mine);
      await survey.reread();
    });
  };
  return (
    <>
      <p className="muted">
        Shellie reads what was asked of agents in this project&apos;s past
        sessions and looks for ways of working. You look at what it found before
        it goes into the brain.
      </p>
      {s ? (
        <>
          <p>
            {surveyWords(s)}
            <HelpTip label="What is counted">
              <p>
                Tasks are the work items and branches of this project. Sessions
                are those of Claude Code and OpenCode in its folders on this
                computer, with three messages of a person or more, that were not
                read before. Sessions of bots and of Shellie itself are not
                counted.
              </p>
            </HelpTip>
          </p>
          <Folders
            survey={s}
            busy={busy}
            failed={
              placed && placing.error
                ? { folder: placed, why: placing.error }
                : null
            }
            onPlace={place}
          />
          {s.work > 0 && (
            <div className="brain-ways-line">
              <button
                type="button"
                className="btn btn-primary"
                aria-disabled={busy || undefined}
                onClick={start}
              >
                {act.busy === 'ways-train' ? 'Starting…' : 'Start'}
              </button>
            </div>
          )}
        </>
      ) : (
        !survey.error && (
          <Loading
            text="Looking at the sessions on this computer…"
            delayMs={0}
          />
        )
      )}
      {survey.error && (
        <Failed
          what="The sessions on this computer could not be read."
          onRetry={survey.reload}
        />
      )}
    </>
  );
}

/** The folders Shellie could not place, and those a person placed here, in one order: a row stays where it is. */
function Folders({
  survey,
  busy,
  failed,
  onPlace,
}: {
  survey: TrainingSurvey;
  busy: boolean;
  failed: { folder: string; why: string } | null;
  onPlace: (folder: string, mine: boolean) => void;
}) {
  const id = useId();
  const rows = [
    ...survey.notPlaced.map((f) => ({
      folder: f.folder,
      note: f.assignable
        ? plural(f.sessions, 'session')
        : `${plural(f.sessions, 'session')}. Git did not say which repository it is.`,
      mine: false,
      choice: f.assignable,
    })),
    ...survey.byHand.map((folder) => ({
      folder,
      note: "You said it is this project's",
      mine: true,
      choice: true,
    })),
  ].sort((a, b) => (a.folder < b.folder ? -1 : 1));
  if (rows.length === 0) return null;
  return (
    <div className="brain-ways-folders">
      <p className="muted small">
        {survey.notPlaced.length > 0
          ? 'Shellie does not know which project these folders belong to:'
          : 'Folders you gave to this project:'}
      </p>
      <ul>
        {rows.map((r, i) => (
          <li key={r.folder}>
            <span id={`${id}-${i}`} className="mono small">
              {r.folder}
            </span>
            <span className="muted small">{r.note}</span>
            {r.choice && (
              <button
                type="button"
                className="link small"
                aria-describedby={`${id}-${i}`}
                aria-disabled={busy || undefined}
                onClick={() => onPlace(r.folder, !r.mine)}
              >
                {r.mine ? "Not this project's" : "This is this project's"}
              </button>
            )}
            {failed?.folder === r.folder && (
              <span className="brain-error small" role="alert">
                {failed.why}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** What waits for a look, a row per way: all of it ticked, and only what stays ticked goes into the brain. */
function Review({
  rows,
  removed,
  busy,
  onAccept,
}: {
  rows: ReviewRow[];
  /** Found again though a person removed them from the brain: dropped with the unticked ones. */
  removed: string[];
  busy: boolean;
  onAccept: (keep: { id: string }[], drop: string[]) => void;
}) {
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const id = useId();
  const kept = rows.filter((r) => !unticked.has(r.key));
  const left = rows.filter((r) => unticked.has(r.key));
  const tick = (key: string, on: boolean) =>
    setUnticked((was) => {
      const next = new Set(was);
      if (on) next.delete(key);
      else next.add(key);
      return next;
    });
  const list = (name: string, of: ReviewRow[], note?: string) => {
    const listId = `${id}-${of[0]?.change ? 'change' : of[0]?.known ? 'again' : 'new'}`;
    return (
      of.length > 0 && (
        <div className="brain-ways-list">
          <h3 id={listId}>{name}</h3>
          {note && <p className="muted small">{note}</p>}
          <ul className="brain-ways-review" aria-labelledby={listId}>
            {of.map((r) => (
              <li key={r.key}>
                <label>
                  <input
                    type="checkbox"
                    checked={!unticked.has(r.key)}
                    onChange={(e) => tick(r.key, e.target.checked)}
                  />
                  <span className="brain-ways-found">
                    <strong>{whenLine(r)}</strong> <span>{r.do}</span>{' '}
                    <span className="muted small">
                      {`Seen in ${plural(r.tasks.length, 'task')}: ${r.tasks.join(', ')}`}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      )
    );
  };
  return (
    <>
      <p className="muted">
        {rows.length > 0
          ? 'This is what the sessions showed. Untick what should not go into the brain.'
          : 'The sessions showed only ways that were removed from the brain.'}
      </p>
      {list(
        'New',
        rows.filter((r) => !r.known),
      )}
      {list(
        'Proposed changes',
        rows.filter((r) => r.change),
        'A tick replaces the steps the brain has with these.',
      )}
      {list(
        'Already in the brain, seen again',
        rows.filter((r) => r.known && !r.change),
        'A tick counts these tasks for it.',
      )}
      <div className="brain-ways-line brain-ways-accept">
        <button
          type="button"
          className="btn btn-primary"
          aria-disabled={busy || undefined}
          onClick={() =>
            onAccept(
              kept.flatMap((r) => r.ids.map((way) => ({ id: way }))),
              [...left.flatMap((r) => r.ids), ...removed],
            )
          }
        >
          {kept.length > 0
            ? 'Add to the brain'
            : rows.length > 0
              ? 'Leave all of them out'
              : 'Leave them out'}
        </button>
        {rows.length > 0 && (
          <span className="muted small">
            {kept.length} of {rows.length} ticked
          </span>
        )}
      </div>
    </>
  );
}
