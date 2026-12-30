import { useState } from 'react';
import type { BrainSharing, BrainView } from '../../../shared/brain';
import { errorMessage } from '../../../shared/errors';
import { isFolderHome, sharedOnGithub } from '../../../shared/brainShare';
import { onTracker } from '../../../shared/trackers';
import { api } from '../../api';
import { ShareAccess } from './share/ShareAccess';
import { orgName } from './sharing';

type Step = null | 'ask' | 'stop' | 'take' | 'leave' | 'access';

/** How a brain in a repo of the person's own signs in, for the sharing line; nothing for an Azure DevOps home. */
const signedInAs = (sharing: BrainSharing): string =>
  sharing.home !== 'repo' // a project's or company's home and a Teams folder have no sign-in of their own
    ? ''
    : sharing.signIn?.kind === 'gh'
      ? `, signed in as ${sharing.signIn.user} (GitHub CLI)`
      : sharing.signIn?.kind === 'shellie'
        ? `, signed in as ${sharing.signIn.user} (Shellie)`
        : sharing.signIn?.kind === 'token'
          ? ', signed in with the token you entered'
          : ', signed in as git is on this machine';

/** Where the person deletes a shared brain's repo. */
const repoPlace = (sharing: BrainSharing): string =>
  sharing.home === 'repo'
    ? 'on its host'
    : onTracker({ provider: sharedOnGithub(sharing) ? 'github' : undefined });

/** The keeper of a shared brain with colleagues who joined: archiving, deleting or stopping first asks to hand over. */
export const asksHandOver = (brain: BrainView): boolean =>
  !!brain.sharing && !!brain.keeper?.me && brain.keeper.members.length > 0;

/** A member (not the keeper) of a shared brain: they leave it rather than archive or delete it. */
export const isMember = (brain: BrainView): boolean =>
  !!brain.sharing && !!brain.keeper && !brain.keeper.me;

/** A label and a select of the members the keeper can hand over to. */
function MemberPicker({
  id,
  label,
  members,
  value,
  onChange,
}: {
  id: string;
  label: string;
  members: { installId: string; name: string }[];
  value: string;
  onChange: (installId: string) => void;
}) {
  return (
    <>
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        className="field"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">Pick a member</option>
        {members.map((m) => (
          <option key={m.installId} value={m.installId}>
            {m.name}
          </option>
        ))}
      </select>
    </>
  );
}

/**
 * Asks the keeper to hand over before they stop, archive or delete, so the brain-wide automatic jobs keep running for
 * the colleagues: a member to pick and Hand over, or `<anyway>` to go on without.
 */
