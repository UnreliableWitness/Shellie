import { useState } from 'react';
import type { useBotActions } from '../useBotActions';
import { api } from '../../../api';
import { HelpTip } from '../../ui';

/**
 * Live or practising is the whole team's. Going live asks once more; going back is one click, as nothing is posted
 * then. Keyed by the state it is shown for, so a question about a state that is no longer there closes.
 */
export function LiveOrPractising({
  project,
  botId,
  shadow,
  builds = false,
  actions,
}: {
  project: string;
  botId: string;
  shadow: boolean;
  /** The bot builds: live, that starts items too. */
  builds?: boolean;
  /** Of the part this is in, which shows a refusal. */
  actions: Pick<ReturnType<typeof useBotActions>, 'run' | 'busy'>;
}) {
  const { run, busy } = actions;
  const [asking, setAsking] = useState(false);
  const set = (to: boolean) =>
    run(() => api().invoke('bot:shadow', project, botId, to));
  if (!shadow)
    return (
      <span className="bot-live-back">
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => void set(true)}
        >
          Back to practising
        </button>
        <span className="muted small">
          for the whole team{' '}
          <HelpTip label="Back to practising">
            <p>
              From then on it posts nothing, on every computer that has the
              change. A run that is going here stops. One on a colleague&rsquo;s
              computer may still post, until their Shellie has the change.
            </p>
          </HelpTip>
        </span>
      </span>
    );
  if (!asking)
    return (
      <button type="button" className="btn" onClick={() => setAsking(true)}>
        Go live for the team
      </button>
    );
  return (
    <div
      className="bot-confirm bot-state-ask"
      role="group"
      aria-label="Go live for the whole team"
    >
      <span>
        Go live for the whole team? It then posts what it finds, on every
        computer that allowed it.{' '}
        {builds &&
          'It also starts the items it builds and assigns them to whoever’s computer builds them. A person still opens each pull request. '}
        Nobody has to allow it again.
      </span>
      <button
        type="button"
        className="btn btn-primary"
        disabled={busy}
        onClick={() => void set(false).then(() => setAsking(false))}
      >
        Go live
      </button>
      <button type="button" className="btn" onClick={() => setAsking(false)}>
        Cancel
      </button>
    </div>
  );
}
