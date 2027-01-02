import { create } from 'zustand';
import type { BotWork } from '../shared/buildView';
import type { BotOnItem } from '../shared/botStart';
import type { LineStage } from '../shared/line';
import type { AttentionSnapshot } from '../shared/attention';
import type { SourceType } from '../shared/brain';
import type { NewReviewComment, ReviewScope } from '../shared/review';
import type { ReadingBrain } from '../shared/reading';
import { GIT_MISSING_START } from '../shared/setup';
import type { AppSettings } from '../shared/usage';
import type {
  Connection,
  Notice,
  Repo,
  Sprint,
  TaskView,
  WorkItemRef,
} from '../shared/types';
import type { TrackerProvider } from '../shared/trackers';
import { TEXT_MAX } from '../shared/telemetry';
import { taskConnectionId } from '../shared/workspaces';
import { api, onSettingsSaved } from './api';
import { firstScreen, unfinishedSetUp } from './onboardingState';
import type { ReadingNudge } from './readingFeed';
import {
  restoreDraft,
  saveDraft,
  type ComposerDraft,
} from './components/brain/composer/draftStorage';
import type { RepoFold } from './review/repoGroups';
import type { SourceId } from './components/brain/sources/sourcesModel';
import {
  askSlice,
  askThreadsToSave,
  ownerTask,
  type AskSlice,
} from './store/askSlice';
import { track, trackScreen } from './telemetry';
import {
  clampNavWidth,
  readNavWidth,
  readPrefs,
  writeNavWidth,
  writePref,
} from './uiPrefs';

export const USAGE_TAB = 'usage';
export const DOCS_TAB = 'docs';
export const CHANGES_TAB = 'changes';
export const BRAIN_TAB = 'brain';
/** What the Implementer does in the task: only in the row of a task a bot works in. */
export const BOT_TAB = 'bot';
/** Tab ids of HTML files opened in a tab start with this. */
const VIEW_PREFIX = 'view:';
/** Tabs that are not a terminal: always valid. */
const FIXED_TABS = new Set([
  USAGE_TAB,
  DOCS_TAB,
  CHANGES_TAB,
  BRAIN_TAB,
  BOT_TAB,
]);

/** Values from IPC are plain JSON, so equal JSON means nothing changed. */
const sameJson = (a: unknown, b: unknown) =>
  a === b || JSON.stringify(a) === JSON.stringify(b);

/** `next`, reusing the objects of `prev` that did not change, so a component given one skips its render. */
function keepUnchanged(prev: TaskView[], next: TaskView[]): TaskView[] {
  const byId = new Map(prev.map((t) => [t.id, t]));
  const kept = next.map((t) => {
    const old = byId.get(t.id);
    return old && sameJson(old, t) ? old : t;
  });
  return kept.length === prev.length && kept.every((t, i) => t === prev[i])
    ? prev
    : kept;
}

/** An HTML file shown in a tab of the task (in memory only, gone after a relaunch). */
export type HtmlView = {
  id: string;
  /** Worktree-relative, or absolute for a file outside the worktrees. */
  path: string;
  workspaceId?: string;
  name: string;
};

/** A comment being written on the Changes tab. */
export type ReviewDraft = NewReviewComment;
/** Where the Changes tab was, kept per task so leaving the tab (Send to an agent does) loses nothing. */
export type ReviewView = {
  scope: ReviewScope;
  selected: { workspaceId: string; path: string } | null;
  draft: ReviewDraft | null;
  /** Folders folded in the file tree, as `dirKey` keys. */
  collapsed: string[];
  /** The repo the Changes tab is narrowed to (multi-repo tasks), null for all. */
  repoFilter: string | null;
  /** Repo groups folded or opened by hand, per workspace id; absent means automatic. */
  repoFolds: Record<string, RepoFold>;
};
export const DEFAULT_REVIEW_VIEW: ReviewView = {
  scope: { kind: 'all' },
  selected: null,
  draft: null,
  collapsed: [],
  repoFilter: null,
  repoFolds: {},
};

/** A question of the bot form that Change on the cockpit opens it on. */
export type BotQuestion = 'starts' | 'reads' | 'writes';

