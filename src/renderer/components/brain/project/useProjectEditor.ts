import { useCallback, useEffect, useRef, useState } from 'react';
import type { BrainJob } from '../../../../shared/brain';
import { errorMessage } from '../../../../shared/errors';
import type { FetchState } from '../../../../shared/projectFetch';
import {
  RELATIONS,
  type ProjectFacts,
  type RepositoryFacts,
  type RepositoryRole,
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
import { trackBrain } from '../brainActions';
import { isLeftOut, loadLeftOut, readLeftOut, setLeftOut } from './leftOut';
import { takeOfferRead } from './ProjectOffer';
import {
  comparable,
  draftOf,
  linesOf,
  LOAD_AGAIN,
  withLines,
  type RepositoryDraft,
} from './partDraft';
import {
  questionKind,
  questionsOf,
  type Question,
  type Targets,
} from './SuggestionQuestions';
import { addNoes, readNoes } from './questionAnswers';
import { ownName, repositoryNames } from './repositoryNames';
import { NO_FETCHES, useProjectFetches } from './useProjectFetches';

/** A window focus reads the view again only when the one shown is older than this. */
export const FOCUS_READ_AFTER_MS = 30_000;

/** The project card's key for its busy state and refusal; repositories use their page path. */
export const PROJECT = 'project';

/** The first time's key for its busy state and refusal: the project and the repositories ticked, in one save. */
export const FIRST_TIME = 'first-time';

/** A repository ticked the first time, with the choice made for it and the name it is shown by. */
export type FirstTimePick = {
  r: ProjectViewRepository;
  role: RepositoryRole;
  label: string;
};

/**
 * A person's edit of one repository: what they made of it (`draft`), what the form showed when they started
 * (`start`), and what that page had then (`base` and `summaryBase`, null when it was not in the brain). A reload of the
 * view never changes an edit; only Load again lays it over the new facts.
 */
export type Edit = {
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
  let draft: RepositoryDraft = {
    facts: facts as RepositoryFacts,
    summary: changed(edit.draft.summary, edit.start.summary)
      ? edit.draft.summary
      : fresh.start.summary,
  };
  // A line not finished stays, after the relations the new facts give.
  const open = linesOf(edit.draft).filter((l) => !l.relation || !l.to);
  if (open.length) draft = withLines(draft, [...linesOf(draft), ...open]);
  return {
    edit: same(draft, fresh.start) ? null : { ...fresh, draft },
    dropped: [...dropped],
  };
}

/**
 * A person's edit of the project card: what they made of it (`draft`), what the card showed when they started
 * (`start`), and the page's facts then (`base`, null for a proposal).
 */
export type ProjectEdit = {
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
      // A row with no program says nothing: left out (its range is at most the "any version" a new row starts with).
      .filter((n) => n.tool || (n.range && n.range !== '*')),
  },
});

/** The record without `key`. */
function without<T>(r: Record<string, T>, key: string): Record<string, T> {
  const next = { ...r };
  delete next[key];
  return next;
}

/** Two drafts that say the same: the same facts and line, and the same lines not finished. */
const same = (a: RepositoryDraft | null, b: RepositoryDraft | null) =>
  JSON.stringify(a && comparable(a)) === JSON.stringify(b && comparable(b));

/** The repositories a relation can name, by identity: those with a page in the brain. */
export const targetsOf = (view: ProjectView): Targets =>
  new Map(
    view.repositories.flatMap((r) => {
      const id = r.state === 'proposed' ? null : r.identity;
      return id ? [[id, r.path] as const] : [];
    }),
  );

/** The pass is queued, running or paused at the daily budget. */
export const relatePending = (jobs: readonly BrainJob[]) =>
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

