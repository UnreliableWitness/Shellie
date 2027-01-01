import { useCallback, useEffect, useRef, useState } from 'react';
import { AGENT_LABELS, isAgentKind } from '../../../shared/agents';
import { sizeOf } from '../../../shared/botTags';
import { agentsFor, startsOn } from '../../../shared/roomToday';
import type { Connection, Repo, WorkItemSummary } from '../../../shared/types';
import { api } from '../../api';
import { useActiveBrains } from '../../hooks/useBrains';
import { repoOfIssue, useGithubRepos } from '../../hooks/useGithubRepos';
import { startTaskFor, useStartTask } from '../../startTask';
import { useStore } from '../../store';
import { ProjectMap } from '../projectMap/ProjectMap';
import { useSetup } from '../setup/useSetup';
import { roleNote } from './choice';
import { JOIN_STEPS, SetUpPage } from './SetUpPage';
import { rememberSetUp } from './settingUp';
import { useProjectHere } from './useProjectHere';

const AT_MOST = 3;

/** How good an issue is to begin with: small or meant for it, then any known size, then the rest; a large one last. */
function rank({ tags }: WorkItemSummary): number {
  if (tags.some((t) => /^good[ -]first[ -]issue$/i.test(t))) return 0;
  const size = sizeOf(tags);
  return size === 's' ? 0 : size === 'm' ? 1 : size === null ? 2 : 3;
}

const inList = (parts: string[]): string =>
  parts.length < 2
    ? parts.join('')
    : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;

/** The agent a task of this computer opens now; null without one, or when it is not installed. */
function useFirstAgent(): string | null {
  const { report } = useSetup({ run: false });
  return useStore((s) => {
    if (!s.settings) return null;
    const { taskOrder } = s.settings;
    const defaultTerminals = { ...s.settings.defaultTerminals };
    for (const c of report?.checks ?? [])
      if (isAgentKind(c.id) && c.state === 'missing')
        defaultTerminals[c.id] = false;
    const step = startsOn(
      agentsFor(null, defaultTerminals, taskOrder),
      taskOrder,
    );
    return step && AGENT_LABELS[step.agent];
  });
}

/** What Start does to the issue, the board and this computer: only what is so here. */
function whatStartDoes(c: Connection, agent: string | null): string {
  const { assignToMe, moveToInProgress } = c.workItemOnStart;
  const does = inList([
    ...(assignToMe ? ['gives the issue to you'] : []),
    ...(moveToInProgress && c.github?.board
      ? ['moves it to In progress on the board']
      : []),
    agent
      ? `opens ${agent} on a copy of the code`
      : 'makes a copy of the code to work on',
  ]);
  return `Start ${does}. Your own folder stays as it is.`;
}

function Issue({
  issue,
  repoId,
  main,
}: {
  issue: WorkItemSummary;
  repoId: string;
  main: boolean;
}) {
  const { starting, start } = useStartTask(repoId, issue, false);
  return (
    <li>
      <span className="grow">
        <strong>{issue.title}</strong>
        <span className="muted">
          {issue.project} #{issue.id}
        </span>
      </span>
      <button
        type="button"
        className={main ? 'btn btn-primary' : 'btn'}
        aria-label={`Start ${issue.title}`}
        disabled={starting}
        onClick={() => void start()}
      >
        {starting ? 'Starting…' : 'Start'}
      </button>
    </li>
  );
}