/** Every screen is a full page next to the nav; `task` shows the selected task. */
export type Screen =
  /** My work: what needs the person and their tasks, across every project. The code calls it Home, its name until 2026-12-29. */
  | { kind: 'home' }
  /** First run: the setup steps. */
  | { kind: 'get-started' }
  /** The Agents step of Get started as a page; Settings has the same list. */
  | { kind: 'agents' }
  /**
   * The first step as a page: what this computer has and is missing (from Get started or Home's setup line).
   * `job`: from a failed brain job's fix, or the line before a job; Continue goes back there, as Back does.
   */
  | { kind: 'computer'; from: 'get-started' | 'home' | 'job' }
  /**
   * Making a brain: the first start's step, or on its own (`from: 'settings'`). `way: 'join'` opens it on joining,
   * `connectionId` on that project.
   */
  | {
      kind: 'brain-new';
      from: 'get-started' | 'settings';
      way?: 'join';
      connectionId?: string;
    }
  /** The last setup step: a small work item to start with. */
  | { kind: 'first-task'; connectionId?: string }
  /** Dreams: what dreaming did and what it waits for. */
  | { kind: 'dreams' }
  /** "Let Shellie dream": setting up and switching on. */
  | { kind: 'dream-setup' }
  /** One repo's dream result, for review. */
  | {
      kind: 'dream';
      repoId: string;
      /** The proposal to open on (a sign that its ask ended leads here). */
      proposalId?: string;
    }
  /** The active project's bots. `panel`: opens how bots run on this computer, at that setting. */
  | { kind: 'bots'; panel?: 'when' }
  /** One bot's page. `tab`: the part of its page shown first, the overview when left out. */
  | { kind: 'bot'; botId: string; tab?: 'job' | 'may' }
  /**
   * New bot (`NEW_BOT`), or the same form to change a bot made of blocks. `at`: the question to open on, for Change
   * on one of the cockpit's steps.
   */
  | { kind: 'bot-edit'; botId: string; at?: BotQuestion }
  /** One triage: a run of this computer (`runId`) or what Azure DevOps has of any computer's (`itemId`). */
  | { kind: 'bot-run'; runId?: string; itemId?: number; repo?: string }
  /** Trying a bot on an item without posting. */
  | {
      kind: 'bot-try';
      botId: string;
      itemId?: number;
      /** The repository the item's number counts in (GitHub). */
      repo?: string;
      draft?: boolean;
    }
  /** What the bots did on every computer this week, from Azure DevOps. */
  | { kind: 'bot-team' }
  | { kind: 'sprint' }
  /** The active project's live view, opened by its whole name only while it is tried (2026-12-29). */
  | { kind: 'live' }
  /** Every task's time in one week, across projects (for timesheets). */
  | { kind: 'week' }
  /** What AI cost, and with `limits` what may be spent without a person (out of Home since 2026-11-29). */
  | {
      kind: 'cost';
      tab?: 'budgets' | 'order' | 'limits' | 'prices';
      /** The id of a field or band on that tab to bring in view. */
      at?: string;
    }
  /** The active project's Home (the Overview until 2026-12-29): what goes on in it. What the project is stands in its brain. */
  | {
      kind: 'project';
      /** The stage of its line that is chosen when it opens. */
      stage?: LineStage;
    }
  /** A brain: the local knowledge folder of one Azure DevOps project. */
  | {
      kind: 'brain';
      brainId: string;
      /**
       * Where the page opens: `ask` Home's answers with the cursor in their box, `wiki` Read, `drop` Add, `explore`
       * and `home` Home, `sources` its Sources view, `ontology` its Ontology view, `project` its Project view,
       * `dreams` its Dreams (what waits for a look), `ways` its Ways of working.
       */
      focus?:
        | 'ask'
        | 'wiki'
        | 'drop'
        | 'explore'
        | 'sources'
        | 'ontology'
        | 'project'
        | 'dreams'
        | 'ways'
        | 'home';
      /** With `focus: 'sources'`: the source selected on open. */
      source?: SourceId;
      /** With `focus: 'project'`: the repository whose card is brought into view. */
      repoId?: string;
      /** Opens the guide that shares it with colleagues. */
      share?: true;
      /** A page, long read or letter to open in the Read view; another `n` opens it again. */
      open?: { path: string; n: number };
    }
  /**
   * The join screen: a `shellie://join` link or repo address (`link`), or a brain's Teams folder (`folder`), opened by
   * the "Your team has a brain" card with `via: 'card'`. With neither, `way` is the way chosen; without it, the choice.
   * `from: 'get-started'`: opened inside first-run setup, which the screen then keeps going (Back, the next step).
   */
  | {
      kind: 'brain-join';
      link?: string;
      folder?: string;
      way?: 'teams' | 'git';
      via?: 'card';
      from?: 'get-started';
      /** The list the person chose it from, where Back leads. */
      back?: Screen;
    }
  | { kind: 'task' }
  | {
      kind: 'new-task';
      workItem?: WorkItemRef;
      repoId?: string;
      connectionId?: string;
      /** Looks for this in everything open. */
      search?: string;
      /** Opens on Blank. */
      blank?: true;
      /** Opened as a task from a dream of `repoId`. */
      dream?: NewTaskDream;
    }
  | { kind: 'setup'; taskId: string }
  | { kind: 'finish'; taskId: string }
  /** Gives the task a work item, another one, or none. */
  | { kind: 'task-item'; taskId: string }
  /** `folder` is a folder already picked, inspected when the page opens. */
  | {
      kind: 'add-repo';
      from: 'settings' | 'get-started';
      folder?: string;
      connectionId?: string;
      /** The screen Add repo was opened from; add and cancel go back to it. */
      returnTo?: Screen;
    }
  /**
   * With `connectionId`, adds projects to that connection's organization with its stored token. `provider` is the
   * tracker chosen before the page opened (Settings' picker); Azure DevOps without it.
   */
  | {
      kind: 'connect';
      from: 'settings' | 'get-started';
      connectionId?: string;
      provider?: 'azure-devops' | 'github';
      /** An Azure DevOps organization to start with (a pasted link named it). */
      organizationUrl?: string;
      /** The guide that asked for a project: adding one and Back go to it. */
      returnTo?: Screen;
    }
  /**
   * Add project: where to start, then `choose` its repositories (`link`: one to look up first; `into`: for a project
   * that is there) or `find` the team's project. Cancel goes to `returnTo`.
   */
  | {
      kind: 'add-project';
      step?: 'tour' | 'choose' | 'find' | 'join' | 'set-up' | 'ready';
      /** The project (its connection's id) that `set-up` and `ready` are about. */
      project?: string;
      link?: string;
      into?: string;
      from?: 'get-started';
      returnTo?: Screen;
    }
  /**
   * `section` is the id of a settings category (or row) to scroll to on open; `repoId` opens the
   * Repository scope on that repo; `scope` picks the tab when neither decides it.
   */
  | {
      kind: 'settings';
      section?: string;
      repoId?: string;
      connectionId?: string;
      scope?: 'user' | 'project' | 'repo';
    }
  | { kind: 'secrets'; repoId?: string }
  | { kind: 'secrets-import'; repoId: string };

