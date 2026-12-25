import type { ReactNode, RefObject } from 'react';
import type { BuildView } from '../../../shared/buildView';
import { api } from '../../api';
import { plural } from '../../format';
import { ConfirmBar } from '../ui';
import { Refused } from './BotBits';
import { BotComment } from './BotComment';
import { BuildRoute, EvidenceList, RouteTip } from './BuildRoute';
import {
  buildButtons,
  buildHead,
  BUSY_WORDS,
  buttonWords,
  criterionRow,
  leftOpenLines,
  letGoWords,
  type BuildButton,
} from './buildWords';
import {
  openOfTask,
  useChangedFiles,
  type ActPlace,
  type BuildActs,
} from './useBuild';

function ActButton({
  b,
  acts,
  button,
  place,
  isMain = false,
}: {
  b: BuildView;
  acts: BuildActs;
  button: BuildButton;
  place: ActPlace;
  isMain?: boolean;
}) {
  const className = isMain ? 'btn btn-primary' : 'btn';
  if (button === 'task' || button === 'changes')
    return (
      <button
        type="button"
        className={className}
        onClick={() => b.taskId && openOfTask(b.taskId, button)}
      >
        {buttonWords(b, button)}
      </button>
    );
  return (
    <button
      type="button"
      className={className}
      disabled={acts.busy !== null || (button === 'letGo' && acts.asking)}
      onClick={() => acts.press(button, place)}
    >
      {acts.busy === button ? BUSY_WORDS[button] : buttonWords(b, button)}
    </button>
  );
}

/** The buttons at the top of the page; in the task itself there is no button that opens it. */
export const BuildTopButtons = ({
  b,
  acts,
  inTask = false,
}: {
  b: BuildView;
  acts: BuildActs;
  inTask?: boolean;
}) =>
  buildButtons(b)
    .top.filter((x) => !inTask || x !== 'task')
    .map((x) => <ActButton key={x} b={b} acts={acts} button={x} place="top" />);

/** Under the buttons at the top: the question before Let it go, and why one of them was refused. */
export const BuildTopSays = ({
  b,
  acts,
}: {
  b: BuildView;
  acts: BuildActs;
}) => (
  <>
    {acts.asking && (
      <ConfirmBar
        message={`Let go of #${b.item.itemId}?`}
        details={letGoWords(b).map((says) => (
          <span key={says} className="confirm-bar-line">
            {says}
          </span>
        ))}
        confirmLabel={
          acts.busy === 'letGo' ? BUSY_WORDS.letGo : buttonWords(b, 'letGo')
        }
        busy={acts.busy !== null}
        onConfirm={acts.confirmLetGo}
        onCancel={acts.cancelLetGo}
      />
    )}
    <Refused why={acts.refused?.place === 'top' ? acts.refused.why : null} />
  </>
);

