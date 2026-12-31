import { useCallback, useEffect, useRef, useState } from 'react';
import type { RepositoryChoice } from '../../../shared/addProject';
import { errorMessage } from '../../../shared/errors';
import type { FetchState } from '../../../shared/projectFetch';
import { remoteIdentity } from '../../../shared/remoteIdentity';
import type { Connection } from '../../../shared/types';
import { api } from '../../api';
import { defaultBrainAgent } from '../../brainAgent';
import { joinScreenOf, useTeamBrainSearch } from '../../hooks/useTeamBrains';
import { useStore } from '../../store';
import { track } from '../../telemetry';
import { useProjectFetches } from '../brain/project/useProjectFetches';
import { ICON } from '../StepList';
import { CommandsCard } from './CommandsCard';

/** How long the search for a team's brain may hold up a new one. */
const LOOK_AT_MOST_MS = 8000;

type Status = keyof typeof ICON;
type BrainStep =
  | { state: 'looking' | 'making' }
  | { state: 'made'; brainId: string }
  | { state: 'failed'; why: string };

function Line({
  status,
  children,
  detail,
  again,
}: {
  status: Status;
  children: string;
  detail?: string | null;
  again?: () => void;
}) {
  return (
    <li className="step" data-status={status}>
      <span className="step-icon" aria-hidden="true">
        {ICON[status]}
      </span>
      <span className="step-text">
        <span className="step-label">{children}</span>
        {detail && <span className="small">{detail}</span>}
      </span>
      {again && (
        <button type="button" className="btn btn-sm" onClick={again}>
          Try again
        </button>
      )}
    </li>
  );
}

const downloadStatus = (s: FetchState | undefined): Status =>
  s?.state === 'done'
    ? 'done'
    : s?.state === 'failed'
      ? 'failed'
      : s?.state === 'cancelled'
        ? 'warn'
        : 'running';

/**
 * What follows Add project, a line each: the project is there, its brain is made (the team's is offered first) and its
 * repository downloads by itself. When all is done and nothing waits for a yes, it goes to the project's page.
 */
export function AddSteps({
  connection,
  choice,
  repository,
  onOpen,
}: {
  connection: Connection;
  choice: RepositoryChoice;
  repository: 'downloading' | 'here';
  onOpen: () => void;
}) {
  const go = useStore((s) => s.go);
  const identity = remoteIdentity(choice.address);
  const { offers, looking } = useTeamBrainSearch([connection.id]);
  const [waited, setWaited] = useState(false);
  const [anew, setAnew] = useState(false);
  const [brain, setBrain] = useState<BrainStep>({ state: 'looking' });
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    const t = setTimeout(() => setWaited(true), LOOK_AT_MOST_MS);
    return () => {
      live.current = false;
      clearTimeout(t);
    };
  }, []);

  const make = useCallback(async () => {
    setBrain({ state: 'making' });
    try {
      const detected = await api()
        .invoke('agents:detect', false)
        .catch(() => null);
      const made = await api().invoke('brain:create', {
        name: `${connection.project} brain`,
        connectionId: connection.id,
        project: connection.project,
        path: null,
        wiki: null,
        agent: defaultBrainAgent(detected).agent,
      });
      track('settings.brain', { action: 'create' });
      if (live.current) setBrain({ state: 'made', brainId: made.id });
    } catch (e) {
      if (live.current) setBrain({ state: 'failed', why: errorMessage(e) });
    }
  }, [connection]);

  const offer = anew || brain.state !== 'looking' ? undefined : offers[0];
  const mayMake =
    brain.state === 'looking' && !offer && (anew || waited || !looking);
  const asked = useRef(false);
  useEffect(() => {
    if (!mayMake || asked.current) return;
    asked.current = true;
    void make();
  }, [mayMake, make]);

  const downloads = repository === 'downloading';
  const states = useProjectFetches(downloads ? connection.id : null);
  const download = identity ? states?.[identity] : undefined;
  const [againError, setAgainError] = useState<string | null>(null);
  const fetchAgain = () => {
    setAgainError(null);
    void api()
      .invoke('project:fetch', connection.id, [identity!])
      .catch((e: unknown) => live.current && setAgainError(errorMessage(e)));
  };
  const repoId = download?.state === 'done' ? download.repoId : null;
  const [settled, setSettled] = useState(false);
  const settle = useCallback(() => setSettled(true), []);

  const brainSettled = brain.state === 'made' || brain.state === 'failed';
  const allDone =
    brain.state === 'made' && (!downloads || (repoId !== null && settled));
  const open = useRef(onOpen);
  open.current = onOpen;
  useEffect(() => {
    if (allDone) open.current();
  }, [allDone]);

  /** Another question comes first: the team's brain, or the commands. */
  const waits = offer !== undefined || (repoId !== null && !settled);
  const percent = download?.state === 'fetching' ? download.percent : null;
  return (
    <>
      <ol className="steps steps-rule" aria-label="Adding the project">
        <Line status="done">Project added</Line>
        {brain.state === 'made' ? (
          <Line status="done">Brain made</Line>
        ) : brain.state === 'failed' ? (
          <Line status="failed" detail={brain.why} again={() => void make()}>
            The brain was not made
          </Line>
        ) : (
          <Line status={offer ? 'todo' : 'running'}>
            {brain.state === 'making'
              ? 'Making its brain…'
              : offer
                ? 'Its brain'
                : 'Looking for a brain your team already has…'}
          </Line>
        )}
        {!downloads ? (
          <Line status="done">{`${choice.name} is used where it is`}</Line>
        ) : (
          <Line
            status={downloadStatus(download)}
            detail={
              againError ??
              (download?.state === 'failed'
                ? download.message
                : download?.state === 'done'
                  ? download.note
                  : null)
            }
            again={
              againError ||
              download?.state === 'failed' ||
              download?.state === 'cancelled'
                ? fetchAgain
                : undefined
            }
          >
            {download?.state === 'done'
              ? `${choice.name} downloaded`
              : download?.state === 'failed'
                ? `${choice.name} was not downloaded`
                : download?.state === 'cancelled'
                  ? `The download of ${choice.name} was stopped`
                  : `Downloading ${choice.name}…${percent === null ? '' : ` ${percent}%`}`}
          </Line>
        )}
      </ol>
      {offer && (
        <div className="home-card" role="region" aria-label="Your team's brain">
          <span className="home-card-title">
            Your team has a brain for {connection.project}.
          </span>
          <span className="muted small">{offer.brain.name}</span>
          <span className="project-links">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => go(joinScreenOf(offer))}
            >
              Join
            </button>
            <button
              type="button"
              className="link"
              onClick={() => setAnew(true)}
            >
              Make a new one
            </button>
          </span>
        </div>
      )}
      {repoId && brainSettled && (
        <CommandsCard
          repoId={repoId}
          connectionId={connection.id}
          brainId={brain.state === 'made' ? brain.brainId : null}
          onSettled={settle}
        />
      )}
      <div className="actions actions-start">
        <button
          type="button"
          className={waits ? 'btn' : 'btn btn-primary'}
          disabled={!brainSettled}
          onClick={onOpen}
        >
          Open project
        </button>
        {downloads && !repoId && downloadStatus(download) === 'running' && (
          <span className="muted small">
            The download goes on when you leave this page.
          </span>
        )}
      </div>
    </>
  );
}
