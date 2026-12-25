import {
  kindName,
  RECORD,
  type KindRecord,
  type RecordEnd,
} from '../../../../shared/botRecord';
import type { BotsView } from '../../../../shared/botView';
import { api } from '../../../api';
import { shortDate } from '../../../format';
import { HelpTip } from '../../ui';
import { Refused } from '../BotBits';
import { useBotActions } from '../useBotActions';

const ENDS: Record<RecordEnd['end'], { says: string; tone: string }> = {
  good: { says: 'Merged as it was', tone: 'good' },
  mixed: { says: 'Merged after a change', tone: 'warn' },
  bad: { says: 'Not used', tone: 'bad' },
};

/** What the record comes to, in one line. */
export function recordWords(r: KindRecord): string {
  const good = r.last.filter((e) => e.end === 'good').length;
  switch (r.state) {
    case 'on':
      return 'It opens these pull requests by itself.';
    case 'ready':
      return `Its last ${r.last.length} were merged, ${good} of them without a change. It can open these by itself.`;
    case 'back':
      return `It stopped opening these by itself: “${r.because?.title ?? ''}” was not used.`;
    default:
      return r.last.length < RECORD.last
        ? `${r.last.length} of ${RECORD.last} ended, ${good} merged as it was.`
        : `Of its last ${RECORD.last}, ${good} were merged as they were. It takes ${RECORD.clean}, and none unused.`;
  }
}

/** Per kind of work: how the Implementer's pull requests ended, and whether it may open them without a person. */
export function OpensItself({
  project,
  view,
  botId,
}: {
  project: string;
  view: BotsView;
  botId: string;
}) {
  const { run, busy, error } = useBotActions(project);
  const records = view.records[botId] ?? [];
  const isPractising =
    view.bots.find((b) => b.bot.id === botId)?.bot.shadow === true;
  const say = (kind: string, on: boolean) =>
    void run(() => api().invoke('bot:opensOf', project, botId, kind, on));
  return (
    <section aria-label="Pull requests by itself" className="bots-section">
      <h2 className="home-band-title">
        Pull requests by itself{' '}
        <HelpTip label="Pull requests by itself">
          <p>
            You press the button for every pull request, until the bot has a
            record. A kind of work is the item&rsquo;s type and size. When the
            last {RECORD.last} of a kind were merged, at least {RECORD.clean} of
            them without a change asked, you can let it open these by itself.
          </p>
          <p>
            One that is closed without merging, or that somebody takes over,
            stops it again for that kind. Shellie looks about every hour.
            Merging always stays with a person.
          </p>
          <p>
            The record is the team&rsquo;s and lives in the brain. The switch is
            yours: on this computer pull requests are made in your name.
          </p>
        </HelpTip>
      </h2>
      <div className="card bot-past">
        {records.length === 0 ? (
          <p>
            There is no record yet. It grows with each pull request of the bot
            that is merged or closed.
          </p>
        ) : (
          <ul className="bot-past-items">
            {records.map((r) => (
              <li key={r.kind} className="bot-record">
                <details open={r.asks}>
                  <summary>
                    <span className="bot-past-verdict">{kindName(r)}</span>
                    <span>{recordWords(r)}</span>
                  </summary>
                  <ul className="bot-record-ends">
                    {r.last.map((e) => (
                      <li key={e.work}>
                        <span
                          className={`bot-past-verdict is-${ENDS[e.end].tone}`}
                        >
                          {ENDS[e.end].says}
                        </span>
                        <span>
                          {e.title}{' '}
                          <span className="muted small">{shortDate(e.at)}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
                {(r.state !== 'building' || r.asks) && (
                  <div className="actions">
                    {r.state === 'ready' && r.asks && (
                      <button
                        type="button"
                        className="btn"
                        disabled={busy}
                        onClick={() => say(r.kind, false)}
                      >
                        Not now
                      </button>
                    )}
                    {r.state === 'ready' && (
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={busy}
                        onClick={() => say(r.kind, true)}
                      >
                        Let it open these
                      </button>
                    )}
                    {r.state === 'on' && (
                      <button
                        type="button"
                        className="btn"
                        disabled={busy}
                        onClick={() => say(r.kind, false)}
                      >
                        Stop this
                      </button>
                    )}
                    {r.state === 'back' && (
                      <button
                        type="button"
                        className="btn"
                        disabled={busy}
                        onClick={() => say(r.kind, false)}
                      >
                        OK
                      </button>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        {isPractising && records.some((r) => r.state === 'on') && (
          <p className="muted small">
            The bot is practising, so it opens nothing now.
          </p>
        )}
        <Refused why={error} />
      </div>
    </section>
  );
}