/** A dream's branch to make a task on (`dream:openAsTask`), the dream's id for `fromDream`, and the task's name. */
export type NewTaskDream = { id: string; branch: string; name: string };

/** A file dropped on a brain, waiting for its type and note before it goes in. */
export type BrainPendingFile = {
  path: string;
  name: string;
  type: SourceType;
  note: string;
};

export type Store = AskSlice & {
  screen: Screen;
  /** Where Cancel and Escape on New task and Finish return to. */
  previous: Screen | null;
  repos: Repo[];
  tasks: TaskView[];
  connections: Connection[];
  /** The app settings, null until the boot load; every `saveSettings` updates them. */
  settings: AppSettings | null;
  /** The project chosen in the nav's project switcher; null follows the selection. */
  connectionId: string | null;
  selectedTaskId: string | null;
  /** Terminals that wait on the developer, from main. */
  attention: AttentionSnapshot;
  setAttention(attention: AttentionSnapshot): void;
  /** Terminal ids whose agent last said it is working. */
  working: string[];
  setWorking(ids: string[]): void;
  /** The current sprint per connection, as last fetched; `at` is when (ms). */
  sprints: Record<string, { at: number; sprint: Sprint }>;
  setSprint(connectionId: string, sprint: Sprint): void;
  notices: Notice[];
  /** Every brain's reading list data, from main (`useReadingFeed`). */
  reading: ReadingBrain[];
  setReading(reading: ReadingBrain[]): void;
  /** What a brain's build brought to read, shown as a notice until read, closed or left alone for a while. */
  readingNudge: ReadingNudge | null;
  setReadingNudge(nudge: ReadingNudge | null): void;
  /** Opens a brain's Read view on a page, long read or letter. */
  openInBrain(brainId: string, path: string): void;
  tabByTask: Record<string, string>;
  /**
   * The view tabs (Usage, Docs, Changes, Brain) open in each task's tab row, in the order they were opened. They
   * are not always there: one opens when it is asked for and stays until it is closed. Kept for the session.
   */
  shownTabsByTask: Record<string, string[]>;
  /** Closes a view tab; when it was the one showing, the first terminal shows instead. */
  closeTab(taskId: string, tab: string): void;
  /** The view tabs put in a task's row without being asked for (showTabOnce), so a closed one is not put back. */
  shownOnceByTask: Record<string, string[]>;
  /**
   * Puts a view tab in the task's tab row without selecting it, once per task for the session: the Brain tab of a
   * task with a brain is there from the start. Closed, it stays closed until it is opened again.
   */
  showTabOnce(taskId: string, tab: string): void;
  /** A document a terminal link asked the Docs tab to open; the nonce makes repeats count. */
  docTarget: Record<
    string,
    { path: string; line?: number; workspaceId?: string; nonce: number }
  >;
  reviewByTask: Record<string, ReviewView>;
  /** HTML files open in a tab, per task, in tab order. */
  viewsByTask: Record<string, HtmlView[]>;
  /** Files dropped on a brain and not sent in yet, per brain: they outlive the tab or screen they were dropped on. */
  brainPending: Record<string, BrainPendingFile[]>;
  setBrainPending(
    brainId: string,
    update: (files: BrainPendingFile[]) => BrainPendingFile[],
  ): void;
  /** The Add view's composer per brain (text, files, note, model) until Add or Discard; mirrored to local storage. */
  brainDrafts: Record<string, ComposerDraft>;
  setBrainDraft(
    brainId: string,
    update: (draft: ComposerDraft) => ComposerDraft,
  ): void;
  /** The command palette is on screen. */
  paletteOpen: boolean;
  setPaletteOpen(v: boolean): void;
  focus: boolean;
  navCollapsed: boolean;
  /** The left nav's width in px when not collapsed (#160). */
  navWidth: number;
  /** The task whose Discard confirm shows on its page (#124), else null. */
  discardTaskId: string | null;
  /** Opens the task's page with its Discard confirm. */
  askDiscard(taskId: string): void;
  cancelDiscard(): void;
  go(screen: Screen): void;
  back(): void;
  select(taskId: string | null): void;
  openTask(taskId: string): void;
  setRepos(repos: Repo[]): void;
  setTasks(tasks: TaskView[]): void;
  /** What the Implementer does in tasks, by task id (`bot:work`). */
  botWork: BotWork;
  setBotWork(work: BotWork): void;
  /** What bots do with items that have no task here (`bot:onItems`). */
  onItems: BotOnItem[];
  setOnItems(items: BotOnItem[]): void;
  setConnections(connections: Connection[]): void;
  setConnectionId(id: string | null): void;
  /** Make another project the active one, staying on the page when it follows the project. */
  switchProject(id: string): void;
  /** The screen last seen in each project, for the way back to it; until Shellie closes. */
  lastScreens: Record<string, LastScreen>;
  /** What a person wrote or chose for a task's work item, by task id: kept while they look elsewhere. */
  newItems: Record<string, KeptItem>;
  keepItem(taskId: string, patch: KeptItem): void;
  /** The task has an item now. */
  dropItem(taskId: string): void;
  notify(
    level: Notice['level'],
    message: string,
    action?: Notice['action'],
    details?: string,
  ): void;
  dismiss(id: string): void;
  load(): Promise<void>;
  setTab(taskId: string, tab: string): void;
  activeTab(taskId: string): string;
  openUsage(taskId: string): void;
  openChanges(taskId: string): void;
  /** Opens the task's page on one tab, such as a terminal. */
  openTab(taskId: string, tab: string): void;
  openDoc(
    taskId: string,
    path: string,
    line?: number,
    workspaceId?: string,
  ): void;
  /** Shows an HTML file in a tab of the task; the same file again focuses its tab. */
  openView(taskId: string, path: string, workspaceId?: string): void;
  closeView(taskId: string, id: string): void;
  setReviewView(
    taskId: string,
    patch: Partial<ReviewView> | ((v: ReviewView) => Partial<ReviewView>),
  ): void;
  toggleFocus(): void;
  setNavCollapsed(v: boolean): void;
  setNavWidth(px: number): void;
};

