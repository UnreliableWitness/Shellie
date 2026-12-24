import { memo, useEffect, useId, useRef, type Ref } from 'react';
import { plural } from '../../../../shared/text';
import type { WayRow, WayState } from '../../../../shared/ways';
import { api } from '../../../api';
import { HelpTip } from '../../ui/HelpTip';
import { useWayDraft } from './lookStore';
import { useWaysAct } from './useWays';
import { useOpener, WayForm } from './WayForm';
import { Figures, SeenIn, UsedIn, Worded, WayText } from './WayText';
import { stateLine, whenLine } from './wayWords';

const STATE_TAG: Record<WayState, string> = {
  pinned: 'tag-muted',
  proven: 'tag-green',
  costly: 'tag-warn',
  trying: 'tag-muted',
  doubtful: 'tag-warn',
  removed: 'tag-muted',
};

/** One way of working: when it applies, how sure it is, its steps, how it ends well, where it was seen, and what a person can do with it. */
export const WayCard = memo(function WayCard({
  brainId,
  way,
  into,
  merged,
  at,
  reread,
  onLeave,
}: {
  brainId: string;
  way: WayRow;
  /** The way this one was folded into; null when it was not. */
  into: WayRow | null;
  /** The ways folded into this one. */
  merged: WayRow[];
  /** Its place in its section. */
  at: number;
  reread: () => Promise<void>;
  /** The card is about to leave its section (`true`), or stays after all. */
  onLeave: (way: WayRow, at: number, leaves: boolean) => void;
}) {
  const [draft, onDraft] = useWayDraft(brainId, way.page, way);
  const { busy, error, run, clear } = useWaysAct(reread);
  const id = useId();
  const change = useOpener(draft !== null);
  // The ways were read again and the card is still here: it does not leave. (One that left is unmounted by now.)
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
    {
      quiet = false,
      ref,
    }: { quiet?: boolean; ref?: Ref<HTMLButtonElement> } = {},
  ) => (
    <button
      ref={ref}
      type="button"
      aria-describedby={id}
      className={`btn btn-sm${quiet ? ' btn-ghost' : ''}`}
      // Not `disabled`: that would take the keyboard off the card.
      aria-disabled={busy !== null || undefined}
      onClick={onClick}
    >
      {label}
    </button>
  );

  const also = `Also counts what was seen of ${plural(merged.length, 'other way')}`;
  return (
    <li className="brain-way" aria-labelledby={id} tabIndex={-1}>
      <h3 id={id}>
        <Worded text={whenLine(way)} />
      </h3>
      <p>
        <span className={`tag ${STATE_TAG[way.state]} brain-way-state`}>
          {stateLine(way)}
        </span>
      </p>
      {way.state === 'doubtful' && (
        <p className="small">Change it or pin it to give it to agents again.</p>
      )}
      {into && (
        <p className="small">
          Folded into: <Worded text={whenLine(into)} />
        </p>
      )}
      {way.intoGone && (
        <p className="small">Folded into a way that was removed</p>
      )}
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
          <UsedIn record={way.record} />
          <Figures figures={way.figures} />
          {merged.length > 0 && (
            <p className="muted small">
              <span>{also}</span>
              <HelpTip label={also}>
                <p>
                  These ways were folded into this one. The tasks they were seen
                  and used in count for it too.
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
          {way.loose && (
            <p className="muted small">
              This page is not written as numbered steps, so bots do not get it.
              Open Change and save it to put that right.
            </p>
          )}
          <div className="brain-way-foot">
            <SeenIn tasks={way.seenIn} />
            {way.state === 'removed' ? (
              button('Put back', () => set('ways-put-back', null))
            ) : (
              <>
                {way.state === 'pinned'
                  ? button('Unpin', () => set('ways-unpin', null))
                  : button('Pin', () => set('ways-pin', 'pinned'))}
                {button('Change', () => !busy && onDraft({}), {
                  quiet: true,
                  ref: change,
                })}
                {button('Remove', () => set('ways-remove', 'removed'), {
                  quiet: true,
                })}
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
    </li>
  );
});
