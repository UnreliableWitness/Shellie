import { useCallback, useEffect, useRef, useState } from 'react';
import {
  projectReady,
  type BrainAgent,
  type BrainJob,
} from '../../../../shared/brain';
import { errorMessage } from '../../../../shared/errors';
import {
  RELATIONS,
  type ProjectFacts,
  type RepositoryFacts,
} from '../../../../shared/projectPages';
import {
  isRelateRefusal,
  suggestsSomething,
  type RelateStatus,
  type RepositorySuggestion,
} from '../../../../shared/projectRelations';
import type {
  ProjectSave,
  ProjectView,
  ProjectViewRepository,
} from '../../../../shared/projectView';
import { api } from '../../../api';
import { useBrainQuery } from '../../../hooks/useBrains';
import { Failed, Loading, Stale } from '../../ui/LoadState';
import { trackBrain } from '../brainActions';
import { lastPart } from '../guide/TeamsParts';
import {
  draftOf,
  LOAD_AGAIN,
  ProjectRepository,
  type RepositoryDraft,
} from './ProjectRepository';
import { takeOfferRead } from './ProjectOffer';
import { ProjectCard } from './ProjectCard';
import { RepositoryFetch } from './RepositoryFetch';
import { RepositorySettingsSection } from './RepositorySettingsSection';
import { KeptLocalFiles } from './KeptLocalFiles';
import { UseAnotherFolder } from './UseAnotherFolder';
import { ProjectComputer } from './ProjectComputer';
import {
  fetchingCount,
  NO_FETCHES,
  useProjectFetches,
} from './useProjectFetches';
import { useStore } from '../../../store';
import { isLeftOut, loadLeftOut, readLeftOut, setLeftOut } from './leftOut';
import { ownName, repositoryNames } from './repositoryNames';
import {
  RelatePass,
  RepositorySuggestions,
  withoutSuggestion,
  withSuggestion,
  type Targets,
} from './ProjectSuggestions';

/** A window focus reads the view again only when the one shown is older than this. */
export const FOCUS_READ_AFTER_MS = 30_000;

/** The project card's key for its busy state and refusal; repositories use their page path. */
const PROJECT = 'project';

/**
 * A person's edit of one repository card: what they made of it (`draft`), what the card showed when they started
 * (`start`), and what that page had then (`base` and `summaryBase`, null when it was not in the brain). A reload of the
 * view never changes an edit; only Load again lays it over the new facts.
 */
type Edit = {
  draft: RepositoryDraft;
  start: RepositoryDraft;
  base: RepositoryFacts | null;
  summaryBase: string | null;
};

const startOf = (r: ProjectViewRepository): Omit<Edit, 'draft'> | null => {
  const start = draftOf(r);
  const there = r.state === 'there';
  return (
    start && {
      start,
      base: there ? r.facts : null,
      summaryBase: there ? r.summary : null,
    }
  );
};

const changed = (a: unknown, b: unknown) =>
  JSON.stringify(a) !== JSON.stringify(b);

/** A list laid over: the new one, plus what the person added and minus what they removed against where they started. */
function layList<T>(fresh: T[], mine: T[], start: T[]): T[] {
  const key = (x: T) => JSON.stringify(x);
  const had = new Set(start.map(key));
  const has = new Set(mine.map(key));
  const removed = new Set(start.map(key).filter((k) => !has.has(k)));
  const out = fresh.filter((x) => !removed.has(key(x)));
  const seen = new Set(out.map(key));
  for (const x of mine)
    if (!had.has(key(x)) && !seen.has(key(x))) {
      out.push(x);
      seen.add(key(x));
    }
  return out;
}

/**
 * Load again: the person's changes laid over the page's new facts, which become the base. A value keeps the person's
 * when they changed it; a list (needs, relations) keeps what they added and removed, nothing more, so a colleague's
 * removal stays removed. A relation to a repository no longer in the brain (`inBrain`) is left out and named in
 * `dropped`. `edit` null when the page has no facts to edit now (broken) or nothing of the edit is left.
 */
