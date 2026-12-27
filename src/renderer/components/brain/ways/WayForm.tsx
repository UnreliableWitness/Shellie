import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  type RefObject,
} from 'react';
import {
  momentOf,
  WAY_LIMITS,
  WAY_MOMENTS,
  type WayWords,
} from '../../../../shared/ways';
import { HelpTip } from '../../ui/HelpTip';
import {
  cleanWords,
  emptyStep,
  lacking,
  MOMENT_WORDS,
  NO_MOMENT,
  type DraftStep,
  type WayDraft,
} from './wayWords';

/** How near its limit a text is before its length shows. */
const COUNT_FROM = 20;

/** The button that opened a form: the keyboard goes back to it when the form closes. */
export function useOpener(
  editing: boolean,
): RefObject<HTMLButtonElement | null> {
  const opener = useRef<HTMLButtonElement>(null);
  const edited = useRef(false);
  useEffect(() => {
    if (!editing && edited.current && document.activeElement === document.body)
      opener.current?.focus();
    edited.current = editing;
  }, [editing]);
  return opener;
}

/** The words of a way, changed in place: when, its steps in order, and how it ends well. */
export function WayForm({
  draft,
  onDraft,
  labelledBy,
  busy = false,
  save = 'Save',
  needs,
  onSave,
  onCancel,
}: {
  draft: WayDraft;
  onDraft: (patch: Partial<WayDraft>) => void;
  /** The id of the heading of the way it changes. */
  labelledBy: string;
  busy?: boolean;
  /** What the button that keeps the words says. */
  save?: string;
  /** What these words lack still, besides what every way needs; null: nothing. */
  needs?: (words: WayWords) => string | null;
  onSave: (words: WayWords) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const find = <T extends HTMLElement>(at: string) =>
    form.current?.querySelector<T>(`[data-at="${at}"]`);
  const opened = useRef(draft.at);
  // The cursor starts in "When"; after a move to another section it goes on where it was.
  useEffect(() => {
    const { field, caret } = opened.current;
    const el = find<HTMLTextAreaElement>(field);
    if (!el || document.activeElement !== document.body) return;
    el.focus();
    const at = caret ?? el.value.length;
    el.setSelectionRange(at, at);
  }, []);
  /** Where the keyboard goes once the steps are drawn again: a row that moves or goes takes it along. */
  const next = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (next.current === null) return;
    find(next.current)?.focus();
    next.current = null;
  }, [draft.steps]);

  const { steps } = draft;
  const setSteps = (to: DraftStep[], focus: string) => {
    next.current = focus;
    onDraft({ steps: to });
  };
  const patch = (key: number, over: Partial<DraftStep>) => ({
    steps: steps.map((s) => (s.key === key ? { ...s, ...over } : s)),
  });
  const move = (i: number, by: -1 | 1) => {
    const to = [...steps];
    if (!to[i + by]) return;
    [to[i], to[i + by]] = [to[i + by], to[i]];
    setSteps(to, `${by < 0 ? 'up' : 'down'}:${steps[i].key}`);
  };
  const remove = (i: number) => {
    const to = steps.filter((_, j) => j !== i);
    if (!to.length) to.push({ ...emptyStep([]), key: steps[i].key });
    const after = to.length < steps.length ? to[i] : to[0];
    setSteps(to, after ? `do:${after.key}` : 'add');
  };
  const add = () => {
    const step = emptyStep(steps);
    setSteps([...steps, step], `do:${step.key}`);
  };

  /** `onDraft`, with where the cursor is after it: the browser's own word on that then changes nothing more. */
  const typed = (
    at: string,
    el: HTMLTextAreaElement,
    over: (value: string) => Partial<WayDraft>,
  ) =>
    onDraft({ ...over(el.value), at: { field: at, caret: el.selectionEnd } });

  const field = (
    at: string,
    label: string,
    value: string,
    max: number,
    over: (value: string) => Partial<WayDraft>,
    { name, rows = 2 }: { name?: string; rows?: number } = {},
  ) => {
    const near = value.length >= max - COUNT_FROM;
    const count = `${id}-${at}`;
    return (
      <label>
        <span className="small muted">{label}</span>
        <textarea
          data-at={at}
          className="field"
          aria-label={name ?? label}
          aria-describedby={near ? count : undefined}
          rows={rows}
          maxLength={max}
          value={value}
          onChange={(e) => typed(at, e.currentTarget, over)}
          onSelect={(e) => {
            const caret = e.currentTarget.selectionEnd;
            if (draft.at.field !== at || draft.at.caret !== caret)
              onDraft({ at: { field: at, caret } });
          }}
        />
        {near && (
          <span id={count} className="small muted">
            {`${value.length} of ${max} characters`}
          </span>
        )}
      </label>
    );
  };
  const lacks = lacking(draft) ?? needs?.(draft) ?? null;

  return (
    <form
      ref={form}
      className="brain-way-words"
      aria-labelledby={labelledBy}
      onSubmit={(e) => {
        e.preventDefault();
        if (!lacks) onSave(cleanWords(draft));
      }}
    >
      {field('when', 'When', draft.when, WAY_LIMITS.when, (when) => ({
        when,
      }))}
      <div>
        <div className="brain-way-label">
          <label className="small muted" htmlFor={`${id}-moment`}>
            When agents get it
          </label>
          <HelpTip label="When agents get it">
            <p>
              With a moment, every task gets the way when it comes to that
              point, whatever its work item is about. Pick one for a habit, such
              as how you write a test.
            </p>
            <p>
              Without one, a task gets it when its work item is about the same
              thing.
            </p>
          </HelpTip>
        </div>
        <select
          id={`${id}-moment`}
          data-at="moment"
          className="field"
          value={draft.moment ?? ''}
          onChange={(e) =>
            onDraft({ moment: momentOf(e.currentTarget.value) ?? null })
          }
        >
          <option value="">{NO_MOMENT}</option>
          {WAY_MOMENTS.map((m) => (
            <option key={m} value={m}>
              {MOMENT_WORDS[m]}
            </option>
          ))}
        </select>
      </div>
      <p className="muted small">
        Put a command, a path or an address between backticks (`). Tick
        &ldquo;Reaches another system&rdquo; for a step that uses something
        outside the project&apos;s repositories. The Implementer does it too;
        the bots that only read leave it out.
      </p>
      {steps.map((s, i) => {
        const n = i + 1;
        const button = (
          at: string,
          label: string,
          onClick: () => void,
          off = false,
        ) => (
          <button
            type="button"
            data-at={`${at}:${s.key}`}
            className="btn btn-sm btn-ghost"
            aria-label={`${label} step ${n}`}
            // Not `disabled`: a step that reached the end keeps the keyboard.
            aria-disabled={off || undefined}
            onClick={onClick}
          >
            {label}
          </button>
        );
        return (
          <div
            key={s.key}
            role="group"
            aria-label={`Step ${n}`}
            className="brain-way-step"
          >
            <div className="brain-way-foot">
              <strong className="brain-way-seen">{`Step ${n}`}</strong>
              {button('up', 'Move up', () => move(i, -1), i === 0)}
              {button(
                'down',
                'Move down',
                () => move(i, 1),
                n === steps.length,
              )}
              {button('remove', 'Remove', () => remove(i))}
            </div>
            {field(
              `do:${s.key}`,
              'What to do',
              s.do,
              WAY_LIMITS.step,
              (what) => patch(s.key, { do: what }),
              { name: `Step ${n}: what to do` },
            )}
            {field(
              `needs:${s.key}`,
              'Needs',
              s.needs,
              WAY_LIMITS.needs,
              (needs) => patch(s.key, { needs }),
              { name: `Step ${n}: needs` },
            )}
            <label className="checkbox">
              <input
                type="checkbox"
                aria-label={`Step ${n}: reaches another system`}
                checked={s.outside}
                onChange={(e) =>
                  onDraft(patch(s.key, { outside: e.target.checked }))
                }
              />
              Reaches another system
            </label>
          </div>
        );
      })}
      <div>
        <button
          type="button"
          data-at="add"
          className="btn btn-sm"
          disabled={steps.length >= WAY_LIMITS.steps}
          onClick={add}
        >
          Add step
        </button>
      </div>
      <div>
        <div className="brain-way-label">
          <label className="small muted" htmlFor={`${id}-example`}>
            A good example (optional)
          </label>
          <HelpTip label="A good example">
            <p>
              A file that shows how it should look, by its path in its
              repository. Agents read it first and follow its shape. A task
              whose branch does not have the file gets the way without it.
            </p>
          </HelpTip>
        </div>
        <input
          type="text"
          id={`${id}-example`}
          data-at="example"
          className="field"
          placeholder="src/orders/orders.test.ts"
          spellCheck={false}
          value={draft.example}
          onChange={(e) => onDraft({ example: e.currentTarget.value })}
        />
      </div>
      {field('ends', 'Ends well when', draft.ends, WAY_LIMITS.ends, (ends) => ({
        ends,
      }))}
      {lacks && (
        <p id={`${id}-lacks`} className="muted small">
          {lacks}
        </p>
      )}
      <div className="brain-way-foot">
        <button
          type="submit"
          className="btn btn-sm btn-primary"
          disabled={lacks !== null}
          aria-describedby={lacks ? `${id}-lacks` : undefined}
          aria-disabled={busy || undefined}
        >
          {save}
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
