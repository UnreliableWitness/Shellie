import { create } from 'zustand';
import type { BotWork } from '../shared/buildView';
import type { BotOnItem } from '../shared/botStart';
import { errorMessage } from '../shared/errors';
import type { LineStage } from '../shared/line';
import type { AttentionSnapshot } from '../shared/attention';
import type { SourceType } from '../shared/brain';
import {
  brainAskKey,
  brainJobKey,
  type AskProgress,
} from '../shared/askProgress';
import {
  askOwner,
  withQuote,
  type AskExchange,
  type AskThread,
} from '../shared/brainAsk';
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
import { taskConnectionId } from '../shared/workspaces';
import { api, onSettingsSaved } from './api';
import { firstScreen } from './onboardingState';
import type { ReadingNudge } from './readingFeed';
import {
  restoreDraft,
  saveDraft,
  type ComposerDraft,
} from './components/brain/composer/draftStorage';
import type { RepoFold } from './review/repoGroups';
import type { SourceId } from './components/brain/sources/sourcesModel';
import { track, trackScreen } from './telemetry';
import {
  clampNavWidth,
  readNavWidth,
  readPrefs,
  writeNavWidth,
  writePref,
} from './uiPrefs';
import { clip } from '../shared/text';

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

export type { AskExchange };

/** An ask as it is being written: the text and the selected text it is about. */
export type AskDraft = { text: string; quote: string | null };
export const NO_ASK_DRAFT: AskDraft = { text: '', quote: null };

/** What is said of a run that ended unseen, and the way to its thread. */
type AskSign = { label: string; go: () => void; noticeId?: string };

/** How long a Mod+L request waits for its box to show. */
const ASK_FOCUS_LAPSE_MS = 800;

/** A thread is seen: its mark and its notice go. */
function seenAsk(key: string): void {
  useStore.setState((s) => {
    const sign = s.askUnseen[key];
    if (!sign) return {};
    const { [key]: _seen, ...rest } = s.askUnseen;
    return {
      askUnseen: rest,
      notices: sign.noticeId
        ? s.notices.filter((n) => n.id !== sign.noticeId)
        : s.notices,
    };
  });
}

/** Which thread an asker's current exchanges are: its id, its brain and when it began. */
type ThreadMeta = { id: string; brainId: string; startedAt: number };

/** The task of an asker's key (`askOwner`); null for a brain's own page. */
const ownerTask = (owner: string): string | null =>
  owner.startsWith('brain:') ? null : owner;

let threadSeq = 0;
const newThreadId = () => `th${Date.now().toString(36)}-${++threadSeq}`;

/** Every thread, the askers' current ones marked, as main keeps them (`brainAsk:save`). */
export function askThreadsToSave(
  s: Pick<Store, 'brainAsksByTask' | 'brainAskThread' | 'brainAskEarlier'>,
): AskThread[] {
  const current = Object.entries(s.brainAsksByTask).flatMap(
    ([owner, exchanges]): AskThread[] => {
      const meta = s.brainAskThread[owner];
      return meta && exchanges.length > 0
        ? [{ ...meta, taskId: ownerTask(owner), current: true, exchanges }]
        : [];
    },
  );
  return [...current, ...s.brainAskEarlier];
}
/** How a question was asked, for the count of each. */
export type AskVia = 'typed' | 'suggested' | 'follow-up';
let askSeq = 0;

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
  /** The first step as a page: what this computer has and is missing (from Get started or Home's setup line). */
  /** `job`: from a failed brain job's fix, or the line before a job; Continue goes back there, as Back does. */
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
    }
  | { kind: 'task' }
  | {
      kind: 'new-task';
      workItem?: WorkItemRef;
      repoId?: string;
      connectionId?: string;
      /** Opened as a task from a dream of `repoId`. */
      dream?: NewTaskDream;
    }
  | { kind: 'setup'; taskId: string }
  | { kind: 'finish'; taskId: string }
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
      /** The guide that asked for a project: adding one and Back go to it. */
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

