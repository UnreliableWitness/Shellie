import type { ReactNode } from 'react';
import { itemName } from '../../../shared/botPr';
import {
  blocksOf,
  botModelLabel,
  type BotPage,
  type BotStart,
} from '../../../shared/bots';
import { botState } from '../../../shared/botState';
import type { BotCard, BotsView } from '../../../shared/botView';
import { eur, plural } from '../../format';
import { HelpTip } from '../ui';
import { BotAvatar } from './BotAvatar';
import {
  chipOf,
  doesWords,
  holdWords,
  PRACTISED_TODAY,
  practisedToday,
  runsHere,
  trackerWords,
  type TrackerWords,
} from './botWords';

/** What starts the bot, as the table's "Starts when" goes on. */
export function startsWhen(
  bot: Pick<BotPage, 'kind' | 'blocks'>,
  w: TrackerWords,
): string {
  const item = `${/^[aeiou]/.test(w.item) ? 'An' : 'A'} ${w.item}`;
  const says: Record<BotStart, string> = {
    'new-work-item': `${item} is made`,
    'closed-work-item': `${item} is closed`,
    'pull-request': 'A pull request is opened or changed',
    'merged-pull-request': 'A pull request is merged',
    'failed-build': 'A build fails',
  };
  return says[blocksOf(bot).starts];
}

/** What the figures of the last seven days count, in the words of every place that shows them. */
export const WEEK_COUNTS = (
  <>
    <p>
      <strong>Runs</strong> are what a bot did by itself in the last 7 days on
      this computer, today included, also while it practises. Runs a person
      started to try it are left out.
    </p>
    <p>
      <strong>Cost</strong> is what all of it used, tries and failed runs too.
      Runs whose cost is not known are not in it: &ldquo;2 unknown&rdquo; means
      2 runs without a known cost.
    </p>
    <p>
      Left out: what you asked for when changing a bot, runs on your
      colleagues&rsquo; computers, and bots that were removed.
    </p>
  </>
);

/** The line under a bot's name: what it does now, else why it cannot, else what it is for. */
function Under({ view, card }: { view: BotsView; card: BotCard }): ReactNode {
  const state = botState(view, card);
  if (card.hold && (runsHere(view, card) || state === 'no-agent'))
    return (
      <span
        className={`bot-table-why ${card.hold.why === 'models-unread' ? 'muted' : 'text-warn'}`}
        title={holdWords(card.hold, card)}
      >
        {holdWords(card.hold, card)}
      </span>
    );
  if (runsHere(view, card) && card.lookFailed)
    return (
      <span
        className="bot-table-why text-warn"
        title={`Cannot look for work: ${card.lookFailed}`}
      >
        Cannot look for work: {card.lookFailed}
      </span>
    );
  if (runsHere(view, card) && card.notFor)
    return (
      <span className="bot-table-why text-warn" title={card.notFor}>
        {card.notFor}
      </span>
    );
  if (runsHere(view, card) && practisedToday(card))
    return (
      <span className="bot-table-why muted" title={PRACTISED_TODAY}>
        {PRACTISED_TODAY}
      </span>
    );
  return (
    <span className="bot-table-does muted">
      {doesWords(card.bot, trackerWords(view))}
    </span>
  );
}

/** The project's bots: a row each, and the name opens the bot. Pages that cannot be run come last. */
export function BotTable({
  view,
  busy,
  onOpen,
  onStop,
}: {
  view: BotsView;
  busy: boolean;
  onOpen: (botId: string) => void;
  onStop: () => void;
}) {
  const words = trackerWords(view);
  return (
    <div className="card bot-table-box is-bots">
      <table className="bot-table" aria-label="This project’s bots">
        <thead>
          <tr>
            <th scope="col">Bot</th>
            <th scope="col">Starts when</th>
            <th scope="col">Agent</th>
            <th scope="col">State</th>
            <th scope="col" className="num">
              Runs <HelpTip label="Runs">{WEEK_COUNTS}</HelpTip>
            </th>
            <th scope="col" className="num">
              Cost <HelpTip label="Cost">{WEEK_COUNTS}</HelpTip>
            </th>
          </tr>
        </thead>
        <tbody>
          {view.bots.map((b) => {
            const now = view.running?.botId === b.bot.id ? view.running : null;
            const f = b.figures;
            const chip = chipOf(view, b);
            return (
              <tr key={b.bot.id}>
                <td>
                  <span className="bot-table-bot">
                    <BotAvatar
                      creature={b.creature}
                      size={32}
                      dim={!runsHere(view, b)}
                    />
                    <span className="bot-table-words">
                      <button
                        type="button"
                        className="link bot-table-open"
                        onClick={() => onOpen(b.bot.id)}
                      >
                        {b.bot.name}
                      </button>
                      <span className="small">
                        {now ? (
                          <span className="bot-table-now">
                            <span className="bot-pulse" aria-hidden="true" />
                            <span
                              className="bot-table-at"
                              title={`${now.kind === 'try' ? 'Trying it' : 'Working'} on ${itemName(now.itemId, now.itemTitle, now.repo)}`}
                            >
                              {now.kind === 'try' ? 'Trying it' : 'Working'} on{' '}
                              {itemName(now.itemId, now.itemTitle, now.repo)}
                              {now.step && (
                                <span className="muted"> · {now.step}</span>
                              )}
                            </span>
                            <button
                              type="button"
                              className="link bot-table-stop"
                              aria-label={`Stop ${b.bot.name}`}
                              disabled={busy}
                              onClick={onStop}
                            >
                              Stop
                            </button>
                          </span>
                        ) : (
                          <Under view={view} card={b} />
                        )}
                      </span>
                    </span>
                  </span>
                </td>
                <td>{startsWhen(b.bot, words)}</td>
                <td className="muted">
                  {b.agent.model ? botModelLabel(b.agent.model) : 'None yet'}
                </td>
                <td>
                  <span className={`tag ${chip.tag}`}>{chip.text}</span>
                </td>
                <td className="num">
                  {f.runs}
                  {f.failed > 0 && (
                    <span className="small text-warn bot-table-under">
                      {f.failed} failed
                    </span>
                  )}
                </td>
                <td className="num">
                  {f.eur !== null && eur(f.eur)}
                  {f.unpriced > 0 && (
                    <>
                      <span
                        className="small muted bot-table-under"
                        aria-hidden="true"
                      >
                        {f.unpriced} unknown
                      </span>
                      <span className="visually-hidden">
                        {f.eur !== null && ' and '}
                        {plural(f.unpriced, 'run')} without a known cost
                      </span>
                    </>
                  )}
                </td>
              </tr>
            );
          })}
          {view.broken.map((b) => {
            const chip = chipOf(view, b);
            return (
              <tr key={`broken:${b.id}`}>
                <td>
                  <span className="bot-table-words">
                    <strong>{b.id}</strong>
                    <span className="small muted">
                      {b.reason === 'newer-shellie'
                        ? 'It was made with a newer Shellie. Update this one to run it.'
                        : `Its page in the brain, bots/${b.id}.md, cannot be read.`}
                    </span>
                  </span>
                </td>
                <td />
                <td />
                <td>
                  <span className={`tag ${chip.tag}`}>{chip.text}</span>
                </td>
                <td />
                <td />
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
