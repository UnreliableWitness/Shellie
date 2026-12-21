import { useState } from 'react';
import type { BrainView, BrainWiki } from '../../../../shared/brain';
import { errorMessage } from '../../../../shared/errors';
import { azureOnly } from '../../../../shared/trackers';
import { api } from '../../../api';
import { useStore } from '../../../store';
import { refreshWiki, trackBrain } from '../brainActions';
import { WikiRootPicker } from '../WikiRootPicker';

/** A brain that follows no wiki yet: choose one of the project's, and Shellie reads it at once. */
export function WikiChoice({ brain }: { brain: BrainView }) {
  const connection = useStore((s) =>
    s.connections.find((c) => c.id === brain.connectionId),
  );
  const notify = useStore((s) => s.notify);
  const [wiki, setWiki] = useState<BrainWiki | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!connection)
    return (
      <p>
        This brain&apos;s project is not connected on this computer, so its
        wikis cannot be listed.
      </p>
    );
  if (!azureOnly(connection))
    return (
      <p>A wiki can be read into a brain for Azure DevOps projects only.</p>
    );
  const follow = async () => {
    trackBrain('sources-action', { step: 'choose-wiki', source: 'wiki' });
    setBusy(true);
    setError(null);
    try {
      await api().invoke('brain:update', brain.id, { wiki });
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
      return;
    }
    // From here the panel shows the wiki it follows; the refresh says itself how it went.
    await refreshWiki(brain.id, notify);
    setBusy(false);
  };
  return (
    <div className="brain-wiki-choice">
      <WikiRootPicker
        connectionId={brain.connectionId}
        project={brain.project}
        value={wiki}
        onChange={setWiki}
        disabled={busy}
      />
      <p className="small muted">
        Shellie copies the pages once a day. Turning them into pages of the
        brain uses AI, and happens when you ask for it or switched it on.
      </p>
      {error && (
        <div className="conn-status-bad" role="alert">
          {error}
        </div>
      )}
      <div>
        <button
          type="button"
          className="btn btn-primary"
          disabled={!wiki || busy}
          onClick={() => void follow()}
        >
          Follow this wiki
        </button>
      </div>
    </div>
  );
}
