import { useId, type Ref } from 'react';
import {
  whenKey,
  whenOf,
  type WayRow,
  type WaysView,
  type WayWords,
} from '../../../../shared/ways';
import { HelpTip } from '../../ui/HelpTip';
import { trackBrain } from '../brainActions';
import { useWayDraft } from './lookStore';
import { fromLine, keepLine, kindOf } from './lookWords';
import type { Against } from '../../../../shared/ways';
import type { ReviewRow } from '../../../../shared/waysReview';
import { hasWords, type RowState } from './reviewRows';
import { useOpener, WayForm } from './WayForm';
import { SeenTip, UsedIn, Worded, WayText } from './WayText';
import { momentWords, stepMarks, whenLine } from './wayWords';

/** A way that would be folded into another. */
function Other({ way }: { way: WayRow }) {
  const id = useId();
  return (
    <li aria-labelledby={id}>
      <p id={id}>
        <Worded text={whenLine(way)} />
      </p>
      <UsedIn record={way.record} />
      <details className="brain-ways-steps">
        <summary className="muted small">Show steps</summary>
        <WayText steps={way.steps} ends={way.ends} />
      </details>
    </li>
  );
}

/** A rule of a repository that says the opposite of the way above it. */
function Rule({ rule }: { rule: Against }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="brain-ways-rule">
      <h5 id={id} className="muted small">{`The rule in ${rule.repo}`}</h5>
      <blockquote>{rule.quote}</blockquote>
      <p className="muted small">
        <code>{rule.file}</code>
      </p>
    </div>
  );
}

