import { useState } from 'react';
import { siteHost } from '../../../../shared/brainWiki';
import { api, tryInvoke } from '../../../api';
import { useStore } from '../../../store';
import { trackBrain } from '../brainActions';
import { ConnectSite } from './ConnectSite';

/** Who this computer is signed in as to the Confluence site a brain follows, and the form for another sign-in. */
export function SiteSignIn({
  siteUrl,
  email,
  refused,
  open,
  onOpen,
  onConnected,
}: {
  siteUrl: string;
  /** Null: nobody. */
  email: string | null;
  /** The site refuses it: who it is of would read as if all is well. */
  refused: boolean;
  open: boolean;
  onOpen: (open: boolean) => void;
  onConnected: () => void;
}) {
  const notify = useStore((s) => s.notify);
  const [busy, setBusy] = useState(false);
  if (open)
    return (
      <div className="brain-wiki-choice">
        <ConnectSite
          site={{ siteUrl, email: email ?? '' }}
          onCancel={() => onOpen(false)}
          onConnected={() => {
            onOpen(false);
            onConnected();
          }}
        />
      </div>
    );
  if (email === null || refused) return null;
  const signOut = async () => {
    trackBrain('sources-action', { step: 'sign-out', source: 'wiki' });
    setBusy(true);
    await tryInvoke(() => api().invoke('confluence:signOut', siteUrl), notify);
    setBusy(false);
  };
  return (
    <div className="brain-source-account">
      <span className="muted small">
        Signed in to {siteHost(siteUrl)} as {email}
      </span>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        disabled={busy}
        onClick={() => onOpen(true)}
      >
        Change
      </button>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        disabled={busy}
        onClick={() => void signOut()}
      >
        Sign out
      </button>
    </div>
  );
}
