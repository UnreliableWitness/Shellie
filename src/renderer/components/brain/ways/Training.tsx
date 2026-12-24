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
import { useWaysAct } from './useWays';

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
 * The training on the sessions of this computer: what it would read, how far it is, and what a person does with it. For
 * the first step, which shows it, and for what stands under the ways about older sessions.
 */
export function useTraining(
  brainId: string,
  view: WaysView | null,
  /** The tab is in front: only then are the sessions on this computer looked at. */
  shown: boolean,
  reread: () => Promise<void>,
) {
  const state = view?.training.state ?? null;
  const idle = !!view?.ready && state === 'idle';
  const act = useWaysAct(reread);
  const title = useRef<HTMLHeadingElement>(null);
  // The button that was pressed goes away with the state it was in: the keyboard goes to the step's heading, unless
  // it is somewhere else by then. Once the training was read again in the same state, no later change is its doing.
  const pressed = useRef<string | null>(null);
  const { busy, clear } = act;
  useEffect(() => {
    if (pressed.current === null) return;
    if (pressed.current !== state) {
      if (document.activeElement === document.body) title.current?.focus();
      pressed.current = null;
    } else if (!busy) pressed.current = null;
  }, [state, busy]);
  useEffect(() => clear(), [state, clear]);
  // It lists every session on the computer: asked when the tab shows, not on every change of the brain.
  const asks = shown && idle;
  const survey = useLiveQuery<TrainingSurvey>(
    asks ? () => api().invoke('brain:ways:survey', brainId) : null,
    NO_SUBSCRIBE,
    [brainId, asks],
  );
  // Back on the tab it asks again: what it said before stays until then, but not over a training.
  const last = useRef<TrainingSurvey | null>(null);
  if (!idle) last.current = null;
  else if (survey.value) last.current = survey.value;
  const placing = useWaysAct(reread);
  /** The folder last said to be this project's or not: why it could not be shows beside it. */
  const [placed, setPlaced] = useState<string | null>(null);
  const anyBusy = busy !== null || placing.busy !== null;
  const press = (
    action: 'ways-train' | 'ways-stop',
    call: () => Promise<unknown>,
  ) => {
    if (anyBusy) return;
    pressed.current = state;
    void act.run(action, call);
  };
  return {
    title,
    survey: idle ? (survey.value ?? last.current) : null,
    surveyFailed: idle && survey.error,
    surveyAgain: survey.reload,
    busy: anyBusy,
    starting: busy === 'ways-train',
    error: act.error,
    /** Starts reading, or goes on with it. */
    train: () =>
      press('ways-train', async () => {
        const { work } = await api().invoke('brain:ways:train', brainId);
        // Nothing was left to read after all: what is said here is old.
        if (work === 0) await survey.reread();
      }),
    stop: () =>
      press('ways-stop', () => api().invoke('brain:ways:stop', brainId)),
    placeFailed:
      placed && placing.error ? { folder: placed, why: placing.error } : null,
    place: (folder: string, mine: boolean) => {
      if (anyBusy) return;
      setPlaced(folder);
      void placing.run('ways-place', async () => {
        await api().invoke('brain:ways:place', brainId, folder, mine);
        await survey.reread();
      });
    },
  };
}
export type Training = ReturnType<typeof useTraining>;

