import { useState } from 'react';
import { errorMessage } from '../../../../shared/errors';
import { fileNames } from '../../../../shared/workAtRisk';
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
  const [done, setDone] = useState<string | null>(null);
  /** A folder that looks like a fork: asked about, and used when the person says so. */
  const [fork, setFork] = useState<{ folder: string; identity: string } | null>(
    null,
  );
  const use = async (folder: string, acceptFork?: string) => {
    const r = await api().invoke(
      'repos:usePath',
      repoId,
      folder,
      acceptFork ? { acceptFork } : undefined,
    );
    trackBrain(r.ok ? 'use-folder' : 'use-folder-refused');
    setFork(null);
    if (r.ok)
      setDone(
        `${name} now uses that folder.${
          r.kept
            ? ` The local files Shellie kept for its own copy (${fileNames(r.kept.files)}) stay in ${r.kept.folder}.`
            : ''
        }`,
      );
    else {
      setError(r.reason);
      if (r.fork) setFork({ folder, identity: r.fork });
    }
  };
  const pick = async () => {
    setBusy(true);
    setError(null);
    setDone(null);
    setFork(null);
    try {
      const folder = await api().invoke('repos:pickFolder');
      if (!folder) return;
      await use(folder);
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
        className="btn btn-sm"
        disabled={busy}
        aria-label={`Use another folder for ${name}`}
        onClick={() => void pick()}
      >
        Use another folder
      </button>
      {fork && (
        <button
          type="button"
          className="btn btn-sm"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setError(null);
            use(fork.folder, fork.identity)
              .catch((e: unknown) => setError(errorMessage(e)))
              .finally(() => setBusy(false));
          }}
        >
          Use it anyway
        </button>
      )}
      {done && <span className="muted">{done}</span>}
      {error && (
        <span className="brain-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
