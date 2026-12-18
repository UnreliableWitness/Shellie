import type { TeamsLook } from '../../../../shared/brainShare';
import { api, tryInvoke } from '../../../api';
import { useStore } from '../../../store';
import { OpenSetup } from '../share/ShareParts';

const parts = (p: string) => p.split(/[\\/]/).filter(Boolean);
/** A folder's own name. */
export const lastPart = (p: string): string => parts(p).at(-1) ?? p;
/** The name of the channel folder a brain's folder is in. */
export const channelOf = (brainFolder: string): string =>
  parts(brainFolder).at(-2) ?? brainFolder;

function OpenApp({
  what,
  label,
}: {
  what: 'teams' | 'onedrive';
  label: string;
}) {
  const notify = useStore((s) => s.notify);
  return (
    <button
      type="button"
      className="btn btn-sm"
      onClick={() =>
        void tryInvoke(() => api().invoke('brain:teams:open', what), notify)
      }
    >
      {label}
    </button>
  );
}
export const OpenTeams = () => <OpenApp what="teams" label="Open Teams" />;

/** What to do about OneDrive, as the look found it; nothing when it is fine or not looked at yet. */
export function OneDriveHelp({ look }: { look: TeamsLook | null }) {
  if (!look || look.oneDrive === 'ok') return null;
  return look.oneDrive === 'missing' ? (
    <p className="small">
      Install OneDrive from Microsoft, sign in to your work account, and come
      back here.
    </p>
  ) : (
    <div className="share-row">
      <OpenApp what="onedrive" label="Open OneDrive" />
    </div>
  );
}

/** What to do about a git that is missing or too old, in a Teams guide: the look goes on asking. */
export function GitHelp({ git }: { git: TeamsLook['git'] | undefined }) {
  return (
    <>
      <p className="small">
        {git === 'old' ? 'Update git' : 'Install git'}, then come back here.
        Shellie goes on when it is there.
      </p>
      <div className="share-row">
        <OpenSetup />
      </div>
    </>
  );
}

/** How the channel's folder comes into the person's OneDrive. */
export function AddFolderLines({ project }: { project: string | null }) {
  return (
    <ol>
      <li>
        Open the {project && `${project} `}channel in Teams and go to{' '}
        <b>Files</b> (or <b>Shared</b>).
      </li>
      <li>
        Choose <b>Add shortcut to OneDrive</b>.
      </li>
      <li>Wait here. Shellie sees the folder when it appears.</li>
    </ol>
  );
}

/** Takes the person to a project's brains, to archive their own. */
export function OpenProjectBrains({ connectionId }: { connectionId: string }) {
  const go = useStore((s) => s.go);
  return (
    <div className="share-row">
      <button
        type="button"
        className="btn btn-sm"
        onClick={() =>
          go({
            kind: 'settings',
            scope: 'project',
            connectionId,
            section: 'project-brains',
          })
        }
      >
        Open the project&apos;s brains
      </button>
    </div>
  );
}
