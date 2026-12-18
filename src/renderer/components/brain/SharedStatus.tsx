import { useState } from 'react';
import type { BrainView } from '../../../shared/brain';
import {
  homeLabel,
  isFolderHome,
  NEWER_SHELLIE,
  parseRepoUrl,
  repoFullName,
  SCRUB_AGAIN,
} from '../../../shared/brainShare';
import { plural } from '../../../shared/text';
import { api } from '../../api';
import { FolderLine } from './FolderStatus';
import { GithubSignIn } from './GithubSignIn';

const RAN_AGAIN_MS = 60 * 60 * 1000;

/** `owner/name` of a repo address, or null when it is not one. */
const repoName = (remoteUrl: string): string | null => {
  const repo = parseRepoUrl(remoteUrl);
  return repo ? repoFullName(repo) : null;
};

/** The sync line of a shared brain (nothing for a local one): what the sync is doing, and a newer-Shellie note. */
export function SharedStatus({ brain }: { brain: BrainView }) {
  const [signingIn, setSigningIn] = useState(false);
  const s = brain.sharing;
  if (!s) return null;
  const org = homeLabel(s);
  const ahead = s.ahead ?? 0;
  // A brain signed in through Shellie's GitHub sign-in: main asked GitHub why the sign-in is refused.
  const shellie = s.signIn?.kind === 'shellie' ? s.signIn.user : null;
  const ended =
    s.status === 'unauthorized' && shellie !== null && s.signInEnded === true;
  const text = {
    ok: 'Shared · up to date',
    pending: `Sending ${plural(ahead, 'change')}`,
    unreachable: `Can't reach ${org} · ${plural(ahead, 'change')} waiting`,
    unauthorized: ended
      ? 'Your GitHub sign-in ended'
      : shellie !== null && s.signInEnded === false
        ? `${shellie} can no longer open this repo`
        : `Can't sign in to ${org}`,
    noOneDrive: "OneDrive isn't running · changes will go when it does",
    noFolder: "Can't find the Teams folder",
    newer: NEWER_SHELLIE,
    held:
      s.heldReason === 'unchecked'
        ? "Held: the changes couldn't be checked for secrets"
        : s.heldReason === 'scrub'
          ? SCRUB_AGAIN
          : `Held: possible secret in ${s.heldFile ?? 'a file'}`,
  }[s.status];
  // Only while it is on, or for an hour after it ended.
  const ranAgain = brain.jobs.some(
    (j) =>
      j.kind === 'capture' &&
      j.replays > 0 &&
      (j.status === 'queued' ||
        j.status === 'running' ||
        (j.endedAt !== null &&
          Date.now() - Date.parse(j.endedAt) < RAN_AGAIN_MS)),
  );
  if (isFolderHome(s)) return <FolderLine brain={brain} ranAgain={ranAgain} />;
  return (
    <>
      <span
        role="status"
        className={`small ${s.status !== 'ok' ? 'brain-shared-warn' : 'muted'}`}
      >
        {text}
        {ranAgain && ' · Ran a capture again'}
      </span>
      {ended && (
        <button
          type="button"
          className="btn btn-sm"
          aria-expanded={signingIn}
          onClick={() => setSigningIn((on) => !on)}
        >
          Sign in again
        </button>
      )}
      {ended && signingIn && (
        <div
          className="brain-signin-pop"
          role="dialog"
          aria-label="Sign in to GitHub"
        >
          <GithubSignIn
            github={{ repo: repoName(s.remoteUrl) ?? org, user: null }}
            onChanged={() => {
              setSigningIn(false);
              void api()
                .invoke('brain:syncNow', brain.id)
                .catch(() => undefined);
            }}
          />
        </div>
      )}
      {brain.newerShellie && (
        <span className="small brain-shared-warn">{NEWER_SHELLIE}</span>
      )}
    </>
  );
}
