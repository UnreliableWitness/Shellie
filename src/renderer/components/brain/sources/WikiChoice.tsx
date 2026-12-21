import { useState } from 'react';
import type { BrainView, BrainWiki } from '../../../../shared/brain';
import { errorMessage } from '../../../../shared/errors';
import { azureOnly } from '../../../../shared/trackers';
import { api } from '../../../api';
import { useStore } from '../../../store';
import { refreshWiki, trackBrain } from '../brainActions';
import { keeperElsewhere } from '../sharing';
import { WikiRootPicker } from '../WikiRootPicker';

/**
 * A brain that follows no wiki yet: choose one of the project's. The computer that does the brain's work reads it: this
 * one at once, a colleague's by itself once the choice reaches it, so what follows a first read happens there too.
 */
export function WikiChoice({ brain }: { brain: BrainView }) {
  const connection = useStore((s) =>
    s.connections.find((c) => c.id === brain.connectionId),
  );
  const notify = useStore((s) => s.notify);
  const keeper = keeperElsewhere(brain);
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
    // Saved: the panel shows the wiki from here and this component goes, so a notice says what comes next.
    if (keeper) {
      notify(
        'info',
        `This brain follows the wiki now. ${keeper}'s Shellie reads it, the next time it is open.`,
      );
      return;
    }
    notify(
      'info',
      'This brain follows the wiki now. Shellie is copying its pages, which can take a few minutes.',
    );
    await refreshWiki(brain.id, notify);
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
        Shellie copies the wiki once a day, which uses no AI. Writing what
        changed into the brain does: press Sync under Add, or switch on “Sync
        after a refresh” there.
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
