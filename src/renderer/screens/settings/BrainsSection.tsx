import { brainRunsOn } from '../../components/models/BrainModels';
import { LimitLine } from '../../components/cost/LimitLine';
import { healthUsed } from '../../components/cost/limitWords';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { WORKER_AGENTS } from '../../../shared/agentModel';
import { CODEX_CLOSED_FROM } from '../../../shared/agents';
import {
  agentReady,
  NEWER_AGENT_WORDS,
  BRAIN_AGENT_LABELS,
  writeReady,
  type Brain,
  type BrainAgent,
  type BrainOptions,
  type BrainView,
  type WikiChoice,
  brainLimitOf,
} from '../../../shared/brain';
import { isConfluence, wikiLabel } from '../../../shared/brainWiki';
import { DREAMS_NOT_ON_CODEX, dreamModelOf } from '../../../shared/dreams';
import type { Connection } from '../../../shared/types';
import { errorMessage } from '../../../shared/errors';
import { api } from '../../api';
import { defaultBrainAgent, offHere } from '../../brainAgent';
import { JoinSharedBrain } from '../../components/brain/join/JoinChoice';
import { keeperElsewhere } from '../../components/brain/sharing';
import {
  asksHandOver,
  HandOverFirst,
  isMember,
  SharingControls,
} from '../../components/brain/SharingControls';
import { noCodexList } from '../../components/models/ModelChoice';
import { useModelsOf } from '../../components/models/taskModels';
import { useDetected } from '../../components/models/useAgents';
import { WikiKindPicker } from '../../components/brain/confluence/WikiKindPicker';
import { useReaderStatus } from '../../components/settings/PhoneRow';
import { useBrains } from '../../hooks/useBrains';
import { newBrain } from '../../newBrain';
import { useStore } from '../../store';
import { track } from '../../telemetry';

type Action =
  | 'create'
  | 'update'
  | 'delete'
  | 'update-skills'
  | 'open-folder'
  | 'archive'
  | 'restore';
const trackBrain = (action: Action) => track('settings.brain', { action });

const TOGGLES: {
  key: Exclude<
    keyof BrainOptions,
    | 'dailyTokenCap'
    | 'dailyEurCap'
    | 'model'
    | 'secondModel'
    | 'agent'
    | 'newerAgent'
    | 'opencodeModel'
    | 'codexModel'
    | 'workModels'
  >;
  label: string;
}[] = [
  {
    key: 'contextInTaskMd',
    label: "Add the brain's index to task.md when a task starts",
  },
  {
    key: 'addDirForClaude',
    label: "Give the task's agent read access to the brain folder",
  },
  {
    key: 'syncAfterRefresh',
    label: 'Run /sync after a wiki refresh that changed pages',
  },
  {
    key: 'weeklyDigest',
    label: 'Write a weekly digest on Mondays while the app is open',
  },
  {
    key: 'writeLongReads',
    label: 'Write long reads in the background, at most two a day',
  },
  {
    key: 'sendToPhone',
    label: 'Send long reads and letters to my phone',
  },
];

const NO_AGENT_NOTE = `This computer has no agent for a brain yet. Install Claude Code, OpenCode, or Codex ${CODEX_CLOSED_FROM} or later; until then the brain's jobs fail.`;

/**
 * The create form; `onCreated` runs after a brain was created (`BrainNewScreen` is the one page with this form). With a
 * `question` (the first start) that stands on top, and the fields, which all have a value, are folded.
 */
