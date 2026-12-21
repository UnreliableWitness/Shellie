import { useRef, useState, type RefObject } from 'react';
import {
  BOT_ASK_MAX,
  BOT_QUOTE_MAX,
  redoAt,
  sameText,
  savedText,
  undoAt,
  type BotAskRow,
  type BotText,
} from '../../../shared/botAsk';
import { blockChanges } from '../../../shared/bots';
import type { BotCard, BotsView } from '../../../shared/botView';
import { api } from '../../api';
import { NO_ASK_DRAFT, useStore } from '../../store';
import {
  ASK_HINT,
  AskComposer,
  AskFailed,
  AskFoot,
  AskStopped,
  AskWorking,
  tookWords,
  useSelectedQuote,
} from '../ask';
import { botError } from './useBotActions';
import { wordDiff } from './wordDiff';

/** How many asks show before "Earlier asks" opens the rest. */
const SHOWN = 3;

/** What an ask came to, first on its row: an answer that changed nothing must not read like a change. */
const CAME = {
  changed: 'Changed',
  answer: 'Not changed',
  failed: 'Could not finish',
  stopped: 'Stopped',
} as const;

/** Whether the team changed the bot's page under a draft: the draft began on another bot than the page has now. */
export function draftIsStale(
  draft: { base: BotText | null } | null,
  page: BotText,
): boolean {
  const base = draft?.base ?? null;
  return base !== null && !sameText(base, page);
}

/** What saving a draft changes of what the bot is made of: a plain line each, and that colleagues allow it again. */
export function BlockChanges({
  page,
  draft,
  base,
}: {
  page: BotText;
  draft: BotText;
  /** The page the draft began from: a part the draft left alone is saved as the page has it now. */
  base: BotText | null;
}) {
  const saved = savedText(base, draft, page);
  if (!page.blocks || !saved.blocks) return null;
  const changes = blockChanges(page.blocks, saved.blocks);
  if (changes.length === 0) return null;
  const more = changes.some((c) => c.more);
  return (
    <div
      className="bot-block-changes"
      aria-label="What the draft changes of the bot"
    >
      <ul>
        {changes.map((c) => (
          <li key={c.text} className={c.more ? 'is-more' : undefined}>
            {c.text}
          </li>
        ))}
      </ul>
      {/* What a colleague allowed is the bot as it was: any change to these parts asks for their OK again. */}
      <p className={more ? 'bot-block-more small' : 'muted small'}>
        {more ? 'This gives the bot more. ' : ''}Every colleague is asked for
        their OK again before it runs for them.
      </p>
    </div>
  );
}

/**
 * A bot's job with a draft over it: what saving would take out and put in, word by word. What the draft left alone
 * is the page's as it is now, as saving writes it.
 */
export function JobDiff({
  page,
  draft,
  base,
}: {
  page: BotText;
  draft: BotText;
  base: BotText | null;
}) {
  const saved = savedText(base, draft, page);
  return (
    <>
      {saved.name !== page.name && (
        <p className="bot-draft-name">
          <span className="muted">Name:</span> <del>{page.name}</del>{' '}
          <ins>{saved.name}</ins>
        </p>
      )}
      <BlockChanges page={page} draft={draft} base={base} />
      <div className="bot-job-text bot-job-diff" aria-label="The draft">
        {wordDiff(page.job, saved.job).map((part, i) =>
          part.kind === 'same' ? (
            <span key={i}>{part.text}</span>
          ) : part.kind === 'gone' ? (
            <del key={i}>{part.text}</del>
          ) : (
            <ins key={i}>{part.text}</ins>
          ),
        )}
      </div>
    </>
  );
}

function Row({
  a,
  undo,
  redo,
  off,
  act,
}: {
  a: BotAskRow;
  undo: boolean;
  redo: boolean;
  off: boolean;
  act: (channel: 'bot:askUndo' | 'bot:askRedo') => void;
}) {
  const changed = a.outcome === 'changed';
  return (
    <li className={`bot-ask-row${a.undone ? ' is-undone' : ''}`}>
      <p className="bot-ask-asked">
        <span className="bot-ask-text">{a.ask}</span>
        {undo && (
          <button
            type="button"
            className="btn btn-sm"
            disabled={off}
            onClick={() => act('bot:askUndo')}
          >
            Undo
          </button>
        )}
        {redo && (
          <button
            type="button"
            className="btn btn-sm"
            disabled={off}
            onClick={() => act('bot:askRedo')}
          >
            Redo
          </button>
        )}
      </p>
      {a.quote && <p className="muted small">About: “{a.quote}”</p>}
      {a.note && a.outcome !== 'failed' && (
        <p className="bot-ask-note">{a.note}</p>
      )}
      {a.outcome === 'failed' && (
        <p className="small text-red">Could not finish. {a.note}</p>
      )}
      <AskFoot
        parts={[
          a.undone ? 'Taken back' : CAME[a.outcome],
          changed && !!a.saved && !a.undone && 'saved for the team',
          a.tookMs !== null && tookWords(a.tookMs),
        ]}
      />
    </li>
  );
}

/**
 * Ask for a change to a bot, on its page: what was asked and what came of it, the ask being worked on, and the box.
 * What an ask changes is a draft on this computer; the page shows it over the job.
 */
