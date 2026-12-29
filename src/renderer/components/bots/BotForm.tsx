import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { BOT_NAME_MAX, type BotText } from '../../../shared/botAsk';
import {
  BOT_TAGS_MAX,
  MENU_READS,
  MENU_STARTS,
  MENU_WRITES,
  START_MENU,
  WRITE_MENU,
  fitBlocks,
  menuFor,
  readMenu,
  tagOf,
  type DraftField,
  type DraftProblem,
  type MenuWrite,
} from '../../../shared/botMenu';
import {
  BOT_CREATURES,
  FACE_NAMES,
  blockChanges,
  blocksOf,
  type BotBlocks,
  type BotCreature,
  type BotRead,
  type BotStart,
} from '../../../shared/bots';
import type { BotCard } from '../../../shared/botView';
import { api } from '../../api';
import type { BotQuestion } from '../../store';
import { BotAvatar } from './BotAvatar';
import { inWords } from './botWords';
import { botError } from './useBotActions';
import { useTrackerWords } from './useBots';

/** How long after the last key a change is kept on this computer. */
const KEEP_AFTER_MS = 400;

/** A bot as its card has it: the draft when there is one, else its page. */
const textOfCard = (card: BotCard): BotText =>
  card.draft?.text ?? {
    name: card.bot.name,
    job: card.bot.job,
    blocks: blocksOf(card.bot),
  };

/**
 * A bot's form: what the person sees is theirs while they type, and is kept as the bot's draft a moment after the
 * last change. What changes the draft elsewhere (an ask's answer, Undo, Discard) is taken over when nothing typed
 * here is still on its way.
 */
export function useBotForm(project: string, card: BotCard) {
  const shown = textOfCard(card);
  const [text, setText] = useState<BotText>(shown);
  const [error, setError] = useState<string | null>(null);
  /** What main has, as far as this form knows. */
  const kept = useRef<BotText>(shown);
  const latest = useRef<BotText>(shown);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sending = useRef<Promise<void> | null>(null);
  const botId = card.bot.id;

  /** Sends what is typed now; throws when it could not be kept, so a caller that needs it kept stops. */
  const send = useCallback(async (): Promise<void> => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    // One at a time, each with what is typed by then.
    while (sending.current) await sending.current;
    const now = latest.current;
    if (same(now, kept.current)) return;
    const going = api()
      .invoke('bot:draftEdit', project, botId, now)
      .then(() => {
        kept.current = now;
        setError(null);
      })
      .finally(() => {
        sending.current = null;
      });
    // Who waits for it only waits: the failure is the sender's to say.
    sending.current = going.catch(() => undefined);
    await going;
  }, [project, botId]);
  /** Kept while typing: a failure is said on the form. */
  const keep = useCallback(
    () => void send().catch((e: unknown) => setError(botError(e))),
    [send],
  );

  const change = useCallback(
    (next: BotText) => {
      latest.current = next;
      setText(next);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(keep, KEEP_AFTER_MS);
    },
    [keep],
  );

  // The draft changed where this form did not change it: show that, unless something typed here still has to go.
  const shownKey = JSON.stringify(shown);
  useEffect(() => {
    const from: BotText = JSON.parse(shownKey);
    if (same(from, kept.current)) return;
    const typing = timer.current !== null || sending.current !== null;
    kept.current = from;
    if (typing) return;
    latest.current = from;
    setText(from);
  }, [shownKey]);

  // What was typed last is kept when the page is left.
  useEffect(
    () => () => {
      if (timer.current) keep();
    },
    [keep],
  );

  return { text, change, error, flush: send };
}

/** The same bot to the letter: the order of its parts and a space in its name count, so nothing typed is swallowed. */
const same = (a: BotText, b: BotText): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

/** What is wrong with a part of the form, said beside it. */
export const Problem = ({
  problems,
  field,
}: {
  problems: DraftProblem[];
  field: DraftField[];
}) => {
  // What is only still empty is said once, where the bot is added.
  const mine = problems.filter((p) => field.includes(p.field) && !p.empty);
  if (mine.length === 0) return null;
  return (
    <p className="bot-form-problem small" role="status">
      {mine.map((p) => p.why).join('. ')}
    </p>
  );
};

/** One question of the form: its number and words as its name, and what it is about under them. */
export function Question({
  n,
  title,
  sub,
  q,
  className = '',
  children,
}: {
  n: number;
  title: string;
  sub?: string;
  /** The question Change on the cockpit opens the form on. */
  q?: BotQuestion;
  className?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <fieldset
      className={`card bot-q ${className}`}
      aria-labelledby={id}
      data-q={q}
    >
      <legend id={id} className="bot-q-title">
        {n}. {title}
      </legend>
      {sub && <p className="muted small bot-q-sub">{sub}</p>}
      {children}
    </fieldset>
  );
}