export function HandOverFirst({
  brain,
  anyway,
  onAnyway,
  onCancel,
}: {
  brain: BrainView;
  /** The label of going on without a hand-over ("Stop anyway"). */
  anyway: string;
  onAnyway: () => void;
  onCancel: () => void;
}) {
  const [member, setMember] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = `handover-${brain.id}`;
  const members = brain.keeper?.members ?? [];
  const handOver = async () => {
    setBusy(true);
    setError(null);
    try {
      await api().invoke('brain:handOver', brain.id, member);
      onCancel();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="conn-confirm" role="status">
      <span>
        You keep this brain. Hand over first, so the digest, /sync and the other
        automatic jobs keep running for your colleagues.
      </span>
      <MemberPicker
        id={id}
        label="New keeper"
        members={members}
        value={member}
        onChange={setMember}
      />
      <button
        type="button"
        className="btn btn-sm"
        disabled={busy || !member}
        onClick={() => void handOver()}
      >
        Hand over
      </button>
      <button
        type="button"
        className="btn btn-warn btn-sm"
        disabled={busy}
        onClick={onAnyway}
      >
        {anyway}
      </button>
      <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>
        Cancel
      </button>
      {error && (
        <div className="conn-status-bad" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}

/**
 * A shared brain's keeper and the ways out: hand over and Stop sharing (the keeper), take over and Leave (a member).
 */
export function SharingControls({ brain }: { brain: BrainView }) {
  const [step, setStep] = useState<Step>(null);
  /** Access is being given: the list stays until it shows how that went. */
  const [giving, setGiving] = useState(false);
  const [member, setMember] = useState('');
  const [withFolder, setWithFolder] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keeper = brain.keeper;
  const sharing = brain.sharing;
  if (!sharing || !keeper) return null;

  const run = async (fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await fn();
      setStep(null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const id = `keeper-${brain.id}`;
  const teams = isFolderHome(sharing);
  const givesAccess = keeper.me && sharedOnGithub(sharing);
  return (
    <div className="small">
      <div>
        {teams ? (
          `Shared through a Teams folder, kept by ${keeper.me ? 'you' : keeper.name}.`
        ) : (
          <>
            Shared on {orgName(sharing.homeOrganizationUrl)}/
            {sharing.homeProject}
            {signedInAs(sharing)}. Keeper: {keeper.me ? 'you' : keeper.name}.
          </>
        )}
      </div>
      <div className="row">
        {keeper.me && keeper.members.length > 0 && (
          <>
            <MemberPicker
              id={id}
              label="Hand over to"
              members={keeper.members}
              value={member}
              onChange={setMember}
            />
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={busy || giving || !member}
              onClick={() =>
                void run(() => api().invoke('brain:handOver', brain.id, member))
              }
            >
              Hand over
            </button>
          </>
        )}
        {givesAccess && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setStep('access')}
          >
            Give people access
          </button>
        )}
        {!keeper.me && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setStep('take')}
          >
            Take over
          </button>
        )}
        {keeper.me ? (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={giving}
            onClick={() => setStep(asksHandOver(brain) ? 'ask' : 'stop')}
          >
            Stop sharing
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setStep('leave')}
          >
            Leave
          </button>
        )}
      </div>
      {step === 'access' && givesAccess && (
        <ShareAccess
          brainId={brain.id}
          onGiving={setGiving}
          onDone={() => setStep(null)}
        />
      )}
      {step === 'ask' && (
        <HandOverFirst
          brain={brain}
          anyway="Stop anyway"
          onAnyway={() => setStep('stop')}
          onCancel={() => setStep(null)}
        />
      )}
      {step === 'stop' && (
        <div className="conn-confirm" role="status">
          <span>
            This brain becomes local again. Its folder and history stay; what
            colleagues already have stays with them.{' '}
            {teams
              ? 'The Teams folder stays; delete it in Teams to end it for everyone.'
              : `The repo stays; delete it ${repoPlace(sharing)} to end it for everyone.`}
          </span>
          <button
            type="button"
            className="btn btn-warn btn-sm"
            disabled={busy}
            onClick={() =>
              void run(() => api().invoke('brain:stopSharing', brain.id))
            }
          >
            Stop sharing this brain
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setStep(null)}
          >
            Cancel
          </button>
        </div>
      )}
      {step === 'leave' && (
        <div className="conn-confirm" role="status">
          <span>
            {teams
              ? 'Leave this brain? Your copy stays on this computer, archived, unless you delete it. The Teams folder stays as it is, and colleagues keep the brain.'
              : 'Leave this brain? Colleagues keep it. Your copy stops syncing and is archived, or deleted.'}
          </span>
          <label className="row small">
            <input
              type="checkbox"
              checked={withFolder}
              onChange={(e) => setWithFolder(e.target.checked)}
            />
            {teams
              ? "Also delete the brain's folder on this computer"
              : 'Also delete the folder'}
          </label>
          <button
            type="button"
            className="btn btn-warn btn-sm"
            disabled={busy}
            onClick={() =>
              void run(() => api().invoke('brain:leave', brain.id, 'archive'))
            }
          >
            Leave and archive
          </button>
          <button
            type="button"
            className="btn btn-warn btn-sm"
            disabled={busy}
            onClick={() =>
              void run(() =>
                api().invoke('brain:leave', brain.id, 'delete', withFolder),
              )
            }
          >
            Leave and delete
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setStep(null)}
          >
            Cancel
          </button>
        </div>
      )}
      {step === 'take' && (
        <div className="conn-confirm" role="status">
          <span>
            Take over from {keeper.name}? Allowed when their Shellie has not
            sent changes in 14 days. The weekly digest, /sync and the other
            automatic jobs then run here.
          </span>
          <button
            type="button"
            className="btn btn-warn btn-sm"
            disabled={busy}
            onClick={() =>
              void run(() => api().invoke('brain:takeOver', brain.id))
            }
          >
            Take over as keeper
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setStep(null)}
          >
            Cancel
          </button>
        </div>
      )}
      {error && (
        <div className="conn-status-bad" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}
