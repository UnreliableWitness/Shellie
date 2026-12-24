import { useEffect, useRef, useState } from 'react';
import { plural } from '../../../../shared/text';
import { WAY_LIMITS, type WayRow } from '../../../../shared/ways';
import { api } from '../../../api';
import { HelpTip } from '../../ui/HelpTip';
import { useWaysAct } from './useWays';

/** One way of working: when it applies, what to do, where it was seen, and what a person can do with it. */
export function WayCard({
  brainId,
  way,
  reload,
  onLeave,
}: {
  brainId: string;
  way: WayRow;
  reload: () => void;
  /** The card is about to leave its section (`true`), or stays after all. */
  onLeave: (leaves: boolean) => void;
}) {
  const [editing, setEditing] = useState(false);
  const { busy, error, run } = useWaysAct(reload);
  const change = useRef<HTMLButtonElement>(null);
  const edited = useRef(false);
  // Back from the words to the button that opened them.
  useEffect(() => {
    if (!editing && edited.current) change.current?.focus();
    edited.current = editing;
  }, [editing]);

  const set = (
    action: 'ways-pin' | 'ways-unpin' | 'ways-remove' | 'ways-put-back',
    to: 'pinned' | 'removed' | null,
  ) => {
    if (busy) return;
    onLeave(true);
    void run(action, () =>
      api().invoke('brain:ways:set', brainId, way.page, to),
    ).then((ok) => {
      if (!ok) onLeave(false);
    });
  };
  const button = (
    label: string,
    onClick: () => void,
    { quiet = false, ref }: { quiet?: boolean; ref?: typeof change } = {},
  ) => (
    <button
      ref={ref}
      type="button"
      className={`btn btn-sm${quiet ? ' btn-ghost' : ''}`}
      // Not `disabled`: that would take the keyboard off the card.
      aria-disabled={busy !== null || undefined}
      onClick={onClick}
    >
      {label}
    </button>
  );

  return (
    <li className="brain-way" aria-label={way.title} tabIndex={-1}>
      {editing ? (
        <WayWords
          way={way}
          busy={busy !== null}
          onCancel={() => setEditing(false)}
          onSave={(words) =>
            void run('ways-change', () =>
              api().invoke('brain:ways:save', brainId, way.page, words),
            ).then((ok) => {
              if (ok) setEditing(false);
            })
          }
        />
      ) : (
        <>
          <strong>{way.when}</strong>
          <p>{way.do}</p>
          <div className="brain-way-foot">
            <span className="muted small brain-way-seen">
              <SeenIn way={way} />
            </span>
            {way.state === 'removed' ? (
              button('Put back', () => set('ways-put-back', null))
            ) : (
              <>
                {way.state === 'pinned'
                  ? button('Unpin', () => set('ways-unpin', null))
                  : button('Pin', () => set('ways-pin', 'pinned'))}
                {button('Change', () => !busy && setEditing(true), {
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
}

function SeenIn({ way }: { way: WayRow }) {
  const seen = `Seen in ${plural(way.seenIn.length, 'task')}`;
  return (
    <>
      <span>{seen}</span>
      <HelpTip label={seen}>
        <p>
          How many different tasks a person asked their agent for this in. Tasks
          of bots are not counted.
        </p>
        {way.seenIn.length > 0 && (
          <ul>
            {way.seenIn.map((s) => (
              <li key={s.work}>{s.title}</li>
            ))}
          </ul>
        )}
      </HelpTip>
    </>
  );
}

/** The words of a way, changed in place. */
function WayWords({
  way,
  busy,
  onSave,
  onCancel,
}: {
  way: WayRow;
  busy: boolean;
  onSave: (words: { when: string; do: string }) => void;
  onCancel: () => void;
}) {
  const [when, setWhen] = useState(way.when);
  const [what, setWhat] = useState(way.do);
  const first = useRef<HTMLTextAreaElement>(null);
  useEffect(() => first.current?.focus(), []);
  return (
    <form
      className="brain-way-words"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ when: when.trim(), do: what.trim() });
      }}
    >
      <label>
        <span className="small muted">When</span>
        <textarea
          ref={first}
          className="field"
          rows={2}
          maxLength={WAY_LIMITS.when}
          value={when}
          onChange={(e) => setWhen(e.target.value)}
        />
      </label>
      <label>
        <span className="small muted">What to do</span>
        <textarea
          className="field"
          rows={4}
          maxLength={WAY_LIMITS.do}
          value={what}
          onChange={(e) => setWhat(e.target.value)}
        />
      </label>
      <div className="brain-way-foot">
        <button
          type="submit"
          className="btn btn-sm btn-primary"
          disabled={!when.trim() || !what.trim()}
          aria-disabled={busy || undefined}
        >
          Save
        </button>
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          onClick={onCancel}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