/** One thing on the menu: ticked, free to tick, or always there. */
function Option({
  type,
  group,
  name,
  what,
  checked,
  always = false,
  disabled,
  onChange,
}: {
  type: 'radio' | 'checkbox';
  group: string;
  name: string;
  what: string;
  checked: boolean;
  /** Part of every bot of this start: shown ticked, not to untick. */
  always?: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <label className="bot-opt">
      <input
        type={type}
        name={group}
        checked={checked}
        disabled={disabled || always}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="bot-opt-words">
        <span className="bot-opt-name">
          {name}
          {always && <span className="tag tag-muted">Always</span>}
        </span>
        <span className="muted small">{what}</span>
      </span>
    </label>
  );
}

function Tags({
  tags,
  disabled,
  onChange,
}: {
  tags: string[];
  disabled: boolean;
  onChange: (tags: string[]) => void;
}) {
  const [typed, setTyped] = useState('');
  const add = () => {
    const tag = tagOf(typed);
    setTyped('');
    if (tag !== '' && !tags.includes(tag)) onChange([...tags, tag]);
  };
  const full = tags.length >= BOT_TAGS_MAX;
  return (
    <div className="bot-form-tags">
      {tags.length > 0 && (
        <ul className="bot-form-taglist" aria-label="The tags it may set">
          {tags.map((t) => (
            <li key={t} className="tag tag-muted">
              {t}
              <button
                type="button"
                className="bot-form-untag"
                aria-label={`Remove the tag ${t}`}
                disabled={disabled}
                onClick={() => onChange(tags.filter((x) => x !== t))}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="bot-form-tagadd">
        <input
          className="field"
          aria-label="A tag the bot may set"
          placeholder={full ? 'No more tags fit' : 'needs-review'}
          value={typed}
          disabled={disabled || full}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',') {
              e.preventDefault();
              add();
            }
          }}
          onBlur={add}
        />
        <button
          type="button"
          className="btn btn-sm"
          disabled={disabled || full || tagOf(typed) === ''}
          onClick={add}
        >
          Add tag
        </button>
      </div>
      <span className="muted small">
        The bot may set these tags and no others. It never removes a tag a
        person set.
      </span>
    </div>
  );
}

/**
 * Questions 2 to 4 of a bot's form: when it starts, what it may read and what it writes. Each shows what its start
 * can have and nothing else: what the start always has is ticked and fixed, and a write that is the only one possible
 * is said, not offered. `at`: the question that takes the focus first.
 */
export function BotForm({
  text,
  onChange,
  problems,
  disabled,
  at,
}: {
  text: BotText;
  onChange: (next: BotText) => void;
  problems: DraftProblem[];
  /** While an ask is being worked on: its answer would land on another text than the one typed. */
  disabled: boolean;
  at?: BotQuestion;
}) {
  const words = useTrackerWords();
  const blocks = text.blocks as BotBlocks;
  const menu = menuFor(blocks.starts);
  const own = useRef<HTMLDivElement>(null);
  /** What the last start picked here took away, for that start. */
  const [fell, setFell] = useState<{ starts: BotStart; lines: string[] }>();
  useEffect(() => {
    if (!at) return;
    const q = own.current?.querySelector<HTMLElement>(`[data-q="${at}"]`);
    q?.scrollIntoView?.({ block: 'start' });
    const input =
      q?.querySelector<HTMLInputElement>('input:checked:not(:disabled)') ??
      q?.querySelector<HTMLInputElement>('input:not(:disabled)');
    input?.focus({ preventScroll: true });
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once, where the page opened
  }, []);
  const set = (b: Partial<BotBlocks>) =>
    onChange({ ...text, blocks: { ...blocks, ...b } });
  const toggle = <T extends string>(list: readonly T[], x: T, on: boolean) =>
    on ? [...list.filter((y) => y !== x), x] : list.filter((y) => y !== x);
  // What the start always has comes first, then what may be added to it.
  const first = (fit: string) => (fit === 'always' ? 0 : 1);
  const reads = MENU_READS.filter((r) => menu.reads[r] !== 'no').sort(
    (a, b) => first(menu.reads[a]) - first(menu.reads[b]),
  );
  const writes = MENU_WRITES.filter((w) => menu.writes[w] !== 'no').sort(
    (a, b) => first(menu.writes[a]) - first(menu.writes[b]),
  );
  const lost = fell?.starts === blocks.starts ? fell.lines : [];
  return (
    <div className="bot-qs" ref={own}>
      <Question
        n={2}
        q="starts"
        title="When should it start?"
        sub="A bot runs once on each thing it starts on."
      >
        <div className="bot-q-opts">
          {MENU_STARTS.map((s) => (
            <Option
              key={s}
              type="radio"
              group="bot-starts"
              name={inWords(START_MENU[s].name, words)}
              what={inWords(START_MENU[s].when, words)}
              checked={blocks.starts === s}
              disabled={disabled}
              onChange={(on) => {
                if (!on) return;
                const next = fitBlocks(blocks, s);
                setFell({
                  starts: s,
                  lines: blockChanges(blocks, next)
                    .filter((c) => !c.more)
                    .map((c) => inWords(c.text, words)),
                });
                onChange({ ...text, blocks: next });
              }}
            />
          ))}
        </div>
        {lost.length > 0 && (
          <div className="bot-form-problem small" role="status">
            <span>What a bot of this start cannot have was taken out:</span>
            <ul className="bot-form-todo">
              {lost.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          </div>
        )}
      </Question>

      <Question
        n={3}
        q="reads"
        title="What may it read?"
        sub="Give it no more than the job needs. It cannot use the web or run commands."
      >
        <div className="bot-q-opts">
          {reads.map((r: BotRead) => {
            const m = readMenu(r, blocks.starts);
            return (
              <Option
                key={r}
                type="checkbox"
                group="bot-reads"
                name={inWords(m.name, words)}
                what={inWords(m.what, words)}
                checked={blocks.reads.includes(r)}
                always={menu.reads[r] === 'always'}
                disabled={disabled}
                onChange={(on) => set({ reads: toggle(blocks.reads, r, on) })}
              />
            );
          })}
        </div>
      </Question>

      <Question
        n={4}
        q="writes"
        title="What does it write?"
        sub="All a bot ever changes. It never touches fields, state or code on a branch."
      >
        {writes.length === 1 ? (
          <p className="bot-q-one">
            <strong>{inWords(WRITE_MENU[writes[0]].name, words)}</strong>
            <span className="muted small">
              {inWords(WRITE_MENU[writes[0]].what, words)}
            </span>
          </p>
        ) : (
          <div className="bot-q-opts">
            {writes.map((w: MenuWrite) => (
              <div key={w} className="bot-opt-with">
                <Option
                  type="checkbox"
                  group="bot-writes"
                  name={inWords(WRITE_MENU[w].name, words)}
                  what={inWords(WRITE_MENU[w].what, words)}
                  checked={blocks.writes.includes(w)}
                  always={menu.writes[w] === 'always'}
                  disabled={disabled}
                  onChange={(on) => {
                    const next = toggle(blocks.writes, w, on);
                    set({
                      writes: next,
                      tags: next.includes('tags') ? blocks.tags : [],
                    });
                  }}
                />
                {w === 'tags' && blocks.writes.includes('tags') && (
                  <>
                    <Tags
                      tags={blocks.tags}
                      disabled={disabled}
                      onChange={(tags) => set({ tags })}
                    />
                    <Problem problems={problems} field={['tags']} />
                  </>
                )}
              </div>
            ))}
          </div>
        )}
        <Problem problems={problems} field={['writes', 'blocks']} />
      </Question>
    </div>
  );
}

/** The bot's name: its comments are signed with it. */
export function NameField({
  text,
  onChange,
  problems,
  disabled,
}: {
  text: BotText;
  onChange: (next: BotText) => void;
  problems: DraftProblem[];
  disabled: boolean;
}) {
  return (
    <div className="bot-form-field">
      <label htmlFor="bot-form-name" className="bot-form-title">
        Name
      </label>
      <input
        id="bot-form-name"
        className="field"
        value={text.name}
        maxLength={BOT_NAME_MAX}
        placeholder="Duplicate finder"
        disabled={disabled}
        onChange={(e) => onChange({ ...text, name: e.target.value })}
      />
      <span className="muted small">
        Its comments are signed with this name.
      </span>
      <Problem problems={problems} field={['name']} />
    </div>
  );
}

/** The bot's face: how the team knows it. A face another bot of the project has is not offered. */
export function FacePicker({
  text,
  onChange,
  facesTaken,
  disabled,
}: {
  text: BotText;
  onChange: (next: BotText) => void;
  /** The faces the project's other bots have. */
  facesTaken: readonly BotCreature[];
  disabled: boolean;
}) {
  const blocks = text.blocks as BotBlocks;
  const allTaken = BOT_CREATURES.every((c) => facesTaken.includes(c));
  return (
    <fieldset className="bot-form-face" aria-label="Its face">
      <legend className="bot-form-title">Its face</legend>
      <div className="bot-form-faces">
        {BOT_CREATURES.map((c) => {
          const taken =
            !allTaken && facesTaken.includes(c) && c !== blocks.creature;
          return (
            <label
              key={c}
              className={`bot-face${blocks.creature === c ? ' is-on' : ''}${taken ? ' is-off' : ''}`}
              title={
                taken
                  ? 'Another bot of this project has this face'
                  : FACE_NAMES[c]
              }
            >
              <input
                type="radio"
                name="bot-face"
                aria-label={taken ? `${FACE_NAMES[c]}, taken` : FACE_NAMES[c]}
                checked={blocks.creature === c}
                disabled={disabled || taken}
                onChange={() =>
                  onChange({ ...text, blocks: { ...blocks, creature: c } })
                }
              />
              <BotAvatar creature={c} size={32} dim={taken} />
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
