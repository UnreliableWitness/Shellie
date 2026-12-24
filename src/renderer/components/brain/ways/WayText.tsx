import type { ReactNode } from 'react';
import { plural } from '../../../../shared/text';
import type { WayStep } from '../../../../shared/ways';
import { HelpTip } from '../../ui/HelpTip';
import { endsOf } from './wayWords';

/** Text of a way: what stands between backticks as code, all else as it is. */
export const Worded = ({ text }: { text: string }) =>
  text
    .split(/`([^`]+)`/)
    .map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part));

const OUTSIDE = 'Reaches another system';

/** What a way says to do and how it ends well. `marks`: what to say of a step beside it. */
export function WayText({
  steps,
  ends,
  marks,
}: {
  steps: WayStep[];
  ends: string;
  marks?: (string | null)[];
}) {
  const end = endsOf(ends);
  return (
    <>
      <ol className="brain-way-steps">
        {steps.map((s, i) => (
          <li key={i}>
            {marks?.[i] && (
              <>
                <span className="tag tag-warn">{marks[i]}</span>{' '}
              </>
            )}
            <Worded text={s.do} />{' '}
            {s.outside && (
              <span className="brain-way-outside">
                <span className="tag tag-muted">{OUTSIDE}</span>
                <HelpTip label={OUTSIDE}>
                  <p>
                    This step uses something outside the project&apos;s
                    repositories. A bot leaves it out and says so.
                  </p>
                </HelpTip>
              </span>
            )}
            {s.needs && (
              <p className="muted small">
                Needs: <Worded text={s.needs} />
              </p>
            )}
          </li>
        ))}
      </ol>
      {end && (
        <p>
          Ends well when <Worded text={end} />
        </p>
      )}
    </>
  );
}

/** "Seen in N tasks" and what that counts. `named`: the tasks stand beside the figure, not behind the `?`. */
export function SeenIn({
  tasks,
  named = false,
}: {
  tasks: { work: string; title: string }[];
  named?: boolean;
}) {
  const seen = `Seen in ${plural(tasks.length, 'task')}`;
  let list: ReactNode = null;
  if (!named && tasks.length > 0)
    list = (
      <ul>
        {tasks.map((s) => (
          <li key={s.work}>{s.title}</li>
        ))}
      </ul>
    );
  return (
    <span className="muted small brain-way-seen">
      <span>
        {named ? `${seen}: ${tasks.map((s) => s.title).join(', ')}` : seen}
      </span>
      <HelpTip label={seen}>
        <p>
          How many different tasks a person asked their agent for this in. Tasks
          of bots are not counted.
        </p>
        {list}
      </HelpTip>
    </span>
  );
}
