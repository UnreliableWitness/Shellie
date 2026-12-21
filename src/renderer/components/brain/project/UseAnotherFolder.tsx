import { useState } from 'react';
import { errorMessage } from '../../../../shared/errors';
import { api } from '../../../api';
import { trackBrain } from '../brainActions';

/**
 * "Use another folder" on a repository's card: pick a folder, and the repository's record points at it (same id, so
 * its settings and history stay). Main refuses with one sentence (an open task works in it, the folder has another
 * address); the sentence shows in place.
 */
export function UseAnotherFolder({
  repoId,
  name,
}: {
  repoId: string;
  name: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const pick = async () => {
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      const folder = await api().invoke('repos:pickFolder');
      if (!folder) return;
      const r = await api().invoke('repos:usePath', repoId, folder);
      trackBrain(r.ok ? 'use-folder' : 'use-folder-refused');
      if (r.ok) setDone(true);
      else setError(r.reason);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="setup-line-fix small">
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        disabled={busy}
        aria-label={`Use another folder for ${name}`}
        onClick={() => void pick()}
      >
        Use another folder
      </button>
      {done && <span className="muted">{name} now uses that folder.</span>}
      {error && (
        <span className="brain-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