let noticeSeq = 0;
let openSeq = 0;
let viewSeq = 0;

const fileName = (p: string) => p.split(/[\\/]/).filter(Boolean).at(-1) ?? p;

/**
 * Opens the task's page on one of its tabs; `also` lands in the same update.
 * The tab is set first, so no subscriber sees the task on screen with its previous tab.
 */
function showTab(
  get: () => Store,
  set: (s: Partial<Store>) => void,
  taskId: string,
  tab: string,
  also: Partial<Store> = {},
): void {
  set({
    tabByTask: { ...get().tabByTask, [taskId]: tab },
    ...shownWith(get(), taskId, tab),
    ...also,
  });
  get().select(taskId);
  get().go({ kind: 'task' });
}

/** The store patch that puts a view tab in the task's tab row; nothing for a terminal or a tab already there. */
function shownWith(
  s: Pick<Store, 'shownTabsByTask'>,
  taskId: string,
  tab: string,
): Partial<Store> {
  const shown = s.shownTabsByTask[taskId] ?? [];
  if (!FIXED_TABS.has(tab) || shown.includes(tab)) return {};
  return {
    shownTabsByTask: { ...s.shownTabsByTask, [taskId]: [...shown, tab] },
  };
}

/** Pages that are a step, not a place: Back never returns to them. */
const TRANSIENT = new Set<Screen['kind']>([
  // It leads on to the brain's Dreams tab: Back must not come here again.
  'dreams',
  'new-task',
  'finish',
  'task-item',
  'add-repo',
  'connect',
  'add-project',
  'agents',
  'computer',
  'brain-new',
  'first-task',
  'dream-setup',
]);

