import type { BuildView } from '../../../shared/buildView';
import { api } from '../../api';
import { Refused } from './BotBits';
import { useBotActions } from './useBotActions';

/** A round of comments on the open pull request that needs a person; nothing when none does. */
export function BuildAsked({
  project,
  b,
  onActed,
}: {
  project: string;
  b: BuildView;
  onActed: () => void;
}) {
  const { run, busy, error } = useBotActions(project);
  if (b.asked?.state !== 'person') return null;
  return (
    <section aria-label="A comment needs you" className="card bot-past">
      <h2 className="home-band-title">A comment needs you</h2>
      <p>{b.asked.reason ?? 'The bot could not do what was asked.'}</p>
      {b.reason && <p className="small">{b.reason}</p>}
      <p className="muted small">
        The comment is on the pull request. The branch is in the task, if you
        want to change it yourself.
      </p>
      <div className="actions actions-start">
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await api().invoke('build:askedSeen', project, b.id);
              onActed();
            })
          }
        >
          OK, I have it
        </button>
      </div>
      <Refused why={error} />
    </section>
  );
}
