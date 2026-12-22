import { useEffect, useRef, useState } from 'react';
import {
  projectReady,
  type BrainAgent,
  type BrainJob,
} from '../../../../shared/brain';
import type {
  ProjectView,
  ProjectViewRepository,
} from '../../../../shared/projectView';
import { Failed, Loading, Stale } from '../../ui/LoadState';
import { trackBrain } from '../brainActions';
import { lastPart } from '../guide/TeamsParts';
import { draftOf, ProjectRepository } from './ProjectRepository';
import { ProjectCard } from './ProjectCard';
import { RepositoryFetch } from './RepositoryFetch';
import { RepositorySettingsSection } from './RepositorySettingsSection';
import { KeptLocalFiles } from './KeptLocalFiles';
import { UseAnotherFolder } from './UseAnotherFolder';
import { ProjectComputer } from './ProjectComputer';
import { fetchingCount } from './useProjectFetches';
import { useStore } from '../../../store';
import { isLeftOut } from './leftOut';
import { repositoryNames } from './repositoryNames';
import { RelatePass, RepositorySuggestions } from './ProjectSuggestions';
import { PROJECT, targetsOf, useProjectEditor } from './useProjectEditor';

/**
 * The brain's Project view: its project page and one card per repository page, each either in the brain, proposed by
 * Shellie from this computer ("Not in the brain yet", added with Add to the brain) or broken (its problems and Open the
 * page). A person chooses a repository's role, what it is for, its needs and its relations to the repositories in the
 * brain; Shellie's own code writes the pages. A repository's settings are moved and edited on its card; the commands
 * they hold run on a computer only once a person accepted them there.
 */
