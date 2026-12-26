import { memo, useEffect, useId, useRef, type Ref } from 'react';
import { plural } from '../../../../shared/text';
import type { WayRow, WayState } from '../../../../shared/ways';
import { api } from '../../../api';
import { HelpTip } from '../../ui/HelpTip';
import { useWayDraft } from './lookStore';
import { useWaysAct } from './useWays';
import { useOpener, WayForm } from './WayForm';
import { Figures, SeenIn, UsedIn, Worded, WayText } from './WayText';
import {
  aboutLine,
  MOMENT_WORDS,
  shortRecord,
  STATE_WORDS,
  whenLine,
} from './wayWords';

const TONE: Record<WayState, string> = {
  pinned: '',
  proven: ' text-green',
  costly: ' is-warn',
  trying: ' muted',
  doubtful: ' is-warn',
  removed: ' muted',
};

/**
 * One way of working as a row: when it applies, how sure it is and how it went. Open, its steps, its figures in words,
 * and what a person can do with it.
 */
export const WayLine = memo(function WayLine({
  brainId,
  way,
  into,
  merged,
  at,
  open,
  onOpen,
  reread,
  onLeave,
}: {
  brainId: string;
  way: WayRow;
  /** The way this one was folded into; null when it was not. */
  into: WayRow | null;
  /** The ways folded into this one. */
  merged: WayRow[];
  /** Its place in its list. */
  at: number;
  open: boolean;
  /** Its page to open it, null to close it. */
  onOpen: (page: string | null) => void;
  reread: () => Promise<void>;
  /** The row is about to leave its list (`true`), or stays after all. */
  onLeave: (way: WayRow, at: number, leaves: boolean) => void;
}) {
  const [draft, onDraft] = useWayDraft(brainId, way.page, way);
  const { busy, error, run, clear } = useWaysAct(reread);
  const id = useId();
  const change = useOpener(draft !== null);
  // The ways were read again and the row is still here: it does not leave. (One that left is unmounted by now.)
  const was = useRef(busy);
  useEffect(() => {
    if (was.current && !busy) onLeave(way, at, false);
    was.current = busy;
  }, [busy, onLeave, way, at]);

  const set = (
    action: 'ways-pin' | 'ways-unpin' | 'ways-remove' | 'ways-put-back',
    to: 'pinned' | 'removed' | null,
  ) => {
    if (busy) return;
    onLeave(way, at, true);
    void run(action, () =>
      api().invoke('brain:ways:set', brainId, way.page, to),
    );
  };
  const button = (
    label: string,
    onClick: () => void,
    ref?: Ref<HTMLButtonElement>,
  ) => (
    <button
      ref={ref}
      type="button"
      aria-describedby={id}
      className="btn"
      // Not `disabled`: that would take the keyboard off the row.
      aria-disabled={busy !== null || undefined}
      onClick={onClick}
    >
      {label}
    </button>
  );

  const also = `Also counts what was seen of ${plural(merged.length, 'other way')}`;
  return (
    <li className="brain-way" aria-labelledby={id}>
      <h4>
        <button
          type="button"
          className="brain-way-line"
          aria-expanded={open}
          aria-controls={open ? `${id}-body` : undefined}
          onClick={() => onOpen(open ? null : way.page)}
        >
          <span id={id} className="brain-way-when">
            <Worded text={whenLine(way)} />
          </span>
          <span className={`brain-way-state${TONE[way.state]}`}>
            {STATE_WORDS[way.state]}
          </span>
          <span className="brain-way-record muted">
            {shortRecord(way)}
            {draft && !open && ' · Your changes are not saved'}
          </span>
          <span className="brain-way-caret muted" aria-hidden="true">
            {open ? 'Hide' : 'Show steps'}
          </span>
        </button>
      </h4>
      {open && (
        <div id={`${id}-body`} className="brain-way-body">
          {draft ? (
            <WayForm
              draft={draft}
              labelledBy={id}
              onDraft={onDraft}
              busy={busy !== null}
              onCancel={() => {
                clear();
                onDraft(null);
              }}
              onSave={(words) =>
                void run('ways-change', () =>
                  api().invoke('brain:ways:save', brainId, way.page, words),
                ).then((ok) => {
                  if (ok) onDraft(null);
                })
              }
            />
          ) : (
            <>
              <WayText
                steps={way.steps}
                ends={way.ends}
                record={way.record.steps}
              />
              <p>
                <span>{aboutLine(way)}</span>
                {way.state === 'costly' && (
                  <HelpTip label={STATE_WORDS.costly}>
                    <p>
                      The work was accepted, but it cost or took clearly more
                      than similar work, in at least three quarters of the
                      tasks. Agents get these ways last. Change a way or make it
                      a rule to count afresh or keep it.
                    </p>
                  </HelpTip>
                )}
              </p>
              {way.moment && way.state !== 'removed' && (
                <p>{`Agents get it at this moment: ${MOMENT_WORDS[way.moment].toLowerCase()}.`}</p>
              )}
              {way.example && way.state !== 'removed' && (
                <p>
                  A good example: <code>{way.example}</code>
                  {way.exampleGone &&
                    '. This file is not in the repositories on this computer, so agents do not get it. Choose another with Change.'}
                </p>
              )}
              {into && (
                <p>
                  Folded into: <Worded text={whenLine(into)} />
                </p>
              )}
              {way.intoGone && <p>Folded into a way that was removed</p>}
              {way.moment === 'review' && (
                <p>
                  {way.state === 'pinned'
                    ? 'The Implementer does this with its own change, after Shellie’s check and before the review.'
                    : 'The Implementer does this before the review only while it is a rule.'}
                </p>
              )}
              {way.loose && (
                <p>
                  This page is not written as numbered steps, so only the
                  Implementer gets it, as one step. Open Change and save it to
                  put that right.
                </p>
              )}
              <div className="brain-way-figures">
                <UsedIn record={way.record} />
                <Figures figures={way.figures} />
                {merged.length > 0 && (
                  <p className="muted small">
                    <span>{also}</span>
                    <HelpTip label={also}>
                      <p>
                        These ways were folded into this one. The tasks they
                        were seen and used in count for it too.
                      </p>
                      <ul>
                        {merged.map((w) => (
                          <li key={w.page}>
                            <Worded text={whenLine(w)} />
                          </li>
                        ))}
                      </ul>
                    </HelpTip>
                  </p>
                )}
                <SeenIn tasks={way.seenIn} />
              </div>
              <div className="brain-ways-line">
                {way.state === 'removed' ? (
                  button('Put back', () => set('ways-put-back', null))
                ) : (
                  <>
                    {way.state === 'pinned'
                      ? button('Make it an idea again', () =>
                          set('ways-unpin', null),
                        )
                      : button('Make it a rule', () =>
                          set('ways-pin', 'pinned'),
                        )}
                    {button('Change', () => !busy && onDraft({}), change)}
                    {button('Remove', () => set('ways-remove', 'removed'))}
                  </>
                )}
              </div>
            </>
          )}
          {error && (
            <p className="brain-error small" role="alert">
              {error}
            </p>
          )}
        </div>
      )}
    </li>
  );
});
