import { useEffect, useId, useRef, useState } from 'react';
import type { BrainAgent } from '../../../../shared/brain';
import { reasonSentence } from '../../../../shared/brainJobReason';
import { plural } from '../../../../shared/text';
import type { Staged, TrainingSurvey, WaysView } from '../../../../shared/ways';
import { api } from '../../../api';
import { NO_SUBSCRIBE, useLiveQuery } from '../../../hooks/useLiveQuery';
import { HelpTip } from '../../ui/HelpTip';
import { JobFixButton } from '../JobFailure';
import { Failed, Loading } from '../../ui/LoadState';
import { useWaysAct } from './useWays';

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
  reload,
}: {
  brainId: string;
  view: WaysView;
  /** The brain's agent, which reads the sessions. */
  agent: BrainAgent;
  shown: boolean;
  reload: () => void;
}) {
  const { state, done, of, reason } = view.training;
  const at = Math.min(done + 1, of);
  const act = useWaysAct(reload);
  const title = useRef<HTMLHeadingElement>(null);
  const id = useId();
  // The button that was pressed goes away with the state it was in: the keyboard goes to the card's heading, unless
  // it is somewhere else by then.
  const pressed = useRef(false);
  useEffect(() => {
    if (pressed.current && document.activeElement === document.body)
      title.current?.focus();
    pressed.current = false;
  }, [state]);
  const press: Act['run'] = async (action, call) => {
    if (act.busy) return false;
    pressed.current = true;
    const ok = await act.run(action, call);
    if (!ok) pressed.current = false;
    return ok;
  };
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
        <Idle brainId={brainId} shown={shown} act={act} press={press} />
      )}
      {state === 'running' && (
        <div className="brain-ways-line">
          <span role="status">{`Reading task ${at} of ${of}`}</span>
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
      {state === 'review' && (
        <Review
          staged={view.staged}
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
}: {
  brainId: string;
  shown: boolean;
  act: Act;
  press: Act['run'];
}) {
  // It lists every session on the computer: asked when the tab shows, not on every change of the brain.
  const survey = useLiveQuery<TrainingSurvey>(
    shown ? () => api().invoke('brain:ways:survey', brainId) : null,
    NO_SUBSCRIBE,
    [brainId, shown],
  );
  const s = survey.value;
  const start = () =>
    press('ways-train', async () => {
      const { work } = await api().invoke('brain:ways:train', brainId);
      // Nothing was left to read after all: what is said here is old.
      if (work === 0) survey.reload();
    });
  const place = async (folder: string, mine: boolean) => {
    const ok = await act.run('ways-place', () =>
      api().invoke('brain:ways:place', brainId, folder, mine),
    );
    if (ok) survey.reload();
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
            busy={act.busy !== null}
            onPlace={(folder, mine) => void place(folder, mine)}
          />
          {s.work > 0 && (
            <div className="brain-ways-line">
              <button
                type="button"
                className="btn btn-primary"
                aria-disabled={act.busy !== null || undefined}
                onClick={() => void start()}
              >
                {act.busy === 'ways-train' ? 'Starting…' : 'Start'}
              </button>
            </div>
          )}
        </>
      ) : survey.error ? (
        <Failed
          what="The sessions on this computer could not be read."
          onRetry={survey.reload}
        />
      ) : (
        <Loading text="Looking at the sessions on this computer…" delayMs={0} />
      )}
    </>
  );
}

/** The folders Shellie could not place, and those a person placed here, in one order: a row stays where it is. */
function Folders({
  survey,
  busy,
  onPlace,
}: {
  survey: TrainingSurvey;
  busy: boolean;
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
          </li>
        ))}
      </ul>
    </div>
  );
}

/** What the training found: all of it ticked, and only what stays ticked goes into the brain. */
function Review({
  staged,
  busy,
  onAccept,
}: {
  staged: Staged[];
  busy: boolean;
  onAccept: (keep: string[], drop: string[]) => void;
}) {
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const ways = staged.flatMap((s) =>
    s.ways.map((w) => ({ ...w, task: s.title })),
  );
  const keep = ways.filter((w) => !unticked.has(w.id)).map((w) => w.id);
  const drop = ways.filter((w) => unticked.has(w.id)).map((w) => w.id);
  const tick = (id: string, on: boolean) =>
    setUnticked((was) => {
      const next = new Set(was);
      if (on) next.delete(id);
      else next.add(id);
      return next;
    });
  return (
    <>
      <p className="muted">
        This is what the sessions showed. Untick what should not go into the
        brain.
      </p>
      <ul className="brain-ways-review">
        {ways.map((w) => (
          <li key={w.id}>
            <label>
              <input
                type="checkbox"
                checked={!unticked.has(w.id)}
                onChange={(e) => tick(w.id, e.target.checked)}
              />
              <span className="brain-ways-found">
                <strong>{w.when}</strong> <span>{w.do}</span>{' '}
                <span className="muted small">{w.task}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      <div className="brain-ways-line brain-ways-accept">
        <button
          type="button"
          className="btn btn-primary"
          aria-disabled={busy || undefined}
          onClick={() => onAccept(keep, drop)}
        >
          {keep.length > 0 ? 'Add to the brain' : 'Leave all of them out'}
        </button>
        <span className="muted small">
          {keep.length} of {ways.length} ticked
        </span>
      </div>
    </>
  );
}
