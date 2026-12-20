import { useCallback, useState } from 'react';
import { projectReady } from '../../../../shared/brain';
import { errorMessage, plainRemoteMessage } from '../../../../shared/errors';
import {
  repositoryDisplayName,
  type ProjectFacts,
} from '../../../../shared/projectPages';
import type {
  ProjectSave,
  ProjectView,
  ProjectViewRepository,
} from '../../../../shared/projectView';
import { remoteIdentity } from '../../../../shared/remoteIdentity';
import { api } from '../../../api';
import { useBrainQuery } from '../../../hooks/useBrains';
import { Failed, Loading } from '../../ui/LoadState';
import { trackBrain } from '../brainActions';
import {
  draftOf,
  ProjectRepository,
  SaveRefused,
  type RepositoryDraft,
} from './ProjectRepository';

/** The project card's key for its busy state and refusal; repositories use their page path. */
const PROJECT = 'project';

const trackerWords = (t: ProjectFacts['tracker']): string =>
  t.kind === 'azure-devops'
    ? `Azure DevOps: ${t.organization} / ${t.project}`
    : `GitHub: ${t.owner}${t.board !== null ? `, board ${t.board}` : ''}`;

/** The last part of a folder path, either slash. */
const folderName = (folder: string) =>
  folder.split(/[\\/]/).filter(Boolean).pop() ?? folder;

/**
 * A repository's draft as the save sends it: needs trimmed, a row left empty dropped, with the path and the facts the
 * view showed (`base`, null unless the page was there) so the save keeps what a colleague changed meanwhile.
 */
const saved = (
  r: ProjectViewRepository,
  d: RepositoryDraft,
): ProjectSave['repositories'][number] => ({
  name: r.name,
  path: r.path,
  base: r.state === 'there' ? r.facts : null,
  summary: d.summary.trim(),
  facts: {
    ...d.facts,
    needs: d.facts.needs
      .map((n) => ({ tool: n.tool.trim(), range: n.range.trim() }))
      .filter((n) => n.tool || n.range),
  },
});

/** A repository's own name, from its address when the view has one; else the name the view gives. */
const ownName = (r: ProjectViewRepository): string => {
  const identity = r.facts && remoteIdentity(r.facts.address);
  return identity ? repositoryDisplayName(identity) : r.name;
};

/** The record without `key`. */
function without<T>(r: Record<string, T>, key: string): Record<string, T> {
  const next = { ...r };
  delete next[key];
  return next;
}

const same = (a: RepositoryDraft | null, b: RepositoryDraft | null) =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * The brain's Project view: its project page and one card per repository page, each either in the brain, proposed by
 * Shellie from this computer ("Not in the brain yet", added with Add to the brain) or broken (its problems and Open the
 * page). A person chooses a repository's role, what it is for, its needs and its relations to the repositories in the
 * brain; Shellie's own code writes the pages. Nothing runs from them in this step.
 */