export const useStore = create<Store>((set, get) => ({
  screen: { kind: 'home' },
  previous: null,
  repos: [],
  tasks: [],
  connections: [],
  settings: null,
  connectionId: null,
  selectedTaskId: null,
  attention: {},
  setAttention: (attention) => {
    const prev = get().attention;
    set({
      attention: Object.fromEntries(
        Object.entries(attention).map(([id, e]) => [
          id,
          sameJson(prev[id], e) ? prev[id] : e,
        ]),
      ),
    });
  },
  working: [],
  setWorking: (ids) => {
    if (!sameJson(get().working, ids)) set({ working: ids });
  },
  sprints: {},
  notices: [],
  reading: [],
  setReading: (reading) => {
    if (!sameJson(get().reading, reading)) set({ reading });
  },
  readingNudge: null,
  setReadingNudge: (readingNudge) => set({ readingNudge }),
  openInBrain: (brainId, path) =>
    get().go({ kind: 'brain', brainId, open: { path, n: ++openSeq } }),
  tabByTask: {},
  shownTabsByTask: {},
  docTarget: {},
  reviewByTask: {},
  viewsByTask: {},
  brainPending: {},
  setBrainPending: (brainId, update) =>
    set((s) => ({
      brainPending: {
        ...s.brainPending,
        [brainId]: update(s.brainPending[brainId] ?? []),
      },
    })),
  brainDrafts: {},
  setBrainDraft: (brainId, update) =>
    set((s) => {
      const draft = update(s.brainDrafts[brainId] ?? restoreDraft(brainId));
      saveDraft(brainId, draft);
      return { brainDrafts: { ...s.brainDrafts, [brainId]: draft } };
    }),
  discardTaskId: null,
  askDiscard: (taskId) => {
    get().select(taskId);
    get().go({ kind: 'task' });
    set({ discardTaskId: taskId });
  },
  cancelDiscard: () => set({ discardTaskId: null }),
  ...readPrefs(),
  navWidth: readNavWidth(),
  go: (screen) => {
    const current = get().screen;
    if (screen.kind !== current.kind) trackScreen(screen.kind);
    set({
      ...leaving(get()),
      screen,
      previous:
        current.kind === screen.kind || TRANSIENT.has(current.kind)
          ? get().previous
          : current,
      // Discard asks on the task's page only: leaving it drops the question.
      ...(screen.kind === 'task' ? {} : { discardTaskId: null }),
    });
  },
  back: () => {
    const { previous, tasks, selectedTaskId } = get();
    const gone =
      previous?.kind === 'task' && !tasks.some((t) => t.id === selectedTaskId);
    set({
      ...leaving(get()),
      screen: previous && !gone ? previous : { kind: 'home' },
      previous: null,
    });
  },
  select: (selectedTaskId) =>
    set({
      // On a task's page this already leaves it for the other one.
      ...leaving(get()),
      selectedTaskId,
      ...(selectedTaskId === get().discardTaskId
        ? {}
        : { discardTaskId: null }),
    }),
  openTask: (taskId) => {
    const task = get().tasks.find((t) => t.id === taskId);
    get().select(taskId);
    if (task?.status === 'setting-up' || task?.status === 'setup-failed')
      get().go({ kind: 'setup', taskId });
    else get().go({ kind: 'task' });
  },
  setRepos: (repos) => set({ repos }),
  setConnections: (connections) => set({ connections }),
  setConnectionId: (connectionId) => set({ connectionId }),
  lastScreens: {},
  newItems: {},
  dropItem: (taskId) => {
    const { [taskId]: _gone, ...rest } = get().newItems;
    set({ newItems: rest });
  },
  keepItem: (taskId, patch) =>
    set({
      newItems: {
        ...get().newItems,
        [taskId]: { ...get().newItems[taskId], ...patch },
      },
    }),
  switchProject: (connectionId) => {
    const { screen } = get();
    const same = activeConnection(get())?.id === connectionId;
    set({ ...leaving(get()), connectionId });
    if (same && screen.kind !== 'home') return;
    const last = get().lastScreens[connectionId];
    if (last?.screen.kind === 'task') {
      if (get().tasks.some((t) => t.id === last.taskId))
        return get().openTask(last.taskId!);
    } else if (last) return get().go(last.screen);
    if (last || !FOLLOWS_PROJECT.has(screen.kind))
      get().go({ kind: 'project' });
  },
  setSprint: (connectionId, sprint) =>
    set((s) => ({
      sprints: { ...s.sprints, [connectionId]: { at: Date.now(), sprint } },
    })),
  botWork: {},
  setBotWork: (botWork) => set({ botWork }),
  onItems: [],
  setOnItems: (onItems) => set({ onItems }),
  setTasks: (tasks) => {
    // No auto-select: the app opens on Home and only the user picks a task.
    const selected = get().selectedTaskId;
    const stillThere = tasks.some((t) => t.id === selected);
    const ids = new Set(tasks.map((t) => t.id));
    // An asker that is a task which is gone; a brain's own page is never one.
    const stays = (owner: string) =>
      ownerTask(owner) === null || ids.has(owner);
    const kept = <T>(by: Record<string, T>) =>
      Object.keys(by).every(stays)
        ? by
        : Object.fromEntries(Object.entries(by).filter(([id]) => stays(id)));
    const before = get();
    // What a removed task asked stays, among the earlier threads (the Brain page lists them).
    const orphaned = askThreadsToSave({
      ...before,
      brainAskEarlier: [],
    })
      .filter((t) => t.taskId !== null && !ids.has(t.taskId))
      .map((t) => ({ ...t, current: false }));
    set({
      tasks: keepUnchanged(before.tasks, tasks),
      selectedTaskId: stillThere ? selected : null,
      brainAsksByTask: kept(before.brainAsksByTask),
      brainAskOpenByTask: kept(before.brainAskOpenByTask),
      brainAskThread: kept(before.brainAskThread),
      ...(orphaned.length > 0
        ? { brainAskEarlier: [...before.brainAskEarlier, ...orphaned] }
        : {}),
    });
  },
  notify: (level, message, rawAction, details) => {
    // Git missing, wherever it came from: offer the setup list.
    const action =
      rawAction ??
      (`${message} ${details ?? ''}`.includes(GIT_MISSING_START)
        ? {
            label: 'Open setup',
            key: 'setup',
            // Home's setup line says it for as long as it is true.
            fades: true,
            run: () => get().go({ kind: 'settings', section: 'user-computer' }),
          }
        : undefined);
    // The same notice while it is up counts instead of stacking (Home's poll offline came every 5 minutes).
    const same = get().notices.find(
      (n) =>
        n.level === level &&
        n.message === message &&
        n.action?.label === action?.label &&
        n.action?.key === action?.key,
    );
    if (same) {
      set({
        notices: get().notices.map((n) =>
          n === same
            ? {
                ...n,
                count: (n.count ?? 1) + 1,
                at: Date.now(),
                ...(action ? { action } : {}),
                ...(details ? { details } : {}),
              }
            : n,
        ),
      });
      return;
    }
    // Main scrubs the message (paths, repo and work item names) before it is sent.
    if (level !== 'info')
      track('notice', { level, message: message.slice(0, TEXT_MAX) });
    const id = `n${++noticeSeq}`;
    set({
      notices: [
        ...get().notices,
        {
          id,
          level,
          message,
          at: Date.now(),
          ...(action ? { action } : {}),
          ...(details ? { details } : {}),
        },
      ],
    });
  },
  ...askSlice(set, get, () => ++noticeSeq, BRAIN_TAB),
  dismiss: (id) => set({ notices: get().notices.filter((n) => n.id !== id) }),
  setTab: (taskId, tab) => {
    if (tab === USAGE_TAB && get().activeTab(taskId) !== USAGE_TAB)
      track('usage.opened', { via: 'tab' });
    set({
      tabByTask: { ...get().tabByTask, [taskId]: tab },
      ...shownWith(get(), taskId, tab),
    });
  },
  closeTab: (taskId, tab) => {
    const { [taskId]: selected, ...others } = get().tabByTask;
    set({
      shownTabsByTask: {
        ...get().shownTabsByTask,
        [taskId]: (get().shownTabsByTask[taskId] ?? []).filter(
          (t) => t !== tab,
        ),
      },
      // Without a choice, activeTab falls back to the first terminal.
      ...(selected === tab ? { tabByTask: others } : {}),
    });
  },
  shownOnceByTask: {},
  showTabOnce: (taskId, tab) => {
    const once = get().shownOnceByTask[taskId] ?? [];
    if (once.includes(tab)) return;
    set({
      shownOnceByTask: { ...get().shownOnceByTask, [taskId]: [...once, tab] },
      ...shownWith(get(), taskId, tab),
    });
  },
  activeTab: (taskId) => {
    const task = get().tasks.find((t) => t.id === taskId);
    const want = get().tabByTask[taskId];
    if (want !== undefined && FIXED_TABS.has(want)) return want;
    if (
      want?.startsWith(VIEW_PREFIX) &&
      get().viewsByTask[taskId]?.some((v) => v.id === want)
    )
      return want;
    if (task && want && task.terminals.some((t) => t.id === want)) return want;
    // A bot's task opens on what the bot does.
    if (get().botWork[taskId]) return BOT_TAB;
    return task?.terminals[0]?.id ?? USAGE_TAB;
  },
  openUsage: (taskId) => {
    track('usage.opened', { via: 'strip' });
    showTab(get, set, taskId, USAGE_TAB);
  },
  openChanges: (taskId) => showTab(get, set, taskId, CHANGES_TAB),
  openTab: (taskId, tab) => showTab(get, set, taskId, tab),
  openDoc: (taskId, path, line, workspaceId) => {
    showTab(get, set, taskId, DOCS_TAB, {
      docTarget: {
        ...get().docTarget,
        [taskId]: {
          path,
          line,
          workspaceId,
          nonce: Date.now() + Math.random(),
        },
      },
    });
  },
  openView: (taskId, path, ws) => {
    const workspaceId = ws || undefined;
    const views = get().viewsByTask[taskId] ?? [];
    const found = views.find(
      (v) => v.path === path && v.workspaceId === workspaceId,
    );
    if (found) return showTab(get, set, taskId, found.id);
    const view: HtmlView = {
      id: `${VIEW_PREFIX}${++viewSeq}`,
      path,
      ...(workspaceId ? { workspaceId } : {}),
      name: fileName(path),
    };
    showTab(get, set, taskId, view.id, {
      viewsByTask: { ...get().viewsByTask, [taskId]: [...views, view] },
    });
  },
  closeView: (taskId, id) => {
    const views = get().viewsByTask[taskId] ?? [];
    // activeTab falls back to the first terminal (or Usage) once the view is gone.
    set({
      viewsByTask: {
        ...get().viewsByTask,
        [taskId]: views.filter((v) => v.id !== id),
      },
    });
  },
  setReviewView: (taskId, patch) => {
    const cur = get().reviewByTask[taskId] ?? DEFAULT_REVIEW_VIEW;
    const next = {
      ...cur,
      ...(typeof patch === 'function' ? patch(cur) : patch),
    };
    set({ reviewByTask: { ...get().reviewByTask, [taskId]: next } });
  },
  paletteOpen: false,
  setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
  toggleFocus: () => {
    const focus = !get().focus;
    track('focus.toggled', { on: focus });
    writePref('focus', focus);
    set({ focus });
  },
  setNavCollapsed: (navCollapsed) => {
    track('nav.toggled', { collapsed: navCollapsed });
    writePref('navCollapsed', navCollapsed);
    set({ navCollapsed });
  },
  setNavWidth: (px) => {
    const navWidth = clampNavWidth(px);
    writeNavWidth(navWidth);
    set({ navWidth });
  },
  load: async () => {
    const [repos, tasks, connections, settings] = await Promise.all([
      api().invoke('repos:list'),
      api().invoke('tasks:list'),
      api().invoke('connections:list'),
      api().invoke('settings:get'),
      // Kept as it arrives, so no later `bot:work` event is undone; never why the app does not load.
      api()
        .invoke('bot:work')
        .then(get().setBotWork, () => undefined),
      api()
        .invoke('bot:onItems')
        .then(get().setOnItems, () => undefined),
    ]);
    get().setRepos(repos);
    get().setTasks(tasks);
    get().setConnections(connections);
    set({ settings });
    // The first page is decided once, here; a page opened meanwhile stays.
    const first = firstScreen({ settings, repos, connections });
    if (get().screen.kind === 'home' && first !== 'home')
      set({
        screen:
          first === 'set-up'
            ? {
                kind: 'add-project',
                step: 'set-up',
                project: unfinishedSetUp(settings, connections) ?? undefined,
              }
            : { kind: 'get-started' },
      });
    trackScreen(get().screen.kind);
  },
}));

