import { BOTS_NOT_YET } from '../../../shared/bots';
import type { Connection } from '../../../shared/types';
import { BotAvatar } from '../../components/bots/BotAvatar';
import { BotStateLine } from '../../components/bots/BotBits';
import { BOT_CHIP, nowLine, weekWords } from '../../components/bots/botWords';
import { useBotActions } from '../../components/bots/useBotActions';
import { useBotsState, useBotTeam } from '../../components/bots/useBots';
import { Band } from '../../components/home/Band';
import { useStore } from '../../store';

/** A bot's own description: the first line of its job, kept short. */
const jobBlurb = (job: string): string => {
  const line = job.trim().split('\n')[0].trim();
  return line.length > 140 ? `${line.slice(0, 139)}…` : line;
};

/** The project's bots among its brains and repositories: the front door to the bot pages. */
export function BotsBand({ connection }: { connection: Connection }) {
  const go = useStore((s) => s.go);
  const { view, failed, notYet } = useBotsState(connection.id);
  // Azure DevOps is only asked once bots exist here: a project without bots costs it no call.
  const { team } = useBotTeam(
    view && view.bots.length > 0 ? connection.id : null,
  );
  const { act, busy, error } = useBotActions(connection.id);
  const some = view !== null && view.bots.length > 0;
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
            All bots and runs
          </button>
        )
      }
    >
      {view === null ? (
        <p className="muted small">
          {notYet
            ? BOTS_NOT_YET
            : failed
              ? 'The project’s bots could not be read.'
              : 'Loading…'}
        </p>
      ) : (
        <>
          <div className="home-cards">
            {view.bots.map((b) => (
              <div key={b.bot.id} className="home-card is-slim bot-tile">
                <span className="home-card-title">
                  <BotAvatar
                    creature={b.creature}
                    size={32}
                    dim={b.state !== 'on'}
                  />
                  {b.bot.name}
                  <span
                    className={`tag ${b.state === 'on' ? 'tag-green' : b.state === 'needs-tick' ? 'tag-warn' : 'tag-muted'}`}
                  >
                    {BOT_CHIP[b.state]}
                  </span>
                </span>
                <span className="muted small">{jobBlurb(b.bot.job)}</span>
                <span className="muted small">{weekWords(b.week, b.bot)}</span>
                <span className="project-links">
                  <button
                    type="button"
                    className="link"
                    onClick={() => go({ kind: 'bot', botId: b.bot.id })}
                  >
                    Open
                  </button>
                  <button
                    type="button"
                    className="link"
                    onClick={() => go({ kind: 'bot-try', botId: b.bot.id })}
                  >
                    Try it
                  </button>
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
