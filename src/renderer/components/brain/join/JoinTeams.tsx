import { useEffect, useRef, useState } from 'react';
import {
  alreadyHaveBrain,
  type FolderInspect,
  type TeamsBrain,
} from '../../../../shared/brainShare';
import { api, tryInvoke } from '../../../api';
import { useStore } from '../../../store';
import { BusyBar } from '../BusyBar';
import { Guide } from '../guide/Guide';
import { joinTeamsSteps, type GuideStep } from '../guide/guideSteps';
import {
  AddFolderLines,
  channelOf,
  lastPart,
  OneDriveHelp,
  OpenProjectBrains,
  OpenTeams,
} from '../guide/TeamsParts';
import { useTeamsLook } from '../guide/useTeamsLook';
import { OpenSetup } from '../share/ShareParts';
import { useStepFocus } from '../share/useStepFocus';
import {
  folderToOpen,
  joinSeen,
  startJoin,
  useJoinRun,
  whenJoined,
} from './joinRun';
import { useAfterJoin } from './useAfterJoin';

/** What can be told of a brain before it is picked. */
const about = (b: TeamsBrain) => {
  const what = !b.ready
    ? 'OneDrive is still bringing its files'
    : !b.project
      ? 'Its project could not be read'
      : b.alreadyHave
        ? `${b.project} · you already have a brain for it`
        : b.project;
  return `${what} · ${channelOf(b.path)}`;
};

/**
 * What is in the folder the person (or the card) chose while the look does not list its brain, asked again with every
 * look: OneDrive may still bring it.
 */
function useOutside(
  folder: string | null,
  look: object | null,
  listed: boolean,
) {
  const [seen, setSeen] = useState<{
    folder: string;
    saw: FolderInspect;
  } | null>(null);
  const busy = useRef(false);
  useEffect(() => {
    if (!folder || !look || listed || busy.current) return;
    busy.current = true;
    api()
      .invoke('brain:teams:inspect', folder)
      .then(
        (saw) => setSeen({ folder, saw }),
        () => undefined,
      )
      .finally(() => {
        busy.current = false;
      });
  }, [folder, look, listed]);
  return { saw: seen?.folder === folder ? seen?.saw : undefined, setSeen };
}