onSettingsSaved((settings) => useStore.setState({ settings }));

/** The connection of a task's repo, for its work item icons and live state. */
export const useTaskConnectionId = (
  task: { repoId: string | null; connectionId?: string | null } | null,
) =>
  useStore((s) =>
    task
      ? taskConnectionId(
          { repoId: task.repoId, connectionId: task.connectionId ?? null },
          s.repos,
        )
      : null,
  );

/** The tracker of a task's project; null when it has none or the project is gone. */
export const useTaskProvider = (
  task: { repoId: string | null; connectionId?: string | null } | null,
): TrackerProvider | null => {
  const id = useTaskConnectionId(task);
  return useStore((s) =>
    id ? (s.connections.find((c) => c.id === id)?.provider ?? null) : null,
  );
};

type ConnectionState = Pick<
  Store,
  'connections' | 'connectionId' | 'repos' | 'tasks' | 'selectedTaskId'
> & { screen?: Screen };

/** A work item that a task has not got yet (`GiveItem`, `FinishItem`). */
export type KeptItem = {
  title?: string;
  text?: string;
  /** The agent's draft is in it. */
  isDrafted?: boolean;
  choice?: 'pick' | 'make' | 'none';
  picked?: { item: WorkItemRef; closed: boolean };
};

/** A project's screen to come back to; `taskId`: the task, for the task page. */
type LastScreen = { screen: Screen; taskId?: string };

