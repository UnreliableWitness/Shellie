import { useEffect, useRef, useState } from 'react';
import { errorMessage } from '../../../shared/errors';
import { isUnderWay } from '../../../shared/projectFetch';
import type { Connection } from '../../../shared/types';
import { api } from '../../api';
import { useStore } from '../../store';
import { ProjectMap } from '../projectMap/ProjectMap';
import { CommandsCard } from './CommandsCard';
import { useProjectBrain } from './projectBrain';
import { SetUpPage } from './SetUpPage';
import { rememberSetUp } from './settingUp';
import { StepRow } from './StepRow';
import { useProjectHere, type Mine } from './useProjectHere';

/** Cut off half way, where trying again has to get all of it once more; any other reason says itself what to do. */
const cutOff = (reason: string): boolean =>
  reason === 'unreachable' || reason === 'failed';

/** How far a download is, in a few words. */
function progress(r: Mine): string {
  if (r.fetch?.state !== 'fetching') return 'waits for its turn';
  const { percent, megabytes } = r.fetch;
  return [
    percent === null ? 'starting' : `${percent}%`,
    megabytes === undefined ? null : `${megabytes} MB`,
  ]
    .filter(Boolean)
    .join(' · ');
}
const downloading = (r: Mine): boolean =>
  !r.repoId && !!r.fetch && isUnderWay(r.fetch);
/** Neither here nor on its way: the person decides what now. */
const missing = (r: Mine): boolean => r.known && !r.repoId && !downloading(r);

/** What the map says under a repository. */
function mapNote(r: Mine): string {
  if (r.repoId) return 'here';
  if (!downloading(r)) return 'not here yet';
  return r.fetch?.state === 'fetching' && r.fetch.percent !== null
    ? `${r.fetch.percent}%`
    : 'waits';
}

function Download({ connection, r }: { connection: Connection; r: Mine }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const run = async (what: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await what();
    } catch (e) {
      if (live.current) setError(errorMessage(e));
    } finally {
      if (live.current) setBusy(false);
    }
  };
  const useFolder = async () => {
    const folder = await api().invoke('repos:pickFolder');
    if (!folder) return;
    await api().invoke('addProject:into', {
      connectionId: connection.id,
      auth: { connectionId: connection.id },
      repositories: [{ name: r.name, role: r.role, folder }],
      everyone: false,
    });
  };
  if (!r.known) return <StepRow state="run" title={r.name} />;
  if (downloading(r))
    return (
      <StepRow
        state="run"
        title={`Downloading ${r.name}`}
        detail={
          <>
            <progress
              aria-label={`Downloading ${r.name}`}
              max={100}
              value={r.fetch?.state === 'fetching' ? (r.fetch.percent ?? 0) : 0}
            />{' '}
            {error ?? progress(r)}
          </>
        }
      >
        <button
          type="button"
          className="btn"
          disabled={busy}
          aria-label={`Stop downloading ${r.name}`}
          onClick={() =>
            void run(() =>
              api().invoke('project:fetchCancel', connection.id, r.identity),
            )
          }
        >
          Stop
        </button>
      </StepRow>
    );
  const why =
    error ??
    (r.fetch?.state === 'failed'
      ? `${r.fetch.message.replace(/[.\s]*$/, '.')}${cutOff(r.fetch.reason) ? ' Trying again starts from the beginning.' : ''}`
      : r.fetch?.state === 'cancelled'
        ? 'You stopped the download.'
        : 'It was not downloaded to this computer yet.');
  return (
    <StepRow state="ask" title={`${r.name} is not here`} detail={why}>
      <button
        type="button"
        className="btn"
        disabled={busy}
        onClick={() =>
          void run(() =>
            api().invoke('project:fetch', connection.id, [r.identity]),
          )
        }
      >
        Try again
      </button>
      <button
        type="button"
        className="btn"
        disabled={busy}
        onClick={() => void run(useFolder)}
      >
        Use a folder I have
      </button>
    </StepRow>
  );
}

/**
 * Setting up a project: its brain is made and its repositories download, a line each, and what needs the person stands
 * on top. Opening it again shows how things are now. The first task waits only for one repository to work in.
 */
