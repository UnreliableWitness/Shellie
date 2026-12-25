import type { BrainAgent } from '../../../shared/brain';
import type { TerminalDef } from '../../../shared/types';
import { api, tryInvoke } from '../../api';
import { track } from '../../telemetry';

export type BrainAction =
  | 'refresh'
  | 'lint'
  | 'digest'
  | 'ask'
  /** In Home's answers: a new question started, an earlier thread got back. */
  | 'ask-new'
  | 'ask-earlier'
  /** An answer put into Add as a note (not sent). */
  | 'ask-note'
  /** A job stopped from its row. */
  | 'stop-job'
  | 'drop'
  /** The dropped files sent in, with their types and notes. */
  | 'add'
  | 'paste'
  /** A tidy started by hand (Tidy now, Update skills and tidy, Try again), one taken back, what was left handed over again. */
  | 'tidy'
  | 'tidy-take-back'
  | 'tidy-retry'
  | 'resume'
  | 'retry'
  | 'continue'
  /** A source captured from the inbox's list. */
  | 'capture'
  /** From a task: the Brain tab opened, a brain terminal opened, the Finish option ticked. */
  | 'tab'
  | 'terminal'
  | 'capture-option'
  /**
   * A task's Brain tab: a question asked (typed, a suggestion, a follow-up) or stopped, an answer sent to the task's
   * agent or copied, the brain terminal opened from the tab's foot.
   */
  | 'ask-typed'
  | 'ask-suggested'
  | 'ask-follow-up'
  | 'ask-stop'
  | 'ask-send'
  | 'ask-copy'
  | 'terminal-from-tab'
  /** The Brain page's terminal closed (killed). */
  | 'close-terminal'
  /** Mark verified on a wiki page; a source removed; a value scrubbed. */
  | 'verify'
  | 'remove-source'
  | 'scrub'
  /** From a task's Finish: the lessons option ticked. */
  | 'lessons-option'
  /** Browsing: a page or source opened (card, hit, chip, link), a search ran, back or forward. */
  | 'open-page'
  | 'search'
  | 'back'
  /** The front page's Continue reading, back to the page last read. */
  | 'continue-reading'
  /** Run now: a sync; a `?` opened; an option switched in What runs by itself. */
  | 'sync'
  | 'help'
  | 'option'
  /** The Read, Add, Sources, Ontology, Project, Dreams or Ways of working view chosen; Home shown (chosen, or opened by a route). */
  | 'view-read'
  | 'view-add'
  | 'view-sources'
  | 'view-ontology'
  | 'view-project'
  | 'view-dreams'
  | 'view-ways'
  | 'view-home'
  /**
   * Home: a star or a part chosen (with `what` and `from`: `sky`, `box`, `link`), a kind lit in the legend, a line of
   * what waits opened (with `row`, a fixed id), See everything. Never a title or what was typed.
   */
  | 'home-choose'
  | 'home-kind'
  | 'home-waiting'
  | 'home-history'
  /**
   * The Project view: a project or repository page saved (Add to the brain, Save changes), one opened, a proposed
   * repository left out on this computer or proposed again.
   */
  | 'project-save'
  | 'project-open-page'
  | 'project-leave-out'
  | 'project-propose-again'
  /**
   * The Project view's fetches: Fetch on a repository that is not here, Cancel, Try again, "Let Shellie keep it" (the
   * question opened) and its confirm. Never which repository.
   */
  | 'project-fetch'
  | 'project-fetch-cancel'
  | 'project-fetch-again'
  | 'project-keep'
  | 'project-keep-confirm'
  /**
   * The Project view's agent pass: asked for (Work out how these repositories relate), one repository's suggestions
   * dismissed, all of them dismissed, a suggested line used in place of the one there.
   */
  | 'project-relate'
  | 'project-suggestions-dismiss'
  | 'project-suggestions-dismiss-all'
  | 'project-question'
  /** The project card: a sign-in added or removed, a bot ticked or unticked (`change`: `add`, `remove`). */
  | 'project-sign-in'
  | 'project-bot'
  /**
   * The Project view's This computer: Check again, a line's fix (with `fix`, a fixed kind; Fetch counts as
   * `project-fetch`), and See what is missing after a join.
   */
  | 'project-computer-again'
  | 'project-computer-fix'
  /**
   * A repository's settings on its card: moved from `.shellie.yml`, saved, and its commands accepted on this computer
   * (`outcome`: `done`, `refused`). Never which repository, never a command.
   */
  | 'project-settings-move'
  | 'project-settings-save'
  | 'project-commands-accept'
  | 'project-file-replace'
  /** A failed job's fix, or the fix on the line before a job: `fix` is `sign-in`, `install` or `brain-settings`. */
  | 'job-reason-fix'
  | 'project-computer-open'
  | 'project-start-task'
  | 'project-add-part'
  | 'project-first-time-skip'
  /**
   * The Ontology map: a kind looked inside (a second click, Enter or Look inside), a question chosen (never its
   * text), a page opened from inside a kind, the tab opened from a Health finding on a module file.
   */
  | 'ontology-kind'
  | 'ontology-edit-save'
  | 'ontology-tag'
  | 'ontology-show-file'
  | 'ontology-add-to-kind'
  | 'ontology-question'
  | 'ontology-open-page'
  | 'ontology-from-health'
  /**
   * Ways of working: one pinned, unpinned, removed, put back or changed; the training started or stopped, what it
   * found looked at (Add to the brain) or the words of one of those opened to change, a folder said to be this
   * project's or not, what was left out proposed again. Never which way or folder.
   */
  | 'ways-pin'
  | 'ways-unpin'
  | 'ways-remove'
  | 'ways-put-back'
  | 'ways-change'
  | 'ways-train'
  | 'ways-stop'
  | 'ways-accept'
  | 'ways-look-edit'
  | 'ways-place'
  | 'ways-forget'
  /** The Sources page: Refresh all, and a step of a source's panel (with `step` and `source`, fixed ids). */
  | 'sources-refresh-all'
  | 'sources-action'
  /** A step that helps a brain in a Teams folder (with `step`, a fixed id). */
  | 'teams-help'
  /** Pictures: a re-evaluation queued (source panel or Health), a drop accepted with Fine, I know. */
  | 'reevaluate'
  | 'accept-drop'
  /** The composer: rich text pasted as Markdown, then put back as plain text; Write/Split/Preview; a draft discarded. */
  | 'paste-markdown'
  | 'paste-plain'
  | 'editor-view'
  | 'discard'
  /** Settling conflicts: the view opened, a conflict parked, its question copied, an answer added, one skipped, a re-check. */
  | 'settle-open'
  | 'park'
  | 'copy-question'
  | 'answer'
  | 'skip'
  | 'recheck'
  /** Long reads: the list opened, one brought up to date, a question's answer shown, one marked as read. */
  | 'reads-open'
  | 'read-update'
  | 'read-answer'
  | 'read-mark'
  /** A repository's "Use another folder": pointed at a folder, or refused. */
  | 'use-folder'
  | 'use-folder-refused';