/**
 * What to come back to for a page that is left, without what was asked of it once (a cursor in a box, a page to open);
 * null for a page that is of no project (My work, first run) and for a form.
 */
function lastOf(s: Store): LastScreen | null {
  const { screen } = s;
  const taskId = taskOnScreen(s);
  if (taskId) return { screen: { kind: 'task' }, taskId };
  switch (screen.kind) {
    case 'brain':
      return { screen: { kind: 'brain', brainId: screen.brainId } };
    case 'cost':
      return {
        screen: { kind: 'cost', ...(screen.tab ? { tab: screen.tab } : {}) },
      };
    case 'bots':
    case 'project':
      return { screen: { kind: screen.kind } };
    case 'sprint':
    case 'week':
    case 'dreams':
    case 'dream':
    case 'bot':
    case 'bot-run':
    case 'bot-team':
    case 'settings':
    case 'secrets':
      return { screen };
    default:
      return null;
  }
}

/** The page on screen, written down as the last one of its project: part of every step away from it. */
function leaving(s: Store): Pick<Store, 'lastScreens'> | null {
  const last = lastOf(s);
  const project = last && activeConnection(s)?.id;
  return project
    ? { lastScreens: { ...s.lastScreens, [project]: last } }
    : null;
}

/**
 * The pages every project has: the first switch to a project leaves them on screen, as there is no last screen to go to
 * yet. From any other page (My work, a task, a brain, a form) it goes to the project's Home.
 */