export type Store = {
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
  /**
   * What each task asked its brain from the Brain tab, oldest first. Here and not in the tab, so an answer lands
   * while another task or tab is showing. Kept for the session.
   */
  brainAsksByTask: Record<string, AskExchange[]>;
  /** Whether the task's Brain tab shows its answers instead of its start. */
  brainAskOpenByTask: Record<string, boolean>;
  /**
   * Asks the task's brain and shows the answers: a follow-up continues the session of the last answer. Nothing for
   * an empty question or while one runs. Never rejects: a failure is kept on the exchange.
   */
  /** The thread each asker's current exchanges are (`brainAsksByTask`); set by its first question. */
  brainAskThread: Record<string, ThreadMeta>;
  /** The threads that are no asker's current one: put away by New question, or of a task that is gone. */
  brainAskEarlier: AskThread[];
  /** Puts the asker's thread away as an earlier one and starts empty. Nothing while an answer is coming. */
  newBrainQuestion(owner: string): void;
  /** Makes an earlier thread the asker's current one; the current one takes its place among the earlier. */
  openBrainThread(owner: string, threadId: string): void;
  /** Takes in the threads main kept (once, at the start): an asker that asked meanwhile keeps what it has. */
  loadBrainThreads(threads: AskThread[]): void;
  askBrain(
    /** The asker (`askOwner`): a task's id, or `brain:<id>` for the brain's own page. */
    taskId: string,
    brainId: string,
    question: string,
    via: AskVia,
    /** The exchange this one takes the place of (Ask again, Try again). */
    replaceId?: string,
    /** Text of an earlier answer the question is about. */
    quote?: string | null,
  ): Promise<void>;
  stopBrainAsk(taskId: string): void;
  /**
   * What the agent of each running ask is doing (`ask:progress`), by `brainAskKey` or `dreamAskKey`. Main sends an
   * empty one when a run starts, so what an earlier run left is never shown for the next. Running brain jobs are here
   * too, by `brainJobKey`, until `dropJobProgress` sees them ended.
   */
  askProgress: Record<string, AskProgress>;
  setAskProgress(key: string, p: AskProgress): void;
  /** Forgets the steps of these brain jobs (they are no longer running). */
  dropJobProgress(jobIds: string[]): void;
  setBrainAskOpen(taskId: string, open: boolean): void;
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
  notify(
    level: Notice['level'],
    message: string,
    action?: Notice['action'],
    details?: string,
  ): void;
  /** What is being written in each ask box, by its thread's key: kept while another page shows. */
  askDrafts: Record<string, AskDraft>;
  setAskDraft(key: string, update: (d: AskDraft) => AskDraft): void;
  /** The one ask per thread that waits for the run under way: sent when that run is done, for this session. */
  askQueue: Record<string, AskDraft>;
  /** Makes what is in the box the waiting ask; nothing when one waits already or the box is empty. */
  queueAsk(key: string): void;
  /** The waiting ask, taken out to be sent; null when none waits. */
  takeQueuedAsk(key: string): AskDraft | null;
  /** The waiting ask goes back into the box (the run was stopped or could not finish, or it was taken back). */
  returnQueuedAsk(key: string): void;
  /** The ask box last asked for (Mod+L), by its thread's key; `n` counts up so asking again counts. */
  askFocus: { key: string; n: number } | null;
  focusAsk(key: string): void;
  /** How many views show each ask's thread now, by its key: a run that ends in a thread on screen gets no sign. */
  askOnScreen: Record<string, number>;
  /** A view began or stopped showing a thread; showing it is having seen what it had to say. */
  setAskOnScreen(key: string, showing: boolean): void;
  /** The threads whose run ended while nobody looked: what to say of each and the way to it. */
  askUnseen: Record<string, AskSign>;
  /**
   * A run ended: unless its thread is on screen in the window in front, it is marked unseen and a notice with
   * Show says so. Going there (the notice, a Needs you line) or showing the thread takes the mark away.
   */
  askEnded(key: string, sign: AskSign): void;
  /** Goes to an unseen thread and takes its mark away. */
  showAsk(key: string): void;
  /** The window came back to the front: what is on screen there counts as seen. */
  windowFocused(): void;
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
  'add-repo',
  'connect',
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
      track('notice', { level, message: message.slice(0, 200) });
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
  askDrafts: {},
  setAskDraft: (key, update) =>
    set((s) => {
      const next = update(s.askDrafts[key] ?? NO_ASK_DRAFT);
      const { [key]: _was, ...rest } = s.askDrafts;
      return {
        askDrafts:
          next.text === '' && next.quote === null
            ? rest
            : { ...rest, [key]: next },
      };
    }),
  askQueue: {},
  queueAsk: (key) =>
    set((s) => {
      const draft = s.askDrafts[key];
      const text = draft?.text.trim() ?? '';
      if (s.askQueue[key] || text === '') return {};
      const { [key]: _sent, ...rest } = s.askDrafts;
      return {
        askDrafts: rest,
        askQueue: { ...s.askQueue, [key]: { text, quote: draft.quote } },
      };
    }),
  takeQueuedAsk: (key) => {
    const waiting = get().askQueue[key] ?? null;
    if (waiting)
      set((s) => {
        const { [key]: _taken, ...rest } = s.askQueue;
        return { askQueue: rest };
      });
    return waiting;
  },
  returnQueuedAsk: (key) =>
    set((s) => {
      const waiting = s.askQueue[key];
      if (!waiting) return {};
      const { [key]: _back, ...rest } = s.askQueue;
      const typed = s.askDrafts[key];
      return {
        askQueue: rest,
        askDrafts: {
          ...s.askDrafts,
          [key]: {
            text: typed?.text ? `${waiting.text}\n${typed.text}` : waiting.text,
            quote: waiting.quote ?? typed?.quote ?? null,
          },
        },
      };
    }),
  askFocus: null,
  focusAsk: (key) => {
    const n = (get().askFocus?.n ?? 0) + 1;
    set({ askFocus: { key, n } });
    // A request no box took (none showed for it) lapses: a box that shows much later does not take the cursor.
    setTimeout(() => {
      if (get().askFocus?.n === n) set({ askFocus: null });
    }, ASK_FOCUS_LAPSE_MS);
  },
  askOnScreen: {},
  setAskOnScreen: (key, showing) => {
    set((s) => {
      const n = Math.max(0, (s.askOnScreen[key] ?? 0) + (showing ? 1 : -1));
      const { [key]: _was, ...others } = s.askOnScreen;
      return { askOnScreen: n > 0 ? { ...others, [key]: n } : others };
    });
    // Shown: seen.
    if (showing) seenAsk(key);
  },
  windowFocused: () => {
    // Back in front: a thread that was on screen all along is seen now.
    for (const key of Object.keys(get().askUnseen))
      if ((get().askOnScreen[key] ?? 0) > 0) seenAsk(key);
  },
  askUnseen: {},
  askEnded: (key, sign) => {
    const looking =
      (get().askOnScreen[key] ?? 0) > 0 &&
      (typeof document === 'undefined' || document.hasFocus());
    if (looking) return;
    // One notice per thread: a newer end takes the place of the one before.
    seenAsk(key);
    const noticeId = `ask:${key}:${++noticeSeq}`;
    set((s) => ({
      askUnseen: { ...s.askUnseen, [key]: { ...sign, noticeId } },
      notices: [
        ...s.notices,
        {
          id: noticeId,
          level: 'info',
          message: sign.label,
          action: { label: 'Show', run: () => get().showAsk(key) },
        },
      ],
    }));
  },
  showAsk: (key) => {
    const sign = get().askUnseen[key];
    if (!sign) return;
    seenAsk(key);
    sign.go();
  },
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
  brainAsksByTask: {},
  brainAskOpenByTask: {},
  brainAskThread: {},
  brainAskEarlier: [],
  newBrainQuestion: (owner) =>
    set((s) => {
      const exchanges = s.brainAsksByTask[owner] ?? [];
      const meta = s.brainAskThread[owner];
      if (
        !meta ||
        exchanges.length === 0 ||
        exchanges.some((e) => e.status === 'running')
      )
        return {};
      const { [owner]: _thread, ...threads } = s.brainAskThread;
      const { [owner]: _asks, ...asks } = s.brainAsksByTask;
      return {
        brainAskThread: threads,
        brainAsksByTask: asks,
        brainAskEarlier: [
          { ...meta, taskId: ownerTask(owner), current: false, exchanges },
          ...s.brainAskEarlier,
        ],
      };
    }),
  openBrainThread: (owner, threadId) =>
    set((s) => {
      const wanted = s.brainAskEarlier.find((t) => t.id === threadId);
      const exchanges = s.brainAsksByTask[owner] ?? [];
      if (!wanted || exchanges.some((e) => e.status === 'running')) return {};
      const meta = s.brainAskThread[owner];
      const put: AskThread[] =
        meta && exchanges.length > 0
          ? [{ ...meta, taskId: ownerTask(owner), current: false, exchanges }]
          : [];
      return {
        brainAskThread: {
          ...s.brainAskThread,
          [owner]: {
            id: wanted.id,
            brainId: wanted.brainId,
            startedAt: wanted.startedAt,
          },
        },
        brainAsksByTask: { ...s.brainAsksByTask, [owner]: wanted.exchanges },
        brainAskOpenByTask: { ...s.brainAskOpenByTask, [owner]: true },
        brainAskEarlier: [
          ...put,
          ...s.brainAskEarlier.filter((t) => t.id !== threadId),
        ],
      };
    }),
  loadBrainThreads: (threads) =>
    set((s) => {
      const asks = { ...s.brainAsksByTask };
      const meta = { ...s.brainAskThread };
      const earlier = [...s.brainAskEarlier];
      // A thread that is here already (the load ran twice) is not taken in again.
      const have = new Set([
        ...Object.values(meta).map((m) => m.id),
        ...earlier.map((t) => t.id),
      ]);
      for (const t of threads) {
        if (have.has(t.id)) continue;
        have.add(t.id);
        const owner = askOwner(t.taskId, t.brainId);
        if (t.current && !meta[owner] && !(asks[owner]?.length ?? 0)) {
          asks[owner] = t.exchanges;
          meta[owner] = {
            id: t.id,
            brainId: t.brainId,
            startedAt: t.startedAt,
          };
        } else earlier.push({ ...t, current: false });
      }
      return {
        brainAsksByTask: asks,
        brainAskThread: meta,
        brainAskEarlier: earlier,
      };
    }),
  askProgress: {},
  setAskProgress: (key, p) =>
    set((s) => ({ askProgress: { ...s.askProgress, [key]: p } })),
  dropJobProgress: (jobIds) => {
    const keys = jobIds
      .map(brainJobKey)
      .filter((k) => get().askProgress[k] !== undefined);
    // Nothing to drop: the same state, so no component renders again.
    if (keys.length === 0) return;
    set((s) => {
      const rest = { ...s.askProgress };
      for (const k of keys) delete rest[k];
      return { askProgress: rest };
    });
  },
  askBrain: async (taskId, brainId, question, via, replaceId, quote) => {
    const q = question.trim();
    const all = get().brainAsksByTask[taskId] ?? [];
    if (!q || all.some((e) => e.status === 'running')) return;
    track('brain.screen.action', { action: `ask-${via}` });
    // Unlike any id kept from an earlier start of the app.
    const id = `ask${Date.now().toString(36)}-${++askSeq}`;
    // What the agent of the question before was doing is not this one's (main says so too, a moment later).
    const key = brainAskKey(taskId);
    if (get().askProgress[key])
      set((s) => {
        const { [key]: _gone, ...rest } = s.askProgress;
        return { askProgress: rest };
      });
    // Asked again: the new exchange takes the place of the one that was stopped or could not finish.
    const at = replaceId ? all.findIndex((e) => e.id === replaceId) : -1;
    const before = at === -1 ? all : all.slice(0, at);
    const after = at === -1 ? [] : all.slice(at + 1);
    const resumed = before.findLast((e) => e.answer?.sessionId)?.answer;
    const resume = resumed?.sessionId ?? null;
    const patch = (over: Partial<AskExchange>) =>
      set((s) => {
        const thread = s.brainAsksByTask[taskId];
        // The task went away while the agent read: nothing to fill in.
        if (!thread?.some((e) => e.id === id)) return {};
        return {
          brainAsksByTask: {
            ...s.brainAsksByTask,
            [taskId]: thread.map((e) => (e.id === id ? { ...e, ...over } : e)),
          },
        };
      });
    set((s) => ({
      brainAsksByTask: {
        ...s.brainAsksByTask,
        [taskId]: [
          ...before,
          {
            id,
            question: q,
            ...(quote ? { quote } : {}),
            status: 'running',
            startedAt: Date.now(),
            answer: null,
            error: null,
            refused: null,
          },
          ...after,
        ],
      },
      brainAskOpenByTask: { ...s.brainAskOpenByTask, [taskId]: true },
      // The asker's first question begins its thread.
      ...(s.brainAskThread[taskId]
        ? {}
        : {
            brainAskThread: {
              ...s.brainAskThread,
              [taskId]: { id: newThreadId(), brainId, startedAt: Date.now() },
            },
          }),
    }));
    /** Said when the run ended while nobody looked at its thread; the way back is to the asker's own view. */
    const ended = (words: string) =>
      get().askEnded(key, {
        label: `${words} “${clip(q, 60)}”`,
        go: () => {
          const task = ownerTask(taskId);
          if (task !== null && get().tasks.some((t) => t.id === task)) {
            get().openTask(task);
            get().setTab(task, BRAIN_TAB);
            get().setBrainAskOpen(taskId, true);
          } else get().go({ kind: 'brain', brainId, focus: 'ask' });
        },
      });
    try {
      const out = await api().invoke(
        'brain:ask',
        brainId,
        ownerTask(taskId),
        withQuote(q, quote),
        resume,
        taskId,
        resumed?.agent ?? null,
      );
      if (out.ok) {
        patch({ status: 'done', answer: out.answer });
        // The question that waited is asked now; the sign comes when nothing more is on its way.
        const next = get().takeQueuedAsk(key);
        if (next)
          void get().askBrain(
            taskId,
            brainId,
            next.text,
            'follow-up',
            undefined,
            next.quote,
          );
        else ended('The brain answered');
      } else if (out.stopped) {
        patch({ status: 'stopped', endedAt: Date.now() });
        get().returnQueuedAsk(key);
      } else {
        patch({ status: 'failed', error: out.message, refused: out.refused });
        get().returnQueuedAsk(key);
        ended('The brain could not answer');
      }
    } catch (e) {
      patch({ status: 'failed', error: errorMessage(e) });
      get().returnQueuedAsk(key);
      ended('The brain could not answer');
    }
  },
  stopBrainAsk: (taskId) => {
    track('brain.screen.action', { action: 'ask-stop' });
    void api()
      .invoke('brain:askStop', taskId)
      .catch(() => undefined);
  },
  setBrainAskOpen: (taskId, open) =>
    set((s) => ({
      brainAskOpenByTask: { ...s.brainAskOpenByTask, [taskId]: open },
    })),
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
    if (
      get().screen.kind === 'home' &&
      firstScreen({ settings, repos }) === 'get-started'
    )
      set({ screen: { kind: 'get-started' } });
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
