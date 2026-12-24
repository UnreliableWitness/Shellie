import type { ReactNode } from 'react';
import { plural } from '../../../../shared/text';
import type { WayFigures, WayRecord, WayStep } from '../../../../shared/ways';
import { HelpTip } from '../../ui/HelpTip';
import { endsOf, figuresLine, otherWayLine, recordLine } from './wayWords';

/** Text of a way: what stands between backticks as code, all else as it is. */
export const Worded = ({ text }: { text: string }) =>
  text
    .split(/`([^`]+)`/)
    .map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part));

const OUTSIDE = 'Reaches another system';

/** What a way says to do and how it ends well. `marks`: what to say of a step beside it; `record`: how often each was followed. */
export function WayText({
  steps,
  ends,
  marks,
  record,
}: {
  steps: WayStep[];
  ends: string;
  marks?: (string | null)[];
  record?: WayRecord['steps'];
}) {
  const end = endsOf(ends);
  const followed = (i: number) => {
    const r = record?.[i];
    return r && r.of > 0 ? `followed ${r.followed} of ${r.of}` : null;
  };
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
            {followed(i) && (
              <>
                <span className="muted small brain-way-followed">
                  {followed(i)}
                </span>{' '}
              </>
            )}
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

/** In how many tasks the way was used and how those ended, and what that counts. */
export function UsedIn({ record }: { record: WayRecord }) {
  const line = recordLine(record);
  return (
    <p className="muted small">
      <span>{line}</span>
      {record.used > 0 && (
        <HelpTip label={line}>
          <p>
            A task counts when at least one step was followed in it. How it
            ended is how its pull request ended: merged with no change asked,
            merged after a change was asked, or closed without merging. A
            bot&apos;s work that a person took over counts as not accepted.
            Still open also counts work whose end Shellie no longer looks for.
            This is a hint, not proof: the whole task&apos;s end is counted for
            every way followed in it.
          </p>
          <p>
            &quot;followed 5 of 6&quot; beside a step: it was followed in 5 of
            the 6 tasks since the way last changed where Shellie knows which
            steps were.
          </p>
        </HelpTip>
      )}
    </p>
  );
}

/** What the way's work cost and took beside like work, and how work that went another way ended; nothing of what is not known. */
export function Figures({ figures }: { figures: WayFigures }) {
  const line = figuresLine(figures);
  const other = otherWayLine(figures);
  return (
    <>
      {line && (
        <p className="muted small">
          <span>{line}</span>
          <HelpTip label={line}>
            <p>
              Compared with tasks of the same size that were looked back at,
              done by a person or by a bot as this one was, that ended in the
              last 180 days. Cost is the AI cost of the task until it ended;
              time is the days from its first session to the merge. Counted from
              5 tasks on. A way counts as costly only when at least three
              quarters of its tasks cost or took more than similar work.
            </p>
          </HelpTip>
        </p>
      )}
      {other && (
        <p className="muted small">
          <span>{other}</span>
          <HelpTip label={other}>
            <p>
              Tasks that were given this way in full, were looked back at, and
              used none of its steps. It is a hint that the way&apos;s steps or
              its situation may need a change; it does not change the way&apos;s
              state.
            </p>
          </HelpTip>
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
          How many different tasks showed this: a person asked their agent for
          it, a reviewer asked for it, or an agent took it by itself in work
          that was accepted. What a bot was asked is not counted.
        </p>
        {list}
      </HelpTip>
    </span>
  );
}
