import { useId, useState, type ReactNode, useEffect } from 'react';
import { removedBotName, type BotCreature } from '../../../shared/bots';
import { itemName } from '../../../shared/botPr';
import { jobKey } from '../../../shared/botTracker';
import type { BotRunRow, BotsView } from '../../../shared/botView';
import { plural } from '../../format';
import { useStore, type Screen } from '../../store';
import { BotAvatar } from './BotAvatar';
import {
  implementSaid,
  inSentence,
  wouldAsk,
  type BotAction,
  type BotLine,
} from './botWords';
import { FixCard } from './FixCards';
import { pageName, ProposalCard, QuestionCard } from './KeeperCards';

/** One thing that waits for the person, as a row: who, what in one line, and either an action or the card behind it. */
type Waiting = {
  key: string;
  creature: BotCreature | null;
  text: string;
  sub?: string;
  tone: BotLine['tone'];
  /** A safe one-click step; a row with a card has none (a fix is pushed, a proposal accepted, only with it open). */
  action?: BotLine['action'];
  card?: ReactNode;
  /** The page where it is read and answered, for what is too much for a row. */
  open?: Screen;
};

/**
 * The practising runs with questions a person can post, newest first and one per item. A newer run that asked, or was
 * posted, has the item; one somebody called off is answered.
 */
function questionsToPost(runs: BotRunRow[]): BotRunRow[] {
  const seen = new Set<string>();
  return runs.filter((r) => {
    // A person's own try is shown where they started it.
    if (!r.implement || (r.outcome === 'tried' && !r.shadow)) return false;
    const key = jobKey({ itemId: r.itemId, repo: r.repo ?? null });
    if (seen.has(key)) return false;
    seen.add(key);
    return wouldAsk(r) && !r.draft && r.feedback?.right !== false;
  });
}

/** Everything that waits for the person on the Bots page, in that order: the state lines, the fixes, the keeper's, the Implementer's. */
export function waitingItems(
  project: string,
  view: BotsView,
  lines: BotLine[],
): Waiting[] {
  const creatureOf = (botId?: string) =>
    view.bots.find((b) => b.bot.id === botId)?.creature ?? null;
  const keeper = view.bots.find((b) => b.bot.kind === 'keeper');
  const keeperName = keeper?.bot.name ?? 'Brain keeper';
  const out: Waiting[] = lines.map((l) => ({
    key: `line:${l.text}`,
    creature: creatureOf(l.action?.botId),
    text: l.text,
    sub: l.sub,
    tone: l.tone,
    action: l.action,
  }));
  for (const f of view.fixes) {
    const card = view.bots.find((b) => b.bot.id === f.botId);
    const name = card?.bot.name ?? removedBotName(f);
    const creature = card?.creature ?? 'shrimp';
    out.push({
      key: `fix:${f.runId}`,
      creature,
      tone: 'warn',
      text: `${name} · ${f.pipeline} ${f.buildNumber} failed at ${f.step} · ${f.state === 'stale' ? 'the branch moved since the fix' : 'a fix is ready'}`,
      card: (
        <FixCard
          project={project}
          fix={f}
          creature={creature}
          name={name}
          inRow
        />
      ),
    });
  }
  for (const p of view.proposals)
    out.push({
      key: `proposal:${p.id}`,
      creature: 'snail',
      tone: 'warn',
      text: `${keeperName} · ${p.before === '' ? 'a new page' : 'a change to'} ${p.pageTitle ?? pageName(p.page)}`,
      card: <ProposalCard project={project} p={p} inRow />,
    });
  for (const q of view.questions)
    out.push({
      key: `question:${q.id}`,
      creature: 'snail',
      tone: 'warn',
      text: `${keeperName} · a question about #${q.itemId}`,
      card: <QuestionCard project={project} q={q} inRow />,
    });
  const asker = view.bots.find((b) => b.bot.kind === 'implementer');
  for (const r of asker ? questionsToPost(view.runs) : [])
    out.push({
      key: `questions:${r.id}`,
      creature: asker?.creature ?? null,
      tone: 'warn',
      text: `${asker?.bot.name} · ${inSentence(implementSaid(r))} on ${itemName(r.itemId, null, r.repo)} ${r.itemTitle}`,
      sub: 'The bot is practising, so nothing was posted.',
      open: { kind: 'bot-run', runId: r.id },
    });
  if (view.keeperUnreadable)
    out.push({
      key: 'keeper-unreadable',
      creature: 'snail',
      tone: 'calm',
      text: `${keeperName} · its proposals were written by a newer Shellie`,
      sub: 'Update Shellie to see and answer them.',
    });
  return out;
}

/** "5 things wait for you", "1 thing waits for you". */
export const waitingCount = (n: number): string =>
  `${plural(n, 'thing')} ${n === 1 ? 'waits' : 'wait'} for you`;

/**
 * What waits for the person, a row each. A row with more behind it opens in place with Show, one at a time; when only
 * one thing waits it is open.
 */
export function WaitingList({
  items,
  onAction,
  busy,
}: {
  items: Waiting[];
  onAction: (kind: BotAction, botId?: string) => void;
  busy: boolean;
}) {
  const base = useId();
  const go = useStore((s) => s.go);
  // undefined: nothing chosen yet, so a single thing is open; null: the person closed it.
  const [chosen, setChosen] = useState<string | null | undefined>(undefined);
  const open =
    chosen !== undefined
      ? chosen
      : items.length === 1 && items[0].card
        ? items[0].key
        : null;
  // What opened by itself stays the open one when a second thing arrives: a person may be typing in it. And a
  // choice for a thing that is gone is no choice.
  const keys = items.map((w) => w.key).join('\n');
  useEffect(() => {
    setChosen((was) =>
      was === undefined
        ? (open ?? undefined)
        : was !== null && !keys.split('\n').includes(was)
          ? undefined
          : was,
    );
  }, [keys, open]);
  return (
    <ul className="bot-wait-list">
      {items.map((w, i) => {
        const isOpen = open === w.key && !!w.card;
        const panel = `${base}-${i}`;
        return (
          <li key={w.key} className={`card bot-wait is-${w.tone}`}>
            <div className="bot-wait-row">
              {w.creature ? (
                <BotAvatar creature={w.creature} size={32} />
              ) : (
                <span className="bot-wait-dot" aria-hidden="true" />
              )}
              <span className="bot-wait-words">
                <span className="bot-wait-text">{w.text}</span>
                {w.sub && <span className="muted small">{w.sub}</span>}
              </span>
              {w.action && (
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => onAction(w.action!.kind, w.action!.botId)}
                >
                  {w.action.label}
                </button>
              )}
              {w.open && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => go(w.open!)}
                >
                  Open
                </button>
              )}
              {w.card && (
                <button
                  type="button"
                  className="btn"
                  aria-expanded={isOpen}
                  aria-controls={isOpen ? panel : undefined}
                  onClick={() => setChosen(isOpen ? null : w.key)}
                >
                  {isOpen ? 'Hide' : 'Show'}
                </button>
              )}
            </div>
            {isOpen && (
              <div id={panel} className="bot-wait-open">
                {w.card}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
