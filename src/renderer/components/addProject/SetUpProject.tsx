import { useEffect, useRef, useState } from 'react';
import { errorMessage } from '../../../shared/errors';
import {
  FIRST_COMMIT_OFFER,
  isStillEmpty,
  isUnderWay,
} from '../../../shared/projectFetch';
import type { Connection } from '../../../shared/types';
import { api } from '../../api';
import { AGENT_LABELS } from '../../../shared/agents';
import { markAgentsChecked } from '../../agentsPretick';
import { useStore, type Screen } from '../../store';
import { ProjectMap } from '../projectMap/ProjectMap';
import { CommandsCard } from './CommandsCard';
import { AgentLines } from './AgentLines';
import { asksOf, ComputerDone, ComputerLines } from './ComputerLines';
import { useProjectBrain } from './projectBrain';
import { SetUpPage } from './SetUpPage';
import { rememberSetUp } from './settingUp';
import { StepRow } from './StepRow';
import { useComputer, type Computer } from './useComputer';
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

/** What the page says under its title while something about this computer is asked or on its way; null otherwise. */
function computerSub(c: Computer): string | null {
  const { git, agent, later } = c;
  const noAgent = agent.is === 'install' && agent.at === 'missing' && !later;
  if (git === 'failed') return 'Git could not be installed.';
  if (git === 'running' || git === 'queued')
    return `Git is being installed.${noAgent ? ' You can choose your agent meanwhile.' : ''}`;
  if (git !== 'ok' && git !== 'looking')
    return noAgent
      ? 'Two things are missing on this computer.'
      : 'Git is missing on this computer.';
  if (agent.is === 'install' && agent.id && agent.at === 'running')
    return `${AGENT_LABELS[agent.id]} is being installed.`;
  const n = Number(asksOf(c) !== null) + Number(c.name && asksOf(c) !== 'name');
  return n === 0
    ? null
    : n === 1
      ? 'One thing needs you.'
      : 'Two things need you.';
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
  const making =
    r.fetch?.state === 'fetching' && r.fetch.step === 'first-commit';
  if (!r.known) return <StepRow state="run" title={r.name} />;
  if (downloading(r))
    return (
      <StepRow
        state={r.fetch?.state === 'fetching' ? 'run' : 'wait'}
        title={
          making
            ? `Making the first commit in ${r.name}`
            : `Downloading ${r.name}`
        }
        detail={
          <>
            {r.fetch?.state === 'fetching' && !making && (
              <progress
                aria-label={`Downloading ${r.name}`}
                max={100}
                value={r.fetch.percent ?? 0}
              />
            )}
            {error ??
              (making ? 'Shellie downloads it after that.' : progress(r))}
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
  const stillEmpty = isStillEmpty(r.fetch);
  /** Shellie can try it; else the server did not take it, and the person does something first. */
  const offered = r.fetch?.state === 'failed' && r.fetch.reason === 'empty';
  const why =
    error ??
    (r.fetch?.state === 'failed'
      ? `${r.fetch.message.replace(/[.\s]*$/, '.')}${cutOff(r.fetch.reason) ? ' Trying again starts from the beginning.' : ''}${offered ? ` ${FIRST_COMMIT_OFFER}` : ''}`
      : r.fetch?.state === 'cancelled'
        ? 'You stopped the download.'
        : 'It was not downloaded to this computer yet.');
  return (
    <StepRow
      state="ask"
      title={stillEmpty ? `${r.name} is still empty` : `${r.name} is not here`}
      detail={why}
    >
      <span
        className={stillEmpty ? 'set-up-acts set-up-acts-under' : 'set-up-acts'}
      >
        {stillEmpty && (
          <button
            type="button"
            className={offered ? 'btn btn-primary' : 'btn'}
            disabled={busy}
            onClick={() =>
              void run(() =>
                api().invoke('project:firstCommit', connection.id, r.identity),
              )
            }
          >
            Make the first commit
          </button>
        )}
        <button
          type="button"
          className={stillEmpty && !offered ? 'btn btn-primary' : 'btn'}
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
      </span>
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
  const computer = useComputer();
  const { git } = computer;
  const gitHere = git === 'ok';
  const { brain, again } = useProjectBrain(connection, gitHere);
  const mine = useProjectHere(connection);
  const [choosing, setChoosing] = useState(false);
  const [settled, setSettled] = useState<ReadonlySet<string>>(new Set());
  const [starts, setStarts] = useState<Record<string, string>>({});
  const [asks, setAsks] = useState(false);
  const { id } = connection;
  useEffect(() => {
    setConnectionId(id);
    rememberSetUp(id, 'open');
  }, [id, setConnectionId]);

  // Without Git every download ended before it began: they start once it is there.
  const held = useRef(false);
  const waiting = mine.filter(missing).map((r) => r.identity);
  const fetchHeld = useRef(waiting);
  fetchHeld.current = waiting;
  const stopped = mine
    .filter((r) => r.fetch?.state === 'failed' && r.fetch.reason === 'no-git')
    .map((r) => r.identity)
    .join(' ');
  useEffect(() => {
    if (git !== 'ok') {
      if (git !== 'looking') held.current = true;
      return;
    }
    // Left before Git was here: what ended for want of it starts now.
    const start = held.current
      ? fetchHeld.current
      : stopped
        ? stopped.split(' ')
        : [];
    held.current = false;
    if (start.length > 0)
      void api()
        .invoke('project:fetch', id, start)
        .catch(() => undefined);
  }, [git, id, stopped]);

  const arrived = mine.filter((r) => r.repoId);
  const lost = gitHere ? mine.filter(missing) : [];
  const first = asksOf(computer);
  const busy = mine.filter(downloading);
  const canStart =
    brain.state !== 'making' &&
    !first &&
    !asks &&
    arrived.some((r) => r.role === 'work') &&
    arrived.every((r) => settled.has(r.repoId!));
  const sub =
    computerSub(computer) ??
    (asks
      ? 'One thing needs you.'
      : lost.length > 0
        ? canStart
          ? `${lost.length > 1 ? 'Some repositories are not here' : isStillEmpty(lost[0].fetch) ? 'One repository is still empty' : lost[0].fetch ? 'One download stopped' : 'One repository is not here'}. You can start with the ${arrived.length === 1 ? 'other' : 'others'}.`
          : 'One thing needs you.'
        : canStart
          ? busy.length > 0
            ? 'You can start. The rest goes on by itself.'
            : 'Everything is here. You can start.'
          : busy.length > 0
            ? 'Shellie is downloading. It may ask you one or two things after that.'
            : arrived.length > 0 && !arrived.some((r) => r.role === 'work')
              ? 'Everything is here.'
              : 'This takes a moment.');
  const map = (
    <ProjectMap
      name={connection.project}
      repositories={mine.map((r) => ({
        name: r.name,
        role: r.role,
        note: gitHere || git === 'looking' ? mapNote(r) : 'waits for Git',
        here: r.repoId !== null,
      }))}
    />
  );
  if (choosing)
    return (
      <AgentLines
        computer={computer}
        map={map}
        onDone={() => setChoosing(false)}
      />
    );
  const noGit = !gitHere && git !== 'looking';
  const leave = (to: Screen) => {
    // Without one, the steps on My work still ask for it.
    if (computer.agent.is === 'ok')
      void markAgentsChecked().catch(() => undefined);
    go(to);
  };
  return (
    <SetUpPage
      title={`Setting up ${connection.project}`}
      sub={<span role="status">{sub}</span>}
      at={1}
      map={map}
      actions={
        <>
          {canStart && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() =>
                leave({ kind: 'add-project', step: 'ready', project: id })
              }
            >
              Go to your first task
            </button>
          )}
          <button
            type="button"
            className="btn"
            onClick={() => {
              rememberSetUp(
                id,
                canStart && lost.length === 0 ? 'done' : 'left',
              );
              leave({ kind: 'project' });
            }}
          >
            Look around first
          </button>
          {noGit && (
            <span className="muted">
              Your project is saved. Once Git is here, go on from its Home.
            </span>
          )}
          {!noGit && busy.length > 0 && !canStart && (
            <span className="muted">The downloads go on when you leave.</span>
          )}
        </>
      }
    >
      <ComputerLines
        computer={computer}
        connectionId={id}
        onChoose={() => setChoosing(true)}
      />
      {brain.state !== 'making' && !first && (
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
      {noGit ? (
        <section className="set-up-then">
          <h2 id="set-up-then">Then Shellie does this</h2>
          <ul className="card set-up-list" aria-labelledby="set-up-then">
            <StepRow state="wait" title="The brain is made" />
            {mine.map((r) => (
              <StepRow
                key={r.name}
                state={r.repoId ? 'done' : 'wait'}
                title={
                  r.repoId ? `${r.name} is here` : `${r.name} is downloaded`
                }
              />
            ))}
          </ul>
        </section>
      ) : (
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
          <ComputerDone computer={computer} />
        </ul>
      )}
    </SetUpPage>
  );
}