const FOLLOWS_PROJECT: ReadonlySet<Screen['kind']> = new Set([
  'sprint',
  'live',
  'week',
  'cost',
  'dreams',
  'bots',
  'project',
  'settings',
  'secrets',
]);

/** The task whose page is on screen: the task page, or its setup or finish page; null elsewhere. */
export function taskOnScreen(s: {
  screen?: Screen;
  selectedTaskId: string | null;
}): string | null {
  switch (s.screen?.kind) {
    case 'task':
      return s.selectedTaskId;
    case 'setup':
    case 'finish':
    case 'task-item':
      return s.screen.taskId;
    default:
      return null;
  }
}

/**
 * The project the shell shows. On a task's own pages, the task's repo connection; otherwise the one picked in
 * the switcher, else the selected task's repo connection, else the first linked repo's, else the first connection.
 */
export function activeConnection(s: ConnectionState): Connection | null {
  const byId = (id: string | null | undefined) =>
    id ? (s.connections.find((c) => c.id === id) ?? null) : null;
  const repoOf = (taskId: string | null) => {
    const task = s.tasks.find((t) => t.id === taskId);
    return s.repos.find((r) => r.id === task?.repoId);
  };
  const taskConnection = (taskId: string | null) =>
    s.tasks.find((t) => t.id === taskId)?.connectionId;
  const taskRepo = repoOf(s.selectedTaskId);
  const onScreen = taskOnScreen(s);
  return (
    byId(taskConnection(onScreen)) ??
    byId(repoOf(onScreen)?.connectionId) ??
    byId(s.connectionId) ??
    byId(taskRepo?.connectionId) ??
    byId(s.repos.find((r) => r.connectionId)?.connectionId) ??
    s.connections[0] ??
    null
  );
}
