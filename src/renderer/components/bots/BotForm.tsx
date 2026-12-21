import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';
import {
  BOT_JOB_MAX,
  BOT_NAME_MAX,
  type BotText,
} from '../../../shared/botAsk';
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
  whyNot,
  type DraftField,
  type DraftProblem,
  type MenuWrite,
} from '../../../shared/botMenu';
import {
  BOT_CREATURES,
  blocksOf,
  type BotBlocks,
  type BotCreature,
  type BotRead,
} from '../../../shared/bots';
import type { BotCard } from '../../../shared/botView';
import { api } from '../../api';
import { BotAvatar } from './BotAvatar';
import { botError } from './useBotActions';
import { useTrackerWords } from './useBots';

/** How long after the last key a change is kept on this computer. */
const KEEP_AFTER_MS = 400;

/** A bot as its card has it: the draft when there is one, else its page. */
export const textOfCard = (card: BotCard): BotText =>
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

  const send = useCallback(async (): Promise<void> => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    // One at a time, each with what is typed by then.
    while (sending.current) await sending.current;
    const now = latest.current;
    if (same(now, kept.current)) return;
    const going = api()
      .invoke('bot:draftEdit', project, botId, now)
      .then(
        () => {
          kept.current = now;
          setError(null);
        },
        (e: unknown) => setError(botError(e)),
      )
      .finally(() => {
        sending.current = null;
      });
    sending.current = going;
    await going;
  }, [project, botId]);

  const change = useCallback(
    (next: BotText) => {
      latest.current = next;
      setText(next);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void send(), KEEP_AFTER_MS);
    },
    [send],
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
      if (timer.current) void send();
    },
    [send],
  );

  return { text, change, error, flush: send };
}

/** The same bot to the letter: the order of its parts and a space in its name count, so nothing typed is swallowed. */
const same = (a: BotText, b: BotText): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

const Step = ({ n, title, sub }: { n: number; title: string; sub: string }) => (
  <legend className="bot-form-legend">
    <span className="bot-form-n" aria-hidden="true">
      {n}
    </span>
    <span className="bot-form-title">{title}</span>
    <span className="muted small">{sub}</span>
  </legend>
);

