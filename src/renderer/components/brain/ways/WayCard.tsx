import { useEffect, useId, useRef } from 'react';
import { plural } from '../../../../shared/text';
import {
  WAY_LIMITS,
  whenOf,
  type WayRow,
  type WayStep,
} from '../../../../shared/ways';
import { api } from '../../../api';
import { HelpTip } from '../../ui/HelpTip';
import { useWaysAct } from './useWays';

/** A way's heading: the sentence its `when` completes. */
export const whenLine = (w: { when: string; title: string }): string => {
  const when = whenOf(w.when);
  return when ? `When ${when}` : w.title;
};

/** What to do, as the one field of the words shows it. */
export const doLine = (w: { steps: WayStep[] }): string =>
  w.steps.map((s) => s.do).join(' ');

/** Words being changed, and where the cursor is in them (`caret` null: at the end). */
export type WayDraft = {
  when: string;
  do: string;
  at: { field: 'when' | 'do'; caret: number | null };
};

/** One way of working: when it applies, what to do, where it was seen, and what a person can do with it. */
export function WayCard({
  brainId,
  way,
  draft,
  onDraft,
  reread,
  onLeave,
}: {
  brainId: string;
  way: WayRow;
  /** The words being changed; null when they are not. */
  draft: WayDraft | null;
  /** Changes the draft, or starts one; null ends it. */
  onDraft: (patch: Partial<WayDraft> | null) => void;
  reread: () => Promise<void>;
  /** The card is about to leave its section (`true`), or stays after all. */
  onLeave: (leaves: boolean) => void;
}) {
  const editing = draft !== null;
  const { busy, error, run, clear } = useWaysAct(reread);
  const id = useId();
  const change = useRef<HTMLButtonElement>(null);
  const edited = useRef(false);
  // Back from the words to the button that opened them.
  useEffect(() => {
    if (!editing && edited.current && document.activeElement === document.body)
      change.current?.focus();
    edited.current = editing;
  }, [editing]);
  // The ways were read again and the card is still here: it does not leave. (One that left is unmounted by now.)
  const was = useRef(busy);
  useEffect(() => {
    if (was.current && !busy) onLeave(false);
    was.current = busy;
  }, [busy, onLeave]);

  const set = (
    action: 'ways-pin' | 'ways-unpin' | 'ways-remove' | 'ways-put-back',
    to: 'pinned' | 'removed' | null,
  ) => {
    if (busy) return;
    onLeave(true);
    void run(action, () =>
      api().invoke('brain:ways:set', brainId, way.page, to),
    );
  };
  const button = (
    label: string,
    onClick: () => void,
    { quiet = false, ref }: { quiet?: boolean; ref?: typeof change } = {},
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

  return (
    <li
      className="brain-way"
      aria-labelledby={draft ? undefined : id}
      aria-label={draft ? whenLine(way) : undefined}
      tabIndex={-1}
    >
      {draft ? (
        <WayWords
          draft={draft}
          onDraft={onDraft}
          busy={busy !== null}
          onCancel={() => {
            clear();
            onDraft(null);
          }}
          onSave={(words) =>
            void run('ways-change', () =>
              api().invoke('brain:ways:save', brainId, way.page, {
                when: words.when,
                // One field for all steps: they stay as they are unless it was changed.
                steps:
                  words.do === doLine(way).trim()
                    ? way.steps
                    : [{ do: words.do, needs: '', outside: false }],
                ends: way.ends,
              }),
            ).then((ok) => {
              if (ok) onDraft(null);
            })
          }
        />
      ) : (
        <>
          <h3 id={id}>{whenLine(way)}</h3>
          <p>{doLine(way)}</p>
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
  draft,
  onDraft,
  busy,
  onSave,
  onCancel,
}: {
  draft: WayDraft;
  onDraft: (patch: Partial<WayDraft>) => void;
  busy: boolean;
  onSave: (words: { when: string; do: string }) => void;
  onCancel: () => void;
}) {
  const when = useRef<HTMLTextAreaElement>(null);
  const what = useRef<HTMLTextAreaElement>(null);
  const opened = useRef(draft.at);
  // The cursor starts in "When"; after a move to another section it goes on where it was.
  useEffect(() => {
    const { field, caret } = opened.current;
    const el = (field === 'when' ? when : what).current;
    if (!el || document.activeElement !== document.body) return;
    el.focus();
    const at = caret ?? el.value.length;
    el.setSelectionRange(at, at);
  }, []);
  const words = { when: whenOf(draft.when), do: draft.do.trim() };
  return (
    <form
      className="brain-way-words"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(words);
      }}
    >
      <label>
        <span className="small muted">When</span>
        <textarea
          ref={when}
          className="field"
          rows={2}
          maxLength={WAY_LIMITS.when}
          value={draft.when}
          onChange={(e) => onDraft({ when: e.target.value })}
          onSelect={(e) =>
            onDraft({
              at: { field: 'when', caret: e.currentTarget.selectionEnd },
            })
          }
        />
      </label>
      <label>
        <span className="small muted">What to do</span>
        <textarea
          ref={what}
          className="field"
          rows={4}
          maxLength={WAY_LIMITS.step}
          value={draft.do}
          onChange={(e) => onDraft({ do: e.target.value })}
          onSelect={(e) =>
            onDraft({
              at: { field: 'do', caret: e.currentTarget.selectionEnd },
            })
          }
        />
      </label>
      <div className="brain-way-foot">
        <button
          type="submit"
          className="btn btn-sm btn-primary"
          disabled={!words.when || !words.do}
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