export function BrainProject({
  brainId,
  templatesVersion,
  onOpenPage,
  onUpdateSkills,
}: {
  brainId: string;
  templatesVersion: number;
  onOpenPage: (path: string) => void;
  onUpdateSkills: () => void;
}) {
  const ready = projectReady({ templatesVersion });
  const load = useCallback(
    () => api().invoke('brain:project:get', brainId),
    [brainId],
  );
  const {
    value: view,
    error: failed,
    reload,
  } = useBrainQuery<ProjectView>(ready ? load : null, brainId);
  // The person's edits, by page path; a card without one shows the view's facts.
  const [edits, setEdits] = useState<Record<string, RepositoryDraft>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [problems, setProblems] = useState<Record<string, string>>({});

  if (!ready || view?.ready === false)
    return (
      <div className="brain-ontology-empty">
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
  onSaved,

  /** The one place the view saves: `key` names the card whose busy state and refusal it is. */
  const save = async (key: string, body: ProjectSave) => {
    trackBrain('project-save');
    setBusy(key);
  /** After a save went through: the header's offer is asked again. */
  onSaved?: () => void;
    setProblems((e) => without(e, key));
    try {
      await api().invoke('brain:project:save', brainId, body);
      setEdits((e) => without(e, key));
      reload();
    } catch (e) {
      setProblems((p) => ({
        ...p,
        [key]: plainRemoteMessage(errorMessage(e)),
      }));
    } finally {
      setBusy(null);
    }
  };
  /** After a refusal: the card's edit is dropped and the view read anew, so nothing stale is saved. */
  const loadAgain = (key: string) => {
    setEdits((e) => without(e, key));
    setProblems((p) => without(p, key));
    reload();
  };
  const open = (path: string) => {
    trackBrain('project-open-page');
    onOpenPage(path);
  };

  const project = view.project;
  const repositories = view.repositories.map((r) => ({
    ...r,
    name: ownName(r),
  }));
  const inBrain = repositories.filter((r) => r.state !== 'proposed');

  return (
    <div className="brain-project">
      <div className="brain-ontology-head">
        <h2>Project</h2>
        <span className="muted">
          the project and its repositories, as pages in the brain
        </span>
      </div>
      <p className="brain-ontology-note muted small">
        Shellie proposes what it finds on this computer; you choose what goes
        into the brain. Nothing runs from these pages yet.
      </p>

      <section className="brain-project-card" aria-label="Project">
        <div className="brain-project-card-head">
          <h3>{project.facts?.name ?? 'Project'}</h3>
          {project.state === 'proposed' && (
            <span className="brain-project-mark is-proposed">
              Not in the brain yet
            </span>
          )}
          {project.state === 'broken' && (
            <span className="brain-project-mark is-broken">
              Does not fit the form
            </span>
          )}
          <span className="brain-ontology-spacer" />
          {project.state !== 'proposed' && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => open(project.path)}
            >
              Open the page
            </button>
          )}
        </div>
      onSaved?.();
        {project.facts && (
          <dl className="brain-project-facts small">
            <dt>Tracker</dt>
            <dd>{trackerWords(project.facts.tracker)}</dd>
            <dt>Sign-ins</dt>
            <dd>
              {project.facts.signIns.length ? (
                <ul className="brain-project-list">
                  {project.facts.signIns.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ul>
              ) : (
                <span className="muted">None</span>
              )}
            </dd>
            <dt>Bots</dt>
            <dd>
              {project.facts.bots.length ? (
                <ul className="brain-project-list">
                  {project.facts.bots.map((b) => (
                    <li key={b}>{b}</li>
                  ))}
                </ul>
              ) : (
                <span className="muted">None</span>
              )}
            </dd>
          </dl>
        )}
        {project.problems.length > 0 && (
          <ul className="brain-problems small">
            {project.problems.map((p, i) => (
              <li key={i}>{p.message}</li>
            ))}
          </ul>
        )}
        {project.state === 'proposed' && project.facts && (
          <div className="actions actions-start">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={busy !== null}
              onClick={() =>
                void save(PROJECT, {
                  project: { facts: project.facts!, base: null },
                  repositories: [],
                })
              }
            >
              Add to the brain
            </button>
          </div>
        )}
        {problems[PROJECT] && (
          <SaveRefused
            text={problems[PROJECT]}
            onLoadAgain={() => loadAgain(PROJECT)}
          />
        )}
      </section>

      {repositories.length === 0 && (
        <p className="muted small">
          No repositories yet. Add the project’s repositories in Shellie and
          they are proposed here.
        </p>
      )}
      {repositories.map((r) => {
        const original = draftOf(r);
        const draft = edits[r.path] ?? original;
        const others = inBrain
          .filter((o) => o.path !== r.path)
          .map((o) => ({ name: o.name, path: o.path }));
        return (
          <ProjectRepository
            key={r.path}
            repo={r}
            draft={draft}
            edited={!same(draft, original)}
            others={others}
            hiddenOthers={repositories.some(
              (o) => o.path !== r.path && o.state === 'proposed',
            )}
            busy={busy !== null}
            error={problems[r.path] ?? null}
            onEdit={(next) => setEdits((e) => ({ ...e, [r.path]: next }))}
            onUndo={() => setEdits((e) => without(e, r.path))}
            onSave={() =>
              draft && void save(r.path, { repositories: [saved(r, draft)] })
            }
            onOpenPage={() => open(r.path)}
            onLoadAgain={() => loadAgain(r.path)}
          />
        );
      })}

      {view.notProposed.length > 0 && (
        <section className="brain-project-card" aria-label="Not proposed">
          <h3>Not proposed</h3>
          <p className="muted small">
            These folders of the project could not be proposed.
          </p>
          <ul className="brain-project-not small">
            {view.notProposed.map((n) => (
              <li key={n.folder} title={n.folder}>
                <span>{folderName(n.folder)}</span>
                <span className="muted">{n.reason}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