/** One proposal of the look: what it is, why it is here, the way itself, and what a person can say to it. */
export function Proposal({
  brainId,
  row,
  ways,
  words,
  state,
  heading,
  onChoose,
  onUndo,
  onLater,
  onBack,
}: {
  brainId: string;
  row: ReviewRow;
  ways: WaysView['ways'];
  /** The words as they are, or as a person made them. */
  words: WayWords;
  state: RowState;
  heading: Ref<HTMLHeadingElement>;
  /** Kept, with these words when a person changed them, or left out. `pin`: it is right, and the rule against it is not. */
  onChoose: (keep: boolean, words?: WayWords, pin?: boolean) => void;
  /** Takes back what was said. */
  onUndo: () => void;
  /** On to the next without a word; null when there is none. */
  onLater: (() => void) | null;
  /** To the one before; null at the first. */
  onBack: (() => void) | null;
}) {
  const [draft, onDraft] = useWayDraft(brainId, row.key, row);
  const id = useId();
  const { kind, lost, tasks } = row;
  /** The way as the brain has it. */
  const now = ways.find((w) => w.page === row.page) ?? null;
  const others = row.drop.flatMap(
    (page) => ways.find((w) => w.page === page) ?? [],
  );
  const change = kind === 'change' ? now : null;
  const held = state === 'held';
  const canKeep = !lost && !held;
  const editable = hasWords(row, state);
  /** A person says which is right; one that can only be left out asks nothing more. */
  const clashes = canKeep && row.against.length > 0;
  /** The open form; not one of a row whose words cannot be kept now, which is there again once they can. */
  const editing = editable ? draft : null;
  const opener = useOpener(editing !== null);
  const otherWhen = change && whenOf(change.when) !== whenOf(words.when);
  const marks = change && stepMarks(change.steps, (editing ?? words).steps);
  const own = editing ? (
    <WayForm
      draft={editing}
      labelledBy={id}
      onDraft={onDraft}
      save={
        clashes ? 'Keep both, with these words' : 'Keep it with these words'
      }
      needs={(w) =>
        clashes && whenKey(w.when) === whenKey(row.when)
          ? 'Say in "When" how this case differs from the one the rule is about.'
          : null
      }
      onSave={(w) => {
        onDraft(null);
        onChoose(true, w);
      }}
      onCancel={() => onDraft(null)}
    />
  ) : (
    <>
      {otherWhen && (
        <p>
          <Worded text={whenLine(words)} />
        </p>
      )}
      <WayText steps={words.steps} ends={words.ends} marks={marks?.changed} />
      {marks?.moved && (
        <p className="muted">The same steps, in another order.</p>
      )}
      {change?.ends && !words.ends && (
        <p className="muted">It no longer says how it ends well.</p>
      )}
    </>
  );
  const tag =
    state === 'late'
      ? 'New since you opened this'
      : state === 'waited'
        ? 'Waited for the change before it'
        : null;
  return (
    <>
      <div id={`${id}-why`} className="brain-ways-why">
        <p className={`brain-ways-kind${row.own ? ' is-own' : ''}`}>
          {kindOf(row)}
          {kind === 'merge' && (
            <HelpTip label={kindOf(row)}>
              <p>
                The other ways are kept as removed pages. What was seen and used
                of them counts for the way that stays. You can put one back from
                Removed.
              </p>
            </HelpTip>
          )}
          {tag && <span className="tag tag-warn">{tag}</span>}
        </p>
        <p>
          <span>{fromLine(row)}</span>
          {tasks.length > 0 && <SeenTip tasks={tasks} />}
          {canKeep && ` ${keepLine(row)}`}
        </p>
        {held && (
          <p>
            You kept another change of this way. Only one change of a way is
            taken at a time: you are asked about this one after.
          </p>
        )}
        {lost && (
          <p>
            {kind === 'merge'
              ? 'This is no longer possible: one of these ways has changed since. You can only leave it out.'
              : 'This change was for a way that has since been folded into another. You can only leave it out.'}
          </p>
        )}
      </div>
      <div className="brain-ways-proposal">
        <h4 id={id} ref={heading} tabIndex={-1} aria-describedby={`${id}-why`}>
          {kind === 'moments' ? (
            'At which moment of a task each way helps'
          ) : (
            <Worded text={whenLine(change ?? words)} />
          )}
        </h4>
        {(kind === 'new' || kind === 'clash') && own}
        {kind === 'new' && !editing && (
          <p>{`Agents get it: ${momentWords(words.moment).toLowerCase()}.`}</p>
        )}
        {kind === 'moments' && (
          <ul className="brain-ways-others" aria-labelledby={id}>
            {row.moments.map(({ page, moment }) => {
              const way = ways.find((w) => w.page === page);
              return (
                way && (
                  <li key={page}>
                    <strong>{momentWords(moment)}</strong>
                    <p>
                      <Worded text={whenLine(way)} />
                    </p>
                  </li>
                )
              );
            })}
          </ul>
        )}
        {change &&
          (lost ? (
            <WayText steps={words.steps} ends={words.ends} />
          ) : (
            <div className="brain-ways-beside">
              <div role="group" aria-label="As the brain has it">
                <h5 className="muted small">As the brain has it</h5>
                {otherWhen && (
                  <p>
                    <Worded text={whenLine(change)} />
                  </p>
                )}
                <WayText
                  steps={change.steps}
                  ends={change.ends}
                  marks={marks?.left}
                />
              </div>
              <div role="group" aria-label="As proposed">
                <h5 className="muted small">As proposed</h5>
                {own}
              </div>
            </div>
          ))}
        {row.against.map((a) => (
          <Rule key={`${a.repoId} ${a.file} ${a.rule}`} rule={a} />
        ))}
        {(kind === 'merge' || kind === 'again') && now && (
          <>
            <WayText steps={now.steps} ends={now.ends} />
            <UsedIn record={now.record} />
          </>
        )}
        {others.length > 0 && (
          <>
            <p id={`${id}-others`}>Would be folded into it:</p>
            <ul className="brain-ways-others" aria-labelledby={`${id}-others`}>
              {others.map((w) => (
                <Other key={w.page} way={w} />
              ))}
            </ul>
          </>
        )}
      </div>
      {(state === 'ticked' || state === 'unticked') && (
        <p>
          {state === 'ticked' ? 'You kept this. ' : 'You left this out. '}
          <button type="button" className="link" onClick={onUndo}>
            Undo
          </button>
        </p>
      )}
      <div className="brain-ways-choose">
        {clashes && (
          <>
            <button
              type="button"
              className="btn"
              aria-describedby={id}
              onClick={() => {
                onDraft(null);
                onChoose(false);
              }}
            >
              Keep the rule
            </button>
            {!editing && (
              <>
                <button
                  type="button"
                  className="btn"
                  aria-describedby={id}
                  onClick={() => onChoose(true, undefined, true)}
                >
                  The way is right
                </button>
                <button
                  ref={opener}
                  type="button"
                  className="btn"
                  aria-describedby={id}
                  onClick={() => onDraft({})}
                >
                  Both, in different cases
                </button>
              </>
            )}
            <HelpTip label="Which of them is right?">
              <p>
                Keep the rule: the way is left out, or taken out of the brain
                when it is there already, and you are not asked this again.
              </p>
              <p>
                The way is right: it becomes one of your rules, and
                Shellie&apos;s next dream proposes a pull request that changes
                the rule in the repository. When dreams may not change that
                file, change it yourself: until then agents follow the rule
                there.
              </p>
              <p>
                Both: you say when the way applies. The rule stays as it is.
              </p>
            </HelpTip>
          </>
        )}
        {!clashes && !editing && (
          <>
            {canKeep && (
              <button
                type="button"
                className="btn btn-primary"
                aria-describedby={id}
                onClick={() => onChoose(true)}
              >
                Keep it
              </button>
            )}
            {editable && (
              <button
                ref={opener}
                type="button"
                className="btn"
                aria-describedby={id}
                onClick={() => {
                  trackBrain('ways-look-edit');
                  onDraft({});
                }}
              >
                Change the words first
              </button>
            )}
          </>
        )}
        {!clashes && (kind !== 'clash' || lost) && (
          <button
            type="button"
            className="btn"
            aria-describedby={id}
            onClick={() => {
              onDraft(null);
              onChoose(false);
            }}
          >
            Leave it out
          </button>
        )}
        {!canKeep && onLater && (
          <button type="button" className="btn" onClick={onLater}>
            Decide later
          </button>
        )}
        {onBack && (
          <button type="button" className="btn btn-ghost" onClick={onBack}>
            Back
          </button>
        )}
        <p className="muted small brain-ways-privacy">
          Check that no step names a customer, a person or a real record: what
          you keep is shared with everyone on this brain.
        </p>
      </div>
    </>
  );
}