/** Where the build stands and the one thing to do about it. */
export function BuildOutcome({
  b,
  acts,
  heading,
}: {
  b: BuildView;
  acts: BuildActs;
  /** Gets the focus after an action; the task's Bot view gives it to its own title. */
  heading?: RefObject<HTMLHeadingElement | null>;
}) {
  const { tone, head, words, question, note } = buildHead(b);
  const { main, beside } = buildButtons(b);
  // A refusal is often kept as the build's reason too: it is said once, where the button is.
  const refused = acts.refused?.why ?? null;
  const card = acts.refused?.place === 'card' ? refused : null;
  return (
    <section aria-label="Where it stands" className="card bot-state">
      <div className={`bot-line is-${tone}`}>
        <span className="bot-dot" aria-hidden="true" />
        <div className="bot-line-words">
          <h2 ref={heading} tabIndex={-1}>
            {head}
          </h2>
          {[...new Set(words)]
            .filter((w) => w !== refused)
            .map((w) => (
              <p key={w}>{w}</p>
            ))}
          {question && (
            <p>
              <strong>{question}</strong>
            </p>
          )}
          {b.pulls.length > 0 && (
            <ul className="build-pulls">
              {b.pulls.map((p) => (
                <li key={p.url}>
                  <button
                    type="button"
                    className="link"
                    onClick={() =>
                      void api().invoke('shell:openExternal', p.url)
                    }
                  >
                    {p.repo}, pull request {p.id}
                  </button>
                  {p.status !== 'active' && (
                    <span className="tag tag-muted">
                      {p.status === 'completed' ? 'Merged' : 'Closed'}
                    </span>
                  )}
                  {p.how === 'linked' && (
                    <span className="muted small">
                      It was there already, and is linked to the item now.
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
          {(main || beside.length > 0) && (
            <div className="actions actions-start">
              {main && (
                <ActButton
                  b={b}
                  acts={acts}
                  button={main}
                  place="card"
                  isMain
                />
              )}
              {beside.map((x) => (
                <ActButton key={x} b={b} acts={acts} button={x} place="card" />
              ))}
            </div>
          )}
          <Refused why={card} />
          {note && <p className="muted small">{note}</p>}
          {b.tryAgainLater &&
            b.tryAgainLater !== refused &&
            // One that is ready is not tried again; its own words say what else there is.
            b.state !== 'ready' && (
              <p className="muted small">{b.tryAgainLater}</p>
            )}
          {b.owed && <p className="muted small">{b.owed}</p>}
        </div>
      </div>
    </section>
  );
}

const Part = ({
  title,
  tip,
  children,
}: {
  title: string;
  tip?: ReactNode;
  children: ReactNode;
}) => (
  <section aria-label={title} className="bot-part">
    <h2 className="bot-rail-label">
      {title} {tip}
    </h2>
    {children}
  </section>
);

/** What done means, with where each point comes from, or what shows it once it was built. */
function Criteria({ b }: { b: BuildView }) {
  return (
    <ul className="card build-criteria">
      {b.criteria.map((c, i) => {
        const { tone, said, shows } = criterionRow(c);
        return (
          <li key={i} className={`is-${tone}`}>
            <span className="bot-dot" aria-hidden="true" />
            <span>
              {c.text}
              <span className="visually-hidden">, {said}</span>
            </span>
            <span className="muted small">
              {shows.map((s) => (
                <span key={s}>{s}</span>
              ))}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function Changed({ b }: { b: BuildView }) {
  const files = useChangedFiles(b.taskId, `${b.rounds.length}:${b.state}`);
  const said = b.repositories.map((r) => {
    if (r.changed === false) return `${r.name}: not changed`;
    const n = r.workspaceId === null ? undefined : files?.[r.workspaceId];
    return n === undefined ? r.name : `${r.name}: ${plural(n, 'file')}`;
  });
  return (
    <div className="card bot-failed">
      <p className="build-says">{b.summary}</p>
      <p className="muted">{said.join(' · ')}</p>
    </div>
  );
}

/**
 * What a build came to: what shows each point, what changed and why, and always, in the open, what nobody checked or
 * fixed.
 */
export function BuildResult({ b }: { b: BuildView }) {
  const open = leftOpenLines(b);
  const isBuilt = b.criteria.some((c) => c.built || c.reviewed);
  return (
    <>
      {b.state === 'stuck' ? (
        <>
          {b.stuck?.comment && (
            <Part title="The comment, as your colleagues see it">
              <div className="card bot-comment-card">
                <BotComment text={b.stuck.comment} />
              </div>
            </Part>
          )}
          {b.stuck?.tried && (
            <Part title="What it tried">
              <p className="card bot-failed">{b.stuck.tried}</p>
            </Part>
          )}
        </>
      ) : (
        b.criteria.length > 0 && (
          <Part
            title={
              isBuilt ? 'What done means, and what shows it' : 'What done means'
            }
          >
            <Criteria b={b} />
          </Part>
        )
      )}
      {!!b.evidence?.length && (
        <Part title="What shows that it works">
          <div className="card build-shown">
            <EvidenceList of={b.evidence} />
          </div>
        </Part>
      )}
      {b.summary !== null && b.state !== 'stuck' && (
        <Part title="What changed and why">
          <Changed b={b} />
        </Part>
      )}
      {b.route.length + b.leftOut.length > 0 && (
        <Part title="The route it took" tip={<RouteTip />}>
          <BuildRoute b={b} />
        </Part>
      )}
      {open.length > 0 && (
        <Part title="Could not check, or left open">
          <ul className="card build-open">
            {open.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </Part>
      )}
    </>
  );
}
