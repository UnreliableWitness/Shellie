import { useEffect, useRef, useState } from 'react';
import { parse as parseYaml } from 'yaml';
import type { PageState } from '../../shared/ipc';
import type { RepoInspection } from '../../shared/repoInspection';
import type { Connection } from '../../shared/types';
import { projectBrainOf, projectReady } from '../../shared/brain';
import type { RepositoryRole } from '../../shared/projectPages';
import { pageSettingsOfYml, ShellieYmlSchema } from '../../shared/shellieYml';
import { addToProject } from '../addToProject';
import { api, tryInvoke } from '../api';
import { errorMessage } from '../../shared/errors';
import { ROLE_PHRASE } from '../components/brain/project/partWords';
import { PageHeader, StepStrip } from '../components/ui';
import { useActiveBrains } from '../hooks/useBrains';
import { nextStep, stepsFrom } from '../onboardingState';
import { useStore } from '../store';
import { track } from '../telemetry';

/** null when the text is a valid `.shellie.yml`, else what is wrong with it. */
function yamlProblem(text: string): string | null {
  try {
    const result = ShellieYmlSchema.safeParse(parseYaml(text) ?? {});
    if (result.success) return null;
    const issue = result.error.issues[0];
    const where = issue?.path.join('.');
    return `${where ? `${where}: ` : ''}${issue?.message ?? 'Not a valid .shellie.yml'}`;
  } catch (e) {
    return errorMessage(e);
  }
}

const LOCKFILES = {
  npm: 'package-lock.json',
  pnpm: 'pnpm-lock.yaml',
  yarn: 'yarn.lock',
} as const;

function Code({ children }: { children: string }) {
  return <code className="chip-code">{children}</code>;
}

/** The GitHub projects a GitHub remote's owner has in Shellie, when there are several to choose from. */
const githubCandidates = (
  found: RepoInspection | null,
  connections: Connection[],
): Connection[] =>
  found?.remote?.provider === 'github' && !found.remote.connectionId
    ? (found.remote.candidates ?? []).flatMap(
        (id) => connections.find((c) => c.id === id) ?? [],
      )
    : [];

/**
 * The project a GitHub remote is added to: its owner's GitHub project, the one chosen when there are several, else
 * the project Add repo was opened from (Azure Boards with the code on GitHub), else none.
 */
function githubLink(
  found: RepoInspection,
  connections: Connection[],
  chosen: string | null,
  opener: string | undefined,
): string | null {
  if (found.remote?.connectionId) return found.remote.connectionId;
  if (githubCandidates(found, connections).length > 1) return chosen;
  return opener ?? null;
}

/** What the Remote row says about the project the repository is linked to. */
function remoteNote(
  found: RepoInspection,
  connections: Connection[],
  pick: { value: string | null; onChange: (id: string) => void },
  opener: string | undefined,
): { note?: React.ReactNode; linked?: boolean } {
  const remote = found.remote;
  if (!remote) return { note: 'tasks work without a tracker' };
  if (remote.provider === 'azure-devops')
    return remote.connectionId
      ? { note: `Linked to project ${remote.project ?? ''}`, linked: true }
      : { note: 'Not linked: add a connection for this organization' };
  if (remote.provider !== 'github') return {};
  const candidates = githubCandidates(found, connections);
  const linkedTo =
    candidates.length > 1 ? null : githubLink(found, connections, null, opener);
  if (linkedTo) {
    const project = connections.find((c) => c.id === linkedTo)?.project;
    return { note: `Linked to project ${project ?? ''}`, linked: true };
  }
  if (candidates.length > 1)
    return {
      note: (
        <label className="add-repo-link">
          Which project is this repository for?{' '}
          <select
            className="field"
            value={pick.value ?? ''}
            onChange={(e) => pick.onChange(e.target.value)}
          >
            {candidates.map((c) => (
              <option key={c.id} value={c.id}>
                {c.project}
              </option>
            ))}
          </select>
        </label>
      ),
    };
  return {
    note: 'Not linked. Connect its GitHub project in Settings to get issues and pull requests.',
  };
}

