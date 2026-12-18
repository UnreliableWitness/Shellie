import { useState } from 'react';
import {
  JoinLinkForm,
  JoinSharedBrain,
  useTeamsSharing,
} from '../components/brain/join/JoinChoice';
import { JoinGit } from '../components/brain/join/JoinGit';
import { JoinTeams } from '../components/brain/join/JoinTeams';
import { PageHeader } from '../components/ui';
import { useStore } from '../store';

/**
 * Joining a colleague's brain: by a `shellie://join` link or repo address (`link`, the git guide), or from the Teams
 * folder it is in (`folder`, the Teams guide). With neither, `way` says which one was chosen, and without it this is
 * the choice. While `teamsSharing` is off there is only git.
 * `from: 'get-started'`: opened inside first-run setup. Back then replaces "Not now", a join goes on to the next
 * unfinished step (the brain's page when none is left) and "Add project" connects inside setup.
 */
export function BrainJoinScreen({
  link,
  folder,
  way,
  via,
  from,
}: {
  link?: string;
  folder?: string;
  way?: 'teams' | 'git';
  via?: 'link' | 'card';
  from?: 'get-started';
}) {
  const go = useStore((s) => s.go);
  const back = useStore((s) => s.back);
  const offered = useTeamsSharing();
  // The person changed over here by a press: the focus follows.
  const [pressed, setPressed] = useState(false);
  const to = (next: 'teams' | 'git') => () => {
    setPressed(true);
    go({ kind: 'brain-join', way: next, ...(from && { from }) });
  };
  /** To where the person came from; after "Add project" that is not known any more. */
  const leave = () =>
    useStore.getState().previous || !from
      ? back()
      : go({ kind: 'get-started' });
  const toTeams = offered ? to('teams') : null;

  const body = () => {
    if (offered && (way === 'teams' || folder))
      return (
        <JoinTeams
          key={folder}
          folder={folder}
          via={via === 'card' ? 'card' : 'folder'}
          from={from}
          entered={pressed}
          onBack={leave}
          onGit={to('git')}
        />
      );
    if (link)
      return (
        <JoinGit
          key={link}
          link={link}
          via={via ?? 'link'}
          from={from}
          entered={pressed}
          onBack={from ? leave : () => go({ kind: 'home' })}
          onTeams={toTeams}
        />
      );
    return (
      <>
        {offered && !way ? (
          <JoinSharedBrain from={from} onPress={() => setPressed(true)} />
        ) : (
          <JoinLinkForm from={from} focus={pressed} />
        )}
        <div className="share-row">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={leave}
          >
            Back
          </button>
          {way && toTeams && (
            <button type="button" className="link small" onClick={toTeams}>
              Join through Teams instead
            </button>
          )}
        </div>
      </>
    );
  };
  return (
    <div className="page">
      <PageHeader title="Join a brain" />
      <div className="page-body brain-join">{body()}</div>
    </div>
  );
}