function rebase(
  edit: Edit,
  r: ProjectViewRepository,
  inBrain: Set<string>,
): { edit: Edit | null; dropped: string[] } {
  const fresh = startOf(r);
  if (!fresh) return { edit: null, dropped: [] };
  const facts = { ...fresh.start.facts } as Record<string, unknown>;
  const mine = edit.draft.facts as Record<string, unknown>;
  const was = edit.start.facts as Record<string, unknown>;
  for (const key of Object.keys(mine)) {
    if (!changed(mine[key], was[key])) continue;
    facts[key] = Array.isArray(mine[key])
      ? layList(facts[key] as unknown[], mine[key], was[key] as unknown[])
      : mine[key];
  }
  const dropped = new Set<string>();
  for (const key of RELATIONS) {
    const list = facts[key] as string[];
    for (const p of list) if (!inBrain.has(p)) dropped.add(p);
    facts[key] = list.filter((p) => inBrain.has(p)).sort();
  }
  const draft: RepositoryDraft = {
    facts: facts as RepositoryFacts,
    summary: changed(edit.draft.summary, edit.start.summary)
      ? edit.draft.summary
      : fresh.start.summary,
  };
  return {
    edit: same(draft, fresh.start) ? null : { ...fresh, draft },
    dropped: [...dropped],
  };
}

/**
 * A person's edit of the project card: what they made of it (`draft`), what the card showed when they started
 * (`start`), and the page's facts then (`base`, null for a proposal).
 */
type ProjectEdit = {
  draft: ProjectFacts;
  start: ProjectFacts;
  base: ProjectFacts | null;
};

const projectStartOf = (
  p: ProjectView['project'],
): Omit<ProjectEdit, 'draft'> | null =>
  p.facts && {
    start: p.facts,
    base: p.state === 'there' ? p.facts : null,
  };

/**
 * Load again on the project card: the sign-ins and bots the person added and removed laid over the page's new facts,
 * which become the base; everything else follows the page. Null when nothing of the edit is left.
 */
function rebaseProject(
  edit: ProjectEdit,
  p: ProjectView['project'],
): ProjectEdit | null {
  const fresh = projectStartOf(p);
  if (!fresh) return null;
  const lay = (key: 'signIns' | 'bots') =>
    changed(edit.draft[key], edit.start[key])
      ? layList(fresh.start[key], edit.draft[key], edit.start[key])
      : fresh.start[key];
  const draft = { ...fresh.start, signIns: lay('signIns'), bots: lay('bots') };
  return changed(draft, fresh.start) ? { ...fresh, draft } : null;
}

/** The quiet line after Load again left out relations to repositories no longer in the brain. */
const droppedWords = (names: string[]) =>
  names
    .map(
      (n) => `${n} is no longer in the brain, so that relation was left out.`,
    )
    .join(' ');

/**
 * A repository's edit as the save sends it: needs trimmed, a row left empty dropped, with the path the view showed
 * and the base the edit started from, so the save keeps what a colleague changed meanwhile and refuses a clash.
 */
const saved = (
  r: ProjectViewRepository,
  d: RepositoryDraft,
  from: Omit<Edit, 'draft' | 'start'>,
  /** The name its card shows. */
  label: string,
): ProjectSave['repositories'][number] => ({
  name: ownName(r),
  label,
  path: r.path,
  base: from.base,
  summaryBase: from.summaryBase?.trim() ?? null,
  summary: d.summary.trim(),
  facts: {
    ...d.facts,
    needs: d.facts.needs
      .map((n) => ({ tool: n.tool.trim(), range: n.range.trim() }))
      .filter((n) => n.tool || n.range),
  },
});

/** The record without `key`. */
function without<T>(r: Record<string, T>, key: string): Record<string, T> {
  const next = { ...r };
  delete next[key];
  return next;
}

const same = (a: RepositoryDraft | null, b: RepositoryDraft | null) =>
  JSON.stringify(a) === JSON.stringify(b);

/** The repositories a relation can name, by identity: those with a page in the brain. */
const targetsOf = (view: ProjectView): Targets =>
  new Map(
    view.repositories.flatMap((r) => {
      const id = r.state === 'proposed' ? null : r.identity;
      return id ? [[id, r.path] as const] : [];
    }),
  );

/** The pass is queued, running or paused at the daily budget. */
const relatePending = (jobs: readonly BrainJob[]) =>
  jobs.some(
    (j) =>
      j.kind === 'relate' &&
      (j.status === 'queued' ||
        j.status === 'running' ||
        j.status === 'paused'),
  );

/**
 * How the last pass failed, while no other pass is under way: one of its own fixed refusals (shown as it is), or the
 * failed job (shown by its reason; its raw error stays in Activity). Null when it did not fail.
 */