function Facts({
  found,
  remote,
}: {
  found: RepoInspection;
  remote: { note?: React.ReactNode; linked?: boolean };
}) {
  const f = found.facts;
  const stack = [f.lockfile ? LOCKFILES[f.lockfile] : null, ...f.dotnet].filter(
    (x): x is string => !!x,
  );
  const rows: {
    label: string;
    value: React.ReactNode;
    note?: React.ReactNode;
    linked?: boolean;
  }[] = [
    {
      label: 'Remote',
      value: found.remote?.url ?? 'No remote',
      ...remote,
    },
    { label: 'Base branch', value: <Code>{found.baseBranch}</Code> },
    {
      label: 'Stack',
      value: stack.length
        ? stack.map((s) => <Code key={s}>{s}</Code>)
        : 'None found',
    },
    {
      label: 'Scripts',
      value: f.devScript ? (
        <Code>{`"${f.devScript}" in package.json`}</Code>
      ) : (
        'None found'
      ),
      note: f.devScript ? 'kept for later' : undefined,
    },
    {
      label: 'Agent packages',
      value: f.apm ? <Code>apm.yml</Code> : 'None found',
      note: f.apm ? 'installed per task, ticked agents only' : undefined,
    },
    {
      label: 'Env files',
      value: f.envFiles.length
        ? f.envFiles.map((e) => <Code key={e}>{e}</Code>)
        : 'None found',
      note: f.envFiles.length ? 'copied into each worktree' : undefined,
    },
  ];
  return (
    <div className="repo-facts">
      <h3>What Shellie found</h3>
      {rows.map((r) => (
        <div className="repo-fact" key={r.label}>
          <span className="muted">{r.label}</span>
          <span className="repo-fact-value">{r.value}</span>
          <span className="small muted">
            {r.note &&
              (r.linked ? <span className="pill-ok">{r.note}</span> : r.note)}
          </span>
        </div>
      ))}
    </div>
  );
}