/** The guide for joining a brain in a Teams channel's folder: OneDrive, the folder, the project, git, the join. */
export function JoinTeams({
  folder,
  via,
  from,
  entered,
  onBack,
  onGit,
}: {
  /** The brain's folder, when it is known: the card's, or the one picked before the project was added. */
  folder?: string;
  via: 'card' | 'folder';
  from?: 'get-started';
  entered: boolean;
  onBack: () => void;
  onGit: () => void;
}) {
  const go = useStore((s) => s.go);
  const notify = useStore((s) => s.notify);
  const after = useAfterJoin(from);
  /** The folder the guide is for; null: none was picked yet. */
  const [chosen, setChosen] = useState<string | null>(() => {
    const open = folderToOpen();
    return folder ?? open;
  });
  /** The radio that is on. */
  const [radio, setRadio] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const { look, error: lookError } = useTeamsLook(!paused);

  const brains = look?.brains ?? [];
  const inLook = brains.find((b) => b.path === chosen);
  const { saw, setSeen } = useOutside(chosen, look, inLook !== undefined);
  // The only one there is, when it can be joined or OneDrive still brings it. Anything else the person picks.
  const only =
    brains.length === 1 &&
    !brains[0].alreadyHave &&
    (brains[0].connectionId !== null || !brains[0].ready)
      ? brains[0]
      : null;
  const twice = saw?.duplicateMarker === true;
  const brain =
    chosen === null
      ? only
      : (inLook ??
        (saw?.brain && !twice
          ? (brains.find((b) => b.path === saw.brain?.path) ?? saw.brain)
          : null));
  const target = brain?.path ?? chosen;
  const run = useJoinRun(target);
  const joining = run?.error === null;
  // Nothing is looked for while it joins, but for the first look of a guide that opens meanwhile.
  const pause = joining && look !== null;
  useEffect(() => setPaused(pause), [pause]);
  const failed = run?.error ?? null;
  useEffect(() => {
    if (target && failed !== null) joinSeen(target);
  }, [target, failed]);
  useEffect(
    () =>
      whenJoined((at, made) => {
        if (at === target) after(made);
      }),
    [target, after],
  );

  // A join under way, or how it ended before the first look answers, is not hidden by what the look says.
  const forced = joining || (failed !== null && !look);
  const steps = joinTeamsSteps({ look, brain, joined: false }).map(
    (s): GuideStep => {
      const step: GuideStep =
        !forced || s.state === 'done'
          ? s
          : {
              id: s.id,
              title: s.title,
              state: s.id === 'join' ? 'now' : 'todo',
            };
      if (s.id === 'join')
        return { ...step, note: 'A first download can take a while.' };
      if (s.id === 'folder' && s.state === 'done' && brain)
        return {
          ...step,
          note: `Found “${lastPart(brain.path)}” in ${channelOf(brain.path)}.`,
        };
      return step;
    },
  );
  const open = steps.find((s) => s.state === 'now' || s.state === 'problem');
  const { guide, pressed } = useStepFocus(open?.id, entered, joining);

  const chooseMyself = () =>
    void tryInvoke(async () => {
      const path = await api().invoke('brain:pickFolder');
      if (!path) return;
      const seen = await api().invoke('brain:teams:inspect', path);
      setSeen({ folder: path, saw: seen });
      setChosen(path);
      pressed();
    }, notify);
  const addProject = () => {
    // The guide comes back to this screen: with the folder it is for.
    if (brain)
      go({
        kind: 'brain-join',
        folder: brain.path,
        ...(via === 'card' && { via }),
        ...(from && { from }),
      });
    go({ kind: 'connect', from: from ?? 'settings' });
  };
  const change = via !== 'card' && chosen !== null && (
    <button
      type="button"
      className="link small"
      onClick={() => {
        setChosen(null);
        setRadio(null);
        pressed();
      }}
    >
      Choose another brain
    </button>
  );

  const body = (id: string) => {
    switch (id) {
      case 'onedrive':
        return <OneDriveHelp look={look} />;
      case 'folder': {
        // OneDrive brings it: the step's note says so.
        if (brain) return change && <div className="share-row">{change}</div>;
        const offered = via === 'card' ? [] : brains;
        const on = offered.find((b) => b.path === radio);
        return (
          <>
            {offered.length > 0 && (
              <fieldset className="brain-share-where">
                <legend className="small muted">Brain</legend>
                {offered.map((b) => (
                  <label key={b.path} className="share-folder">
                    <input
                      type="radio"
                      name="join-brain"
                      checked={on === b}
                      onChange={() => setRadio(b.path)}
                    />
                    <span>
                      {b.name}
                      <span className="small muted">{about(b)}</span>
                    </span>
                  </label>
                ))}
              </fieldset>
            )}
            {offered.every((b) => b.alreadyHave) && (
              <AddFolderLines project={null} />
            )}
            {twice ? (
              <p role="alert">
                This folder has two brain files. Ask the person who shared it to
                remove the copy.
              </p>
            ) : (
              saw && (
                <p role="alert">There is no shared brain in this folder.</p>
              )
            )}
            <div className="share-row">
              {offered.length > 0 ? (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={!on}
                  onClick={() => {
                    if (!on) return;
                    setChosen(on.path);
                    pressed();
                  }}
                >
                  Use this brain
                </button>
              ) : (
                <span className="small muted">Looking for the folder…</span>
              )}
              <OpenTeams />
              <button
                type="button"
                className="link small"
                onClick={chooseMyself}
              >
                Choose the folder myself
              </button>
            </div>
          </>
        );
      }
      case 'project':
        if (brain?.alreadyHave && brain.project && brain.connectionId)
          return (
            <>
              <p role="alert">{alreadyHaveBrain(brain.project)}</p>
              <OpenProjectBrains connectionId={brain.connectionId} />
              {change}
            </>
          );
        return (
          brain && (
            <>
              <p className="small">
                {brain.project} is not connected on this computer yet.
              </p>
              <div className="share-row">
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={addProject}
                >
                  Add project
                </button>
                <span className="small muted">
                  Shellie goes on here when it is added.
                </span>
                {change}
              </div>
            </>
          )
        );
      case 'git':
        return (
          <>
            <p className="small">
              {look?.git === 'old' ? 'Update git' : 'Install git'}, then come
              back here. Shellie goes on when it is there.
            </p>
            <div className="share-row">
              <OpenSetup />
            </div>
          </>
        );
      default:
        return joining ? (
          <BusyBar text="Joining…">
            {run.of > 1 && (
              <p className="small muted">{`${run.read} of ${run.of}`}</p>
            )}
          </BusyBar>
        ) : (
          <div className="share-row">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!brain}
              onClick={() => {
                if (!brain) return;
                // Kept to this one, whatever else the next look finds.
                setChosen(brain.path);
                void startJoin(brain.path, brain.name, via);
              }}
            >
              {failed !== null ? 'Try again' : 'Join'}
            </button>
            {change}
          </div>
        );
    }
  };

  const name = brain?.name ?? run?.name;
  return (
    <div className="share-guide" ref={guide} tabIndex={-1}>
      <h2>
        {name
          ? `Join the ${/\bbrain$/i.test(name) ? name : `${name} brain`}`
          : 'Join through Teams'}
      </h2>
      <p className="small muted">
        Your team keeps this brain in a Teams channel. Shellie checks each step
        itself.
      </p>
      <Guide label="Join through Teams" steps={steps}>
        {(s) => (
          <div className="share-step">
            {body(s.id)}
            {failed !== null && (
              <p role="alert" className="conn-status-bad">
                {failed}
              </p>
            )}
            {lookError && !joining && (
              <p className="small muted">{lookError}</p>
            )}
          </div>
        )}
      </Guide>
      <div className="share-row">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onBack}>
          {joining ? 'Leave' : 'Back'}
        </button>
        {joining ? (
          <span className="small muted">The join goes on.</span>
        ) : (
          <button type="button" className="link small" onClick={onGit}>
            I have a link or a repo address instead
          </button>
        )}
      </div>
    </div>
  );
}