export const relateFailure = (
  jobs: readonly BrainJob[],
): { refusal: string } | { job: BrainJob } | null => {
  if (relatePending(jobs)) return null;
  const last = jobs
    .filter((j) => j.kind === 'relate' && j.endedAt)
    .sort((a, b) => (a.endedAt! < b.endedAt! ? -1 : 1))
    .at(-1);
  if (last?.status !== 'failed') return null;
  return last.error && isRelateRefusal(last.error)
    ? { refusal: last.error }
    : { job: last };
};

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
  const load = useCallback(
    // The first read is the one the header's offer already started, when there is one.
    () => takeOfferRead(brainId) ?? api().invoke('brain:project:get', brainId),
    [brainId],
  );
  // The view is read on every change of the brain even while hidden: the header's "Describe the project" follows it
  // (`onView`). The cards keep the view they last showed until the Project view is shown again.
  const {
    value: latest,
    error: failed,
    reload,
  } = useBrainQuery<ProjectView>(ready ? load : null, brainId);
  const shown = useRef<ProjectView | null>(null);
  if (!hidden || shown.current === null) shown.current = latest;
  const view = shown.current;
  useEffect(() => {
    if (latest) onView?.(latest);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `onView` is the screen's: a new one reports nothing new
  }, [latest]);
  // The person's edits, by page path; a card without one shows the view's facts.
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  // The person's edit of the project card; none: the card shows the view's facts.
  const [projectEdit, setProjectEdit] = useState<ProjectEdit | null>(null);
  // The edits as last rendered, for the effect that lays them over a new view.
  const editsNow = useRef(edits);
  editsNow.current = edits;
  const [busy, setBusy] = useState<string | null>(null);
  const [problems, setProblems] = useState<Record<string, string>>({});
  // What a save said beside "saved", by key (the index does not list the page yet): one quiet line under the card.
  const [notes, setNotes] = useState<Record<string, string>>({});
  // What waits for the next view, by key: a saved edit to drop, or an edit to lay over the new facts (Load again, with
  // the names the repositories had then, to name one that is gone).
  const waiting = useRef<
    Record<
      string,
      { kind: 'saved' } | { kind: 'rebase'; names: Map<string, string> }
    >
  >({});
  // Proposed repositories left out on this computer (by identity), and whether they are shown anyway.
  const [leftOut, setLeftOutIds] = useState(() => readLeftOut(brainId));
  const [showLeftOut, setShowLeftOut] = useState(false);
  useEffect(() => {
    let live = true;
    void loadLeftOut(brainId).then((ids) => live && setLeftOutIds(ids));
    return () => {
      live = false;
    };
  }, [brainId]);
  // When the view shown was read: a failed read again says from when.
  const [at, setAt] = useState(() => new Date());
  // The agent's suggestions waiting for the cards, and what the last pass cost.
  const loadRelate = useCallback(
    () => api().invoke('brain:project:suggestions', brainId),
    [brainId],
  );
  const { value: relate, reload: reloadRelate } = useBrainQuery<RelateStatus>(
    ready ? loadRelate : null,
    brainId,
    hidden,
  );
  const [asking, setAsking] = useState(false);
  const fetches = useProjectFetches(ready ? connectionId : null) ?? NO_FETCHES;
  // This computer's report is asked for once the view has shown: main keeps rebuilding a report once asked.
  const [shownOnce, setShownOnce] = useState(!hidden);
  if (!hidden && !shownOnce) setShownOnce(true);
  const repos = useStore((s) => s.repos);
  const tasks = useStore((s) => s.tasks);
  // A fetch that ends done adds or switches a repository: the view is read again so its card says it is here.
  const doneSeen = useRef<Set<string> | null>(null);
  useEffect(() => {
    const done = new Set(
      Object.entries(fetches)
        .filter(([, s]) => s.state === 'done')
        .map(([id]) => id),
    );
    const before = doneSeen.current;
    doneSeen.current = done;
    if (before && [...done].some((id) => !before.has(id))) reload();
  }, [fetches, reload]);
  const [relateError, setRelateError] = useState<string | null>(null);
  // When the view shown was read, for the window-focus read (a ref: no render of its own).
  const lastRead = useRef(Date.now());
  // A bot made or removed on the Bots screen: the card's list of the brain's bots follows (bot:changed), while shown.
  useEffect(() => {
    if (!ready || hidden) return;
    return api().on('bot:changed', () => reload());
  }, [ready, hidden, reload]);
  // A page edited by hand in another app sends no change event: back in Shellie, the view is read again. Edits keep
  // their draft and base; only the cards without one follow the new view.
  useEffect(() => {
    if (!ready) return;
    const onFocus = () => {
      // Not again for a view read in the last 30 seconds.
      if (Date.now() - lastRead.current < FOCUS_READ_AFTER_MS) return;
      lastRead.current = Date.now();
      reload();
      reloadRelate();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [ready, reload, reloadRelate]);
  // Suggestions already laid into a card, by `<file's at> <identity>`: each is laid in once.
  const laidIn = useRef(new Set<string>());
  useEffect(() => {
    if (!view) return;
    setAt(new Date());
    lastRead.current = Date.now();
    const w = waiting.current;
    if (Object.keys(w).length === 0) return;
    waiting.current = {};
    const forProject = w[PROJECT];
    if (forProject) {
      delete w[PROJECT];
      setProjectEdit((e) =>
        e && forProject.kind === 'rebase'
          ? rebaseProject(e, view.project)
          : null,
      );
    }
    const inBrain = new Set(
      view.repositories
        .filter((x) => x.state !== 'proposed')
        .map((x) => x.path),
    );
    const said: Record<string, string> = {};
    const next = { ...editsNow.current };
    for (const [key, what] of Object.entries(w)) {
      const edit = next[key];
      if (!edit) continue;
      const r = view.repositories.find((x) => x.path === key);
      if (what.kind === 'rebase' && r) {
        const out = rebase(edit, r, inBrain);
        if (out.edit) next[key] = out.edit;
        else delete next[key];
        if (out.dropped.length)
          said[key] = droppedWords(
            out.dropped.map((p) => what.names.get(p) ?? 'A repository'),
          );
      } else delete next[key];
    }
    setEdits(next);
    if (Object.keys(said).length) setNotes((n) => ({ ...n, ...said }));
  }, [view]);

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

  // The agent's suggestions become unsaved edits on their cards (matched by identity), each once.
  useEffect(() => {
    const file = relate?.suggestions;
    if (!view || !file) return;
    const targets = targetsOf(view);
    const lay: {
      path: string;
      r: ProjectViewRepository;
      s: RepositorySuggestion;
    }[] = [];
    for (const r of view.repositories) {
      const id = r.identity;
      const s = id && file.repositories.find((x) => x.repository === id);
      if (!id || !s || !suggestsSomething(s)) continue;
      const key = `${file.at} ${id}`;
      if (laidIn.current.has(key)) continue;
      laidIn.current.add(key);
      lay.push({ path: r.path, r, s });
    }
    if (!lay.length) return;
    setEdits((e) => {
      const next = { ...e };
      for (const { path, r, s } of lay) {
        const was = next[path] ?? startOf(r);
        if (!was) continue;
        const draft = withSuggestion(
          next[path]?.draft ?? was.start,
          s,
          targets,
        );
        if (!same(draft, was.start)) next[path] = { ...was, draft };
      }
      return next;
    });
  }, [view, relate]);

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

  /** The one place the view saves: `key` names the card whose busy state and refusal it is. */
  const save = async (key: string, body: ProjectSave) => {
    trackBrain('project-save');
    setBusy(key);
    setProblems((e) => without(e, key));
    setNotes((n) => without(n, key));
    try {
      const r = await api().invoke('brain:project:save', brainId, body);
      if (r.note) setNotes((n) => ({ ...n, [key]: r.note! }));
      // The edit stays until the new view shows what was saved.
      waiting.current[key] = { kind: 'saved' };
      reload();
      if (body.suggestions) reloadRelate();
    } catch (e) {
      setProblems((p) => ({
        ...p,
        [key]: errorMessage(e),
      }));
    } finally {
      setBusy(null);
    }
  };
  /** After a refusal about a colleague's change: the view is read anew and the edit laid over its facts. */
  const loadAgain = (key: string) => {
    setProblems((p) => without(p, key));
    setNotes((n) => without(n, key));
    waiting.current[key] = {
      kind: 'rebase',
      names: new Map(
        view.repositories.map((r) => [r.path, names.get(r.path) ?? r.name]),
      ),
    };
    reload();
  };
  const loadAgainFor = (key: string) =>
    problems[key] && LOAD_AGAIN.test(problems[key])
      ? () => loadAgain(key)
      : undefined;
  const open = (path: string) => {
    trackBrain('project-open-page');
    onOpenPage(path);
  };
  /**
   * Leave out (or propose or fetch again) a repository on this computer: a proposed one, or a page in the brain not
   * fetched here; the header's offer follows.
   */
  const leave = (r: ProjectViewRepository, out: boolean) => {
    const id = r.identity;
    if (!id) return;
    trackBrain(out ? 'project-leave-out' : 'project-propose-again');
    void setLeftOut(brainId, id, out).then(
      (ids) => {
        setLeftOutIds(ids);
        onView?.(view);
      },
      // Kept as it was: the button stays as it is, so the person can try again.
      (e: unknown) =>
        console.error('[brain] leave out failed', errorMessage(e)),
    );
  };

  const file = relate?.suggestions ?? null;
  const suggestionOf = (r: ProjectViewRepository) => {
    const id = r.identity;
    return (id && file?.repositories.find((x) => x.repository === id)) || null;
  };
  const targets = targetsOf(view);
  const failure = relateFailure(jobs);
  const ask = async () => {
    trackBrain('project-relate');
    setAsking(true);
    setRelateError(null);
    try {
      await api().invoke('brain:project:relate', brainId, [
        ...(await loadLeftOut(brainId)),
      ]);
    } catch (e) {
      setRelateError(errorMessage(e));
    } finally {
      setAsking(false);
    }
  };
  /** Dismisses suggestions (of the repositories given, or all): taken out of the cards' edits and out of the file. */
  const dismiss = async (rs: ProjectViewRepository[] | 'all') => {
    if (!file) return;
    trackBrain(
      rs === 'all'
        ? 'project-suggestions-dismiss-all'
        : 'project-suggestions-dismiss',
    );
    const of = rs === 'all' ? view.repositories : rs;
    setRelateError(null);
    try {
      await api().invoke(
        'brain:project:dismissSuggestions',
        brainId,
        file.at,
        rs === 'all' ? null : rs.flatMap((r) => r.identity ?? []),
      );
    } catch (e) {
      setRelateError(errorMessage(e));
      return;
    }
    setEdits((e) => {
      const next = { ...e };
      for (const r of of) {
        const s = suggestionOf(r);
        const edit = next[r.path];
        if (!s || !edit) continue;
        const draft = withoutSuggestion(edit.draft, edit.start, s, targets);
        if (same(draft, edit.start)) delete next[r.path];
        else next[r.path] = { ...edit, draft };
      }
      return next;
    });
    reloadRelate();
  };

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
        onEdit={(next) =>
          setProjectEdit((e) => {
            const was = e ?? projectStartOf(project);
            if (!was) return e;
            // Back to where it started: the card follows the view again.
            return changed(next, was.start) ? { ...was, draft: next } : null;
          })
        }
        onUndo={() => setProjectEdit(null)}
        onSave={() => {
          const from = projectEdit ?? projectStartOf(project);
          if (from)
            void save(PROJECT, {
              project: {
                facts: projectEdit?.draft ?? from.start,
                base: from.base,
              },
              repositories: [],
            });
        }}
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
          status={relate}
          running={relatePending(jobs)}
          asking={asking}
          error={
            relateError ??
            (failure && 'refusal' in failure ? failure.refusal : null)
          }
          failed={
            !relateError && failure && 'job' in failure ? failure.job : null
          }
          agent={agent}
          connectionId={connectionId}
          waiting={
            view.repositories.filter((r) => {
              const s = suggestionOf(r);
              return !!s && suggestsSomething(s);
            }).length
          }
          onAsk={() => void ask()}
          onDismissAll={() => void dismiss('all')}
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
        const suggestion = suggestionOf(raw);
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
            onEdit={(next) =>
              setEdits((e) => {
                const was = e[r.path] ?? startOf(raw);
                if (!was) return e;
                // Back to where it started: the card follows the view again.
                if (same(next, was.start)) return without(e, r.path);
                return { ...e, [r.path]: { ...was, draft: next } };
              })
            }
            onUndo={() => setEdits((e) => without(e, r.path))}
            onSave={() => {
              const from = edit ?? startOf(raw);
              const id = raw.identity;
              if (draft && from)
                void save(r.path, {
                  repositories: [saved(raw, draft, from, r.name)],
                  // Saving the card uses its suggestions, whatever the person kept of them.
                  ...(suggestion && file && id
                    ? { suggestions: { at: file.at, used: [id] } }
                    : {}),
                });
            }}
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
                  onUseSummary={(line) => {
                    trackBrain('project-suggestion-line');
                    setEdits((e) => {
                      const was = e[r.path] ?? startOf(raw);
                      if (!was) return e;
                      const next = {
                        ...(e[r.path]?.draft ?? was.start),
                        summary: line,
                      };
                      return { ...e, [r.path]: { ...was, draft: next } };
                    });
                  }}
                  onDismiss={() => void dismiss([raw])}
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