export function AddRepoScreen({ folder: initial }: { folder?: string }) {
  const screen = useStore((s) => s.screen);
  const go = useStore((s) => s.go);
  const back = useStore((s) => s.back);
  const notify = useStore((s) => s.notify);
  const from = screen.kind === 'add-repo' ? screen.from : 'settings';
  const brains = useActiveBrains();
  const steps = stepsFrom({
    settings: useStore((s) => s.settings),
    connections: useStore((s) => s.connections),
    repos: useStore((s) => s.repos),
    brains,
    tasks: useStore((s) => s.tasks),
  });
  const onboarding = from === 'get-started';

  const [folder, setFolder] = useState(initial ?? '');
  const [found, setFound] = useState<RepoInspection | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [editing, setEditing] = useState(false);
  const [write, setWrite] = useState(true);
  const [busy, setBusy] = useState(false);
  const connections = useStore((s) => s.connections);
  /** The GitHub project chosen when the remote's owner has several. */
  const [linkTo, setLinkTo] = useState<string | null>(null);
  const opener = screen.kind === 'add-repo' ? screen.connectionId : undefined;
  const returnTo = screen.kind === 'add-repo' ? screen.returnTo : undefined;

  const latest = useRef(0);
  const inspect = async (path: string) => {
    const id = ++latest.current;
    setFolder(path);
    setFound(null);
    setError(null);
    setEditing(false);
    try {
      const result = await api().invoke('repos:inspect', path);
      if (id !== latest.current) return;
      setFound(result);
      setText(result.proposal ?? '');
      // Several GitHub projects of the remote's owner: the one Add repo was opened for, else the first.
      const several = result.remote?.candidates ?? [];
      setLinkTo(
        several.length > 1
          ? opener && several.includes(opener)
            ? opener
            : several[0]
          : null,
      );
    } catch (e) {
      if (id === latest.current) setError(errorMessage(e));
    }
  };

  useEffect(() => {
    if (initial) void inspect(initial);
    // Inspect the folder the page opened with, once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const browse = async () => {
    const picked = await tryInvoke(
      () => api().invoke('repos:pickFolder'),
      notify,
    );
    if (picked) await inspect(picked);
  };

  const connectionId = !found
    ? null
    : found.remote?.provider === 'github'
      ? githubLink(found, connections, linkTo, opener)
      : (found.remote?.connectionId ?? opener ?? null);
  /** Where the settings come from in the project the repository is added to; null while that is read. */
  const [page, setPage] = useState<PageState | null>(null);
  const foundFolder = found?.folder;
  useEffect(() => {
    if (foundFolder === undefined) return;
    let gone = false;
    setPage(null);
    void api()
      .invoke('repos:pageState', foundFolder, connectionId)
      // Main asks again before it writes anything.
      .catch((): PageState => ({ state: 'none' }))
      .then((r) => {
        if (!gone) setPage(r);
      });
    return () => {
      gone = true;
    };
  }, [foundFolder, connectionId]);
  const inProject = page !== null && page.state !== 'none';

  // The brain of the project it is added to: it describes the repository for everyone, so nothing goes in a file.
  const linked = connections.find((c) => c.id === connectionId);
  const brain = projectBrainOf(brains, connectionId, linked?.project);
  const brainId =
    brain && projectReady(brain) && page?.state === 'none' ? brain.id : null;
  const [describe, setDescribe] = useState(true);
  const [role, setRole] = useState<RepositoryRole>('work');

  const hasProposal = !!found?.proposal && !inProject;
  /** The proposal shown is used: written to the file, or to the project. */
  const using = brainId ? describe : write;
  const problem = hasProposal && using ? yamlProblem(text) : null;
  const canAdd = !!found && page !== null && !problem && !busy;

  const leave = () =>
    returnTo
      ? go(returnTo)
      : from === 'settings'
        ? go({ kind: 'settings', scope: 'repo' })
        : back();

  const goBack = () => {
    if (onboarding)
      track('onboarding.step', { step: 'repository', outcome: 'back' });
    leave();
  };

  /** Adds the repo; then, with `importSecrets`, opens the Import page for the secrets Shellie found. */
  const add = async (importSecrets = false) => {
    if (!found) return;
    setBusy(true);
    const added = await tryInvoke(
      () =>
        api().invoke('repos:add', found.folder, {
          ...(hasProposal && write && !brainId ? { writeConfig: text } : {}),
          baseBranch: found.baseBranch,
          connectionId,
        }),
      notify,
    );
    if (added && brainId && connectionId && describe) {
      const proposed = hasProposal ? pageSettingsOfYml(parseYaml(text)) : null;
      const why = await addToProject({
        brainId,
        connectionId,
        repoId: added.id,
        role,
        settings: hasProposal ? proposed && { proposed } : 'file',
      });
      track('repo.described', { outcome: why ? 'refused' : 'done' });
      if (why)
        notify(
          'warn',
          `${added.name} is on this computer, but not all of it is in the project. ${why}`,
        );
    }
    setBusy(false);
    // The store follows the repos:changed broadcast.
    if (!added) return;
    if (onboarding)
      track('onboarding.step', { step: 'repository', outcome: 'continued' });
    if (importSecrets) go({ kind: 'secrets-import', repoId: added.id });
    else if (onboarding) {
      go(
        nextStep(
          stepsFrom({ ...useStore.getState(), repos: [added], brains }),
          'repository',
          connectionId ?? undefined,
        ),
      );
    } else if (returnTo) go(returnTo);
    else go({ kind: 'settings', repoId: added.id });
  };

  return (
    <div className="page">
      {onboarding && <StepStrip current="repository" steps={steps} />}
      <PageHeader title="Add a repository" />
      <div className="page-body add-repo">
        <p className="muted">
          Shellie reads the folder and proposes how tasks in it start.
        </p>
        <div className="add-repo-grid">
          <div className="card add-repo-left">
            <div className="repo-fact">
              <label htmlFor="add-repo-folder" className="muted">
                Folder
              </label>
              <input
                id="add-repo-folder"
                className="field"
                value={folder}
                onChange={(e) => {
                  setFolder(e.target.value);
                  if (e.target.value !== found?.folder) {
                    latest.current++;
                    setFound(null);
                    setError(null);
                    setEditing(false);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && folder) void inspect(folder);
                }}
                onBlur={() => {
                  if (folder && folder !== found?.folder) void inspect(folder);
                }}
              />
              <button type="button" className="btn" onClick={browse}>
                Browse&hellip;
              </button>
            </div>
            {error && (
              <p className="add-repo-error" role="alert">
                {error}
              </p>
            )}
            {found && (
              <Facts
                found={found}
                remote={remoteNote(
                  found,
                  connections,
                  { value: linkTo, onChange: setLinkTo },
                  opener,
                )}
              />
            )}
            {found && (found.secretsFound ?? 0) > 0 && (
              <div className="repo-fact add-repo-secrets">
                <span className="muted">Secrets</span>
                <span className="repo-fact-value">
                  {found.secretsFound === 1
                    ? '1 secret found'
                    : `${found.secretsFound} secrets found`}
                </span>
                <button
                  type="button"
                  className="link"
                  disabled={!canAdd}
                  onClick={() => void add(true)}
                >
                  Add and import them
                </button>
              </div>
            )}
          </div>
          {found && inProject && (
            <div className="add-repo-right">
              <div className="section-head">
                <h3>Settings</h3>
              </div>
              {page.state === 'unreadable' ? (
                <p className="add-repo-error" role="alert">
                  {page.reason}
                </p>
              ) : (
                <p>The settings come from the project.</p>
              )}
            </div>
          )}
          {found && !inProject && (
            <div className="add-repo-right">
              <div className="section-head">
                <h3>
                  {hasProposal
                    ? brainId
                      ? 'Proposed settings'
                      : 'Proposed .shellie.yml'
                    : 'Existing .shellie.yml'}
                </h3>
                {hasProposal && using && (
                  <button
                    type="button"
                    className="link"
                    onClick={() => setEditing((e) => !e)}
                  >
                    {editing ? 'Done' : 'Edit'}
                  </button>
                )}
              </div>
              {editing && hasProposal ? (
                <textarea
                  className="field add-repo-yml"
                  aria-label={
                    brainId ? 'Proposed settings' : 'Proposed .shellie.yml'
                  }
                  spellCheck={false}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                />
              ) : (
                <pre className="add-repo-code">
                  {hasProposal ? text : (found.facts.existing ?? '')}
                </pre>
              )}
              {problem && (
                <p className="add-repo-error" role="alert">
                  {problem}
                </p>
              )}
              {!hasProposal && (
                <p className="small muted">
                  {brainId && describe
                    ? 'These settings move into the project, and Shellie reads them there. You can delete the file in a pull request.'
                    : 'This repository already has a .shellie.yml. Shellie uses it as it is.'}
                </p>
              )}
            </div>
          )}
        </div>
        {found && brainId && (
          <fieldset className="card add-repo-choice">
            <label className="checkbox">
              <input
                type="checkbox"
                checked={describe}
                onChange={(e) => {
                  setDescribe(e.target.checked);
                  setEditing(false);
                }}
              />
              <span>
                <strong>Add it to the project, for everyone</strong>{' '}
                <span className="muted">
                  &mdash; {brain!.name} then describes it, with these settings
                </span>
              </span>
            </label>
            {describe ? (
              <>
                <label className="add-repo-link">
                  What do you do with it?{' '}
                  <select
                    className="field"
                    value={role}
                    onChange={(e) => setRole(e.target.value as RepositoryRole)}
                  >
                    {(['work', 'reference', 'sample'] as const).map((r) => (
                      <option key={r} value={r}>
                        {ROLE_PHRASE[r].we}
                      </option>
                    ))}
                  </select>
                </label>
                <p className="small muted">
                  This also accepts the commands above on this computer.
                  Colleagues are asked on theirs.
                </p>
              </>
            ) : (
              <p className="small muted">
                Only this computer then knows it, with{' '}
                {hasProposal ? 'Shellie’s defaults' : 'its .shellie.yml'}. You
                can add it later in the brain.
              </p>
            )}
          </fieldset>
        )}
        {found && hasProposal && !brainId && (
          <fieldset className="card add-repo-choice">
            <label className="checkbox">
              <input
                type="radio"
                name="add-repo-write"
                checked={write}
                onChange={() => setWrite(true)}
              />
              <span>
                <strong>Write .shellie.yml to the repository</strong>{' '}
                <span className="muted">
                  &mdash; teammates get the same setup
                </span>
              </span>
            </label>
            <label className="checkbox">
              <input
                type="radio"
                name="add-repo-write"
                checked={!write}
                onChange={() => {
                  setWrite(false);
                  setEditing(false);
                }}
              />
              <span>
                <strong>Keep these defaults in Shellie only</strong>{' '}
                <span className="muted">
                  &mdash; nothing is written to the repo
                </span>
              </span>
            </label>
            {!write && (
              <p className="small muted">
                Shellie then uses its built-in defaults (npm ci when there is a
                package-lock.json); the proposal above is not kept.
              </p>
            )}
          </fieldset>
        )}
        <div className="add-repo-actions">
          <button type="button" className="btn" onClick={goBack}>
            Back
          </button>
          <span className="grow" />
          <button
            type="button"
            className="btn btn-primary"
            disabled={!canAdd}
            onClick={() => void add()}
          >
            Add repository
          </button>
        </div>
      </div>
    </div>
  );
}
