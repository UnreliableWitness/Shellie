import { useState } from 'react';
import type { BotsView } from '../../../../shared/botView';
import { api } from '../../../api';
import { HelpTip } from '../../ui';
import { Refused } from '../BotBits';
import { useBotActions } from '../useBotActions';

/** Per Azure environment of the brain: whether the Implementer may read the log of the running app there. */
export function LooksAtLog({
  project,
  view,
  botId,
}: {
  project: string;
  view: BotsView;
  botId: string;
}) {
  const { run, busy, error } = useBotActions(project);
  /** The production environment that is asked about once more. */
  const [asks, setAsks] = useState<string | null>(null);
  const environments = view.looks[botId] ?? [];
  const say = (key: string, on: boolean) => {
    setAsks(null);
    void run(() => api().invoke('bot:looksOf', project, botId, key, on));
  };
  return (
    <section aria-label="The log of the running app" className="bots-section">
      <h2 className="home-band-title">
        The log of the running app{' '}
        <HelpTip label="The log of the running app">
          <p>
            Before the bot builds, another agent can look at what goes wrong in
            the running app: its errors, failed requests and slow calls in
            Application Insights. It reads at most ten times, in ten minutes.
          </p>
          <p>
            It can only read. It has no command line, and Shellie writes every
            question itself.
          </p>
          <p>
            Shellie takes mail addresses, long numbers and secrets out before
            the AI gets a line. A name in the middle of a sentence can slip
            through.
          </p>
          <p>
            The switches are for this computer: Shellie reads with your own
            sign-in to Azure.
          </p>
        </HelpTip>
      </h2>
      <div className="card bot-past">
        {environments.length === 0 ? (
          <p>
            The brain knows no Azure environment yet. Add one in the brain,
            under Sources.
          </p>
        ) : (
          <ul className="bot-past-items">
            {environments.map((e) => (
              <li key={e.key} className="bot-record">
                <p>
                  <span className="bot-past-verdict">{e.name}</span>{' '}
                  {e.on
                    ? 'It may read the log here.'
                    : 'It does not look here.'}
                </p>
                {asks === e.key && (
                  <p>
                    This looks like production. The log can hold data of real
                    customers, and what the bot reads goes to the AI. Let it
                    read here?
                  </p>
                )}
                <div className="actions">
                  {asks === e.key && (
                    <button
                      type="button"
                      className="btn"
                      disabled={busy}
                      onClick={() => setAsks(null)}
                    >
                      No
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    aria-label={
                      e.on
                        ? `Stop reading ${e.name}`
                        : asks === e.key
                          ? `Yes, let it read ${e.name}`
                          : `Let it read ${e.name}`
                    }
                    onClick={() =>
                      e.on
                        ? say(e.key, false)
                        : e.isProduction && asks !== e.key
                          ? setAsks(e.key)
                          : say(e.key, true)
                    }
                  >
                    {e.on
                      ? 'Stop this'
                      : asks === e.key
                        ? 'Yes, let it read'
                        : 'Let it read'}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <Refused why={error} />
      </div>
    </section>
  );
}