/** A task without an issue: what it is, and in which repository. */
function OwnTask({
  repos,
  agent,
  main,
  focus,
}: {
  repos: Pick<Repo, 'id' | 'name'>[];
  agent: string | null;
  main: boolean;
  focus: boolean;
}) {
  const go = useStore((s) => s.go);
  const select = useStore((s) => s.select);
  const notify = useStore((s) => s.notify);
  const [what, setWhat] = useState('');
  const [chosen, setChosen] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const repoId = repos.find((r) => r.id === chosen)?.id ?? repos[0].id;
  const name = what.trim();
  const start = async () => {
    setStarting(true);
    const made = await startTaskFor(repoId, { name }, notify);
    setStarting(false);
    if (!made) return;
    select(made.id);
    go({ kind: 'setup', taskId: made.id });
  };
  return (
    <form
      className="card set-up-box"
      onSubmit={(e) => {
        e.preventDefault();
        if (name && !starting) void start();
      }}
    >
      <label className="set-up-field">
        What should be done first?
        <input
          className="field"
          autoFocus={focus}
          value={what}
          placeholder="For example: explain in the README how to start the app"
          onChange={(e) => setWhat(e.target.value)}
        />
      </label>
      {repos.length > 1 && (
        <label className="set-up-field">
          Repository
          <select
            className="field"
            value={repoId}
            onChange={(e) => setChosen(e.target.value)}
          >
            {repos.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="set-up-buttons">
        <button
          type="submit"
          className={main ? 'btn btn-primary' : 'btn'}
          disabled={!name || starting}
        >
          {starting ? 'Starting…' : 'Start task'}
        </button>
      </div>
      <p className="muted">
        {agent
          ? `This opens ${agent} on a copy of the code.`
          : 'This makes a copy of the code to work on.'}{' '}
        No issue is made on GitHub.
      </p>
    </form>
  );
}

/** The project can be worked in: something small to start with, and its link for the team. */
export function ProjectMade({
  connection,
  joined = false,
}: {
  connection: Connection;
  /** The team's project, joined just now: no steps of a new one. */
  joined?: boolean;
}) {
  const go = useStore((s) => s.go);
  const setConnectionId = useStore((s) => s.setConnectionId);
  const { id } = connection;
  const began = useProjectHere(connection);
  const repos = useStore((s) => s.repos);
  // What a joined project consists of is in its brain: here it is every repository that was downloaded for it.
  const mine = joined
    ? repos
        .filter((r) => r.connectionId === id)
        .map((r) => ({ name: r.name, role: 'work' as const, repoId: r.id }))
    : began;
  const repoOf = useGithubRepos(id, true);
  const agent = useFirstAgent();
  const brain = useActiveBrains().find((b) => b.connectionId === id);
  const [issues, setIssues] = useState<WorkItemSummary[] | 'failed' | null>(
    null,
  );
  const [own, setOwn] = useState(false);
  const live = useRef(true);
  const read = useCallback(() => {
    setIssues(null);
    api()
      .invoke('workItems:search', id, {
        scope: 'open',
        text: '',
        screen: 'issues',
      })
      .then(
        (found) => live.current && setIssues(found),
        () => live.current && setIssues('failed'),
      );
  }, [id]);
  useEffect(() => {
    live.current = true;
    setConnectionId(id);
    rememberSetUp(id, 'done');
    read();
    return () => {
      live.current = false;
    };
  }, [id, read, setConnectionId]);

  const work = mine.filter((r) => r.role === 'work');
  const workHere = work.flatMap((r) =>
    r.repoId ? [{ id: r.repoId, name: r.name }] : [],
  );
  const onlyReads = mine.length > 0 && work.length === 0;
  const looking = issues === null || (issues !== 'failed' && repoOf === null);
  const first = (Array.isArray(issues) ? issues : [])
    .flatMap((issue) => {
      const repoId = repoOfIssue(repoOf, issue.project);
      return repoId && workHere.some((r) => r.id === repoId)
        ? [{ issue, repoId }]
        : [];
    })
    .sort((a, b) => rank(a.issue) - rank(b.issue))
    .slice(0, AT_MOST);
  const none = !looking && issues !== 'failed' && first.length === 0;
  const sub = onlyReads
    ? 'It only has repositories to read, so there is no task to start here. Add one you change when you need it.'
    : none
      ? 'There are no open issues, so start with a task of your own.'
      : 'Start with something small.';
  const showOwn = !looking && (own || issues === 'failed' || none);
  return (
    <SetUpPage
      title={`${connection.project} is ready`}
      sub={sub}
      at={2}
      steps={joined ? JOIN_STEPS : undefined}
      map={
        <ProjectMap
          name={connection.project}
          repositories={mine.map((r) => ({
            name: r.name,
            role: r.role,
            note: r.repoId
              ? r.role === 'work'
                ? 'here'
                : roleNote(r.role)
              : 'not here yet',
            here: r.repoId !== null,
          }))}
        />
      }
      actions={
        <button
          type="button"
          className={onlyReads ? 'btn btn-primary' : 'btn'}
          onClick={() => go({ kind: 'project' })}
        >
          Go to the project’s Home
        </button>
      }
    >
      {!onlyReads && (
        <>
          {looking && (
            <p role="status" className="muted">
              Looking for open issues…
            </p>
          )}
          {issues === 'failed' && (
            <div className="card set-up-box set-up-ask" role="status">
              <div className="set-up-note">
                <span>Shellie could not read the issues.</span>
                <button type="button" className="btn" onClick={read}>
                  Try again
                </button>
              </div>
            </div>
          )}
          {first.length > 0 && (
            <>
              <ul className="card set-up-list" aria-label="Open issues">
                {first.map((f, i) => (
                  <Issue
                    key={`${f.issue.project}#${f.issue.id}`}
                    {...f}
                    main={i === 0}
                  />
                ))}
              </ul>
              <p className="muted">{whatStartDoes(connection, agent)}</p>
              {!own && (
                <p>
                  <button
                    type="button"
                    className="link"
                    onClick={() => setOwn(true)}
                  >
                    Another issue, or a task of your own
                  </button>
                </p>
              )}
            </>
          )}
          {showOwn && workHere.length > 0 && (
            <OwnTask
              repos={workHere}
              agent={agent}
              main={first.length === 0}
              focus={own}
            />
          )}
          {own && first.length > 0 && (
            <p>
              <button
                type="button"
                className="link"
                onClick={() => go({ kind: 'sprint' })}
              >
                All issues
              </button>
            </p>
          )}
        </>
      )}
      {brain && !brain.sharing && (
        <div className="card set-up-box">
          <div className="set-up-note">
            <span>
              <strong>Only you have this project</strong>
              <br />
              <span className="muted">
                Share it, and a colleague needs only a link.
              </span>
            </span>
            <button
              type="button"
              className="btn"
              onClick={() =>
                go({ kind: 'brain', brainId: brain.id, share: true })
              }
            >
              Share with your team
            </button>
          </div>
        </div>
      )}
    </SetUpPage>
  );
}