export function BrainProject({
  brainId,
  templatesVersion,
  onOpenPage,
  onUpdateSkills,
  onView,
  jobs = [],
  connectionId = null,
  agent = 'claude',
  hidden = false,
  showRepoId,
}: {
  brainId: string;
  /** The agent the brain's jobs run on: the line before the pass says when it cannot run here. */
  agent?: BrainAgent;
  /** The brain's connection: its project's repositories are fetched through it. Null: Fetch is not offered. */
  connectionId?: string | null;
  templatesVersion: number;
  onOpenPage: (path: string) => void;
  onUpdateSkills: () => void;
  /** Each view read, so the header's offer follows it (after a save too) without a read of its own. */
  onView?: (view: ProjectView) => void;
  /** The brain's jobs: a pass that works out how the repositories relate shows as under way. */
  jobs?: BrainJob[];
  /**
   * The view is kept mounted but not shown (another view of the brain is open): the suggestions are read once when it
   * shows again, and the cards keep what they showed; the view itself is still read, for the header's offer.
   */
  hidden?: boolean;
  /** The repository whose card is brought into view once, when the view opens. */
  showRepoId?: string;
}) {
  const ready = projectReady({ templatesVersion });
  const editor = useProjectEditor({
    brainId,
    connectionId,
    ready,
    hidden,
    jobs,
    onView,
  });
  const {
    view,
    failed,
    reload,
    at,
    edits,
    projectEdit,
    busy,
    problems,
    notes,
    leftOut,
    fetches,
    shownOnce,
    relate,
    leave,
    loadAgainFor,
  } = editor;
  const [showLeftOut, setShowLeftOut] = useState(false);
  const repos = useStore((s) => s.repos);
  const tasks = useStore((s) => s.tasks);

  // Opened for one repository (Settings › Repository): its card, once.
  const root = useRef<HTMLDivElement>(null);
  const cardShown = useRef(false);
  useEffect(() => {
    if (!view || !showRepoId || cardShown.current) return;
    const card = [
      ...(root.current?.querySelectorAll<HTMLElement>('[data-repo-id]') ?? []),
    ].find((c) => c.dataset.repoId === showRepoId);
    if (!card) return;
    cardShown.current = true;
    card.scrollIntoView?.({ block: 'start' });
  }, [view, showRepoId]);

  if (!ready || view?.ready === false)
    return (
      <div className="brain-project-empty">
        <p>This brain’s skills are older than this view needs.</p>
        <p className="muted small">
          Update skills brings the project and repository pages that ship with
          Shellie.
        </p>
        <button type="button" className="btn" onClick={onUpdateSkills}>
          Update skills
        </button>
      </div>
    );
  if (!view)
    return failed ? (
      <Failed what="The project could not be read." onRetry={reload} />
    ) : (
      <Loading />
    );

  const open = (path: string) => {
    trackBrain('project-open-page');
    onOpenPage(path);
  };
  const targets = targetsOf(view);
  const failure = relate.failure;

  /**
   * A card's fetch, for a page that fits its form: Fetch when it is not here; "Let Shellie keep it" for the person's
   * own repository with no open task (main checks again, and refuses a folder that is Shellie's already).
   */
  const fetchFor = (
    r: ProjectViewRepository,
    name: string,
    leftOutHere: boolean,
  ) => {
    const identity = r.identity;
    if (!connectionId || r.state !== 'there' || !identity) return undefined;
    const own = r.repoId ? repos.find((x) => x.id === r.repoId) : undefined;
    const openTask = tasks.some(
      (t) => t.repoId === own?.id && t.status !== 'done',
    );
    const keepable = !!own && !own.managed && !own.removing && !openTask;
    return (
      <RepositoryFetch
        name={name}
        identity={identity}
        connectionId={connectionId}
        state={fetches[identity]}
        notHere={r.here === 'not-here'}
        keepRepoId={keepable ? own.id : undefined}
        kept={
          own?.keptFrom ? { repoId: own.id, folder: own.keptFrom } : undefined
        }
        leftOut={leftOutHere}
        onLeaveOut={(out) => leave(r, out)}
        keepHeld={
          own && !own.managed && !own.removing && openTask
            ? 'Finish its open task first, then Shellie can keep it.'
            : undefined
        }
      />
    );
  };

  const project = view.project;
  const names = repositoryNames(view.repositories);
  const repositories = view.repositories.map((r) => ({
    ...r,
    name: names.get(r.path) ?? r.name,
  }));
  // A relation can name only a repository whose page Shellie reads.
  const inBrain = repositories.filter((r) => r.state === 'there');
  // Proposed repositories left out fold away; a page in the brain left out here stays, with Fetch after all.
  const outHere = repositories.filter(
    (r) => r.state === 'proposed' && isLeftOut(r, leftOut),
  );
  const original = new Map(view.repositories.map((r) => [r.path, r]));

  return (
    <div className="brain-project" ref={root}>
      <div className="brain-project-head">
        <h2>Project</h2>
        <span className="muted">
          the project and its repositories, as pages in the brain
        </span>
      </div>
      {failed && <Stale what="the project" at={at} onRetry={reload} />}
      <ProjectComputer
        connectionId={shownOnce ? connectionId : null}
        brainId={brainId}
        fetches={fetches}
      />
      <p className="brain-project-note muted small">
        Shellie proposes what it finds on this computer; you choose what goes
        into the brain. A repository&rsquo;s commands run on a computer only
        after a person accepts them there.
      </p>

      <ProjectCard
        project={project}
        bots={view.bots}
        draft={projectEdit?.draft ?? project.facts}
        edited={!!projectEdit}
        busy={busy !== null}
        note={notes[PROJECT] ?? null}
        error={problems[PROJECT] ?? null}
        onEdit={(next) => editor.editProject(next)}
        onUndo={editor.undoProject}
        onSave={editor.saveProject}
        onOpenPage={() => open(project.path)}
        onLoadAgain={loadAgainFor(PROJECT)}
      />

      {fetchingCount(fetches) > 0 && (
        <p className="brain-project-note muted small" role="status">
          {fetchingCount(fetches) === 1
            ? 'Fetching 1 repository'
            : `Fetching ${fetchingCount(fetches)} repositories`}
        </p>
      )}

      {repositories.some((r) => r.facts) && (
        <RelatePass
          status={relate.status}
          running={relate.running}
          asking={relate.asking}
          error={
            relate.error ??
            (failure && 'refusal' in failure ? failure.refusal : null)
          }
          failed={
            !relate.error && failure && 'job' in failure ? failure.job : null
          }
          agent={agent}
          connectionId={connectionId}
          waiting={relate.waiting}
          onAsk={relate.ask}
          onDismissAll={() => relate.dismiss('all')}
        />
      )}

      {repositories.length === 0 && view.notProposed.length === 0 && (
        <p className="muted small">
          No repositories yet. Add a repository of this project in Settings and
          it is proposed here.
        </p>
      )}
      {repositories.map((r) => {
        const out = isLeftOut(r, leftOut);
        if (out && r.state === 'proposed' && !showLeftOut) return null;
        const edit = edits[r.path];
        const draft = edit?.draft ?? draftOf(r);
        const others = inBrain
          .filter((o) => o.path !== r.path)
          .map((o) => ({ name: o.name, path: o.path }));
        const raw = original.get(r.path)!;
        const suggestion = relate.suggestionOf(raw);
        return (
          <ProjectRepository
            key={r.path}
            repo={r}
            draft={draft}
            edited={!!edit}
            others={others}
            hiddenOthers={repositories.some(
              (o) => o.path !== r.path && o.state === 'proposed',
            )}
            busy={busy !== null}
            error={problems[r.path] ?? null}
            note={notes[r.path] ?? null}
            onEdit={(next) => editor.editPart(raw, next)}
            onUndo={() => editor.undoPart(r.path)}
            onSave={() => editor.savePart(raw, r.name)}
            suggestions={
              suggestion &&
              draft && (
                <RepositorySuggestions
                  suggestion={suggestion}
                  name={r.name}
                  nameOf={(id) => {
                    const o = repositories.find((x) => x.identity === id);
                    return o ? o.name : null;
                  }}
                  targets={targets}
                  summaryNow={draft.summary}
                  busy={busy !== null}
                  onUseSummary={(line) => editor.useSummary(raw, line)}
                  onDismiss={() => relate.dismiss([raw])}
                />
              )
            }
            fetch={fetchFor(raw, r.name, out)}
            folder={
              r.repoId && r.here !== 'not-here' ? (
                <>
                  <UseAnotherFolder repoId={r.repoId} name={r.name} />
                  <KeptLocalFiles
                    repoId={r.repoId}
                    name={r.name}
                    hidden={hidden}
                  />
                </>
              ) : undefined
            }
            settings={
              connectionId &&
              r.state === 'there' &&
              r.repoId &&
              r.here !== 'not-here' ? (
                <RepositorySettingsSection
                  connectionId={connectionId}
                  brainId={brainId}
                  repoId={r.repoId}
                  name={r.name}
                  hidden={hidden}
                />
              ) : undefined
            }
            leftOut={r.state === 'proposed' ? out : undefined}
            onLeaveOut={(o) => leave(raw, o)}
            onOpenPage={() => open(r.path)}
            onLoadAgain={loadAgainFor(r.path)}
          />
        );
      })}

      {outHere.length > 0 && (
        <p className="brain-project-note muted small">
          {outHere.length === 1
            ? '1 repository left out.'
            : `${outHere.length} repositories left out.`}
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            aria-expanded={showLeftOut}
            onClick={() => setShowLeftOut((v) => !v)}
          >
            {showLeftOut ? 'Hide' : 'Show'}
          </button>
        </p>
      )}

      {view.notProposed.length > 0 && (
        <section className="brain-project-card" aria-label="Not proposed">
          <h3>Not proposed</h3>
          <p className="muted small">
            These folders of the project could not be proposed.
          </p>
          <ul className="brain-project-not small">
            {view.notProposed.map((n) => (
              <li key={n.folder}>
                <span>{lastPart(n.folder)}</span>
                <span className="muted">{n.reason}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
