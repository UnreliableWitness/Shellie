import type { Connection } from '../../../shared/types';
import { BotAvatar } from '../../components/bots/BotAvatar';
import { BotStateLine } from '../../components/bots/BotBits';
import {
  chipOf,
  doesWords,
  nowLine,
  runsHere,
  trackerWords,
  weekOf,
} from '../../components/bots/botWords';
import { useBotActions } from '../../components/bots/useBotActions';
import { useBotsState, useBotTeam } from '../../components/bots/useBots';
import { waitingCount, waitingItems } from '../../components/bots/WaitingList';
import { WEEK_COUNTS } from '../../components/bots/BotTable';
import { HelpTip } from '../../components/ui';
import { Band } from '../../components/home/Band';
import { useStore } from '../../store';

/** The project's bots among its brains and repositories: the front door to the bot pages. */
export function BotsBand({ connection }: { connection: Connection }) {
  const go = useStore((s) => s.go);
  const { view, failed } = useBotsState(connection.id);
  // Azure DevOps is only asked once bots exist here: a project without bots costs it no call.
  const { team } = useBotTeam(
    view && view.bots.length > 0 ? connection.id : null,
  );
  const { act, busy, error } = useBotActions(connection.id);
  const some = view !== null && view.bots.length > 0;
  // What the bots made that a person answers. What a bot itself needs (an OK, an agent) is said below.
  const waits = view ? waitingItems(connection.id, view, []).length : 0;
  return (
    <Band
      title="Bots"
      aside={
        some && (
          <button
            type="button"
            className="btn"
            onClick={() => go({ kind: 'bots' })}
          >
            All bots
          </button>
        )
      }
    >
      {view === null ? (
        <p className="muted small">
          {failed ? 'The project’s bots could not be read.' : 'Loading…'}
        </p>
      ) : (
        <>
          {waits > 0 && (
            <BotStateLine
              line={{
                tone: 'warn',
                text: `${waitingCount(waits)}.`,
                action: { kind: 'bots', label: 'Show' },
              }}
              onAction={act}
              busy={busy}
            />
          )}
          <div className="home-cards">
            {view.bots.map((b) => (
              <div key={b.bot.id} className="home-card is-slim bot-tile">
                <span className="home-card-title">
                  <BotAvatar
                    creature={b.creature}
                    size={32}
                    dim={!runsHere(view, b)}
                  />
                  {b.bot.name}
                  <span className={`tag ${chipOf(view, b).tag}`}>
                    {chipOf(view, b).text}
                  </span>
                </span>
                <span className="muted small">
                  {doesWords(b.bot, trackerWords(view))}
                </span>
                <span className="muted small">
                  Last 7 days here: {weekOf([b])}.{' '}
                  <HelpTip label={`Last 7 days, ${b.bot.name}`}>
                    {WEEK_COUNTS}
                  </HelpTip>
                </span>
                <span className="project-links">
                  <button
                    type="button"
                    className="link"
                    onClick={() => go({ kind: 'bot', botId: b.bot.id })}
                  >
                    Open
                  </button>
                  {b.bot.kind !== 'keeper' && b.bot.kind !== 'auditor' && (
                    <button
                      type="button"
                      className="link"
                      onClick={() => go({ kind: 'bot-try', botId: b.bot.id })}
                    >
                      Try it
                    </button>
                  )}
                </span>
              </div>
            ))}
          </div>
          <BotStateLine line={nowLine(view, team)} onAction={act} busy={busy} />
          {error && (
            <p role="alert" className="small text-red">
              {error}
            </p>
          )}
        </>
      )}
    </Band>
  );
}
