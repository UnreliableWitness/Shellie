import {
  activityText,
  type BrainActivityEntry,
} from '../../../../shared/brainShare';
import { plural } from '../../../../shared/text';
import { questionCount, type HomeWait } from './homeWaiting';

/** Entries in What changed. */
const MAX_CHANGES = 3;

export type HomeActivity = {
  /** Newest first; null until they are read. */
  entries: BrainActivityEntry[] | null;
  failed: boolean;
  reload(): void;
};

/** Whether an entry tells what happened: not "changed pages", nor an Azure read that found nothing new. */
const tells = (e: BrainActivityEntry) =>
  e.kind !== 'changed' && !(e.kind === 'azure' && e.lines?.length === 0);

/** An entry's words, with what it is about standing out. */
function What({ entry }: { entry: BrainActivityEntry }) {
  const text = activityText(entry);
  const { subject } = entry;
  const i = subject ? text.indexOf(subject) : -1;
  if (!subject || i < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, i)}
      <strong>{subject}</strong>
      {text.slice(i + subject.length)}
    </>
  );
}

function Waiting({
  waiting,
  ringed,
  onAct,
}: {
  waiting: HomeWait[];
  ringed: boolean;
  onAct(row: HomeWait): void;
}) {
  const questions = questionCount(waiting);
  return (
    <section className="home-card" aria-labelledby="home-waiting">
      <h2 id="home-waiting">
        {questions > 0
          ? `Shellie has ${plural(questions, 'question')} for you`
          : 'Waiting'}
      </h2>
      {ringed && (
        <p className="muted home-rings">
          {/* Only the documents that disagree have a page to ring. */}
          {waiting.filter((w) => w.questions > 0).length > 1
            ? 'A star with a ring is a page in doubt.'
            : 'The stars with a ring.'}
        </p>
      )}
      <ul>
        {waiting.map((w) => (
          <li key={w.id}>
            <button
              type="button"
              className="home-wait"
              onClick={() => onAct(w)}
            >
              <span
                className={`home-mark${w.questions > 0 ? '' : ' is-told'}`}
                aria-hidden="true"
              />
              <span>
                <strong>{w.text}</strong>{' '}
                <span className="muted">{w.detail}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Beside the sky: what waits for the person, what changed, and the way to add something. */
export function HomeSide({
  waiting,
  ringed,
  activity,
  onAct,
  onTakeBack,
  onSeeAll,
  onAdd,
}: {
  waiting: HomeWait[];
  /** Whether a star has a ring. */
  ringed: boolean;
  activity: HomeActivity;
  /** Goes to where a line of what waits is answered. */
  onAct(row: HomeWait): void;
  onTakeBack(commit: string): void;
  onSeeAll(): void;
  onAdd(): void;
}) {
  const { entries, failed, reload } = activity;
  const changes = (entries ?? []).filter(tells).slice(0, MAX_CHANGES);
  return (
    <>
      {waiting.length > 0 && (
        <Waiting waiting={waiting} ringed={ringed} onAct={onAct} />
      )}
      <section className="home-card" aria-labelledby="home-changed">
        <div className="home-card-head">
          <h2 id="home-changed">What changed</h2>
          {(entries?.length ?? 0) > 0 && (
            <button type="button" className="link" onClick={onSeeAll}>
              See everything
            </button>
          )}
        </div>
        {entries === null && failed ? (
          <p className="home-none" role="alert">
            The changes could not be read.{' '}
            <button type="button" className="link" onClick={reload}>
              Try again
            </button>
          </p>
        ) : (
          entries !== null &&
          changes.length === 0 && (
            <p className="home-none muted">Nothing yet.</p>
          )
        )}
        {changes.length > 0 && (
          <ul aria-labelledby="home-changed">
            {changes.map((e) => (
              <li key={e.id} className="home-change">
                <span>
                  {e.me ? 'You' : e.who} <What entry={e} />
                </span>
                {e.kind === 'fixed' && (
                  <button
                    type="button"
                    className="link"
                    onClick={() => onTakeBack(e.id)}
                  >
                    Take back
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="home-card home-tell" aria-labelledby="home-tell">
        <div>
          <h2 id="home-tell">Tell it something</h2>
          <span className="muted">Or drop a file anywhere.</span>
        </div>
        <button type="button" className="btn" onClick={onAdd}>
          Add
        </button>
      </section>
    </>
  );
}