export function SetUpProject({ connection }: { connection: Connection }) {
  const go = useStore((s) => s.go);
  const setConnectionId = useStore((s) => s.setConnectionId);
  const { brain, again } = useProjectBrain(connection);
  const mine = useProjectHere(connection);
  const [settled, setSettled] = useState<ReadonlySet<string>>(new Set());
  const [starts, setStarts] = useState<Record<string, string>>({});
  const [asks, setAsks] = useState(false);
  const { id } = connection;
  useEffect(() => {
    setConnectionId(id);
    rememberSetUp(id);
  }, [id, setConnectionId]);

  const arrived = mine.filter((r) => r.repoId);
  const lost = mine.filter(missing);
  const busy = mine.filter(downloading);
  const canStart =
    brain.state !== 'making' &&
    !asks &&
    arrived.some((r) => r.role === 'work') &&
    arrived.every((r) => settled.has(r.repoId!));
  const sub = asks
    ? 'One thing needs you.'
    : lost.length > 0
      ? canStart
        ? `${lost.length > 1 ? 'Some repositories are not here' : lost[0].fetch ? 'One download stopped' : 'One repository is not here'}. You can start with the ${arrived.length === 1 ? 'other' : 'others'}.`
        : 'One thing needs you.'
      : canStart
        ? busy.length > 0
          ? 'You can start. The rest goes on by itself.'
          : 'Everything is here. You can start.'
        : busy.length > 0
          ? 'Shellie is downloading. It may ask you one or two things after that.'
          : arrived.length > 0 && !arrived.some((r) => r.role === 'work')
            ? 'Everything is here.'
            : 'This takes a moment.';
  return (
    <SetUpPage
      title={`Setting up ${connection.project}`}
      sub={<span role="status">{sub}</span>}
      at={1}
      map={
        <ProjectMap
          name={connection.project}
          repositories={mine.map((r) => ({
            name: r.name,
            role: r.role,
            note: mapNote(r),
            here: r.repoId !== null,
          }))}
        />
      }
      actions={
        <>
          {canStart && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() =>
                go({ kind: 'add-project', step: 'ready', project: id })
              }
            >
              Go to your first task
            </button>
          )}
          <button
            type="button"
            className="btn"
            onClick={() => {
              rememberSetUp(null);
              go({ kind: 'project' });
            }}
          >
            Look around first
          </button>
          {busy.length > 0 && !canStart && (
            <span className="muted">The downloads go on when you leave.</span>
          )}
        </>
      }
    >
      {brain.state !== 'making' && (
        <CommandsCard
          repositories={arrived.map((r) => ({
            repoId: r.repoId!,
            connectionId: id,
            role: r.role,
          }))}
          brainId={brain.state === 'made' ? brain.brainId : null}
          onSettled={(repoId) => setSettled((s) => new Set(s).add(repoId))}
          onAsks={setAsks}
          onAccepted={(repoId, c) => {
            const setup = c.setup ?? [];
            if (setup.length > 0)
              setStarts((s) => ({ ...s, [repoId]: setup.join(', then ') }));
          }}
        />
      )}
      <ul className="card set-up-list" aria-label="What Shellie does">
        {brain.state === 'failed' ? (
          <StepRow
            state="ask"
            title="The project’s brain was not made"
            detail={`${brain.why} You can go on, and try again later.`}
          >
            <button type="button" className="btn" onClick={again}>
              Try again
            </button>
          </StepRow>
        ) : (
          <StepRow
            state={brain.state === 'made' ? 'done' : 'run'}
            title={
              brain.state === 'made'
                ? 'Project and brain made'
                : 'Making the project’s brain…'
            }
          />
        )}
        {/* What needs the person first. */}
        {[...lost, ...mine.filter((r) => !missing(r))].map((r) =>
          r.repoId ? (
            <StepRow
              key={r.name}
              state="done"
              title={`${r.name} is here`}
              detail={
                starts[r.repoId]
                  ? `Each task starts with ${starts[r.repoId]}`
                  : r.fetch?.state === 'done'
                    ? r.fetch.note
                    : undefined
              }
            />
          ) : (
            <Download key={r.name} connection={connection} r={r} />
          ),
        )}
      </ul>
    </SetUpPage>
  );
}