export type ProjectEditor = {
  /** The view shown: while hidden, the one last shown. Null until the first read. */
  view: ProjectView | null;
  /** The last read failed. */
  failed: boolean;
  reload: () => void;
  /** When the view shown was read: a failed read again says from when. */
  at: Date;
  /** The person's edits of the repositories, by page path. */
  edits: Record<string, Edit>;
  /** The person's edit of the project card; null: it shows the view's facts. */
  projectEdit: ProjectEdit | null;
  /** The key (page path, or `PROJECT`) whose save runs. */
  busy: string | null;
  /** A refused save, by key. */
  problems: Record<string, string>;
  /** What a save said beside "saved", by key. */
  notes: Record<string, string>;
  /** A repository's edit: back where it started, the form follows the view again. */
  editPart: (r: ProjectViewRepository, next: RepositoryDraft) => void;
  undoPart: (path: string) => void;
  /**
   * Saves a repository's draft (`label`: the name it is shown by); its suggestions count as used only when none of its
   * questions is open.
   */
  savePart: (r: ProjectViewRepository, label: string) => void;
  /** The questions Shellie still asks about a part: its suggestions, less what its draft says and what was answered No. */
  questionsFor: (r: ProjectViewRepository) => Question[];
  /** Yes puts the suggestion in the part's draft; No holds while the app runs. All No: the part's suggestions go. */
  answer: (r: ProjectViewRepository, q: Question, yes: boolean) => void;
  /** No to every question still asked about a part. */
  noToAll: (r: ProjectViewRepository) => void;
  editProject: (next: ProjectFacts) => void;
  undoProject: () => void;
  saveProject: () => void;
  /**
   * The first time: the project page and every repository ticked (`picks`), in one save that main refuses whole when
   * any of them is refused. Only after it is saved are the repositories not ticked (`unticked`) left out on this
   * computer, and a ticked one that was left out taken back.
   */
  saveAll: (picks: FirstTimePick[], unticked: ProjectViewRepository[]) => void;
  /** Load again, offered only after a refusal that reading the page again can help with. */
  loadAgainFor: (key: string) => (() => void) | undefined;
  /** Leave out (or propose or fetch again) a repository on this computer. */
  leave: (r: ProjectViewRepository, out: boolean) => void;
  /** The same, by the repository's identity: a to-do card on top knows only that. */
  leaveById: (identity: string, out: boolean) => void;
  /** Identities left out on this computer. */
  leftOut: Set<string>;
  /** The fetch queue's states, by identity. */
  fetches: Record<string, FetchState>;
  /** The view has been shown once: this computer's report may be asked for. */
  shownOnce: boolean;
  /** The pass that works out how the repositories relate. */
  relate: {
    status: RelateStatus | null;
    running: boolean;
    asking: boolean;
    error: string | null;
    failure: ReturnType<typeof relateFailure>;
    ask: () => void;
    dismiss: (rs: ProjectViewRepository[] | 'all') => void;
    suggestionOf: (r: ProjectViewRepository) => RepositorySuggestion | null;
    /** Repositories with suggestions waiting, by their page and name. */
    waiting: { path: string; name: string }[];
  };
};

/**
 * The Project view's state and calls, apart from how it is laid out: the view (read on every change of the brain,
 * also while hidden, for the header's offer), the person's edits and their save, Load again, leaving out on this
 * computer, the fetches and the pass that suggests how the repositories relate.
 */
