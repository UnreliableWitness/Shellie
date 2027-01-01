import { useState } from 'react';
import {
  JoinLinkForm,
  JoinSharedBrain,
  useTeamsSharing,
} from '../components/brain/join/JoinChoice';
import { JoinGit } from '../components/brain/join/JoinGit';
import { placeToOpen } from '../components/brain/join/joinRun';
import { JoinTeams } from '../components/brain/join/JoinTeams';
import { PageHeader } from '../components/ui';
import { useStore, type Screen } from '../store';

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
  back: toList,
}: {
  link?: string;
  folder?: string;
  way?: 'teams' | 'git';
  via?: 'link' | 'card';
  from?: 'get-started';
  /** The list the join was chosen from. */
  back?: Screen;
}) {
  const go = useStore((s) => s.go);
  const back = useStore((s) => s.back);
  const offered = useTeamsSharing();
  // A route with a way was opened by the press that chose it, here or on another page: the focus follows.
  const [pressed, setPressed] = useState(way !== undefined);
  // A git join under way, or whose end was not seen, for who comes back without its link.
  const [held, setHeld] = useState(() =>
    link || folder ? null : (placeToOpen('git')?.link ?? null),
  );
  const to = (next: 'teams' | 'git') => () => {
    setPressed(true);
    setHeld(placeToOpen('git')?.link ?? null);
    go({ kind: 'brain-join', way: next, ...(from && { from }) });
  };
  /** To where the person came from; after "Add project" the store only knows this screen. */
  const leave = () => {
    const { previous } = useStore.getState();
    if (previous && previous.kind !== 'brain-join') back();
    else go({ kind: from ? 'get-started' : 'home' });
  };
  const toTeams = offered ? to('teams') : null;
  /** The brain has a project page: the join sets up the team's project, and the title says so. */
  const [project, setProject] = useState(false);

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
    const at = link ?? (offered && !way ? null : held);
    if (at)
      return (
        <JoinGit
          key={at}
          link={at}
          via={via ?? 'link'}
          from={from}
          entered={pressed}
          onBack={
            toList
              ? () => go(toList)
              : from
                ? leave
                : () => go({ kind: 'home' })
          }
          onTeams={toTeams}
          onProjectPage={setProject}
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
      <PageHeader
        title={
          project && !folder && way !== 'teams'
            ? "Join your team's project"
            : 'Join a brain'
        }
      />
      <div className="page-body brain-join">{body()}</div>
    </div>
  );
}