const Problem = ({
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

/** One thing on the menu: ticked, free to tick, always there, or not for this start (and why). */
function Option({
  type,
  group,
  name,
  what,
  checked,
  always = false,
  off = null,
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
  /** Why it cannot be chosen; null when it can. */
  off?: string | null;
  disabled: boolean;
  onChange: (on: boolean) => void;
}) {
  const locked = always || off !== null;
  return (
    <label className={`bot-opt${off !== null ? ' is-off' : ''}`}>
      <input
        type={type}
        name={group}
        checked={checked}
        disabled={disabled || locked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="bot-opt-words">
        <span className="bot-opt-name">
          {name}
          {always && <span className="tag tag-muted">Always</span>}
        </span>
        <span className="muted small">{off ?? what}</span>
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
 * Everything a bot is made of, to set by hand: its name, when it starts, what it may read, what it writes, its job
 * and its face. Each part shows the whole menu, with what a start always has and what it cannot have.
 */
export function BotForm({
  text,
  onChange,
  problems,
  disabled,
  facesTaken,
  jobRef,
}: {
  text: BotText;
  onChange: (next: BotText) => void;
  problems: DraftProblem[];
  /** While an ask is being worked on: its answer would land on another text than the one typed. */
  disabled: boolean;
  /** The faces the project's bots have. */
  facesTaken: readonly BotCreature[];
  jobRef: RefObject<HTMLDivElement | null>;
}) {
  const words = useTrackerWords();
  const blocks = text.blocks as BotBlocks;
  const menu = menuFor(blocks.starts);
  const set = (b: Partial<BotBlocks>) =>
    onChange({ ...text, blocks: { ...blocks, ...b } });
  const toggle = <T extends string>(list: readonly T[], x: T, on: boolean) =>
    on ? [...list.filter((y) => y !== x), x] : list.filter((y) => y !== x);
  const allTaken = BOT_CREATURES.every((c) => facesTaken.includes(c));
  return (
    <form
      className="bot-form"
      aria-label="The bot"
      onSubmit={(e) => e.preventDefault()}
    >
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

      <fieldset className="bot-form-sec">
        <Step
          n={1}
          title="When it starts"
          sub="A bot runs once on each thing it starts on."
        />
        {MENU_STARTS.map((s) => (
          <Option
            key={s}
            type="radio"
            group="bot-starts"
            name={START_MENU[s].name}
            what={START_MENU[s].when}
            checked={blocks.starts === s}
            disabled={disabled}
            onChange={(on) => {
              if (on) onChange({ ...text, blocks: fitBlocks(blocks, s) });
            }}
          />
        ))}
      </fieldset>

      <fieldset className="bot-form-sec">
        <Step
          n={2}
          title="What it may read"
          sub="Give it no more than the job needs."
        />
        {MENU_READS.map((r: BotRead) => {
          const m = readMenu(r, blocks.starts);
          return (
            <Option
              key={r}
              type="checkbox"
              group="bot-reads"
              name={m.name}
              what={m.what}
              checked={menu.reads[r] !== 'no' && blocks.reads.includes(r)}
              always={menu.reads[r] === 'always'}
              off={whyNot(blocks.starts, { read: r })}
              disabled={disabled}
              onChange={(on) => set({ reads: toggle(blocks.reads, r, on) })}
            />
          );
        })}
      </fieldset>

      <fieldset className="bot-form-sec">
        <Step
          n={3}
          title="What it writes"
          sub="All a bot ever changes. It never touches fields, state or code on a branch."
        />
        {MENU_WRITES.map((w: MenuWrite) => (
          <div key={w} className="bot-opt-with">
            <Option
              type="checkbox"
              group="bot-writes"
              name={WRITE_MENU[w].name}
              what={WRITE_MENU[w].what}
              checked={menu.writes[w] !== 'no' && blocks.writes.includes(w)}
              always={menu.writes[w] === 'always'}
              off={whyNot(blocks.starts, { write: w })}
              disabled={disabled}
              onChange={(on) => {
                const writes = toggle(blocks.writes, w, on);
                set({
                  writes,
                  tags: writes.includes('tags') ? blocks.tags : [],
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
        <Problem problems={problems} field={['writes', 'blocks']} />
      </fieldset>

      <fieldset className="bot-form-sec">
        <Step
          n={4}
          title="The job"
          sub="In your own words: what to look for, what to say, and when to say nothing."
        />
        <div ref={jobRef}>
          <textarea
            className="field bot-job-field bot-form-job"
            aria-label="The job"
            rows={10}
            maxLength={BOT_JOB_MAX}
            placeholder={`Look at every new ${words.item}.\n\nSay whether another open item asks for the same thing, and which.\n\nIf none does, say nothing.`}
            value={text.job}
            disabled={disabled}
            onChange={(e) => onChange({ ...text, job: e.target.value })}
          />
        </div>
        <Problem problems={problems} field={['job']} />
      </fieldset>

      <fieldset className="bot-form-sec">
        <Step
          n={5}
          title="Its face"
          sub="How your team knows it on the Bots page."
        />
        <div className="bot-form-faces">
          {BOT_CREATURES.map((c) => {
            const taken = !allTaken && facesTaken.includes(c);
            return (
              <label
                key={c}
                className={`bot-face${blocks.creature === c ? ' is-on' : ''}${taken ? ' is-off' : ''}`}
                title={taken ? 'Another bot of this project has this face' : c}
              >
                <input
                  type="radio"
                  name="bot-face"
                  aria-label={taken ? `${c}, taken` : c}
                  checked={blocks.creature === c}
                  disabled={disabled || taken}
                  onChange={() => set({ creature: c })}
                />
                <BotAvatar creature={c} size={40} dim={taken} />
              </label>
            );
          })}
        </div>
      </fieldset>
    </form>
  );
}