export function BotAsk({
  project,
  view,
  card,
  scope,
  label = 'Ask for a change to this bot',
  sendLabel,
  examples = [],
  flush,
}: {
  project: string;
  view: BotsView;
  card: BotCard;
  /** Where text can be selected for an ask to be about: the job. */
  scope: RefObject<HTMLElement | null>;
  /** What the box asks, when it is not a change to a bot that is there. */
  label?: string;
  /** The send button's word. */
  sendLabel?: string;
  /** Asks to start from: each fills the box, while it is empty and nothing was asked. */
  examples?: string[];
  /** Keeps what is being typed on a form beside it: an ask, Undo and Redo are about the bot as it is typed now. */
  flush?: () => Promise<void>;
}) {
  const bot = card.bot;
  const key = `bot:${project}:${bot.id}`;
  const draft = useStore((s) => s.askDrafts[key]) ?? NO_ASK_DRAFT;
  const setDraft = useStore((s) => s.setAskDraft);
  const [sending, setSending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const own = useRef<HTMLDivElement>(null);
  const takeQuote = useSelectedQuote(scope, own, BOT_QUOTE_MAX, (quote) =>
    setDraft(key, (d) => ({ ...d, quote })),
  );

  const asks = card.draft?.asks ?? [];
  const asking = view.asking;
  const mine = asking?.botId === bot.id ? asking : null;
  const ready = card.agent.model !== null;
  const undo = mine ? -1 : undoAt(asks);
  const redo = mine ? -1 : redoAt(asks);
  // The newest ask, when it did not finish: it is offered again in place of a row.
  const last = asks.at(-1);
  const ended =
    !mine && last && (last.outcome === 'failed' || last.outcome === 'stopped')
      ? last
      : null;
  const rows = ended ? asks.slice(0, -1) : asks;
  const shown = all ? rows : rows.slice(-SHOWN);

  const send = async (text: string, quote: string | null, typed = false) => {
    if (sending) return;
    setSending(true);
    setError(null);
    try {
      await flush?.();
      await api().invoke('bot:ask', project, bot.id, text, quote);
      // An ask sent again leaves what is being typed alone.
      if (typed) setDraft(key, () => NO_ASK_DRAFT);
    } catch (e) {
      setError(botError(e));
    } finally {
      setSending(false);
    }
  };
  const act = async (
    channel: 'bot:askUndo' | 'bot:askRedo' | 'bot:askStop',
  ) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      if (channel === 'bot:askStop') await api().invoke(channel, project);
      else {
        // What was typed is kept first, or it would come back over what Undo or Redo made.
        await flush?.();
        await api().invoke(channel, project, bot.id);
      }
    } catch (e) {
      setError(botError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="bot-ask" aria-label="Ask for a change" ref={own}>
      {rows.length > 0 && (
        <>
          <span className="bot-rail-label">Asked on this computer</span>
          {rows.length > SHOWN && !all && (
            <button
              type="button"
              className="link small bot-ask-earlier"
              onClick={() => setAll(true)}
            >
              Earlier asks ({rows.length - SHOWN})
            </button>
          )}
          <ol className="bot-ask-rows">
            {shown.map((a) => {
              const at = asks.indexOf(a);
              return (
                <Row
                  key={a.id}
                  a={a}
                  undo={at === undo}
                  redo={at === redo}
                  off={busy}
                  act={(c) => void act(c)}
                />
              );
            })}
          </ol>
        </>
      )}
      {mine && (
        <div className="bot-ask-now">
          <p className="bot-ask-text">{mine.ask}</p>
          {mine.waits ? (
            <div className="ask-working">
              <p className="muted small" role="status">
                Waits for the run that is going
              </p>
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy}
                onClick={() => void act('bot:askStop')}
              >
                Stop
              </button>
            </div>
          ) : (
            <AskWorking
              word="Working"
              startedAt={mine.startedAt}
              stopOff={busy}
              onStop={() => void act('bot:askStop')}
            />
          )}
        </div>
      )}
      {ended && (
        <div className="bot-ask-now">
          <p className="bot-ask-text">{ended.ask}</p>
          {ended.outcome === 'stopped' ? (
            <AskStopped
              afterMs={ended.tookMs}
              againOff={sending || asking !== null}
              onAgain={() => void send(ended.ask, ended.quote)}
            />
          ) : (
            <AskFailed
              reason={ended.note}
              retryOff={sending || asking !== null}
              onRetry={() => void send(ended.ask, ended.quote)}
            />
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-red">
          {error}
        </p>
      )}
      {examples.length > 0 &&
        rows.length === 0 &&
        !mine &&
        draft.text === '' && (
          <div className="bot-filters" role="group" aria-label="For example">
            {examples.map((x) => (
              <button
                key={x}
                type="button"
                className="bot-filter"
                onClick={() => setDraft(key, (d) => ({ ...d, text: x }))}
              >
                {x}
              </button>
            ))}
          </div>
        )}
      <AskComposer
        label={label}
        sendLabel={sendLabel}
        hint={ASK_HINT}
        value={draft.text}
        onChange={(text) => setDraft(key, (d) => ({ ...d, text }))}
        onSend={() => void send(draft.text, draft.quote, true)}
        quote={draft.quote}
        onQuoteRemove={() => setDraft(key, (d) => ({ ...d, quote: null }))}
        maxLength={BOT_ASK_MAX}
        sending={sending}
        off={
          !ready
            ? 'An ask needs an agent: choose one for this bot first'
            : asking && !mine
              ? 'Another bot is being changed now'
              : null
        }
        waiting={mine ? 'This one is being worked on' : null}
        boxProps={{ onMouseDown: takeQuote, onFocus: takeQuote }}
      />
    </section>
  );
}
