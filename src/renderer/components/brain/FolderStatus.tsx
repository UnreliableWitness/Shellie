import { useEffect, useRef, useState } from 'react';
import type { BrainView } from '../../../shared/brain';
import {
  NEWER_SHELLIE,
  NOT_SYNCED,
  TWO_BRAIN_FILES,
  teamsSentences,
  type FolderInspect,
  type TeamsAction,
} from '../../../shared/brainShare';
import { errorMessage } from '../../../shared/errors';
import { api } from '../../api';
import { useClock } from '../../hooks/useClock';
import { ConfirmBar } from '../ui';
import { trackBrain } from './brainActions';
import { teamsStatusOf } from './sharing';

/** How often the line looks at the clock: its text, and so what is read aloud, changes only when the status does. */
const CLOCK_MS = 30_000;
/** The class of what says how the brain is: where the focus goes when a button that helped is gone. */
export const LINE = 'folder-line';

/** The header's line of a brain in a Teams folder: what is well. Trouble is under the header (`FolderStatus`). */
export function FolderLine({
  brain,
  ranAgain,
}: {
  brain: BrainView;
  ranAgain: boolean;
}) {
  useClock(CLOCK_MS);
  const status = teamsStatusOf(brain, new Date());
  const text = [
    status && !status.warn && status.text,
    ranAgain && 'Ran a capture again',
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <span
      role="status"
      tabIndex={-1}
      className={`small muted ${LINE}`}
      title={text || undefined}
    >
      {text}
    </span>
  );
}

/** Under the header of a brain in a Teams folder: what is wrong, and the step that helps. Nothing when all is well. */
export function FolderStatus({
  brain,
  elsewhere = false,
  onScrub,
}: {
  brain: BrainView;
  /** The Sources panel shows the trouble and its step now. */
  elsewhere?: boolean;
  /** Opens the scrub form. */
  onScrub: () => void;
}) {
  useClock(CLOCK_MS);
  const now = teamsStatusOf(brain, new Date());
  const status = elsewhere ? null : now;
  const text = [
    status?.warn && (status.more ? teamsSentences(status) : status.text),
    brain.newerShellie &&
      !brain.archived &&
      now?.text !== NEWER_SHELLIE &&
      NEWER_SHELLIE,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <div className={text ? 'folder-strip' : 'folder-strip is-empty'}>
      {/* always there, so that what comes into it is read aloud */}
      <span role="status" tabIndex={-1} className={`small ${LINE}`}>
        {text}
      </span>
      {status?.action && (
        <FolderHelp
          key={status.action}
          brain={brain}
          action={status.action}
          onScrub={onScrub}
        />
      )}
    </div>
  );
}

/** What each question says before anything happens. */
const ASKS = {
  fill: {
    message:
      'Shellie puts the whole brain in the Teams folder again. Do this when someone emptied it by mistake. If OneDrive was just signed out or is still bringing files, wait for it instead. Everything that was ever sent goes in again, also what was taken out of the pages later.',
    confirm: 'Fill it again',
  },
  release: {
    message:
      'Shellie could not finish removing a secret. Changes that wait may still hold it, and what is sent to the Teams folder cannot be taken back.',
    confirm: 'I checked what waits. Send it',
  },
  relink: { message: NOT_SYNCED, confirm: 'Use this folder' },
} as const;
type Ask = keyof typeof ASKS;
type Step = TeamsAction | 'release';

/** Why a picked folder cannot be the brain's; null: it may. */
const refusalOf = (saw: FolderInspect): string | null =>
  // of a brain this person does not have it is another's: main looks for the right one
  saw.duplicateMarker && saw.brain?.alreadyHave !== false
    ? TWO_BRAIN_FILES
    : saw.writable
      ? null
      : "You can't add files to this folder. Ask the person who manages the channel.";

/**
 * The button (for a held brain two) that helps a brain in a Teams folder, its question, and why it did not work. On the
 * brain's page and in Sources. Give it `key={action}`: a question goes with the trouble it was about.
 */
export function FolderHelp({
  brain,
  action,
  onScrub,
}: {
  brain: BrainView;
  action: TeamsAction;
  onScrub: () => void;
}) {
  const [asking, setAsking] = useState<Ask | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The picked folder nothing syncs, while it is asked about. */
  const picked = useRef('');
  const running = useRef(false);
  const pressed = useRef(false);
  // The button the person pressed goes when it helped: the focus goes to what the brain says now.
  useEffect(
    () => () => {
      if (!pressed.current) return;
      queueMicrotask(() => {
        if (document.activeElement !== document.body) return;
        document
          .querySelector<HTMLElement>(`.${LINE}:not(:empty)`)
          ?.focus({ preventScroll: true });
      });
    },
    [],
  );

  /** `fn` gives the question to ask next, if there is one. */
  const run = async (fn: () => Promise<Ask | void>) => {
    if (running.current) return;
    running.current = true;
    pressed.current = true;
    setBusy(true);
    setError(null);
    let next: Ask | null = null;
    try {
      next = (await fn()) ?? null;
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      running.current = false;
      setBusy(false);
      setAsking(next);
    }
  };
  const count = (step: Step) => trackBrain('teams-help', { step });
  const pick = () =>
    run(async () => {
      const folder = await api().invoke('brain:pickFolder');
      if (!folder) return;
      count('relink');
      const saw = await api().invoke('brain:teams:inspect', folder);
      const refusal = refusalOf(saw);
      if (refusal) throw new Error(refusal);
      if (!saw.synced) {
        picked.current = folder;
        return 'relink';
      }
      await api().invoke('brain:relinkFolder', brain.id, folder);
    });
  const confirmed = (what: Ask) =>
    run(async () => {
      if (what === 'relink')
        return api().invoke('brain:relinkFolder', brain.id, picked.current);
      count(what);
      await api().invoke(
        what === 'fill' ? 'brain:fillFolderAgain' : 'brain:releaseHold',
        brain.id,
      );
    });
  /** A step that asks nothing. */
  const help = (step: Step, fn: () => Promise<void>) => () => {
    count(step);
    void run(fn);
  };
  const button = (label: string, onClick: () => void) => (
    // not disabled while it runs: that would take the focus away
    <button
      type="button"
      className="btn btn-sm"
      aria-disabled={busy || undefined}
      onClick={() => {
        if (!running.current) onClick();
      }}
    >
      {label}
    </button>
  );
  const ask = (what: Ask) => () => {
    setError(null);
    setAsking(what);
  };
  return (
    <div className="folder-help">
      {action === 'openOneDrive' &&
        button(
          'Open OneDrive',
          help(action, () => api().invoke('brain:teams:open', 'onedrive')),
        )}
      {action === 'relink' && button('Choose it again', () => void pick())}
      {action === 'fill' && button('Fill the folder again', ask('fill'))}
      {action === 'scrub' && (
        <>
          {button('Remove it', () => {
            count(action);
            onScrub();
          })}
          {button('I checked it myself', ask('release'))}
        </>
      )}
      {action === 'dismissLeft' &&
        button(
          'Got it',
          help(action, () => api().invoke('brain:dismissLeft', brain.id)),
        )}
      {busy && <span className="small muted">Working…</span>}
      {asking && (
        <ConfirmBar
          message={ASKS[asking].message}
          confirmLabel={ASKS[asking].confirm}
          busy={busy}
          onConfirm={() => void confirmed(asking)}
          onCancel={() => setAsking(null)}
        />
      )}
      {error && (
        <p role="alert" className="conn-status-bad">
          {error}
        </p>
      )}
    </div>
  );
}