/** One click on the Brain page, counted without names or content. */
export const trackBrain = (
  action: BrainAction,
  props?: Record<string, string>,
) => track('brain.screen.action', { action, ...props });

type Notify = (level: 'error', message: string) => void;

/**
 * Copies the linked wiki into the brain's sources and says what changed. `acceptLost`: this many pages Confluence no
 * longer shows may go.
 */
export const refreshWiki = async (
  brainId: string,
  notify: (level: 'info' | 'error', message: string) => void,
  acceptLost?: number,
) => {
  trackBrain('refresh');
  const r = await tryInvoke(
    () =>
      acceptLost === undefined
        ? api().invoke('brain:refresh', brainId)
        : api().invoke('brain:refresh', brainId, false, acceptLost),
    notify,
  );
  if (!r) return;
  if (r.ok)
    notify(
      'info',
      `Wiki refreshed: ${r.added} added, ${r.changed} changed, ${r.removed} removed${r.leftOut ? `, ${r.leftOut} left out` : ''}`,
    );
  else notify('error', r.message);
};

/**
 * Starts (or resumes) the brain's terminal; the caller shows it. `prompt` is submitted to the agent by main: the first
 * message of a new process, or typed into the running one. `agent` opens it on another agent than the brain's.
 */
export const openBrainTerminal = (
  brainId: string,
  notify: Notify,
  resumeSession?: string | null,
  prompt?: string,
  agent?: BrainAgent,
): Promise<TerminalDef | undefined> =>
  tryInvoke(
    () =>
      agent
        ? api().invoke(
            'brain:terminal',
            brainId,
            resumeSession ?? null,
            prompt,
            agent,
          )
        : prompt
          ? api().invoke(
              'brain:terminal',
              brainId,
              resumeSession ?? null,
              prompt,
            )
          : resumeSession
            ? api().invoke('brain:terminal', brainId, resumeSession)
            : api().invoke('brain:terminal', brainId),
    notify,
  );

/** The composer's Add: what went in and on which model kind, as counts and flags only (never names, notes or text). */
export const trackBrainAdd = (p: {
  text: boolean;
  files: number;
  note: boolean;
  ownNotes: number;
  model: 'haiku' | 'sonnet' | 'opus' | 'opencode';
  overridden: boolean;
}) => track('brain.screen.action', { action: 'add', ...p });

/** A conflict settled: its kind, the choice, whether it was the agent's suggestion, and whether a why or an answer came with it. */
export const trackSettle = (p: {
  kind: 'contradiction' | 'scope-change';
  choice: string;
  suggested: boolean;
  why: boolean;
  answered: boolean;
}) => track('brain.screen.action', { action: 'settle', ...p });

/** Where the Settle view was opened from. */
export const trackSettleOpen = (
  from: 'add' | 'health' | 'read' | 'sources' | 'home',
) => track('brain.screen.action', { action: 'settle-open', from });

/** A long read or a letter opened in the reader. */
export const trackReadOpen = (kind: 'read' | 'letter') =>
  track('brain.screen.action', { action: 'read-open', kind });

/** A long read asked for by hand: for a chapter of the book, or on a topic (never the title or the topic itself). */
export const trackReadWrite = (target: 'chapter' | 'topic') =>
  track('brain.screen.action', { action: 'read-write', target });
