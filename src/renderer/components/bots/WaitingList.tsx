import { useId, useState, type ReactNode, useEffect } from 'react';
import type { BotCreature } from '../../../shared/bots';
import type { BotsView } from '../../../shared/botView';
import { plural } from '../../format';
import { useStore, type Screen } from '../../store';
import { BotAvatar } from './BotAvatar';
import { botNeeds } from './botNeeds';
import type { BotAction, BotLine } from './botWords';
import { FixCard } from './FixCards';
import { QuestionCard } from './KeeperCards';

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
  /** The task to open instead. */
  taskId?: string;
};

/** What `botNeeds` says waits, with the card each fix, proposal and question is answered on. */
export function waitingItems(
  project: string,
  view: BotsView,
  lines: BotLine[],
): Waiting[] {
  return botNeeds(view, lines).map((n): Waiting => {
    const { key, creature, text, sub, tone, action, runId, dreamsOf, botId } =
      n;
    return {
      taskId: n.taskId,
      key,
      creature,
      text,
      sub,
      tone,
      action,
      ...(runId
        ? { open: { kind: 'bot-run', runId } as const }
        : botId
          ? { open: { kind: 'bot', botId } as const }
          : dreamsOf
            ? {
                open: {
                  kind: 'brain',
                  brainId: dreamsOf,
                  focus: 'dreams',
                } as const,
              }
            : {}),
      card: n.fix ? (
        <FixCard
          project={project}
          fix={n.fix}
          creature={n.creature ?? 'shrimp'}
          name={n.name}
          inRow
        />
      ) : n.question ? (
        <QuestionCard project={project} q={n.question} inRow />
      ) : undefined,
    };
  });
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
  const openTask = useStore((s) => s.openTask);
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
                  onClick={() => (w.taskId ? openTask(w.taskId) : go(w.open!))}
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