export function useProjectEditor({
  brainId,
  connectionId,
  ready,
  hidden,
  jobs,
  onView,
}: {
  brainId: string;
  connectionId: string | null;
  ready: boolean;
  hidden: boolean;
  jobs: readonly BrainJob[];
  onView?: (view: ProjectView) => void;
}): ProjectEditor {
  const load = useCallback(
    // The first read is the one the header's offer already started, when there is one.
    () => takeOfferRead(brainId) ?? api().invoke('brain:project:get', brainId),
    [brainId],
  );
  // The view is read on every change of the brain even while hidden: the header's "Describe the project" follows it
  // (`onView`). The screen keeps the view it last showed until the Project view is shown again.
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
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [projectEdit, setProjectEdit] = useState<ProjectEdit | null>(null);
  // The edits as last rendered, for the effect that lays them over a new view.
  const editsNow = useRef(edits);
  editsNow.current = edits;
  const [busy, setBusy] = useState<string | null>(null);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  // What waits for the next view, by key: a saved edit to drop, or an edit to lay over the new facts (Load again, with
  // the names the repositories had then, to name one that is gone).
  const waiting = useRef<
    Record<
      string,
      { kind: 'saved' } | { kind: 'rebase'; names: Map<string, string> }
    >
  >({});
  const [leftOut, setLeftOutIds] = useState(() => readLeftOut(brainId));
  useEffect(() => {
    let live = true;
    void loadLeftOut(brainId).then((ids) => live && setLeftOutIds(ids));
    return () => {
      live = false;
    };
  }, [brainId]);
  const [at, setAt] = useState(() => new Date());
  // The agent's suggestions waiting, and what the last pass cost.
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
  // A fetch that ends done adds or switches a repository: the view is read again so it says it is here.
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
  // A bot made or removed on the Bots screen: the list of the brain's bots follows (bot:changed), while shown.
  useEffect(() => {
    if (!ready || hidden) return;
    return api().on('bot:changed', () => reload());
  }, [ready, hidden, reload]);
  // A page edited by hand in another app sends no change event: back in Shellie, the view is read again. Edits keep
  // their draft and base; only the parts without one follow the new view.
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
            out.dropped.map((p) => what.names.get(p) ?? 'A part'),
          );
      } else delete next[key];
    }
    setEdits(next);
    if (Object.keys(said).length) setNotes((n) => ({ ...n, ...said }));
  }, [view]);

  /**
   * The one place the view saves: `key` names the form whose busy state and refusal it is. True when it was saved.
   */
  const save = async (
    key: string,
    body: ProjectSave,
    o: {
      props?: Record<string, string>;
      /** Other keys whose edits this save carried: dropped too once the new view shows them. */
      also?: string[];
    } = {},
  ): Promise<boolean> => {
    trackBrain('project-save', o.props);
    setBusy(key);
    setProblems((e) => without(e, key));
    setNotes((n) => without(n, key));
    try {
      const r = await api().invoke('brain:project:save', brainId, body);
      if (r.note) setNotes((n) => ({ ...n, [key]: r.note! }));
      // The edit stays until the new view shows what was saved.
      for (const k of [key, ...(o.also ?? [])])
        waiting.current[k] = { kind: 'saved' };
      reload();
      if (body.suggestions) reloadRelate();
      return true;
    } catch (e) {
      setProblems((p) => ({
        ...p,
        [key]: errorMessage(e),
      }));
      return false;
    } finally {
      setBusy(null);
    }
  };
  /** After a refusal about a colleague's change: the view is read anew and the edit laid over its facts. */
  const loadAgain = (key: string, names: Map<string, string>) => {
    setProblems((p) => without(p, key));
    setNotes((n) => without(n, key));
    waiting.current[key] = { kind: 'rebase', names };
    reload();
  };

  const file = relate?.suggestions ?? null;
  const suggestionOf = (r: ProjectViewRepository) => {
    const id = r.identity;
    return (id && file?.repositories.find((x) => x.repository === id)) || null;
  };

  const leaveById = (id: string, out: boolean) => {
    trackBrain(out ? 'project-leave-out' : 'project-propose-again');
    void setLeftOut(brainId, id, out).then(
      (ids) => {
        setLeftOutIds(ids);
        if (view) onView?.(view);
      },
      // Kept as it was: the button stays as it is, so the person can try again.
      (e: unknown) =>
        console.error('[brain] leave out failed', errorMessage(e)),
    );
  };
  const leave = (r: ProjectViewRepository, out: boolean) => {
    if (r.identity) leaveById(r.identity, out);
  };

  const saveAll = async (
    picks: FirstTimePick[],
    unticked: ProjectViewRepository[],
  ) => {
    if (!view?.project.facts) return;
    const ticked = new Set(picks.map((p) => p.r.path));
    const repositories = picks.flatMap(({ r, role, label }) => {
      const from = startOf(r);
      const draft = edits[r.path]?.draft ?? draftOf(r);
      if (!from || !draft) return [];
      const facts = { ...draft.facts, role } as RepositoryFacts;
      // A relation can name only a page the save writes: one to a repository not ticked is left out.
      for (const key of RELATIONS)
        facts[key] = facts[key].filter((p) => ticked.has(p));
      return [saved(r, { ...draft, facts }, from, label)];
    });
    const ok = await save(
      FIRST_TIME,
      {
        project: {
          facts: projectEdit?.draft ?? view.project.facts,
          base: null,
        },
        repositories,
      },
      {
        props: {
          from: 'first-time',
          added: String(repositories.length),
          leftOut: String(unticked.length),
        },
        // The project's edit and each saved part's edit are saved with it.
        also: [PROJECT, ...repositories.map((r) => r.path)],
      },
    );
    if (!ok) return;
    const changes = [
      ...unticked
        .filter((r) => !isLeftOut(r, leftOut))
        .map((r) => [r, true] as const),
      ...picks
        .filter(({ r }) => isLeftOut(r, leftOut))
        .map(({ r }) => [r, false] as const),
    ];
    for (const [r, out] of changes)
      if (r.identity)
        try {
          setLeftOutIds(await setLeftOut(brainId, r.identity, out));
        } catch (e) {
          // The pages are saved; a repository not left out is only proposed again later.
          console.error('[brain] leave out failed', errorMessage(e));
        }
  };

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
  /** Dismisses suggestions (of the repositories given, or all): out of the file. What a Yes put in a draft stays. */
  const dismiss = async (rs: ProjectViewRepository[] | 'all') => {
    if (!file || !view) return;
    trackBrain(
      rs === 'all'
        ? 'project-suggestions-dismiss-all'
        : 'project-suggestions-dismiss',
    );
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
    reloadRelate();
  };

  // The questions answered No, by `<file's at> <identity> <question id>`: they hold while the app runs.
  const [noes, setNoes] = useState<ReadonlySet<string>>(() =>
    readNoes(brainId),
  );
  const shownNames = view ? repositoryNames(view.repositories) : new Map();
  const nameOfIdentity = (id: string) => {
    const o = view?.repositories.find((x) => x.identity === id);
    return o ? (shownNames.get(o.path) ?? o.name) : null;
  };
  const noKey = (r: ProjectViewRepository, q: Question) =>
    `${file?.at} ${r.identity} ${q.id}`;
  const draftNow = (r: ProjectViewRepository) =>
    edits[r.path]?.draft ?? draftOf(r);
  /** Every question a part's suggestions ask of its draft, answered or not. */
  const allQuestions = (r: ProjectViewRepository): Question[] => {
    const s = suggestionOf(r);
    const d = draftNow(r);
    if (!s || !d || !view) return [];
    return questionsOf(s, d, targetsOf(view), nameOfIdentity);
  };
  const questionsFor = (r: ProjectViewRepository, no = noes) =>
    allQuestions(r).filter((q) => !no.has(noKey(r, q)));
  /** After a No: when nothing is left to ask and no Yes is in a draft, the part's suggestions leave the file. */
  const afterNo = (r: ProjectViewRepository, keys: string[]) => {
    const no = addNoes(brainId, keys);
    setNoes(no);
    if (questionsFor(r, no).length === 0 && !edits[r.path]) void dismiss([r]);
  };
  const editPart = (r: ProjectViewRepository, next: RepositoryDraft) =>
    setEdits((e) => {
      const was = e[r.path] ?? startOf(r);
      if (!was) return e;
      // Back to where it started: the form follows the view again.
      if (same(next, was.start)) return without(e, r.path);
      return { ...e, [r.path]: { ...was, draft: next } };
    });

  return {
    view,
    failed,
    reload,
    at,
    edits,
    projectEdit,
    busy,
    problems,
    notes,
    editPart,
    // Cancel drops the edit and what its last save said: opened again, the form starts clean.
    undoPart: (path) => {
      setEdits((e) => without(e, path));
      setProblems((p) => without(p, path));
      setNotes((n) => without(n, path));
    },
    savePart: (r, label) => {
      const edit = edits[r.path];
      const from = edit ?? startOf(r);
      const draft = edit?.draft ?? draftOf(r);
      const suggestion = suggestionOf(r);
      const id = r.identity;
      // The suggestions are used once every question is answered: they leave the file with this save.
      const answered = questionsFor(r).length === 0;
      if (draft && from)
        void save(r.path, {
          repositories: [saved(r, draft, from, label)],
          ...(suggestion && file && id && answered
            ? { suggestions: { at: file.at, used: [id] } }
            : {}),
        });
    },
    questionsFor: (r) => questionsFor(r),
    answer: (r, q, yes) => {
      trackBrain('project-question', {
        answer: yes ? 'yes' : 'no',
        kind: questionKind(q),
      });
      const d = draftNow(r);
      if (yes) {
        if (d) editPart(r, q.apply(d));
        return;
      }
      afterNo(r, [noKey(r, q)]);
    },
    noToAll: (r) => {
      trackBrain('project-question', { answer: 'no-to-all' });
      afterNo(
        r,
        questionsFor(r).map((q) => noKey(r, q)),
      );
    },
    editProject: (next) =>
      setProjectEdit((e) => {
        const was = e ?? (view && projectStartOf(view.project));
        if (!was) return e;
        // Back to where it started: the form follows the view again.
        return changed(next, was.start) ? { ...was, draft: next } : null;
      }),
    undoProject: () => {
      setProjectEdit(null);
      setProblems((p) => without(p, PROJECT));
      setNotes((n) => without(n, PROJECT));
    },
    saveProject: () => {
      if (!view) return;
      const from = projectEdit ?? projectStartOf(view.project);
      if (from)
        void save(PROJECT, {
          project: { facts: projectEdit?.draft ?? from.start, base: from.base },
          repositories: [],
        });
    },
    saveAll: (picks, unticked) => void saveAll(picks, unticked),
    loadAgainFor: (key) =>
      view && problems[key] && LOAD_AGAIN.test(problems[key])
        ? () => {
            const shown = repositoryNames(view.repositories);
            loadAgain(
              key,
              new Map(
                view.repositories.map((r) => [
                  r.path,
                  shown.get(r.path) ?? r.name,
                ]),
              ),
            );
          }
        : undefined,
    leave,
    leaveById,
    leftOut,
    fetches,
    shownOnce,
    relate: {
      status: relate,
      running: relatePending(jobs),
      asking,
      error: relateError,
      failure: relateFailure(jobs),
      ask: () => void ask(),
      dismiss: (rs) => void dismiss(rs),
      suggestionOf,
      waiting: view
        ? view.repositories
            .filter((r) => {
              const s = suggestionOf(r);
              return !!s && suggestsSomething(s);
            })
            .map((r) => ({ path: r.path, name: r.name }))
        : [],
    },
  };
}
