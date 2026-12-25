import { useId, useState } from 'react';
import { errorMessage } from '../../../../shared/errors';
import {
  cleanLesson,
  LESSON_LIMITS,
  LESSON_PARTS,
  type Lesson,
  type LessonWords,
} from '../../../../shared/lessons';
import { api } from '../../../api';
import { shortDate } from '../../../format';
import { Worded } from '../ways/WayText';

const NAMES: Record<keyof LessonWords, string> = {
  title: 'Title',
  rule: 'What to remember',
  happened: 'What happened',
  cause: 'Cause',
  fix: 'Fix',
};
const DETAILS = ['happened', 'cause', 'fix'] as const;
const wordsOf = (l: LessonWords): LessonWords => ({
  title: l.title,
  rule: l.rule,
  happened: l.happened,
  cause: l.cause,
  fix: l.fix,
});

/** Something a task taught: what the page would say, and the person's answer. It leaves the list once answered. */
export function LessonCard({
  brainId,
  lesson,
}: {
  brainId: string;
  lesson: Lesson;
}) {
  const id = useId();
  const [draft, setDraft] = useState<LessonWords | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const words = draft ? cleanLesson(draft) : wordsOf(lesson);
  const answer = async (keep: LessonWords | null) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api().invoke('brain:lessons:answer', brainId, lesson.id, keep);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <article className="brain-lesson" aria-labelledby={id}>
      <h4 id={id}>
        <Worded text={lesson.title} />
      </h4>
      <p className="muted small">
        {`Shellie learnt this from the task “${lesson.from}”, ${shortDate(lesson.at)}.`}
      </p>
      {draft ? (
        LESSON_PARTS.map((k) => (
          <label key={k}>
            <span className="small muted">{NAMES[k]}</span>
            <textarea
              className="field"
              rows={k === 'title' ? 1 : 2}
              maxLength={
                k === 'title' ? LESSON_LIMITS.title : LESSON_LIMITS.text
              }
              value={draft[k]}
              onChange={(e) => setDraft({ ...draft, [k]: e.target.value })}
            />
          </label>
        ))
      ) : (
        <>
          <p>
            <Worded text={lesson.rule} />
          </p>
          <dl>
            {DETAILS.filter((k) => lesson[k]).map((k) => (
              <div key={k}>
                <dt className="small muted">{NAMES[k]}</dt>
                <dd>
                  <Worded text={lesson[k]} />
                </dd>
              </div>
            ))}
          </dl>
        </>
      )}
      {error && (
        <p role="alert" className="brain-error small">
          {error}
        </p>
      )}
      <div className="actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy || !words}
          onClick={() => void answer(words)}
        >
          Keep it
        </button>
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => setDraft(draft ? null : wordsOf(lesson))}
        >
          {draft ? 'Cancel' : 'Change the words'}
        </button>
        {!draft && (
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => void answer(null)}
          >
            Leave it out
          </button>
        )}
      </div>
    </article>
  );
}
