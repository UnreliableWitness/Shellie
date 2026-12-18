import { useEffect, useState } from 'react';
import type { BrainView } from '../../../../shared/brain';
import { alreadyShared, STILL_BRINGING } from '../../../../shared/brainShare';
import { plural } from '../../../../shared/text';
import { api, tryInvoke } from '../../../api';
import { useCopied } from '../../../hooks/useCopied';
import { useStore } from '../../../store';
import { Guide } from '../guide/Guide';
import {
  shareTeamsSteps,
  type GuideStep,
  type TeamsPick,
} from '../guide/guideSteps';
import { useTeamsLook } from '../guide/useTeamsLook';
import { OpenSetup, ShareFooter, ShareNow, SourcesLine } from './ShareParts';
import { atWork, useShareRun, type ByHand } from './shareWait';
import { useStepFocus } from './useStepFocus';

type Folder = { path: string; name: string; where: string };

const NONE: ReadonlySet<string> = new Set();
const lastPart = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;

/** The guide for sharing through a Teams channel's folder: OneDrive, the folder, the check, the text to paste. */
export function ShareTeams({
  brain,
  entered,
  onClose,
  onSources,
  onBack,
  onGit,
}: {
  brain: BrainView;
  entered: boolean;
  onClose: () => void;
  onSources: () => void;
  onBack: (() => void) | null;
  onGit: () => void;
}) {
  const go = useStore((s) => s.go);
  const notify = useStore((s) => s.notify);
  const { copied, copy } = useCopied();
  const sharing = useShareRun(brain);
  const { run, under, teamHasBrain } = sharing;
  // Where the share the card opened on goes.
  const [saved] = useState(() =>
    run?.target.way === 'teams' ? run.target : undefined,
  );
  const [pick, setPick] = useState<TeamsPick>(saved?.folder ?? null);
  /** The radio that is on; null: none was chosen yet. */
  const [chosen, setChosen] = useState<string | null>(null);
  const [byHand, setByHand] = useState<ByHand | null>(saved?.byHand ?? null);
  /** The folders listed when the person said they added another one. */
  const [known, setKnown] = useState<ReadonlySet<string>>(NONE);
  /** The folder the person was warned about: nothing seems to sync it. */
  const [warned, setWarned] = useState<string | null>(null);
  /** The folders found to hold a brain of this project when sharing in them. */
  const [taken, setTaken] = useState<ReadonlySet<string>>(NONE);
  const result = run?.result ?? null;
  const shared =
    result?.status === 'shared' && 'text' in result ? result : null;
  const { look, error: lookError } = useTeamsLook(!atWork(run) && !shared);
  const teamBrain =
    result?.status === 'teamBrain' ||
    !!look?.brains.some((b) => b.connectionId === brain.connectionId);
  // There is nothing to wait for any more, and the card says why.
  useEffect(() => {
    if (teamBrain && run?.phase === 'syncing') teamHasBrain();
  });
  // Back to the folders, with this one known to hold a brain (a new pick puts the result away).
  if (result?.status === 'hasBrain' && pick) {
    setTaken(new Set(taken).add(pick.path));
    setChosen(pick.path);
    setPick(null);
  }

  const listed: Folder[] = (look?.folders ?? []).map((f) => ({
    path: f.path,
    name: f.name,
    where: `OneDrive - ${f.account} › ${f.name}`,
  }));
  const folders =
    byHand && !listed.some((f) => f.path === byHand.path)
      ? [...listed, { ...byHand, where: byHand.path }]
      : listed;
  const fresh = folders.filter((f) => !known.has(f.path));
  // One folder to choose from, or one that is new: that one. Of more, the person says which.
  const folder =
    folders.find((f) => f.path === chosen) ??
    (chosen === null && fresh.length === 1 ? fresh[0] : undefined);
  const saw = byHand && folder?.path === byHand.path ? byHand.saw : null;
  const folderTaken =
    folder !== undefined &&
    (taken.has(folder.path) ||
      (!!saw?.brain && saw.brain.connectionId === brain.connectionId));

  // The step that is open whatever the look says: a share under way, or done, is not hidden by OneDrive stopping. Nor
  // is how a share ended before the first look answers.
  const forced = shared
    ? 'share'
    : under || (run && pick && !look)
      ? 'check'
      : null;
  const steps = shareTeamsSteps({
    look: look && {
      ...look,
      folders: folders.map((f) => ({ ...f, account: '' })),
    },
    known,
    pick,
    checked: shared !== null,
    shared: false,
  }).map((s): GuideStep => {
    const { note: _, ...bare } = s;
    const step: GuideStep = !forced
      ? s
      : s.id === forced
        ? { ...s, state: 'now' }
        : s.state === 'done'
          ? s
          : { ...bare, state: 'todo' };
    switch (s.id) {
      case 'pick':
        return pick
          ? { ...step, title: pick.name }
          : step.state === 'now' && !teamBrain
            ? {
                ...step,
                note: `Shellie makes a folder “Shellie brain - ${brain.name}” inside it.`,
              }
            : step;
      case 'check':
        return shared
          ? {
              ...step,
              title: 'The brain is checked',
              note: `No possible secrets found.${brain.health ? ` ${plural(brain.health.pages, 'page')}.` : ''}`,
            }
          : { ...step, note: 'Sync, possible secrets.' };
      case 'share':
        return shared
          ? {
              ...step,
              title: 'Shared. Tell your colleagues',
              note: "The brain is in the channel's folder. OneDrive uploads it; that can take a few minutes.",
            }
          : step;
      default:
        return step;
    }
  });
  const open = steps.find((s) => s.state === 'now' || s.state === 'problem');
  const { guide, pressed } = useStepFocus(
    open?.id,
    entered,
    !!run?.byPress && atWork(run),
  );

  const openApp = (what: 'teams' | 'onedrive') =>
    void tryInvoke(() => api().invoke('brain:teams:open', what), notify);
  const chooseMyself = () =>
    void tryInvoke(async () => {
      const path = await api().invoke('brain:pickFolder');
      if (!path) return;
      const seen = await api().invoke('brain:teams:inspect', path);
      setByHand({ path, name: lastPart(path), saw: seen });
      setChosen(path);
      setWarned(null);
      setKnown(NONE);
      pressed();
    }, notify);
  const use = () => {
    if (!folder) return;
    if (saw && !saw.synced && warned !== folder.path) {
      setWarned(folder.path);
      return;
    }
    sharing.putAway();
    setPick({ path: folder.path, name: folder.name });
    pressed();
  };

  const already = (
    <>
      <p role="alert">{alreadyShared(brain.project)}</p>
      <div className="share-row">
        <button
          type="button"
          className="btn btn-sm"
          onClick={() =>
            go({
              kind: 'settings',
              scope: 'project',
              connectionId: brain.connectionId,
              section: 'project-brains',
            })
          }
        >
          Open the project&apos;s brains
        </button>
      </div>
    </>
  );

  const body = (id: string) => {
    if (id === 'onedrive')
      return look?.oneDrive === 'missing' ? (
        <p className="small">
          Install OneDrive from Microsoft, sign in to your work account, and
          come back here.
        </p>
      ) : look && look.oneDrive !== 'ok' ? (
        <div className="share-row">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => openApp('onedrive')}
          >
            Open OneDrive
          </button>
        </div>
      ) : null;
    // Told before anything is picked, and also when it shows up later: a second brain is never offered.
    if (teamBrain && !shared && !atWork(run)) return already;
    switch (id) {
      case 'folder':
        return (
          <>
            <ol>
              <li>
                Open the {brain.project} channel in Teams and go to <b>Files</b>{' '}
                (or <b>Shared</b>).
              </li>
              <li>
                Choose <b>Add shortcut to OneDrive</b>.
              </li>
              <li>Wait here. Shellie sees the folder when it appears.</li>
            </ol>
            <div className="share-row">
              <span className="small muted">
                {known.size > 0
                  ? 'Waiting for another folder…'
                  : 'Looking for the folder…'}
              </span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => openApp('teams')}
              >
                Open Teams
              </button>
              <button
                type="button"
                className="link small"
                onClick={chooseMyself}
              >
                Choose the folder myself
              </button>
              {known.size > 0 && (
                <button
                  type="button"
                  className="link small"
                  onClick={() => {
                    setKnown(NONE);
                    pressed();
                  }}
                >
                  Cancel
                </button>
              )}
            </div>
          </>
        );
      case 'pick':
        return (
          <>
            {look?.brains.some((b) => !b.ready) && (
              <p className="small">{STILL_BRINGING}</p>
            )}
            <fieldset className="brain-share-where">
              <legend className="small muted">Channel folder</legend>
              {folders.map((f) => (
                <label key={f.path} className="share-folder">
                  <input
                    type="radio"
                    name="share-folder"
                    checked={folder?.path === f.path}
                    onChange={() => {
                      setChosen(f.path);
                      setWarned(null);
                    }}
                  />
                  <span>
                    {f.name}
                    <span className="small muted">{f.where}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            {folderTaken ? (
              already
            ) : saw && !saw.writable ? (
              <p role="alert">
                You can&apos;t add files to that folder. Ask an owner of the
                channel for access, or choose another folder.
              </p>
            ) : (
              <>
                <p className="share-warning">
                  <b>Everyone in this channel can read and change the brain</b>,
                  customers and guests included. Pick a channel that fits what
                  the brain holds.
                </p>
                {folder && warned === folder.path && (
                  <p role="alert">
                    Nothing seems to sync this folder. Colleagues only get the
                    brain if something does.
                  </p>
                )}
              </>
            )}
            <div className="share-row">
              {!folderTaken && !(saw && !saw.writable) && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={!folder}
                  onClick={use}
                >
                  Use this folder
                </button>
              )}
              <button
                type="button"
                className="link small"
                onClick={() => {
                  setKnown(new Set(folders.map((f) => f.path)));
                  // The one that appears is then the one that is on.
                  setChosen(null);
                  pressed();
                }}
              >
                I added another one
              </button>
            </div>
          </>
        );
      case 'check':
        return (
          <>
            <SourcesLine onSources={onSources} />
            {result?.status === 'oldGit' && (
              <>
                <p role="alert">
                  This is git {result.version}. Shellie needs 2.33 or newer.
                </p>
                <div className="share-row">
                  <OpenSetup />
                </div>
              </>
            )}
            <ShareNow
              brain={brain}
              sharing={sharing}
              label={`Share in ${pick?.name ?? ''}`}
              onShare={() => {
                if (pick)
                  sharing.share({
                    way: 'teams',
                    folder: pick,
                    byHand: byHand?.path === pick.path ? byHand : null,
                  });
              }}
            >
              <button
                type="button"
                className="link small"
                onClick={() => {
                  sharing.putAway();
                  setPick(null);
                  pressed();
                }}
              >
                Choose another folder
              </button>
            </ShareNow>
          </>
        );
      default:
        return (
          shared && (
            <>
              <div className="share-text">{shared.text}</div>
              <div className="share-row">
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  aria-live="polite"
                  onClick={() => void copy(shared.text)}
                >
                  {copied !== null ? 'Copied' : 'Copy the text'}
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => openApp('teams')}
                >
                  Open the channel
                </button>
              </div>
            </>
          )
        );
    }
  };

  return (
    <div className="share-guide" ref={guide} tabIndex={-1}>
      <h2>Share through Teams</h2>
      {!shared && (
        <p className="small muted">
          Shellie checks each step itself and goes on when it is done.
        </p>
      )}
      <Guide label="Share through Teams" steps={steps}>
        {(s) => (
          <div className="share-step">
            {body(s.id)}
            {run?.error && (
              <p role="alert" className="conn-status-bad">
                {run.error}
              </p>
            )}
            {lookError && !atWork(run) && lookError !== run?.error && (
              <p className="small muted">{lookError}</p>
            )}
          </div>
        )}
      </Guide>
      <ShareFooter
        sharing={sharing}
        onClose={onClose}
        onBack={onBack}
        other={{ label: 'Share through git instead', go: onGit }}
      />
    </div>
  );
}
