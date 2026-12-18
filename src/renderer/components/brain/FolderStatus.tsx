import { useEffect, useRef, useState } from 'react';
import type { BrainView } from '../../../shared/brain';
import {
  NEWER_SHELLIE,
  teamsSentences,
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
const LINE = 'folder-line';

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
  onScrub,
}: {
  brain: BrainView;
  /** Opens the scrub form. */
  onScrub: () => void;
}) {
  useClock(CLOCK_MS);
  const status = teamsStatusOf(brain, new Date());
  const text = [
    status?.warn && (status.more ? teamsSentences(status) : status.text),
    brain.newerShellie && status?.text !== NEWER_SHELLIE && NEWER_SHELLIE,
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
      'Shellie puts the whole brain in the Teams folder again. Do this when someone emptied it by mistake. If OneDrive was just signed out or is still bringing files, wait for it instead.',
    confirm: 'Fill it again',
    channel: 'brain:fillFolderAgain',
  },
  release: {
    message:
      'Shellie could not finish removing a secret. Changes that wait may still hold it, and what is sent to the Teams folder cannot be taken back.',
    confirm: 'I checked what waits. Send it',
    channel: 'brain:releaseHold',
  },
} as const;
type Ask = keyof typeof ASKS;
type Step = TeamsAction | 'release';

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

  const run = async (step: Step, fn: () => Promise<unknown>) => {
    if (running.current) return;
    running.current = true;
    pressed.current = true;
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      running.current = false;
      setBusy(false);
      setAsking(null);
    }
    trackBrain('teams-help', { step });
  };
  const relink = () =>
    run('relink', async () => {
      const folder = await api().invoke('brain:pickFolder');
      if (folder) await api().invoke('brain:relinkFolder', brain.id, folder);
    });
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
          () =>
            void run(action, () =>
              api().invoke('brain:teams:open', 'onedrive'),
            ),
        )}
      {action === 'relink' && button('Choose it again', () => void relink())}
      {action === 'fill' && button('Fill the folder again', ask('fill'))}
      {action === 'scrub' && (
        <>
          {button('Remove it', () => {
            trackBrain('teams-help', { step: action });
            onScrub();
          })}
          {button("I can't name it any more", ask('release'))}
        </>
      )}
      {action === 'dismissLeft' &&
        button(
          'Got it',
          () =>
            void run(action, () => api().invoke('brain:dismissLeft', brain.id)),
        )}
      {busy && <span className="small muted">Working…</span>}
      {asking && (
        <ConfirmBar
          message={ASKS[asking].message}
          confirmLabel={ASKS[asking].confirm}
          busy={busy}
          onConfirm={() =>
            void run(asking, () => api().invoke(ASKS[asking].channel, brain.id))
          }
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
