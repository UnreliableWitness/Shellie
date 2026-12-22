import { useState } from 'react';
import { errorMessage } from '../../../../shared/errors';
import type { KeptEntry } from '../../../../shared/projectReport';
import { visibleText } from '../../../../shared/visibleText';
import { api } from '../../../api';
import { trackBrain } from '../brainActions';
import { useProjectRead } from './useProjectRead';

/**
 * The local files Shellie keeps for its clone, on the repository's card: each can be replaced through the same picker
 * that chose it (main opens it; the old one stays until the new copy is complete). Nothing when none is kept.
 */
export function KeptLocalFiles({
  repoId,
  name,
  hidden,
}: {
  repoId: string;
  name: string;
  hidden?: boolean;
}) {
  const { value } = useProjectRead(
    () => api().invoke('project:keptFiles', repoId),
    { hidden },
    [repoId],
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  if (!value?.length) return null;
  const replace = async ({ entry, folder }: KeptEntry) => {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const r = await api().invoke(
        'project:chooseLocalFile',
        repoId,
        entry,
        folder ? 'folder' : 'file',
        true,
      );
      if (!r) return;
      trackBrain('project-file-replace', {
        outcome: r.ok ? 'done' : 'refused',
      });
      if (r.ok) setDone(`${visibleText(entry)} is replaced on this computer.`);
      else setError(r.reason);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="setup-line-fix small">
      {value.map((k) => (
        <button
          key={k.entry}
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={busy}
          aria-label={`Replace ${visibleText(k.entry)} for ${name}`}
          onClick={() => void replace(k)}
        >
          Replace {visibleText(k.entry)}
        </button>
      ))}
      {done && (
        <span className="muted" role="status">
          {done}
        </span>
      )}
      {error && (
        <span className="brain-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
