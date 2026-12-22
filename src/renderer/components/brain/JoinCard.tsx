import { joinScreenOf, useTeamBrains } from '../../hooks/useTeamBrains';
import { useStore } from '../../store';
import { channelOf } from './guide/TeamsParts';

/**
 * "Your team has a brain": a shared brain in the project's Azure DevOps or GitHub, or in a Teams
 * folder, that this person has not joined.
 */
export function JoinCard({
  connectionId,
  project,
  from,
}: {
  connectionId: string;
  project: string;
  /** `'get-started'` when the card stands in first-run setup: the join screen then stays inside it. */
  from?: 'get-started';
}) {
  const go = useStore((s) => s.go);
  // A project with a brain of its own is not offered another one.
  const offer = useTeamBrains([connectionId])[0];
  if (!offer) return null;
  return (
    <div
      className="home-card project-join"
      role="region"
      aria-label="Join a brain"
    >
      <span className="home-card-title">
        Your team has a brain for {project}. Join?
      </span>
      <span className="muted small">
        {offer.brain.way === 'git'
          ? offer.brain.name
          : `In your Teams folder ${channelOf(offer.brain.folder)}`}
      </span>
      <span className="project-links">
        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => go(joinScreenOf(offer, from))}
        >
          Join
        </button>
      </span>
    </div>
  );
}
