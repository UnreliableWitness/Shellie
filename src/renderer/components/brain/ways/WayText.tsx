import type { ReactNode } from 'react';
import { plural } from '../../../../shared/text';
import type { WayFigures, WayRecord, WayStep } from '../../../../shared/ways';
import { HelpTip } from '../../ui/HelpTip';
import { endsOf, figuresLine, otherWayLine, recordLine } from './wayWords';

/** Code, with each option (`--rows`) in one piece: a line may break after its dashes otherwise. */
const code = (text: string) =>
  text.split(/((?<!\S)-[\w-]*)/).map((part, i) =>
    i % 2 ? (
      <span key={i} className="brain-ways-nowrap">
        {part}
      </span>
    ) : (
      part
    ),
  );

/** Text of a way: what stands between backticks as code, all else as it is. */
export const Worded = ({ text }: { text: string }) =>
  text
    .split(/`([^`]+)`/)
    .map((part, i) => (i % 2 ? <code key={i}>{code(part)}</code> : part));

/**
 * Around the `?` after a line: it goes to the next line only together with the last word. The joiner holds it to the
 * word, the class holds the button to the joiner.
 */
export const Beside = ({ children }: { children: ReactNode }) => (
  <span className="brain-ways-nowrap">
    {'\u2060'}
    {children}
  </span>
);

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
  /** Its figure says what all of them count. */
  const firstFollowed = steps.findIndex((_, i) => followed(i));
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
                <span className="muted small brain-ways-nowrap">
                  {followed(i)}
                  {i === firstFollowed && (
                    <HelpTip label={followed(i) ?? ''}>
                      <p>
                        Of the tasks that used this way as it is now, and where
                        Shellie knows which steps were followed, how many
                        carried out this step. It can be fewer than the tasks
                        the way was used in: those from before its last change,
                        and those of ways folded into it, are not counted here.
                      </p>
                    </HelpTip>
                  )}
                </span>{' '}
              </>
            )}
            {s.outside && (
              <span className="brain-ways-nowrap">
                <span className="tag tag-muted">{OUTSIDE}</span>
                <HelpTip label={OUTSIDE}>
                  <p>
                    This step uses something outside the project&apos;s
                    repositories. The Implementer does it too; the bots that
                    only read leave it out.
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
              last 180 days. Cost is the AI cost of the task until it ended, for
              tasks done on this computer: it is not shared with the brain; time
              is the days from its first session to the merge. Counted from 5
              tasks on. A way counts as costly only when at least three quarters
              of its tasks cost or took more than similar work.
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

/** What "in N tasks" counts, where a way was seen. */
export const SeenTip = ({
  tasks,
  list = false,
}: {
  tasks: { work: string; title: string }[];
  /** The tasks are not named beside it. */
  list?: boolean;
}) => (
  <HelpTip label={`Seen in ${plural(tasks.length, 'task')}`}>
    <p>
      How many different tasks showed this: a person asked their agent for it, a
      reviewer asked for it, or an agent took it by itself in work that was
      accepted. What a bot was asked is not counted.
    </p>
    {list && tasks.length > 0 && (
      <ul>
        {tasks.map((s) => (
          <li key={s.work}>{s.title}</li>
        ))}
      </ul>
    )}
  </HelpTip>
);

/** "Seen in N tasks" and what that counts, with the tasks. */
export const SeenIn = ({
  tasks,
}: {
  tasks: { work: string; title: string }[];
}) => (
  <p className="muted small">
    <span>{`Seen in ${plural(tasks.length, 'task')}`}</span>
    <SeenTip tasks={tasks} list />
  </p>
);