export function CreateBrainForm({
  connection,
  onCreated,
  question,
  wait,
  onCreating,
}: {
  connection: Connection;
  /** The form stays busy until this settles. */
  onCreated?: (brain: Brain, agent: BrainAgent) => void | Promise<void>;
  /** Told the agent the brain will run on, and whether a wiki was chosen. */
  question?: (agent: BrainAgent, wiki: boolean) => ReactNode;
  /** Why no brain can be made yet. */
  wait?: string | null;
  /** True when the making starts, false when it failed. */
  onCreating?: (creating: boolean) => void;
}) {
  const id = useId();
  const [name, setName] = useState(`${connection.project} brain`);
  const [project, setProject] = useState(connection.project);
  const [path, setPath] = useState<string | null>(null);
  const [wiki, setWiki] = useState<WikiChoice | null>(null);
  /** Each brain made starts the choice of a wiki over. */
  const [made, setMade] = useState(0);
  const { detected, wantCodex } = useDetected();
  const [picked, setPicked] = useState<BrainAgent | null>(null);
  const fallback = defaultBrainAgent(detected);
  const agent = picked ?? fallback.agent;
  // Only Codex needs its list before it can work; for Claude Code nothing is read.
  const listed = useModelsOf(agent === 'codex' ? agent : 'claude');
  const noList = noCodexList(agent, listed, detected);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The picker queries Azure DevOps for this project, so it waits until typing pauses.
  const [settledProject, setSettledProject] = useState(connection.project);
  useEffect(() => {
    const t = setTimeout(() => setSettledProject(project.trim()), 400);
    return () => clearTimeout(t);
  }, [project]);

  const choose = async () => {
    try {
      const picked = await api().invoke('brain:pickFolder');
      if (picked) setPath(picked);
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  const submit = async () => {
    setBusy(true);
    onCreating?.(true);
    setError(null);
    try {
      const created = await api().invoke('brain:create', {
        name: name.trim(),
        connectionId: connection.id,
        project: project.trim(),
        path,
        wiki,
        agent,
      });
      trackBrain('create');
      setName(`${connection.project} brain`);
      setPath(null);
      setWiki(null);
      setMade((n) => n + 1);
      await onCreated?.(created, agent);
    } catch (e) {
      onCreating?.(false);
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const fields = (
    <>
      <label htmlFor={`${id}-name`}>Name</label>
      <input
        id={`${id}-name`}
        className="field"
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <label htmlFor={`${id}-project`}>Project</label>
      <input
        id={`${id}-project`}
        className="field"
        value={project}
        onChange={(e) => {
          setProject(e.target.value);
          // The wikis are the project's; Confluence is not.
          if (wiki && !isConfluence(wiki)) setWiki(null);
        }}
      />
      <label htmlFor={`${id}-agent`}>Agent</label>
      <select
        id={`${id}-agent`}
        className="field"
        value={agent}
        onFocus={wantCodex}
        onChange={(e) => setPicked(e.target.value as BrainAgent)}
      >
        {WORKER_AGENTS.map((a) => {
          const off = offHere(a, detected);
          return (
            // Claude Code and OpenCode can be picked before they are installed.
            <option
              key={a}
              value={a}
              disabled={a === 'codex' && off !== null && a !== agent}
            >
              {BRAIN_AGENT_LABELS[a]}
              {off ? ` (${off})` : detected?.agents[a].found ? ' (found)' : ''}
            </option>
          );
        })}
      </select>
      {agent === 'codex' && (
        <div className="conn-note small muted">{DREAMS_NOT_ON_CODEX}</div>
      )}
      {noList && <div className="conn-note small text-warn">{noList}</div>}
      {detected && !fallback.found ? (
        <div className="conn-note small muted">{NO_AGENT_NOTE}</div>
      ) : null}
      <span id={`${id}-folder`} className="conn-label">
        Folder
      </span>
      <div className="row" aria-labelledby={`${id}-folder`}>
        <span className="mono small grow">{path ?? 'Default location'}</span>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => void choose()}
        >
          Choose…
        </button>
        {path ? (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setPath(null)}
          >
            Use default
          </button>
        ) : null}
      </div>
      <WikiKindPicker
        key={made}
        connection={connection}
        project={settledProject}
        value={wiki}
        onChange={setWiki}
        projectPending={settledProject !== project.trim()}
        optional
      />
    </>
  );
  return (
    <form
      className={question ? 'brain-start-form' : 'conn-form'}
      aria-label="New brain"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {question ? (
        <>
          {question(agent, wiki !== null)}
          <details>
            <summary>More choices: name, folder, agent, wiki</summary>
            <div className="conn-form">{fields}</div>
          </details>
        </>
      ) : (
        fields
      )}
      {error ? (
        <div className="conn-status-bad" role="alert">
          {error}
        </div>
      ) : null}
      {wait && (
        <p className="small muted" aria-live="polite">
          {wait}
        </p>
      )}
      <div className="actions">
        <button
          type="submit"
          className={question ? 'btn btn-primary' : 'btn btn-primary btn-sm'}
          disabled={busy || !!wait || !name.trim() || !project.trim()}
        >
          {busy && question ? 'Creating' : 'Create brain'}
        </button>
      </div>
    </form>
  );
}

function BrainCard({ brain }: { brain: BrainView }) {
  const [phone] = useReaderStatus();
  const go = useStore((s) => s.go);
  const [error, setError] = useState<string | null>(null);
  const [diff, setDiff] = useState<
    { path: string; status: 'same' | 'changed' | 'missing' }[] | null
  >(null);
  const [confirming, setConfirming] = useState(false);
  const [withFolder, setWithFolder] = useState(false);
  const [busy, setBusy] = useState(false);
  /** The keeper's Archive or Delete waiting on the hand-over question. */
  const [asking, setAsking] = useState<'archive' | 'delete' | null>(null);

  /** One call at a time per card; `action` null: not counted (a read that is not the use itself). */
  const run = async (action: Action | null, fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await fn();
      if (action) trackBrain(action);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const update = (options: Partial<BrainOptions>) =>
    run('update', () => api().invoke('brain:update', brain.id, { options }));

  const wiki = wikiLabel(brain);
  const archive = () =>
    run(brain.archived ? 'restore' : 'archive', () =>
      api().invoke('brain:update', brain.id, {
        archived: !brain.archived,
      }),
    );
  /** What Update skills would change, shown below the row's actions to apply. */
  const showSkillsDiff = () =>
    void run(null, async () =>
      setDiff(await api().invoke('brain:templateDiff', brain.id)),
    );
  const toApply = (diff ?? [])
    .filter((d) => d.status !== 'same')
    .map((d) => d.path);

  return (
    <div className="list-row" style={{ display: 'block' }}>
      <div>
        <strong>{brain.name}</strong>{' '}
        <span className="small muted">{brain.project}</span>
      </div>
      <div className="mono small">{brain.path}</div>
      <div className="small muted">
        {wiki
          ? `${wiki.name}, ${wiki.start ?? (brain.confluence ? 'whole space' : 'whole wiki')}`
          : 'No wiki'}
      </div>
      <div className="row small">
        <span>Azure is on this brain&apos;s Sources page.</span>{' '}
        <button
          type="button"
          className="link"
          onClick={() =>
            go({
              kind: 'brain',
              brainId: brain.id,
              focus: 'sources',
              source: 'azure',
            })
          }
        >
          Open Sources
        </button>
      </div>
      {TOGGLES.filter(
        // A switch that does nothing is not offered: until the skills are updated, or without a phone connected
        // (one that is on stays, so it can be switched off).
        (t) =>
          (t.key !== 'writeLongReads' || writeReady(brain)) &&
          (t.key !== 'sendToPhone' ||
            phone?.connected === true ||
            brain.options.sendToPhone),
      ).map((t) =>
        keeperElsewhere(brain) &&
        (t.key === 'syncAfterRefresh' ||
          t.key === 'weeklyDigest' ||
          t.key === 'writeLongReads') ? (
          <div key={t.key} className="row small">
            <span>{t.label}</span>
            <span className="muted">
              Runs on {keeperElsewhere(brain)}&apos;s Shellie
            </span>
          </div>
        ) : (
          <label key={t.key} className="row small">
            <input
              type="checkbox"
              checked={brain.options[t.key]}
              disabled={busy}
              onChange={(e) => void update({ [t.key]: e.target.checked })}
            />
            {t.label}
          </label>
        ),
      )}
      <SharingControls brain={brain} />
      <div className="row small">
        <LimitLine
          limit={brainLimitOf(brain.options)}
          used={brain.health ? healthUsed(brain.health) : null}
        />
        <span>
          Runs on <strong>{brainRunsOn(brain)}</strong>{' '}
          <button
            type="button"
            className="link"
            aria-label={`Change what ${brain.name} runs on`}
            onClick={() => go({ kind: 'cost', tab: 'order' })}
          >
            Change
          </button>
        </span>
        {!agentReady(brain) ? (
          <span className="small muted">
            {brain.options.newerAgent
              ? NEWER_AGENT_WORDS
              : 'Update skills first'}
          </span>
        ) : null}
      </div>
      {dreamModelOf(brain.options).held && (
        <div className="small muted">{DREAMS_NOT_ON_CODEX}</div>
      )}
      <div className="actions">
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() =>
            void run('open-folder', () =>
              api().invoke('brain:openFolder', brain.id),
            )
          }
        >
          Open folder
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={showSkillsDiff}
        >
          Update skills
        </button>
        {/* A member leaves instead (Leave, above): their line goes from the members list first. */}
        {!isMember(brain) && (
          <>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() =>
                !brain.archived && asksHandOver(brain)
                  ? setAsking('archive')
                  : void archive()
              }
            >
              {brain.archived ? 'Restore' : 'Archive'}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() =>
                asksHandOver(brain) ? setAsking('delete') : setConfirming(true)
              }
            >
              Delete
            </button>
          </>
        )}
      </div>
      {asking ? (
        <HandOverFirst
          brain={brain}
          anyway={asking === 'archive' ? 'Archive anyway' : 'Delete anyway'}
          onAnyway={() => {
            setAsking(null);
            if (asking === 'archive') void archive();
            else setConfirming(true);
          }}
          onCancel={() => setAsking(null)}
        />
      ) : null}
      {diff ? (
        <div className="conn-confirm" role="status">
          {toApply.length === 0 ? (
            <span>Skills are up to date.</span>
          ) : (
            <ul>
              {diff.map((d) => (
                <li key={d.path}>
                  <span className="mono">{d.path}</span>{' '}
                  <span className="small muted">{d.status}</span>
                </li>
              ))}
            </ul>
          )}
          {toApply.length > 0 && brain.sharing ? (
            <span className="small">
              This brain is shared: applying updates the skills for everyone who
              shares it.
            </span>
          ) : null}
          {toApply.length > 0 ? (
            <button
              type="button"
              className="btn btn-warn btn-sm"
              disabled={busy}
              onClick={() =>
                void run('update-skills', async () => {
                  await api().invoke(
                    'brain:updateTemplates',
                    brain.id,
                    toApply,
                  );
                  setDiff(null);
                })
              }
            >
              Apply
            </button>
          ) : null}
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setDiff(null)}
          >
            Close
          </button>
        </div>
      ) : null}
      {confirming ? (
        <div className="conn-confirm" role="status">
          <span>Delete this brain?</span>
          <label className="row small">
            <input
              type="checkbox"
              checked={withFolder}
              onChange={(e) => setWithFolder(e.target.checked)}
            />
            Also delete the folder
          </label>
          <button
            type="button"
            className="btn btn-warn btn-sm"
            disabled={busy}
            onClick={() =>
              void run('delete', () =>
                api().invoke('brain:delete', brain.id, withFolder),
              )
            }
          >
            Delete brain
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setConfirming(false)}
          >
            Cancel
          </button>
        </div>
      ) : null}
      {error ? (
        <div className="conn-status-bad" role="alert">
          {error}
        </div>
      ) : null}
    </div>
  );
}

/** One project's brains: active ones, archived ones apart, and the way to a new one. */
export function BrainsForConnection({
  connection,
}: {
  connection: Connection;
}) {
  const brains = useBrains().filter((b) => b.connectionId === connection.id);
  const go = useStore((s) => s.go);
  const archived = brains.filter((b) => b.archived);
  return (
    <>
      <div className="list">
        {brains
          .filter((b) => !b.archived)
          .map((b) => (
            <BrainCard key={b.id} brain={b} />
          ))}
      </div>
      {archived.length > 0 && (
        <div className="list" aria-label="Archived brains">
          <div className="muted small">
            Archived: out of the nav, no task gets them, nothing runs for them.
            Restore to use again.
          </div>
          {archived.map((b) => (
            <BrainCard key={b.id} brain={b} />
          ))}
        </div>
      )}
      <div className="actions actions-start">
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => go(newBrain(connection.id))}
        >
          New brain
        </button>
      </div>
      <JoinSharedBrain />
    </>
  );
}
