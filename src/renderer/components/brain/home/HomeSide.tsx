import type { ReactNode } from 'react';
import type { BrainActivityEntry } from '../../../../shared/brainShare';
import { plural } from '../../../../shared/text';
import { homeActivityText } from './homeWords';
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
  const text = homeActivityText(entry);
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
    <section className="bhome-card" aria-labelledby="bhome-waiting">
      <h2 id="bhome-waiting">
        {questions > 0
          ? `Shellie has ${plural(questions, 'question')} for you`
          : 'Waiting'}
      </h2>
      {ringed && (
        <p className="muted bhome-rings">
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
              className="bhome-wait"
              data-wait={w.id}
              onClick={() => onAct(w)}
            >
              <span
                className={`bhome-mark${w.questions > 0 ? '' : ' is-told'}`}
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
  card,
  onAct,
  onTakeBack,
  onSeeAll,
  onAdd,
}: {
  waiting: HomeWait[];
  /** Whether a star has a ring. */
  ringed: boolean;
  activity: HomeActivity;
  /** Connecting the pages to the parts, above What changed; null when it has nothing to say. */
  card?: ReactNode;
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
      {card}
      <section className="bhome-card" aria-labelledby="bhome-changed">
        <div className="bhome-card-head">
          <h2 id="bhome-changed">What changed</h2>
          {(entries?.length ?? 0) > 0 && (
            <button type="button" className="link" onClick={onSeeAll}>
              See everything
            </button>
          )}
        </div>
        {entries === null && failed ? (
          <p className="bhome-none" role="alert">
            The changes could not be read.{' '}
            <button type="button" className="link" onClick={reload}>
              Try again
            </button>
          </p>
        ) : (
          entries !== null &&
          changes.length === 0 && (
            <p className="bhome-none muted">Nothing yet.</p>
          )
        )}
        {changes.length > 0 && (
          <ul aria-labelledby="bhome-changed">
            {changes.map((e) => (
              <li key={e.id} className="bhome-change">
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
      <section className="bhome-card bhome-tell" aria-labelledby="bhome-tell">
        <div>
          <h2 id="bhome-tell">Tell it something</h2>
          <span className="muted">Or drop a file anywhere.</span>
        </div>
        <button type="button" className="btn" onClick={onAdd}>
          Add
        </button>
      </section>
    </>
  );
}
