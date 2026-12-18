import { useState } from 'react';
import type { BrainView } from '../../../shared/brain';
import { useStore } from '../../store';
import { ShareChoice } from './share/ShareChoice';
import { ShareGit } from './share/ShareGit';
import type { Way } from './share/ShareParts';
import { ShareTeams } from './share/ShareTeams';
import { runToOpen } from './share/shareWait';

/**
 * Share a local brain, as a card in the page: the choice between a Teams folder and git, then that way's guide. While
 * `teamsSharing` is off there is no choice, only the git guide. A card that
 * opens goes on with the brain's share, on that share's own way.
 */
export function ShareDialog({
  brain,
  onClose,
  onSources,
}: {
  /** The live brain: its sync job ending is what a waiting share waits for. */
  brain: BrainView;
  onClose: () => void;
  /** Takes the person to the Sources list. */
  onSources: () => void;
}) {
  const teams = useStore((s) => s.settings?.teamsSharing === true);
  // Kept once chosen: the setting changing does not take a person out of the way they are in.
  const [way, setWay] = useState<Way | null>(
    () => runToOpen(brain.id)?.target.way ?? (teams ? null : 'git'),
  );
  // Whether the person came to this view by a press in the card.
  const [pressed, setPressed] = useState(false);
  const to = (next: Way | null) => {
    setPressed(true);
    setWay(next);
  };
  const guide = {
    brain,
    entered: pressed,
    onClose,
    onSources,
    onBack: teams ? () => to(null) : null,
  };
  return (
    <section
      role="dialog"
      aria-label="Share with colleagues"
      className="brain-card brain-share"
    >
      {way === null ? (
        <ShareChoice
          brainName={brain.name}
          back={pressed}
          onWay={to}
          onClose={onClose}
        />
      ) : way === 'teams' ? (
        <ShareTeams {...guide} onGit={() => to('git')} />
      ) : (
        <ShareGit {...guide} onTeams={teams ? () => to('teams') : null} />
      )}
    </section>
  );
}