/** What the training says in the first step: what was read and what was not, or how far it is. */
export function TrainingStep({
  view,
  agent,
  training: t,
  first,
}: {
  view: WaysView;
  /** The brain's agent, which reads the sessions. */
  agent: BrainAgent;
  training: Training;
  /** Nothing was learned yet and nothing waits: reading is what there is to do. */
  first: boolean;
}) {
  const { state, done, of, reason } = view.training;
  const at = Math.min(done + 1, of);
  const s = t.survey;
  const stop = (
    <button
      type="button"
      className="btn btn-sm"
      aria-disabled={t.busy || undefined}
      onClick={t.stop}
    >
      Stop
    </button>
  );
  const reading = `Reading task ${at} of ${of}`;
  const tip = (
    <HelpTip label={reading}>
      <p>
        How many of this training&apos;s tasks have been read. A task is the
        sessions of one work item or branch.
      </p>
    </HelpTip>
  );
  return (
    <>
      {state === 'running' && (
        <>
          <p className="brain-ways-fact">
            <span role="status">{reading}</span>
            {tip}
          </p>
          <p className="muted small">What it finds waits for you in step 2.</p>
          <div className="brain-ways-line">{stop}</div>
        </>
      )}
      {state === 'paused' && (
        <>
          <p className="brain-ways-fact">
            <span role="status">{`Paused at task ${at} of ${of}.`}</span>
            {tip}
          </p>
          {reason && (
            <p className="small">
              {pausedWords(reason, agent)}
              {reason === 'sign-in' && (
                <>
                  {' '}
                  <JobFixButton fix="sign-in" />
                </>
              )}
            </p>
          )}
          <div className="brain-ways-line">
            <button
              type="button"
              className="btn btn-sm btn-primary"
              aria-disabled={t.busy || undefined}
              onClick={t.train}
            >
              Go on
            </button>
            {stop}
          </div>
        </>
      )}
      {state === 'idle' && s && (
        <>
          <p className="brain-ways-fact">
            <span>
              {s.alreadyRead > 0
                ? `Read ${s.alreadyRead} of your ${s.alreadyRead === 1 ? 'task' : 'tasks'}`
                : 'No tasks read yet'}
            </span>
            <CountedTip survey={s} />
          </p>
          {s.work > 0 ? (
            <>
              <p className="muted small">
                {`${plural(s.work, 'older task')} not read yet.`}
                {!first && (
                  <>
                    {' '}
                    <button
                      type="button"
                      className="link"
                      aria-disabled={t.busy || undefined}
                      onClick={t.train}
                    >
                      {t.starting
                        ? 'Starting…'
                        : s.work === 1
                          ? 'Read it'
                          : 'Read them'}
                    </button>
                  </>
                )}
              </p>
              {first && (
                <div className="brain-ways-line">
                  <button
                    type="button"
                    className="btn btn-primary"
                    aria-disabled={t.busy || undefined}
                    onClick={t.train}
                  >
                    {t.starting ? 'Starting…' : 'Read my past sessions'}
                  </button>
                </div>
              )}
            </>
          ) : (
            <p className="muted small">
              {s.alreadyRead > 0
                ? 'Nothing new to read.'
                : 'No sessions of this project were found.'}
              {s.notPlaced.some((f) => f.assignable) &&
                ' Some folders below may belong to it.'}
            </p>
          )}
        </>
      )}
      {state === 'idle' && !s && !t.surveyFailed && (
        <Loading text="Looking at the sessions on this computer…" delayMs={0} />
      )}
      {t.surveyFailed && (
        <Failed
          what="The sessions on this computer could not be read."
          onRetry={t.surveyAgain}
        />
      )}
      {t.error && (
        <p className="brain-error small" role="alert">
          {t.error}
        </p>
      )}
    </>
  );
}

/** The sessions on this computer that were not read, and the folders nobody placed. Nothing when there are none. */
export function OlderSessions({
  training: t,
  first,
}: {
  training: Training;
  /** The first step has the button already. */
  first: boolean;
}) {
  const s = t.survey;
  if (!s) return null;
  return (
    <>
      {s.work > 0 && (
        <p className="muted">
          {olderWords(s, first)}
          <CountedTip survey={s} />
          {!first && (
            <>
              {' '}
              <button
                type="button"
                className="link"
                aria-disabled={t.busy || undefined}
                onClick={() => {
                  if (t.busy) return;
                  // Its progress, or why it did not start, shows there.
                  t.title.current?.focus();
                  t.train();
                }}
              >
                Read older tasks
              </button>
            </>
          )}
        </p>
      )}
      <Folders
        survey={s}
        busy={t.busy}
        failed={t.placeFailed}
        onPlace={t.place}
      />
    </>
  );
}

const keepsWords = (s: TrainingSurvey): string =>
  `Claude Code keeps sessions for ${
    s.claudeKeepsDays === null
      ? 'about 30 days'
      : plural(s.claudeKeepsDays, 'day')
  }.`;

const CountedTip = ({ survey }: { survey: TrainingSurvey }) => (
  <HelpTip label="What is counted">
    <p>
      Tasks are the work items and branches of this project. Sessions are those
      of Claude Code and OpenCode in its folders on this computer, with three
      messages of a person or more. Sessions of bots and of Shellie itself are
      not counted.
    </p>
    <p>{keepsWords(survey)}</p>
  </HelpTip>
);

/** "24 November", with the year when it is not this one. */
const dayMonth = (day: string): string => {
  const d = new Date(`${day}T00:00:00`);
  return d.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
  });
};

const olderWords = (s: TrainingSurvey, first: boolean): string => {
  const sessions = plural(s.sessions.claude + s.sessions.opencode, 'session');
  const from = s.from ? `, back to ${dayMonth(s.from)}` : '';
  const tasks = `the ${plural(s.work, 'older task')} on this computer, in ${sessions}${from}`;
  return `Shellie can ${first ? '' : 'also '}read ${tasks}. It shows you what it found before anything goes into the brain. ${keepsWords(s)}`;
};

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
