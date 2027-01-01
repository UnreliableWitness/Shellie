/**
 * The `dream:*` IPC handlers (spec sections 1, 5 and 8). The renderer is not trusted to switch dreaming on: `enabled`
 * becomes true only through `dream:switchOn`, with every step done and the owner's tick; `dream:save` never takes
 * `enabled`, `model` or `testedModel`, and a change that widens dreaming while it is on needs the tick again.
 *
 * Messages are fixed phrases: never a run's output, session text, a path or git's own errors.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { botAgentOf } from '../../shared/agentModel';
import {
  NO_PROGRESS,
  type AskProgress,
  type DreamAskEnded,
  type AskStep,
} from '../../shared/askProgress';
import { claudeEvent, opencodeStep, progressLog } from '../ask/steps';
import { serial as makeSerial } from '../async';
import { isOpencodeModel } from '../../shared/brain';
import {
  canSwitchOn,
  DreamingSettingsSchema,
  DreamRepoSchema,
  widens,
  type DreamingSettings,
  type DreamAdjustment,
  type DreamProposal,
  DREAM_ASK_MAX,
  DREAM_QUOTE_MAX,
  type DreamBrainPart,
  type DreamResult,
  type DreamsWith,
  type DreamUsage,
  type DreamView,
  dreamingOf,
  pruneDreaming,
  type DreamingAll,
  dreamBriefing,
  DREAMS_NOT_ON_CODEX,
  isTaken,
  askEndedBadly,
  redoAt,
  undoAt,
  endAsk,
  brainWaiting,
  keptOn,
  linkNotes,
} from '../../shared/dreams';
import type { BrainStore } from '../brain/BrainStore';
import type { Handlers } from '../../shared/ipc';
import type { AppSettings } from '../../shared/usage';
import { recordRun, type RunRecorder } from '../brain/runRecorder';
import { findSecrets } from '../secrets/findSecrets';
import { pathExists, removeTree } from '../fsRetry';
import type { Platform } from '../platform/Platform';
import { samePath } from '../paths';
import { configFlags, type GitClient } from '../services/GitClient';
import { GIT_TOUCHED, isOwnWorktree } from '../services/gitFiles';
import { changedLinks, removeLinks } from '../services/links';
import { SettingsRefusal } from '../agents/opencodePerson';
import { prepareOpencodeRun } from '../agents/opencodeRun';
import { UnguardedRun } from '../agents/opencodeWriteGuard';
import { programMissing, timedOut, type runWithInput } from '../agents/run';
import type { DreamStore } from './DreamStore';
import { DREAM_READ_TIMEOUT_MS, proposalDiff, proposalFile } from './dreamDiff';
import {
  addedLines,
  authorConfig,
  brainCommitSubject,
  changedPaths,
  COMMIT_BODY,
  commitSubject,
  DREAM_TEST_PREFIX,
  forgetCommits,
  keepCommits,
  remadeCommit,
  removeDream,
  unattendedConfig,
  brainGitConfig,
  dropWorktree,
  changesLink,
  changesLinkRefusal,
  folderLink,
  openFolders,
  runIn,
} from './dreamGit';
import {
  dreamCall,
  type DreamCallDeps,
  DreamFailed,
  DreamStopped,
  sessionOf,
} from './dreamRun';
import { RUN_GRACE_MS, settledWithin } from '../agents/endRun';
import {
  enabledProps,
  resultProps,
  sendSafely,
  toBrainOutcome,
  toBrainProps,
  type DreamEvent,
} from './dreamTelemetry';
import type { OpencodeModelList } from './models';
import { dreamArgs, dreamEnv, otherModels } from './opencodeDream';
import { adjustPrompt } from './prompts';
import { citesNote, splitAllowed } from './report';
import { addToBrain, TO_BRAIN, ToBrainRefused } from './toBrain';
import type { DreamScheduler } from './scheduler';
import { clip } from '../../shared/text';
import { logFailed } from '../telemetry/logFailed';
import { PrivateMessageError } from '../telemetry/privateMessage';

export const DREAM_TEST_TIMEOUT_MS = 2 * 60_000;
/** The test call's prompt: tiny and fixed. */
export const DREAM_TEST_PROMPT = 'Reply with the single word: ok';

const OPEN_FAILED = 'The dream could not be opened as a task';
const PUBLISH_FAILED = 'The dream could not be sent';
const NO_OPENED = 'This repo has no dream branch waiting for a task';
const TEST_FAILED = 'The test could not be run';
const MISMATCH = "The dream's record does not match its folder";
const SETTINGS_FAILED = 'The dream settings could not be saved';
const DIFF_FAILED = 'The changes could not be read';
const PART_DONE = 'This part of the dream is done';
const NOT_CHANGEABLE = 'This proposal can no longer be changed';

/** An ask's run (`dream:adjust`) ends after this: a change to one proposal, not a dream. */
const DREAM_ADJUST_TIMEOUT_MS = 10 * 60_000;
/** The fixed phrases of an ask: refusals of the call, and the reasons in `result.adjustFailed`. */
const ASK = {
  running: 'A change is already being made',
  busy: 'A change is being made: stop it or wait for it first',
  gone: "This dream's files are gone: it can be sent or discarded, not changed",
  empty: 'Type what should change',
  long: 'The ask is too long: at most 4 000 characters',
  dropped: 'Take the proposal back to change it',
  noModel: 'The brain has no model to do this with: choose one in its settings',
  switchedOff:
    'Dreaming switched itself off: set it up again before you ask for a change',
  notSetUp: 'This repo is not set up to dream',
  start: 'The change could not be started',
  stopped: 'It was stopped',
  nothing: 'The agent changed nothing',
  emptied: 'The change would leave the proposal empty: drop it instead',
  wrongModel: 'Another model answered',
  apply: 'The change does not fit with the other proposals',
  finish: 'Shellie could not finish the change',
  noUndo: 'This proposal has no change to take back',
  noRedo: 'This proposal has no change to put back',
  redo: 'The change could not be put back',
  undo: 'The change could not be taken back',
  conflict: 'A conflict cannot be changed; drop it or add it to the brain',
  secret: 'The change holds what looks like a secret',
  uncited: 'The change took the dream out of a page’s sources',
} as const;
/** The note of an ask whose run left none. */
const NO_NOTE = 'No note';
const TITLE_MAX = 200;
const WHY_MAX = 1000;
const NOTE_MAX = 8000;
/** How many files an ask's row names. */
const STAT_MAX = 20;
/** `adjust.json` is three short texts: a larger file is not read. */
const NOTE_FILE_MAX = 64 * 1024;
/** At most this many put-back paths are kept with an ask, each cut to `REVERTED_PATH_MAX` characters. */
const REVERTED_MAX = 50;
const REVERTED_PATH_MAX = 300;
/** How long Discard waits for a stopped ask to end: the run's own grace and the rebuild after it. */
const ASK_STOP_MS = RUN_GRACE_MS + 10_000;
/** A full commit id (SHA-1 or SHA-256): never an option or a revision expression. */
const FULL_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
/** A dream's id as the runner makes it (`<YYYY-MM-DD>-<n>`); its branch is `dream/<id>`. */
const DREAM_ID = /^\d{4}-\d{2}-\d{2}-\d+$/;

/** A fixed phrase for the renderer. A `PrivateMessageError` reaches it too; any other error is logged and replaced by the handler's own phrase. */
class Refusal extends Error {}
const refuse = (message: string) => new Refusal(message);
/** A fixed phrase from the code that sends a dream's branch (`DreamApi.publish`): it reaches the renderer as it is. */
export const dreamRefusal = (message: string): Error => refuse(message);

/** Runs `fn`; an error that is not a `Refusal` (a disk or git error, which may name a path) becomes `message`. */
async function phrased<T>(message: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof Refusal || e instanceof PrivateMessageError) throw e;
    logFailed(`[dreams] ${message}`, e);
    throw refuse(message);
  }
}

/**
 * The dream calls answered here. `dream:pr` and `dream:prTarget` are answered in `sendDream.ts`, through
 * `DreamApi.publish`.
 */
type DreamChannel = Exclude<
  Extract<keyof Handlers, `dream:${string}`>,
  'dream:pr' | 'dream:prTarget'
>;
type DreamHandlers = Pick<Handlers, DreamChannel>;

/** What `tasks:create` asks about a `fromDream` task. */
type DreamTaskLink = {
  /** True when the repo's stored `opened` record (`dream:openAsTask`) is this dream's, on `branch`. No time limit. */
  opened(dreamId: string, repoId: string, branch: string): boolean;
  /** The task was made: the record is cleared and the journal names the task. */
  taskCreated(dreamId: string, repoId: string, taskName: string): Promise<void>;
  /** What the task's agents are told about the dream (`dreamBriefing`); null for a record that does not hold it. */
  briefing(dreamId: string, repoId: string): string | null;
};

/** The open result's branch, built from the kept proposals and ready to be pushed. */
export type DreamToSend = {
  repoPath: string;
  /** The dream's own worktree, on `branch`. */
  worktreePath: string;
  branch: string;
  baseSha: string;
  kept: Pick<DreamProposal, 'title' | 'why' | 'files' | 'way'>[];
};

/** How a dream's branch left the machine. */
export type DreamSent =
  | { as: 'pr'; pr: { id: number; url: string } }
  | { as: 'pushed' };

type Repo = {
  id: string;
  name: string;
  path: string;
  /** The repo's project; a repo without one does not dream. */
  connectionId: string | null;
};

export type DreamApi = {
  handlers: DreamHandlers;
  taskLink: DreamTaskLink;
  /**
   * The repo was removed from Shellie (`repos:remove`): its running dream is stopped, its open result discarded, its
   * `opened` record forgotten (the branch stays), its entry removed from the settings and its stored state forgotten.
   * The journal keeps its past entries. Best effort: never throws.
   */
  repoRemoved(repo: Repo): Promise<void>;
  /**
   * Why the repo's dreams hold its folder now: a dream running on it, a result to review, or a result opened as a
   * task whose branch lives in its folder. Null when none. "Let Shellie keep it" is refused while one holds it.
   */
  holding(repo: Pick<Repo, 'id' | 'name'>): string | null;
  /**
   * Stops a dream running on the repo and waits for it to end (a removal deletes its folder next). True when no dream
   * runs on it any more.
   */
  stopFor(repoId: string): Promise<boolean>;
  /**
   * The model test alone, for bots: one small call with the model in an empty folder, nothing saved. Null when the
   * model is listed by OpenCode and it alone answered; else why not.
   */
  testModel(
    model: string,
    project: string,
  ): Promise<{ message: string } | null>;
  /**
   * Create pull request (`dream:pr`): the open result's branch is made the base plus the kept proposals, `send`
   * pushes it and makes the pull request, and the dream closes (dropped proposals remembered as rejected, the
   * worktree, data and local branch removed, the journal naming the pull request or the branch). All in the chain of
   * the result's changes, so no drop or discard lands in between. A failing `send` leaves the result open; what it
   * throws with `dreamRefusal` reaches the renderer as it is.
   */
  publish(
    repoId: string,
    send: (ready: DreamToSend) => Promise<DreamSent>,
  ): Promise<DreamSent & { branch: string }>;
  /**
   * A repo moved to another project, or a project was removed: the dream settings lose what no longer belongs in
   * them (`pruneDreaming`), a removed project's switch-off record goes, and a dream running for a repo that left
   * its block stops. Best effort: never throws.
   */
  projectsChanged(): Promise<void>;
};

export type DreamHandlerDeps = {
  settings: {
    get(): AppSettings;
    /** The one way `dreaming` is written (`SettingsStore.updateDreaming`). */
    updateDreaming(
      fn: (current: DreamingAll) => DreamingAll,
    ): Promise<AppSettings>;
    /** Every other setting (`SettingsStore.update`). */
    update(fn: (current: AppSettings) => AppSettings): Promise<AppSettings>;
  };
  /** The brain a repo's dream may update (main: the runner's lookup); null when none, archived or too new. */
  brainOf: (repoId: string) => { id: string; name: string } | null;
  /** The connection ids that exist: a dream call names one of them. */
  projects: () => string[];
  store: DreamStore;
  /** Null until the scheduler started (the store is loaded then); only reads are answered before. */
  scheduler: () => Pick<
    DreamScheduler,
    | 'dreamNow'
    | 'stopDream'
    | 'stopDreamOf'
    | 'status'
    | 'switchOn'
    | 'switchOffModel'
    | 'runningDream'
  > | null;
  repos: () => Repo[];
  git: Pick<
    GitClient,
    'run' | 'branchExists' | 'worktreeRemove' | 'worktreePrune'
  >;
  platform: Pick<Platform, 'opencodeCommand' | 'claudeCommand'>;
  /** What a Claude Code run used (`DreamCallDeps`). */
  onUsed?: DreamCallDeps['onUsed'];
  /** The spawn helper the runner uses (main: the pty host's); it kills the process on its timeout. */
  run: typeof runWithInput;
  /** The models of every assistant message of a session and its child sessions. */
  sessionModels: (sessionId: string) => string[] | Promise<string[]>;
  /** OpenCode's model list, for `testModel`. */
  models: Pick<OpencodeModelList, 'get'>;
  /** What the project's brain has dreams run on; null without a brain here. */
  dreamsWith: (project: string) => DreamsWith | null;
  /** What the project's brain used today, its dreams included (`limitChecks(...).usage`). */
  usage: (project: string) => DreamUsage | Promise<DreamUsage>;
  /** Every dream's folder lies in it; nothing outside it is ever removed. */
  dreamsDir: string;
  /** Sends `dream:changed`. */
  broadcast: () => void;
  /** The brains a dream's brain part names. */
  brains: Pick<BrainStore, 'get'>;
  /** After a dream's commit in a brain: the book pass for new pages and a shared brain's send, as after a job. */
  afterBrainCommit: (brainId: string) => void;
  /** The brain's run log (createRunRecorder): a dream's brain side closed. Absent in tests that log no runs. */
  runs?: Pick<RunRecorder, 'record'>;
  /** Told that a repo's ask ended, and how (`ask:ended`). */
  askEnded?: (e: DreamAskEnded) => void;
  /** Told what a repo's ask is doing while its run is under way (`ask:progress`). */
  progress?: (repoId: string, p: AskProgress) => void;
  now?: () => number;
  /** `dream.enabled`, `dream.switched_off`, `dream.result`, `dream.adjust`, `dream.to_brain` (`docs/telemetry.md`); none when absent. */
  event?: DreamEvent;
};

/** The handlers when dreams are not wired (tests that do not care): every call fails, no task is from a dream. */
export function noDreams(): DreamApi {
  const no = async (): Promise<never> => {
    throw new Error('Dreams are not available');
  };
  return {
    handlers: {
      'dream:get': no,
      'dream:save': no,
      'dream:switchOn': no,
      'dream:switchOff': no,
      'dream:brainNoticeSeen': no,
      'dream:now': no,
      'dream:stop': no,
      'dream:drop': no,
      'dream:adjust': no,
      'dream:adjustStop': no,
      'dream:adjustUndo': no,
      'dream:adjustRedo': no,
      'dream:discard': no,
      'dream:toBrain': no,
      'dream:openAsTask': no,
      'dream:leaveBranch': no,
      'dream:folderExists': no,
      'dream:diff': no,
      'dream:file': no,
    },
    taskLink: {
      opened: () => false,
      taskCreated: async () => undefined,
      briefing: () => null,
    },
    repoRemoved: async () => undefined,
    holding: () => null,
    stopFor: async () => true,
    testModel: no,
    publish: no,
    projectsChanged: async () => undefined,
  };
}

/** How long a removed repo's running dream may take to end before its result and state are forgotten anyway. */
const REMOVED_STOP_MS = 15_000;

export function createDreamHandlers(d: DreamHandlerDeps): DreamApi {
  const now = d.now ?? Date.now;
  const event: DreamEvent = (name, props) => sendSafely(d.event, name, props);
  // Drop, discard and open as task change the open result: one after another.
  const serial = makeSerial();

  /** The scheduler, for a call that writes the dream store: it is loaded once the scheduler started. */
  const started = () => {
    const s = d.scheduler();
    if (!s) throw refuse('Dreams are still starting');
    return s;
  };

  /** The project a call names: a connection that exists. */
  const projectOf = (connectionId: unknown): string => {
    if (
      typeof connectionId !== 'string' ||
      !d.projects().includes(connectionId)
    )
      throw refuse('This project is not known');
    return connectionId;
  };

  /** Writes one project's dream settings; `before` is what the write started from. */
  const saveDreaming = async (
    project: string,
    fn: (cur: DreamingSettings) => DreamingSettings,
  ): Promise<{ before: DreamingSettings; after: DreamingSettings }> => {
    const seen: { before?: DreamingSettings } = {};
    const all = (
      await d.settings.updateDreaming((cur) => {
        // The setup of before dreams were per project is still to be split over the projects (at the start): a
        // block written now would win over this project's copy and lose it.
        if (cur.legacy !== null) throw refuse('Dreams are still starting');
        seen.before = dreamingOf(cur, project);
        return {
          ...cur,
          projects: { ...cur.projects, [project]: fn(seen.before) },
        };
      })
    ).dreaming;
    const after = dreamingOf(all, project);
    return { before: seen.before ?? after, after };
  };

  /**
   * Each ticked brain marked as confirmed for the project's brain of now: called only where the owner confirmed what
   * the settings send (a save that widens nothing or was confirmed, and switching on).
   */
  const confirmedBrains = (s: DreamingSettings): DreamingSettings => ({
    ...s,
    repos: Object.fromEntries(
      Object.entries(s.repos).map(([id, r]) => [
        id,
        r.brain
          ? { ...r, brainId: d.brainOf(id)?.id ?? null }
          : { on: r.on, folders: r.folders, brain: false },
      ]),
    ),
  });

  /** A narrowing that leaves no limit or no repo to dream about switches dreaming off with it. */
  const narrowed = (s: DreamingSettings): DreamingSettings => ({
    ...s,
    enabled: s.enabled && canSwitchOn(s) === null,
  });

  const repoOf = (id: string) => d.repos().find((x) => x.id === id);

  /** Removes a folder; the failure when it could not be removed, else null. */
  const tried = (dir: string): Promise<unknown> =>
    removeTree(dir).then(
      () => null,
      (e: unknown) => e,
    );

  /** The journal and the event of a result closed as discarded. */
  const closeDiscarded = async (repoId: string, r: DreamResult) => {
    await d.store.closeJournal(repoId, r.id, {
      as: 'discarded',
      kept: 0,
      dropped: r.proposals.length,
      taskName: null,
    });
    event('dream.result', resultProps(r, 0, r.proposals.length, 'discarded'));
  };

  const openResult = (repoId: string): DreamResult => {
    const r = d.store.repo(repoId).result;
    if (!r) throw refuse('This repo has no dream to review');
    return r;
  };

  /**
   * The stored result as the runner made it, checked before anything acts on its paths: this repo's id, an id and
   * branch of the runner's shape, and worktree and data at `<dreamsDir>/<repoId>/<id>/{wt,data}`. A hand-edited or
   * damaged record never reaches git or a removal. Returns the dream's folder and what its worktree is:
   * - `live`: `wt` is a git worktree of its own (git's top level for it is `wt` itself) on the dream branch;
   * - `gone`: no such worktree (removed, or half removed: a `wt` folder whose `.git` is gone, where git would walk up
   *   into an enclosing repo). No git command then runs with `wt` as its folder.
   * A real worktree on another branch is refused.
   */
  const checked = async (
    repoId: string,
    r: DreamResult,
  ): Promise<{ dir: string; worktree: 'live' | 'gone' }> => {
    const plainId = (x: string) =>
      x !== '' &&
      x !== '.' &&
      x !== '..' &&
      path.basename(x) === x &&
      !/[\\/]/.test(x);
    if (
      r.repoId !== repoId ||
      !plainId(repoId) ||
      !DREAM_ID.test(r.id) ||
      r.branch !== `dream/${r.id}`
    )
      throw refuse(MISMATCH);
    const real = await fs.realpath(d.dreamsDir).catch(() => d.dreamsDir);
    const dir = [d.dreamsDir, real]
      .map((root) => path.join(root, repoId, r.id))
      .find(
        (x) =>
          samePath(r.worktreePath, path.join(x, 'wt')) &&
          samePath(r.dataDir, path.join(x, 'data')),
      );
    if (!dir) throw refuse(MISMATCH);
    // The brain's worktree lies in the same folder, on a branch of the same name.
    if (
      r.brain &&
      (r.brain.branch !== r.branch ||
        !samePath(r.brain.worktreePath, path.join(dir, 'brain')))
    )
      throw refuse(MISMATCH);
    return {
      dir,
      worktree: await liveness(
        r.worktreePath,
        repoOf(repoId)?.path,
        r.branch,
        dir,
      ),
    };
  };

  /**
   * The worktrees found whole since the last run that could write there: only an ask's run can, so a large one is not
   * walked again on each action. `written`: those an ask's run has now, or had when it was stopped or failed, as such a
   * run may write a little longer. `askRuns` counts the runs: a walk that began before one started says nothing of
   * after it.
   */
  const walked = new Set<string>();
  const written = new Set<string>();
  let askRuns = 0;

  /**
   * Whether `wt` (a worktree of the dream's folder `dir`) is a git worktree of its own on `branch`: `gone` when it is
   * not (removed, or half removed, where git would walk up into an enclosing repo; or git's own files in it are not
   * as git made them for `home`; no git command then runs with `wt` as its folder). A real worktree on another branch
   * is refused.
   */
  const liveness = async (
    wt: string,
    /** The repository or brain it is a worktree of; undefined when Shellie no longer lists it. */
    home: string | undefined,
    branch: string,
    dir: string,
  ): Promise<'live' | 'gone'> => {
    const walk = !walked.has(wt);
    const at = askRuns;
    if (home === undefined || !(await isOwnWorktree(home, wt, walk)))
      return 'gone';
    if (walk && at === askRuns && !written.has(wt)) walked.add(wt);
    const c = configFlags(unattendedConfig(path.join(dir, 'hooks')));
    // Read-only, to learn whether `wt` is a worktree of its own; nothing else runs there unless it is.
    const top = await d.git
      .run(wt, [...c, 'rev-parse', '--show-toplevel'], {
        timeoutMs: DREAM_READ_TIMEOUT_MS,
      })
      .then(
        (x) => fs.realpath(x.trim()),
        () => null,
      );
    const wtReal = await fs.realpath(wt).catch(() => null);
    if (top === null || wtReal === null || !samePath(top, wtReal))
      return 'gone';
    const head = await d.git
      .run(wt, [...c, 'symbolic-ref', '--short', 'HEAD'], {
        timeoutMs: DREAM_READ_TIMEOUT_MS,
      })
      .then(
        (x) => x.trim(),
        () => null,
      );
    if (head !== branch) throw refuse(MISMATCH);
    return 'live';
  };

  /** The brain's worktree of a result `checked` passed (`dir` its folder): `gone` without one, or a brain not known. */
  const brainLive = async (r: DreamResult, dir: string) =>
    r.brain
      ? liveness(r.brain.worktreePath, brainMade(r)?.dir, r.brain.branch, dir)
      : 'gone';

  /**
   * The brain side of what the result made: nothing when its brain is no longer known (its folder is then not ours to
   * touch; the dream's own folder still goes, its brain worktree with it).
   */
  const brainMade = (r: DreamResult) => {
    const b = r.brain ? d.brains.get(r.brain.brainId) : undefined;
    return r.brain && b
      ? { dir: b.path, worktree: r.brain.worktreePath, branch: r.brain.branch }
      : null;
  };

  /**
   * Removes what the result made: its folder (`dir`, from `checked`), and with `branch` its branch. Throws a fixed
   * phrase on a failure.
   */
  const removeResult = async (
    r: DreamResult,
    dir: string,
    branch: boolean,
    message: string,
    /** The repo when Shellie no longer lists it (it is being removed). */
    gone?: Repo,
  ) => {
    const repo = gone ?? repoOf(r.repoId);
    const config = unattendedConfig(path.join(dir, 'hooks'));
    // The commits an ask replaced were kept for the open dream only. Never fails the removal.
    const forget = (where: string) =>
      forgetCommits(d.git, where, r.id, config).catch((e: unknown) =>
        logFailed('[dreams] a dream’s kept commits were not forgotten', e),
      );
    if (repo && (await pathExists(repo.path))) await forget(repo.path);
    const brain = brainMade(r);
    if (brain && (await pathExists(brain.dir))) await forget(brain.dir);
    const failure = repo
      ? await removeDream(
          d.git,
          repo.path,
          {
            dir,
            worktree: r.worktreePath,
            branch: branch ? r.branch : null,
            brain: brainMade(r),
          },
          config,
        )
      : await tried(dir);
    // Inside the folder as the runner makes it; removed on its own should a result say otherwise.
    const data = failure ? null : await tried(r.dataDir);
    if (failure || data) {
      logFailed('[dreams] a dream could not be removed', failure ?? data);
      throw refuse(message);
    }
  };

  /** What was added to the brain and what was skipped there, for the journal; nothing when nothing was tried. */
  const brainCounts = (r: DreamResult) => {
    const brain = r.proposals.filter((p) => p.target === 'brain');
    const added = brain.filter((p) => p.skipped === false).length;
    const skipped = brain.filter((p) => p.skipped === true).length;
    return added + skipped > 0 ? { brain: { added, skipped } } : {};
  };

  /** Whether a side of the result still waits: the repo's until it was sent or opened, the brain's until added. */
  const repoOpen = (r: DreamResult) =>
    r.repoDone === null && keptOn(r, 'repo').length > 0;
  const brainOpen = (r: DreamResult) =>
    r.brain !== null && r.brain.done === null && brainWaiting(r).length > 0;

  /**
   * Discard: whatever is still open goes. What a side already did stays (a pull request, a task's branch, pages added
   * to the brain); every proposal not taken is remembered as rejected.
   */
  const discard = async (repoId: string, r: DreamResult, dir: string) => {
    const done = r.repoDone;
    await removeResult(
      r,
      dir,
      done?.as !== 'task',
      'The dream could not be removed',
    );
    const taken = (p: DreamProposal) =>
      p.target === 'brain' ? p.skipped === false : done !== null && !p.dropped;
    const rejected = r.proposals.filter((p) => !taken(p));
    const kept = done ? keptOn(r, 'repo').length : 0;
    await d.store.reject(repoId, rejected);
    await d.store.closeJournal(repoId, r.id, {
      as: done?.as ?? 'discarded',
      kept,
      dropped: rejected.length,
      taskName: done?.taskName ?? null,
      ...(done && done.as !== 'task' && done.branch
        ? { branch: done.branch }
        : {}),
      ...(done?.pr ? { pr: done.pr } : {}),
      ...brainCounts(r),
    });
    await d.store.setResult(repoId, null);
    event('dream.result', resultProps(r, kept, rejected.length, 'discarded'));
    d.broadcast();
  };

  /**
   * Closes the result once neither side waits: dropped proposals remembered as rejected, the journal naming how the
   * repo's side ended and what went to the brain, then the worktrees, data and branches removed (a task's branch
   * stays). The removal is best effort: what a locked file keeps, the sweep at the next launch removes. False while
   * a side still waits.
   */
  const closeIfDone = async (
    repoId: string,
    r: DreamResult,
    dir: string,
  ): Promise<boolean> => {
    if (repoOpen(r) || brainOpen(r)) return false;
    const done = r.repoDone;
    const kept = done ? keptOn(r, 'repo').length : 0;
    const dropped = r.proposals.filter((p) => p.dropped);
    await d.store.reject(repoId, dropped);
    await d.store.closeJournal(repoId, r.id, {
      as: done?.as ?? 'brain',
      kept,
      dropped: dropped.length,
      taskName: done?.taskName ?? null,
      ...(done && done.as !== 'task' && done.branch
        ? { branch: done.branch }
        : {}),
      ...(done?.pr ? { pr: done.pr } : {}),
      ...brainCounts(r),
    });
    await d.store.setResult(repoId, null);
    await removeResult(
      r,
      dir,
      done?.as !== 'task',
      'The dream could not be removed',
    ).catch(() => undefined);
    event(
      'dream.result',
      resultProps(r, kept, dropped.length, done?.as ?? 'brain'),
    );
    return true;
  };

  /** A worktree of the dream and the commit its branch starts from: the repo's, or the brain's. */
  type Tree = { wt: string; base: string };
  const repoTree = (r: DreamResult): Tree => ({
    wt: r.worktreePath,
    base: r.baseSha,
  });
  const brainTree = (b: DreamBrainPart): Tree => ({
    wt: b.worktreePath,
    base: b.baseSha,
  });

  /**
   * Whether the branch already is the base plus the kept proposals' changes, one commit each: nothing dropped, or an
   * earlier call rebuilt it and then failed to remove the worktree. Asked in the repo (read-only git, no hooks), so it
   * also answers once the worktree is gone. Any doubt is false.
   */
  const built = async (r: DreamResult, kept: DreamProposal[], dir: string) => {
    const repo = repoOf(r.repoId);
    if (!repo) return false;
    const ref = `refs/heads/${r.branch}`;
    const c = configFlags(unattendedConfig(path.join(dir, 'hooks')));
    try {
      await d.git.run(repo.path, [
        ...c,
        'merge-base',
        '--is-ancestor',
        r.baseSha,
        ref,
      ]);
      const count = (
        await d.git.run(repo.path, [
          ...c,
          'rev-list',
          '--count',
          `${r.baseSha}..${ref}`,
        ])
      ).trim();
      if (Number(count) !== kept.length) return false;
      for (const p of kept) {
        // Nothing when the commit is on the branch itself, `-` when the branch holds one with the same change (patch
        // id), `+` when it holds none.
        const out = await d.git.run(repo.path, [
          ...c,
          'cherry',
          ref,
          p.commit,
          `${p.commit}^`,
        ]);
        if (out.trim().startsWith('+')) return false;
      }
      return true;
    } catch {
      return false;
    }
  };

  /**
   * The branch of `t` as its base plus the kept proposals' commits, in order, with hooks off. On a failure the branch
   * is put back where it was.
   */
  const rebuild = async (
    t: Tree,
    kept: DreamProposal[],
    failed = OPEN_FAILED,
  ) => {
    const wt = t.wt;
    if (!(await pathExists(wt))) throw refuse(failed);
    let c: string[];
    let tip: string;
    try {
      const hooks = path.join(path.dirname(wt), 'hooks');
      await fs.mkdir(hooks, { recursive: true });
      const base = unattendedConfig(hooks);
      c = configFlags([...base, ...(await authorConfig(d.git, wt, base))]);
      tip = (await d.git.run(wt, [...c, 'rev-parse', 'HEAD'])).trim();
    } catch {
      throw refuse(failed);
    }
    try {
      await d.git.run(wt, [...c, 'reset', '-q', '--hard', t.base]);
      // Nothing kept (every proposal dropped while an ask ran): the base alone.
      if (kept.length > 0)
        await d.git.run(wt, [
          ...c,
          'cherry-pick',
          ...kept.map((p) => p.commit),
        ]);
    } catch {
      await d.git
        .run(wt, [...c, 'cherry-pick', '--abort'])
        .catch(() => undefined);
      await d.git
        .run(wt, [...c, 'reset', '-q', '--hard', tip])
        .catch((e: unknown) =>
          logFailed('[dreams] the dream branch could not be put back', e),
        );
      throw refuse(failed);
    }
  };

  // ── asking for a change to a proposal ──

  /** An ask being worked on, by repo: one per result at a time. Set and cleared in the chain. */
  type Ask = {
    dreamId: string;
    proposalId: string;
    ask: string;
    quote?: string;
    project: string;
    model: string;
    /** The folders the run may change, as the settings said when it started (`wiki` in the brain for a brain proposal). */
    folders: string[];
    /** The proposal changes the brain: the run works in the brain's worktree. */
    brain: boolean;
    /**
     * Where the run starts: the repo's worktree, or for a brain proposal whose repo worktree is gone (the repo's side
     * was opened as a task) the brain's own.
     */
    cwd: string;
    /** The dream's worktrees that were there when the run started, each with the repository or brain it is of. */
    trees: { wt: string; home: string; brain: boolean }[];
    stop: AbortController;
    startedAt: number;
    /** What the run did, as far as its events said; filled while it runs. */
    steps: AskStep[];
    /** Settles once the run ended and the result says what came of it. */
    done: Promise<void>;
  };
  const asks = new Map<string, Ask>();
  type RunEnd = { others: string[] } | { failed: string; stopped: boolean };

  /** The folders a dream of the repo may change as the settings say now; none for a repo that does not dream. */
  const foldersOf = (repo: Repo): string[] => {
    if (repo.connectionId === null) return [];
    const r = dreamingOf(d.settings.get().dreaming, repo.connectionId).repos[
      repo.id
    ];
    return r?.on ? r.folders : [];
  };

  /** What an ask about a brain proposal may change in the brain: its pages, while the repo's brain tick is on. */
  const brainFoldersOf = (repo: Repo): string[] => {
    if (repo.connectionId === null) return [];
    const r = dreamingOf(d.settings.get().dreaming, repo.connectionId).repos[
      repo.id
    ];
    return r?.on && r.brain ? ['wiki'] : [];
  };

  /**
   * Shellie's own checks of a brain proposal's pages after an ask, as after a dream: no added line looks like a
   * secret, and a page that cited the dream note (or is new) still does. The fixed phrase it fails for, else null.
   */
  const brainPagesHold = async (
    b: DreamBrainPart,
    p: DreamProposal,
    pages: string[],
    config: string[],
  ): Promise<string | null> => {
    for (const f of pages)
      if (
        findSecrets(
          await addedLines(d.git, b.worktreePath, {
            base: b.baseSha,
            file: f,
            config,
          }),
        ).length > 0
      )
        return ASK.secret;
    for (const f of pages.filter((x) => x.endsWith('.md'))) {
      const now = await fs
        .readFile(path.join(b.worktreePath, f), 'utf8')
        .catch(() => null);
      // A page taken out of the proposal cites nothing.
      if (now === null || citesNote(f, now, b.note)) continue;
      const was = await d.git
        .run(b.worktreePath, [
          ...configFlags(config),
          'show',
          `${p.commit}:${f}`,
        ])
        .catch(() => null);
      if (was === null || citesNote(f, was, b.note)) return ASK.uncited;
    }
    return null;
  };

  /**
   * Every link and every untracked and ignored file of a worktree of the dream removed; with `head`, its tracked files
   * put back to its HEAD too. Links first: a dream of an earlier version has the repository's own as links, and the
   * reset that follows here or in `rebuild` writes them as small files (`unattendedConfig`).
   */
  const scrubbed = async (wt: string, failed: string, head = false) => {
    const c = configFlags(
      unattendedConfig(path.join(path.dirname(wt), 'hooks')),
    );
    try {
      await removeLinks(wt);
      await d.git.run(wt, [...c, 'clean', '-q', '-f', '-d', '-x']);
      if (head) await d.git.run(wt, [...c, 'reset', '-q', '--hard']);
    } catch (e) {
      logFailed('[dreams] the dream worktree could not be cleaned', e);
      throw refuse(failed);
    }
  };

  /**
   * A worktree of the dream (`t`) as its base plus `kept`, with nothing uncommitted left: every untracked and ignored
   * file removed (first: one in the way of a commit would stop the rebuild), then `rebuild`. Only for a worktree
   * found live.
   */
  const cleaned = async (t: Tree, kept: DreamProposal[], failed: string) => {
    await scrubbed(t.wt, failed);
    await rebuild(t, kept, failed);
  };

  /** The brain's kept page proposals: what its worktree and branch are built from (a conflict has no commit). */
  const pagesOf = (r: DreamResult) =>
    keptOn(r, 'brain').filter((p) => p.kind !== 'conflict');

  /**
   * The worktrees as an ask about `p` must find and leave them, with `commit` as `p`'s: for a repo proposal the repo's
   * built from its kept proposals; for a brain proposal the brain's built from its kept pages, and the repo's as its
   * branch stands (the agent may only read it).
   */
  const putBack = async (
    r: DreamResult,
    p: DreamProposal,
    failed: string,
    commit = p.commit,
  ) => {
    const swap = (x: DreamProposal) => (x.id === p.id ? { ...x, commit } : x);
    if (p.target !== 'brain' || !r.brain) {
      await cleaned(repoTree(r), keptOf(r).map(swap), failed);
      return;
    }
    await cleaned(brainTree(r.brain), pagesOf(r).map(swap), failed);
    // Read by the run when it is there; gone once the repo's side was opened as a task.
    if (
      (await liveness(
        r.worktreePath,
        repoOf(r.repoId)?.path,
        r.branch,
        path.dirname(r.worktreePath),
      )) === 'live'
    )
      await scrubbed(r.worktreePath, failed, true);
  };

  /**
   * Whether the worktrees an ask, undo or redo about `p` works in are there (`checked` passed, `dir` its folder): the
   * repo's for a repo proposal, the brain's for a brain proposal.
   */
  const workable = async (
    r: DreamResult,
    p: DreamProposal,
    dir: string,
    repoWorktree: 'live' | 'gone',
  ) =>
    p.target === 'brain'
      ? (await brainLive(r, dir)) === 'live'
      : repoWorktree === 'live';

  /** Refuses what is about to leave the dream while one of its proposals changes a link, naming that one. */
  const refuseLinks = async (
    repo: Repo,
    kept: DreamProposal[],
    dir: string,
    failed: string,
  ) => {
    if (kept.some((p) => !FULL_SHA.test(p.commit))) throw refuse(MISMATCH);
    const p = await changesLink(
      runIn(d.git, repo.path, unattendedConfig(path.join(dir, 'hooks'))),
      kept,
    ).catch((e: unknown) => {
      logFailed('[dreams] the proposals could not be read', e);
      throw refuse(failed);
    });
    if (p) throw changesLinkRefusal(p);
  };

  /** The repo's kept proposals: what its worktree and branch are built from. */
  const keptOf = (r: DreamResult) => keptOn(r, 'repo');

  /**
   * What the run left in `adjust.json`, each text only when it is a non-empty string within its bound (the note is
   * cut instead); the file is removed. Model text: bounded, never run or parsed further.
   */
  const readNote = async (dataDir: string) => {
    const file = path.join(dataDir, 'adjust.json');
    const none = { title: null, why: null, note: null };
    try {
      const st = await fs.lstat(file);
      if (!st.isFile() || st.size > NOTE_FILE_MAX) return none;
      const raw: unknown = JSON.parse(await fs.readFile(file, 'utf8'));
      if (raw === null || typeof raw !== 'object') return none;
      const text = (key: string): string | null => {
        const v = (raw as Record<string, unknown>)[key];
        return typeof v === 'string' && v.trim() !== '' ? v.trim() : null;
      };
      const title = text('title')?.replace(/\s+/g, ' ') ?? null;
      const why = text('why');
      const note = text('note');
      return {
        title: title !== null && title.length <= TITLE_MAX ? title : null,
        why: why !== null && why.length <= WHY_MAX ? why : null,
        note: note === null ? null : clip(note, NOTE_MAX),
      };
    } catch {
      return none;
    } finally {
      await fs.rm(file, { force: true }).catch(() => undefined);
    }
  };

  /**
   * The run ended well: Shellie decides what the change is. Returns whether the proposal's commit changed, or the
   * fixed phrase the ask failed for (the caller then puts the worktree back).
   */
  const settleAsk = async (
    repo: Repo,
    r: DreamResult,
    a: Ask,
  ): Promise<{ changed: boolean } | string> => {
    const p = r.proposals.find((x) => x.id === a.proposalId);
    if (!p || !FULL_SHA.test(p.commit)) return ASK.finish;
    const { dir, worktree } = await checked(repo.id, r);
    // A brain proposal's commit is made in the brain's worktree and kept in the brain.
    const b = a.brain ? r.brain : null;
    const home = b ? brainMade(r)?.dir : repo.path;
    if (!home || !(await workable(r, p, dir, worktree))) return ASK.gone;
    const wt = b ? b.worktreePath : r.worktreePath;
    const hooked = unattendedConfig(path.join(dir, 'hooks'));
    const config = b ? brainGitConfig(hooked) : hooked;
    const said = await readNote(r.dataDir);
    // Allowed at the start and still at the end, as in a dream.
    const still = new Set(a.brain ? brainFoldersOf(repo) : foldersOf(repo));
    // The links it made are removed before git looks at the worktree.
    const madeLinks = await removeLinks(wt);
    const changed = await changedPaths(d.git, wt, config);
    // A link is never an ask's to move, as in a dream.
    const moved = await changedLinks(
      runIn(d.git, wt, config),
      madeLinks,
      'HEAD',
      changed,
    );
    const { allowed, outside } = splitAllowed(
      changed.filter((f) => !moved.paths.includes(f)),
      a.folders.filter((f) => still.has(f)),
    );
    const theirs = new Set(
      r.proposals
        .filter((x) => x.id !== p.id && x.target === p.target)
        .flatMap((x) => x.files),
    );
    const mine = allowed.filter((f) => !theirs.has(f));
    // Not undone one by one: only `mine` goes into the commit, and the rebuild below leaves nothing else.
    const reverted = [
      ...moved.links.map((l) => l.path),
      ...outside,
      ...allowed.filter((f) => theirs.has(f)),
    ]
      .sort()
      .slice(0, REVERTED_MAX)
      .map((f) => f.slice(0, REVERTED_PATH_MAX));
    const title = said.title ?? p.title;
    if (b) {
      const fails = await brainPagesHold(b, p, mine, config);
      if (fails) return fails;
    }
    const made =
      mine.length === 0
        ? 'same'
        : await remadeCommit(d.git, wt, {
            commit: p.commit,
            paths: mine,
            index: path.join(dir, 'adjust.index'),
            subject: b ? brainCommitSubject(title) : commitSubject(title),
            // A fixed line, as for the dream's own commits: the model's words stay on the page.
            body: COMMIT_BODY,
            config,
          });
    if (made === 'empty') return ASK.emptied;
    if (made === 'same' && said.note === null && reverted.length === 0)
      return ASK.nothing;
    const adjustment: DreamAdjustment = {
      ask: a.ask,
      ...(a.quote === undefined ? {} : { quote: a.quote }),
      at: new Date(now()).toISOString(),
      note: said.note ?? NO_NOTE,
      changed: made !== 'same',
      reverted,
      outcome: made === 'same' ? 'answer' : 'changed',
      durationMs: now() - a.startedAt,
      ...(a.steps.length ? { steps: a.steps } : {}),
      ...(made === 'same'
        ? {}
        : {
            before: {
              commit: p.commit,
              files: p.files,
              title: p.title,
              why: p.why,
            },
            after: {
              commit: made.commit,
              files: made.files,
              title,
              why: said.why ?? p.why,
            },
          }),
    };
    // The old commit and the new one are on no branch: kept by a ref each until the dream closes.
    if (made !== 'same')
      await keepCommits(d.git, home, r.id, [p.commit, made.commit], config);
    // Which files this ask touched and by how many lines; the change stands without it when git cannot say.
    if (made !== 'same')
      try {
        adjustment.stat = (
          await proposalDiff(d.git, home, config, made.commit, p.commit)
        )
          .slice(0, STAT_MAX)
          .map((f) => ({ path: f.path, added: f.added, removed: f.removed }));
      } catch (e) {
        logFailed('[dreams] an ask’s changed lines could not be counted', e);
      }
    // Before anything is stored: a change the branch cannot be built with is no change.
    await putBack(r, p, ASK.apply, made === 'same' ? p.commit : made.commit);
    await d.store.updateResult(repo.id, r.id, (x) => {
      const target = x.proposals.find((y) => y.id === p.id);
      if (!target) return;
      // An answer changes nothing of the proposal: its title and reason follow only a change, which Undo takes back.
      if (made !== 'same') {
        target.commit = made.commit;
        target.files = made.files;
        target.title = title;
        target.why = said.why ?? p.why;
        // Skipped for the page it was: the changed one is tried again on the next Add to the brain.
        if (target.skipped) delete target.skipped;
      }
      target.adjustments = [
        // The proposal changed again: what was undone before can no longer be put back.
        ...(target.adjustments ?? []).map((y) =>
          made !== 'same' && y.undone ? { ...y, spent: true } : y,
        ),
        adjustment,
      ];
      x.adjusting = null;
      x.adjustFailed = null;
    });
    return { changed: made !== 'same' };
  };

  /**
   * Makes again each worktree the ask found live and its run left other than git made it: the folder goes without git,
   * then the dream's branch, which holds the proposals, is checked out in a new one. Whether there was one. `ended`: the
   * run ended by itself, so nothing writes there any more.
   */
  const remadeTrees = async (
    a: Ask,
    r: DreamResult,
    ended: boolean,
  ): Promise<boolean> => {
    let touched = false;
    for (const t of a.trees) {
      const whole = await isOwnWorktree(t.home, t.wt);
      if (ended) written.delete(t.wt);
      if (whole) {
        if (ended) walked.add(t.wt);
        continue;
      }
      touched = true;
      try {
        await removeTree(t.wt);
        const hooks = unattendedConfig(path.join(path.dirname(t.wt), 'hooks'));
        await d.git.worktreePrune(t.home);
        await d.git.run(t.home, [
          ...configFlags(t.brain ? brainGitConfig(hooks) : hooks),
          'worktree',
          'add',
          t.wt,
          r.branch,
        ]);
      } catch (e) {
        // Then it is gone, and nothing runs in it.
        logFailed('[dreams] a dream worktree could not be made again', e);
      }
    }
    return touched;
  };

  /** In the chain, once the run ended: the result says what came of the ask, and the worktree holds nothing of it. */
  const finishAsk = async (repo: Repo, a: Ask, end: RunEnd) => {
    let outcome: 'changed' | 'answered' | 'failed' | 'stopped' | null = null;
    try {
      const r = d.store.repo(repo.id).result;
      // The dream closed meanwhile (its repo was removed): nothing to say.
      if (!r || r.id !== a.dreamId) return;
      let failed: string | null = 'failed' in end ? end.failed : null;
      // However the run ended, and before any git in the folders it could write in.
      const stopped = 'failed' in end && end.stopped;
      if ((await remadeTrees(a, r, !('failed' in end))) && !stopped)
        failed = GIT_TOUCHED;
      if (!('failed' in end) && end.others.length > 0) {
        // The model rule, exactly as after a dream: every project on the model goes off, with the record.
        failed = ASK.wrongModel;
        await d
          .scheduler()
          ?.switchOffModel({
            project: a.project,
            model: a.model,
            answered: end.others.join(', '),
            repoId: repo.id,
          })
          .catch((e: unknown) =>
            logFailed('[dreams] the switch-off could not be made', e),
          );
      }
      if (failed === null)
        try {
          const done = await settleAsk(repo, r, a);
          if (typeof done === 'string') failed = done;
          else outcome = done.changed ? 'changed' : 'answered';
        } catch (e) {
          if (!(e instanceof Refusal))
            logFailed('[dreams] an ask could not be finished', e);
          failed = e instanceof Refusal ? e.message : ASK.finish;
        }
      if (failed === null) return;
      outcome = stopped ? 'stopped' : 'failed';
      const reason = failed;
      // The proposal stays as it was; what the run left in the worktree goes (only in a worktree that is the dream's).
      try {
        const cur = d.store.repo(repo.id).result ?? r;
        const p = cur.proposals.find((x) => x.id === a.proposalId);
        const { dir, worktree } = await checked(repo.id, cur);
        if (p && (await workable(cur, p, dir, worktree)))
          await putBack(cur, p, ASK.finish);
      } catch (e) {
        logFailed('[dreams] the dream worktree was not put back', e);
      }
      await d.store.updateResult(repo.id, r.id, (x) =>
        endAsk(x, a, {
          outcome: stopped ? 'stopped' : 'failed',
          at: new Date(now()).toISOString(),
          durationMs: now() - a.startedAt,
          steps: a.steps,
          ...(stopped ? {} : { reason }),
          ...(reason === ASK.wrongModel ? { fix: 'settings' as const } : {}),
        }),
      );
    } catch (e) {
      // The store could not be written: `dream:adjustStop` clears what is left of the ask.
      logFailed('[dreams] an ask’s outcome could not be saved', e);
    } finally {
      asks.delete(repo.id);
      if (outcome) event('dream.adjust', { outcome });
      d.broadcast();
      // After the result says so: the page that hears this reads the new result.
      if (outcome)
        try {
          d.askEnded?.({
            repoId: repo.id,
            proposalId: a.proposalId,
            title:
              d.store
                .repo(repo.id)
                .result?.proposals.find((x) => x.id === a.proposalId)?.title ??
              '',
            outcome: outcome === 'answered' ? 'answer' : outcome,
          });
        } catch (e) {
          logFailed('[dreams] an ask’s end could not be said', e);
        }
    }
  };

  /** The run of an ask, outside the chain (so Stop, drop and the reads go on), then its end inside it. */
  const runAsk = async (repo: Repo, r: DreamResult, a: Ask, prompt: string) => {
    let end: RunEnd;
    const say = (p: AskProgress) => {
      try {
        d.progress?.(repo.id, p);
      } catch (e) {
        logFailed('[dreams] an ask’s progress could not be sent', e);
      }
    };
    // An empty one first: what an earlier ask of this dream left is not this run's.
    say(NO_PROGRESS);
    const log = progressLog(say);
    try {
      end = {
        others: await dreamCall(d, {
          onLine: (line) => {
            // After Stop nothing more is said of the run.
            if (a.stop.signal.aborted) return;
            // The agent's note for Shellie and the session digests lie in the data folder: not steps of the change.
            const step =
              botAgentOf(a.model) === 'claude'
                ? claudeEvent(line, a.cwd, { quiet: [r.dataDir] })?.step
                : opencodeStep(line, a.cwd, { quiet: [r.dataDir] });
            if (step) log.step(step);
          },
          model: a.model,
          what: 'adjust',
          project: a.project,
          worktree: a.cwd,
          dataDir: r.dataDir,
          // In the repo's worktree the brain's lies beside it; in the brain's own, its `wiki/` is the place to write.
          ...(a.brain && r.brain
            ? {
                brainPagesOnly: true,
                ...(a.cwd === r.worktreePath
                  ? { brainWorktree: r.brain.worktreePath }
                  : {}),
              }
            : {}),
          prompt,
          timeoutMs: DREAM_ADJUST_TIMEOUT_MS,
          signal: a.stop.signal,
        }),
      };
    } catch (e) {
      if (e instanceof DreamStopped)
        end = { failed: ASK.stopped, stopped: true };
      else if (e instanceof DreamFailed)
        end = { failed: e.reason, stopped: false };
      else {
        logFailed('[dreams] an ask could not be run', e);
        end = { failed: ASK.finish, stopped: false };
      }
    }
    // A stopped run's last state is not sent: the page shows it as stopped.
    if (a.stop.signal.aborted) log.stop();
    else log.flush();
    a.steps = log.snapshot().steps;
    await serial(() => finishAsk(repo, a, end)).catch((e: unknown) =>
      logFailed('[dreams] an ask could not be finished', e),
    );
  };

  /** Stops the repo's ask, when one runs, and waits for its end, at most `ASK_STOP_MS`. Outside the chain. */
  const stopAsk = async (repoId: string) => {
    const a = asks.get(repoId);
    if (!a) return;
    a.stop.abort();
    await settledWithin(a.done, ASK_STOP_MS);
  };

  /**
   * The repo, the dream's folder and the commit of a proposal of the open result, for reading its changes. Before
   * any git: the record must be the dream's own (`checked`) and the commit a plain id.
   */
  const proposalSource = async (repoId: string, proposalId: string) => {
    const r = openResult(repoId);
    const p = r.proposals.find((x) => x.id === proposalId);
    if (!p) throw refuse('This dream has no such proposal');
    const { dir } = await checked(repoId, r);
    // A conflict has no commit: nothing to read.
    if (p.target === 'brain' && p.kind === 'conflict') return null;
    if (!FULL_SHA.test(p.commit)) throw refuse(MISMATCH);
    // A brain proposal's commit is in the brain: read from the brain's own folder, as the repo's from the repo's.
    const home =
      p.target === 'brain' ? brainMade(r)?.dir : repoOf(repoId)?.path;
    if (!home) throw refuse(DIFF_FAILED);
    return {
      repoPath: home,
      config: unattendedConfig(path.join(dir, 'hooks')),
      commit: p.commit,
    };
  };

  /**
   * One call with an OpenCode model, as a dream makes it, in an empty folder (a bot's model is tried so); null when the model alone answered, else the
   * fixed phrase and, when another model answered, which. The folder lies in the dreams folder, so the ledger counts
   * its usage as a dream's (never sent to the cost server).
   */
  const testCall = async (
    model: string,
    project: string,
  ): Promise<{ message: string; others?: string[] } | null> => {
    let root: string;
    try {
      await fs.mkdir(d.dreamsDir, { recursive: true });
      root = await fs.mkdtemp(path.join(d.dreamsDir, DREAM_TEST_PREFIX));
    } catch (e) {
      logFailed('[dreams] the test folder could not be made', e);
      return { message: TEST_FAILED };
    }
    try {
      const worktree = path.join(root, 'wt');
      const dataDir = path.join(root, 'data');
      let cwd: string;
      try {
        await fs.mkdir(worktree);
        await fs.mkdir(dataDir);
        cwd = await fs.realpath(worktree);
      } catch (e) {
        logFailed('[dreams] the test folder could not be made', e);
        return { message: TEST_FAILED };
      }
      const cmd = d.platform.opencodeCommand(
        undefined,
        dreamArgs(model, 'test', project),
      );
      let stdout: string;
      try {
        const base = cmd.env ?? {};
        // The folder is new: no plugin can be in it.
        const { person, run } = await prepareOpencodeRun(d, {
          cwd,
          baseEnv: base,
          guarded: true,
          skipPlugins: true,
        });
        const env = dreamEnv(base, {
          person,
          model,
          worktree: cwd,
          dataDir,
        });
        stdout = await run(
          { ...cmd, env },
          {
            cwd,
            input: DREAM_TEST_PROMPT,
            timeoutMs: DREAM_TEST_TIMEOUT_MS,
            env,
            agent: { tool: 'opencode' },
          },
        );
      } catch (e) {
        if (e instanceof UnguardedRun || e instanceof SettingsRefusal)
          return { message: e.message };
        if (programMissing(e)) return { message: 'OpenCode was not found' };
        if (timedOut(e)) return { message: 'The test timed out' };
        return { message: `${model} did not answer` };
      }
      let answered: string[];
      try {
        const session = sessionOf(stdout);
        answered = session ? await d.sessionModels(session) : [];
      } catch {
        answered = [];
      }
      if (answered.length === 0) return { message: `${model} did not answer` };
      const others = otherModels(answered, model);
      if (others.length > 0)
        return { message: 'Another model answered', others };
      return null;
    } finally {
      await removeTree(root).catch((e: unknown) =>
        logFailed('[dreams] the test folder could not be removed', e),
      );
    }
  };

  const usageNow = async (project: string): Promise<DreamUsage> => {
    try {
      return await d.usage(project);
    } catch (e) {
      logFailed('[dreams] today’s usage could not be read', e);
      return { day: '', tokens: 0, eur: null };
    }
  };

  const status = (project: string) => {
    try {
      return d.scheduler()?.status(project) ?? null;
    } catch (e) {
      logFailed('[dreams] the scheduler status could not be read', e);
      return null;
    }
  };

  /**
   * Undo puts a proposal back to its newest kept adjustment's `before` and marks that row undone (Redo can put
   * the change back); redo puts the newest undone row's `after` back and refuses a dropped proposal.
   */
  const stepAdjustment = (
    repoId: string,
    proposalId: string,
    dir: 'undo' | 'redo',
  ) => {
    const undo = dir === 'undo';
    const label = undo ? ASK.undo : ASK.redo;
    return serial(() =>
      phrased(label, async () => {
        started();
        const r = openResult(repoId);
        const p = r.proposals.find((x) => x.id === proposalId);
        if (!p) throw refuse('This dream has no such proposal');
        if (!undo && p.dropped) throw refuse(ASK.dropped);
        if (isTaken(r, p)) throw refuse(NOT_CHANGEABLE);
        if (asks.has(repoId)) throw refuse(ASK.busy);
        const list = p.adjustments ?? [];
        const at = undo ? undoAt(list) : redoAt(list);
        const to = undo ? list[at]?.before : list[at]?.after;
        if (!to) throw refuse(undo ? ASK.noUndo : ASK.noRedo);
        const { dir, worktree } = await checked(repoId, r);
        if (!(await workable(r, p, dir, worktree))) throw refuse(ASK.gone);
        if (!FULL_SHA.test(to.commit)) throw refuse(MISMATCH);
        // The branch first: a state the branch cannot be built with is not stored.
        await putBack(r, p, label, to.commit);
        await d.store.updateResult(repoId, r.id, (x) => {
          const target = x.proposals.find((y) => y.id === p.id);
          if (!target) return;
          target.commit = to.commit;
          target.files = to.files;
          target.title = to.title;
          target.why = to.why;
          // Skipped for the page it was: tried again on the next Add to the brain.
          if (target.skipped) delete target.skipped;
          target.adjustments = list.map((y, i) =>
            i === at ? { ...y, undone: undo } : y,
          );
          if (undo) x.adjustFailed = null;
        });
        d.broadcast();
      }),
    );
  };

  const handlers: DreamHandlers = {
    'dream:get': (connectionId) =>
      phrased('Dreams could not be read', async (): Promise<DreamView> => {
        const project = projectOf(connectionId);
        const settings = dreamingOf(d.settings.get().dreaming, project);
        const usage = await usageNow(project);
        const by = d.dreamsWith(project);
        const st = status(project);
        // The project's repos, and a repo without a project that still has something to review.
        const shown = d.repos().flatMap((r) => {
          if (r.connectionId === project) return [{ r, orphan: false }];
          if (r.connectionId !== null) return [];
          const state = d.store.repo(r.id);
          return state.result || state.opened ? [{ r, orphan: true }] : [];
        });
        const repos = await Promise.all(
          shown.map(async ({ r, orphan }) => ({
            id: r.id,
            name: r.name,
            ...(orphan ? { orphan } : {}),
            suggestedFolders: (await fs
              .lstat(path.join(r.path, '.apm'))
              .then((x) => x.isDirectory())
              .catch(() => false))
              ? ['.apm']
              : [],
            newSessions: st?.newSessions[r.id] ?? 0,
            state: d.store.repo(r.id),
          })),
        );
        const ids = new Set(repos.map((r) => r.id));
        const brains = Object.fromEntries(
          repos.map((r) => {
            const b = r.orphan ? null : d.brainOf(r.id);
            return [r.id, b ? { id: b.id, name: b.name } : null];
          }),
        );
        return {
          settings,
          with: by,
          usage,
          waiting: st?.wait ?? null,
          next: st?.next ?? null,
          running: st?.running ?? null,
          switchedOff: d.store.switchedOff(project),
          repos,
          brains,
          brainNotice:
            settings.enabled &&
            !d.settings.get().dreamBrainNoticeSeen &&
            repos.some(
              (r) =>
                brains[r.id] &&
                settings.repos[r.id]?.on &&
                !settings.repos[r.id].brain,
            ),
          journal: d.store.journal().filter((e) => ids.has(e.repoId)),
        };
      }),

    'dream:save': (connectionId, next, acknowledged) =>
      phrased(SETTINGS_FAILED, async () => {
        const project = projectOf(connectionId);
        const parsed = DreamingSettingsSchema.safeParse(next);
        if (!parsed.success) throw refuse('These dream settings are not valid');
        const home = new Map(d.repos().map((r) => [r.id, r.connectionId]));
        // A repo Shellie no longer knows is dropped; one of another project (or of none) is refused.
        const named = Object.entries(parsed.data.repos).filter(([id]) =>
          home.has(id),
        );
        if (named.some(([id]) => home.get(id) !== project))
          throw refuse('A repo of another project cannot dream here');
        const { before, after: saved } = await saveDreaming(project, (prev) => {
          const merged: DreamingSettings = {
            ...parsed.data,
            enabled: prev.enabled,
            repos: Object.fromEntries(named),
          };
          if (
            prev.enabled &&
            widens(prev, merged, d.brainOf) &&
            acknowledged !== true
          )
            throw refuse('Confirm the change first');
          // While dreaming is off nothing is sent: switching on is confirmed with every tick in its sentence.
          return narrowed(confirmedBrains(merged));
        });
        const wasOn = before.enabled;
        // As `dream:switchOff`: no more calls once dreaming is off or the running dream's repo is unticked.
        const running = status(project)?.running ?? null;
        if (wasOn && !saved.enabled)
          event('dream.switched_off', { by: 'narrowed' });
        if (
          (wasOn && !saved.enabled) ||
          (running && saved.repos[running.repoId]?.on !== true)
        )
          d.scheduler()?.stopDream(project);
        // What a repo failed for says nothing of its new folders: it dreams again by itself. (Its state is loaded once
        // the scheduler started.) The settings are saved whatever comes of this.
        if (d.scheduler())
          for (const [id, r] of Object.entries(saved.repos)) {
            const was = before.repos[id]?.folders;
            if (
              was &&
              d.store.repo(id).failures > 0 &&
              (was.length !== r.folders.length ||
                was.some((f) => !r.folders.includes(f)))
            )
              await d.store
                .forgetFailures(id)
                .catch((e: unknown) =>
                  logFailed(
                    '[dreams] the failures of a repo were not forgotten',
                    e,
                  ),
                );
          }
        d.broadcast();
        return saved;
      }),

    'dream:switchOn': (connectionId, acknowledged) =>
      phrased(SETTINGS_FAILED, async () => {
        const project = projectOf(connectionId);
        const reason = canSwitchOn(
          dreamingOf(d.settings.get().dreaming, project),
        );
        if (reason)
          throw refuse(`Dreaming cannot be switched on yet: ${reason}`);
        const by = d.dreamsWith(project);
        if (by === null) throw refuse('This project has no brain here');
        if (by.held) throw refuse(DREAMS_NOT_ON_CODEX);
        if (by.model === null)
          throw refuse("Choose a model in the brain's settings first");
        if (acknowledged !== true) throw refuse('Tick the box first');
        let on: DreamingSettings | null = null;
        await started().switchOn(project, async () => {
          ({ after: on } = await saveDreaming(project, (cur) => {
            // Checked again as the write runs: a save queued meanwhile may have changed the settings.
            const again = canSwitchOn(cur);
            if (again)
              throw refuse(`Dreaming cannot be switched on yet: ${again}`);
            return { ...confirmedBrains(cur), enabled: true };
          }));
        });
        if (on) event('dream.enabled', enabledProps(on, by.model));
        d.broadcast();
        return dreamingOf(d.settings.get().dreaming, project);
      }),

    'dream:switchOff': (connectionId) =>
      phrased(SETTINGS_FAILED, async () => {
        const project = projectOf(connectionId);
        const { before, after: saved } = await saveDreaming(project, (cur) => ({
          ...cur,
          enabled: false,
        }));
        if (before.enabled) event('dream.switched_off', { by: 'owner' });
        // Switched off means no model calls: a dream of the project that runs now stops too.
        d.scheduler()?.stopDream(project);
        d.broadcast();
        return saved;
      }),

    'dream:brainNoticeSeen': async () => {
      if (d.settings.get().dreamBrainNoticeSeen) return;
      await phrased(SETTINGS_FAILED, () =>
        d.settings.update((cur) => ({ ...cur, dreamBrainNoticeSeen: true })),
      );
      d.broadcast();
    },

    // The scheduler decides, as for its own checks, and sends `dream:changed` when a dream starts or ends.
    'dream:now': (repoId) =>
      phrased('The dream could not be started', () =>
        started().dreamNow(repoId),
      ),

    'dream:stop': async (connectionId) => {
      if (typeof connectionId === 'string')
        d.scheduler()?.stopDream(connectionId);
    },

    'dream:drop': (repoId, proposalId, dropped) =>
      serial(() =>
        phrased('The dream could not be saved', async () => {
          started();
          const r = openResult(repoId);
          const p = r.proposals.find((x) => x.id === proposalId);
          if (!p) throw refuse('This dream has no such proposal');
          if (isTaken(r, p)) throw refuse(NOT_CHANGEABLE);
          await d.store.setDropped(repoId, proposalId, dropped === true);
          d.broadcast();
        }),
      ),

    'dream:adjust': (repoId, proposalId, ask, quote) =>
      serial(() =>
        phrased(ASK.start, async () => {
          // Trimmed and bounded here, whatever the renderer sent.
          const text = typeof ask === 'string' ? ask.trim() : '';
          if (text === '') throw refuse(ASK.empty);
          if (text.length > DREAM_ASK_MAX) throw refuse(ASK.long);
          const about =
            typeof quote === 'string'
              ? quote.trim().slice(0, DREAM_QUOTE_MAX).trim()
              : '';
          started();
          const r = openResult(repoId);
          const p = r.proposals.find((x) => x.id === proposalId);
          if (!p) throw refuse('This dream has no such proposal');
          const brain = p.target === 'brain';
          // A conflict has no page to change: the owner settles it in the brain.
          if (brain && p.kind === 'conflict') throw refuse(ASK.conflict);
          if (p.dropped) throw refuse(ASK.dropped);
          if (isTaken(r, p)) throw refuse(NOT_CHANGEABLE);
          if (asks.has(repoId)) throw refuse(ASK.running);
          const repo = repoOf(repoId);
          if (!repo) throw refuse(ASK.start);
          // On the brain's model, as a dream: after a switch-off for another model's answer no ask runs on it.
          const s =
            repo.connectionId === null
              ? null
              : dreamingOf(d.settings.get().dreaming, repo.connectionId);
          let folders = brain ? brainFoldersOf(repo) : foldersOf(repo);
          if (!s || repo.connectionId === null || folders.length === 0)
            throw refuse(ASK.notSetUp);
          if (d.store.switchedOff(repo.connectionId))
            throw refuse(ASK.switchedOff);
          const by = d.dreamsWith(repo.connectionId);
          if (by?.held) throw refuse(DREAMS_NOT_ON_CODEX);
          const model = by?.model ?? null;
          if (model === null) throw refuse(ASK.noModel);
          // Looked through again, whatever was found before: a run is about to work there.
          walked.delete(r.worktreePath);
          if (r.brain) walked.delete(r.brain.worktreePath);
          // Before any git: the record must be the dream's own, and its worktree there to work in. A brain proposal's
          // run starts in the repo's worktree when it is there (to check pages against the code), else in the brain's.
          const { dir, worktree } = await checked(repoId, r);
          if (!(await workable(r, p, dir, worktree))) throw refuse(ASK.gone);
          const cwd =
            brain && worktree !== 'live' && r.brain
              ? r.brain.worktreePath
              : r.worktreePath;
          if (!FULL_SHA.test(p.commit)) throw refuse(MISMATCH);
          if (!brain) {
            // As in a dream: a folder that is a link is not its to change.
            const { open, linked } = await openFolders(
              runIn(
                d.git,
                repo.path,
                unattendedConfig(path.join(dir, 'hooks')),
              ),
              r.baseSha,
              folders,
            );
            if (open.length === 0)
              throw new PrivateMessageError(
                linkNotes({ linkedFolders: linked }).join(' '),
                'The allowed folders are links; they are not named',
              );
            folders = open;
          }
          // The agent reads every kept proposal as it stands, and nothing an earlier run left.
          await putBack(r, p, ASK.start);
          await fs.rm(path.join(r.dataDir, 'adjust.json'), { force: true });
          const inBrain = brainMade(r);
          const a: Ask = {
            dreamId: r.id,
            proposalId: p.id,
            ask: text,
            ...(about === '' ? {} : { quote: about }),
            project: repo.connectionId,
            model,
            folders,
            brain,
            cwd,
            trees: [
              ...(worktree === 'live'
                ? [{ wt: r.worktreePath, home: repo.path, brain: false }]
                : []),
              ...(inBrain && r.brain && (await brainLive(r, dir)) === 'live'
                ? [
                    {
                      wt: r.brain.worktreePath,
                      home: inBrain.dir,
                      brain: true,
                    },
                  ]
                : []),
            ],
            stop: new AbortController(),
            startedAt: now(),
            steps: [],
            done: Promise.resolve(),
          };
          const prompt = adjustPrompt({
            dataDir: r.dataDir,
            folders,
            ...(brain && r.brain
              ? {
                  brain: {
                    dir: r.brain.worktreePath,
                    note: r.brain.note,
                    name: r.brain.brainName,
                  },
                  noRepo: cwd !== r.worktreePath,
                }
              : {}),
            proposal: { title: p.title, why: p.why, files: p.files },
            ask: a.ask,
            quote: a.quote,
            // What stands: an undone change is not part of the proposal, a stopped or failed ask left nothing.
            earlier: (p.adjustments ?? [])
              .filter((x) => !x.undone && !askEndedBadly(x))
              .map((x) => ({ ask: x.ask, note: x.note, changed: x.changed })),
          });
          await d.store.updateResult(repoId, r.id, (x) => {
            x.adjusting = {
              proposalId: a.proposalId,
              ask: a.ask,
              ...(a.quote === undefined ? {} : { quote: a.quote }),
              startedAt: a.startedAt,
            };
            x.adjustFailed = null;
            // A run of this proposal that was stopped or could not finish: this ask takes its row's place.
            const target = x.proposals.find((y) => y.id === p.id);
            if (target?.adjustments)
              target.adjustments = target.adjustments.filter(
                (y) => !askEndedBadly(y),
              );
          });
          asks.set(repoId, a);
          askRuns++;
          for (const { wt } of a.trees) {
            written.add(wt);
            walked.delete(wt);
          }
          a.done = runAsk(repo, r, a, prompt);
          d.broadcast();
        }),
      ),

    // The run ends and the result says so (`dream:changed`); nothing to do when none runs.
    'dream:adjustStop': async (repoId) => {
      const a = asks.get(repoId);
      if (a) {
        a.stop.abort();
        return;
      }
      await serial(() =>
        phrased('The dream could not be saved', async () => {
          // An ask that started while this waited.
          const late = asks.get(repoId);
          if (late) {
            late.stop.abort();
            return;
          }
          // No run, but the result still names one (its end could not be saved): cleared, as stopped.
          if (!d.scheduler()) return;
          const r = d.store.repo(repoId).result;
          const left = r?.adjusting;
          if (!r || !left) return;
          await d.store.updateResult(repoId, r.id, (x) =>
            endAsk(x, left, {
              outcome: 'stopped',
              at: new Date(now()).toISOString(),
            }),
          );
          d.broadcast();
        }),
      );
    },

    'dream:adjustUndo': (repoId, proposalId) =>
      stepAdjustment(repoId, proposalId, 'undo'),

    'dream:adjustRedo': (repoId, proposalId) =>
      stepAdjustment(repoId, proposalId, 'redo'),

    'dream:discard': async (repoId) => {
      // An ask being worked on stops first; its end runs in the chain, so it is waited for outside it.
      await stopAsk(repoId);
      return serial(() =>
        phrased('The dream could not be saved', async () => {
          started();
          const r = openResult(repoId);
          if (asks.has(repoId)) throw refuse(ASK.busy);
          await discard(repoId, r, (await checked(repoId, r)).dir);
        }),
      );
    },

    'dream:toBrain': (repoId) =>
      serial(() =>
        phrased(TO_BRAIN.failed, async () => {
          started();
          const startedAt = new Date(now()).toISOString();
          const r = openResult(repoId);
          if (asks.has(repoId)) throw refuse(ASK.busy);
          if (!r.brain || r.brain.done) throw refuse(PART_DONE);
          const repo = repoOf(repoId);
          if (!repo) throw refuse(TO_BRAIN.failed);
          // Before any git or removal: the record must be the dream's own.
          const { dir } = await checked(repoId, r);
          let out = { added: [] as string[], skipped: [] as string[] };
          // Nothing waits when every proposal not added was dropped: the press only closes the brain's side.
          if (brainWaiting(r).length > 0) {
            try {
              out = await addToBrain(
                {
                  git: d.git,
                  brains: d.brains,
                  now,
                  afterCommit: d.afterBrainCommit,
                },
                r,
                repo.name,
              );
            } catch (e) {
              event(
                'dream.to_brain',
                toBrainProps(
                  e instanceof ToBrainRefused
                    ? toBrainOutcome(e.message)
                    : 'failed',
                ),
              );
              if (e instanceof ToBrainRefused) throw refuse(e.message);
              throw e;
            }
            const added = new Set(out.added);
            const skipped = new Set(out.skipped);
            event(
              'dream.to_brain',
              toBrainProps('added', {
                added: out.added.length,
                skipped: out.skipped.length,
                conflicts: r.proposals.filter(
                  (p) =>
                    p.target === 'brain' &&
                    p.kind === 'conflict' &&
                    added.has(p.id),
                ).length,
              }),
            );
            await d.store.updateResult(repoId, r.id, (x) => {
              for (const p of x.proposals)
                if (added.has(p.id)) p.skipped = false;
                else if (skipped.has(p.id)) p.skipped = true;
            });
          }
          const cur = openResult(repoId);
          if (cur.brain && brainWaiting(cur).length === 0) {
            const counts = brainCounts(cur).brain ?? { added: 0, skipped: 0 };
            await d.store.updateResult(repoId, r.id, (x) => {
              if (x.brain)
                x.brain.done = { at: new Date(now()).toISOString(), ...counts };
            });
            // In the brain the dream wrote to, whatever brain the repo has now.
            recordRun(d.runs, {
              brainId: cur.brain.brainId,
              channel: 'dreams',
              outcome: counts.added > 0 ? 'changed' : 'nothing',
              startedAt,
              byHand: true,
              counts: { added: counts.added, skipped: counts.skipped },
            });
            await closeIfDone(repoId, openResult(repoId), dir);
          }
          d.broadcast();
          return { added: out.added.length, skipped: out.skipped.length };
        }),
      ),

    'dream:openAsTask': (repoId) =>
      serial(() =>
        phrased(OPEN_FAILED, async () => {
          started();
          const r = openResult(repoId);
          if (asks.has(repoId)) throw refuse(ASK.busy);
          // Before any git or removal: the record must be the dream's own.
          const { dir, worktree } = await checked(repoId, r);
          if (r.repoDone) throw refuse(PART_DONE);
          const kept = keptOf(r);
          const dropped = r.proposals.filter((p) => p.dropped);
          if (kept.length === 0) {
            // Brain proposals still wait: they stay for Add to the brain.
            if (!brainOpen(r)) await discard(repoId, r, dir);
            throw refuse('Nothing left to open');
          }
          const from = repoOf(repoId);
          if (!from) throw refuse(OPEN_FAILED);
          await refuseLinks(from, kept, dir, OPEN_FAILED);
          // A second call after a failed removal finds the branch built already. Without a live worktree there is
          // nothing to build in: it goes on only when the branch is built.
          if (!(await built(r, kept, dir))) {
            if (worktree !== 'live') throw refuse(OPEN_FAILED);
            await rebuild(repoTree(r), kept);
          }
          const opened = {
            dreamId: r.id,
            branch: r.branch,
            at: new Date(now()).toISOString(),
            kept: kept.length,
            titles: kept.map((p) => p.title),
            proposals: kept.map((p) => ({
              title: p.title,
              why: p.why,
              files: p.files,
              evidence: p.evidence,
              ...(p.way ? { way: p.way } : {}),
            })),
          };
          if (brainOpen(r)) {
            // The brain's side still waits: the dream stays open, its worktree goes so a task can check the branch
            // out. The rest goes when the dream closes.
            const repo = repoOf(repoId);
            if (!repo) throw refuse(OPEN_FAILED);
            await dropWorktree(d.git, repo.path, r.worktreePath);
            await d.git.worktreePrune(repo.path).catch(() => undefined);
            if (await pathExists(r.worktreePath)) throw refuse(OPEN_FAILED);
            await d.store.updateResult(repoId, r.id, (x) => {
              x.repoDone = { as: 'task', branch: r.branch };
            });
            await d.store.setOpened(repoId, opened);
            d.broadcast();
            return { branch: r.branch };
          }
          // The branch stays for the task; the worktree and the data go.
          await removeResult(r, dir, false, OPEN_FAILED);
          await d.store.reject(repoId, dropped);
          await d.store.closeJournal(repoId, r.id, {
            as: 'task',
            kept: kept.length,
            dropped: dropped.length,
            taskName: null,
            ...brainCounts(r),
          });
          // The result goes and its branch is remembered in one write: until a task is made from it (also after a
          // restart), Dreams offers to make it.
          await d.store.openedAsTask(repoId, opened);
          event(
            'dream.result',
            resultProps(r, kept.length, dropped.length, 'task'),
          );
          d.broadcast();
          return { branch: r.branch };
        }),
      ),

    'dream:leaveBranch': (repoId) =>
      serial(() =>
        phrased('The dream could not be saved', async () => {
          started();
          if (!d.store.repo(repoId).opened) throw refuse(NO_OPENED);
          // Only the record: the branch is the owner's now and is never deleted here.
          await d.store.setOpened(repoId, null);
          d.broadcast();
        }),
      ),

    // Read-only git in a known repo's own tree: no file-system walk, the folder checked by the settings' schema first.
    'dream:folderExists': (repoId, folder) =>
      phrased('The folder could not be checked', async () => {
        if (!DreamRepoSchema.shape.folders.element.safeParse(folder).success)
          throw refuse('This is not a folder a dream may change');
        const repo = repoOf(repoId);
        if (!repo) throw refuse('Unknown repo');
        const c = configFlags([
          ...unattendedConfig(path.join(d.dreamsDir, '.no-hooks')),
          'core.ignorecase=false',
        ]);
        const to = await folderLink(
          (args) =>
            d.git.run(repo.path, [...c, ...args], {
              timeoutMs: DREAM_READ_TIMEOUT_MS,
            }),
          'HEAD',
          folder,
        ).catch(() => undefined);
        if (to !== undefined) return { link: to };
        const out = await d.git
          .run(
            repo.path,
            [
              ...c,
              '--literal-pathspecs',
              'ls-tree',
              '-z',
              '--name-only',
              'HEAD',
              '--',
              folder,
            ],
            { timeoutMs: DREAM_READ_TIMEOUT_MS },
          )
          .catch((e: unknown) => {
            // No HEAD yet, or git failed: no warning rather than a wrong one.
            logFailed('[dreams] a folder could not be checked', e);
            return null;
          });
        return out === null || out.split('\0').includes(folder);
      }),

    // Reads: not one after another with the changes, and answered before the scheduler started.
    'dream:diff': (repoId, proposalId, askAt) =>
      phrased(DIFF_FAILED, async () => {
        const src = await proposalSource(repoId, proposalId);
        if (!src) return [];
        if (askAt === undefined)
          return proposalDiff(d.git, src.repoPath, src.config, src.commit);
        // One ask's own change: from the proposal as it was before it to what it left.
        const asked = openResult(repoId)
          .proposals.find((x) => x.id === proposalId)
          ?.adjustments?.find((x) => x.at === askAt);
        const from = asked?.before?.commit;
        const to = asked?.after?.commit;
        if (!from || !to || !FULL_SHA.test(from) || !FULL_SHA.test(to))
          throw refuse(DIFF_FAILED);
        return proposalDiff(d.git, src.repoPath, src.config, to, from);
      }),

    'dream:file': (repoId, proposalId, file) =>
      phrased(DIFF_FAILED, async () => {
        const src = await proposalSource(repoId, proposalId);
        const texts =
          src && typeof file === 'string'
            ? await proposalFile(
                d.git,
                src.repoPath,
                src.config,
                src.commit,
                file,
              )
            : null;
        if (!texts) throw refuse('This proposal does not change that file');
        return texts;
      }),
  };

  const taskLink: DreamTaskLink = {
    opened(dreamId, repoId, branch) {
      const o = d.store.repo(repoId).opened;
      return o !== null && o.dreamId === dreamId && o.branch === branch;
    },
    briefing(dreamId, repoId) {
      const o = d.store.repo(repoId).opened;
      return o?.dreamId === dreamId && o.proposals && o.proposals.length > 0
        ? dreamBriefing(o.proposals, o.branch)
        : null;
    },
    async taskCreated(dreamId, repoId, taskName) {
      if (d.store.repo(repoId).opened?.dreamId !== dreamId) return;
      await d.store.taskMade(repoId, dreamId, taskName);
      d.broadcast();
    },
  };

  const repoRemoved = async (repo: Repo): Promise<void> => {
    // An ask about its open result stops first (its end runs in the chain).
    await stopAsk(repo.id).catch(() => undefined);
    return serial(async () => {
      const s = d.scheduler();
      await s
        ?.stopDreamOf(repo.id, REMOVED_STOP_MS)
        .catch((e: unknown) =>
          logFailed('[dreams] the dream of a removed repo did not end', e),
        );
      // The store is loaded once the scheduler started; before, the next launch's sweep forgets the repo.
      if (s) {
        const r = d.store.repo(repo.id).result;
        if (r) {
          await checked(repo.id, r)
            .then(({ dir }) =>
              removeResult(
                r,
                dir,
                true,
                'The dream could not be removed',
                repo,
              ),
            )
            .catch((e: unknown) =>
              logFailed('[dreams] a removed repo’s dream was not removed', e),
            );
          await closeDiscarded(repo.id, r).catch((e: unknown) =>
            logFailed('[dreams] journal', e),
          );
        }
        // `opened` goes with the state; its branch is the owner's and stays.
        await d.store
          .forgetRepo(repo.id)
          .catch((e: unknown) =>
            logFailed('[dreams] a removed repo was not forgotten', e),
          );
      }
      // Every block that names the repo loses it (its own project's; an older one's when it moved meanwhile).
      for (const [project, block] of Object.entries(
        d.settings.get().dreaming.projects,
      )) {
        if (!(repo.id in block.repos)) continue;
        const saved = await saveDreaming(project, (cur) => {
          const { [repo.id]: _gone, ...repos } = cur.repos;
          return narrowed({ ...cur, repos });
        }).catch((e: unknown) => {
          logFailed('[dreams] a removed repo stays in the dream settings', e);
          return null;
        });
        if (saved?.before.enabled && !saved.after.enabled) {
          event('dream.switched_off', { by: 'narrowed' });
          s?.stopDream(project);
        }
      }
      d.broadcast();
    });
  };

  const publish: DreamApi['publish'] = (repoId, send) =>
    serial(() =>
      phrased(PUBLISH_FAILED, async () => {
        started();
        const r = openResult(repoId);
        if (asks.has(repoId)) throw refuse(ASK.busy);
        const repo = repoOf(repoId);
        if (!repo) throw refuse(PUBLISH_FAILED);
        // Before any git or removal: the record must be the dream's own.
        const { dir, worktree } = await checked(repoId, r);
        if (r.repoDone) throw refuse(PART_DONE);
        // The push and its secret check run in the dream's own worktree.
        if (worktree !== 'live') throw refuse(PUBLISH_FAILED);
        const kept = keptOf(r);
        const dropped = r.proposals.filter((p) => p.dropped);
        if (kept.length === 0) throw refuse('Nothing left to push');
        await refuseLinks(repo, kept, dir, PUBLISH_FAILED);
        if (!(await built(r, kept, dir)))
          await rebuild(repoTree(r), kept, PUBLISH_FAILED);
        const sent = await send({
          repoPath: repo.path,
          worktreePath: r.worktreePath,
          branch: r.branch,
          baseSha: r.baseSha,
          kept: kept.map((p) => ({
            title: p.title,
            why: p.why,
            files: p.files,
          })),
        });
        // Recorded first: the branch (and the pull request) exist now, whatever fails after this. A failure in
        // these writes leaves the result open, and the next press finds the pushed branch and the pull request.
        if (brainOpen(r)) {
          // The brain's side still waits: the dream stays open until it is added or discarded.
          await d.store.updateResult(repoId, r.id, (x) => {
            x.repoDone = {
              as: sent.as,
              branch: r.branch,
              ...(sent.as === 'pr' ? { pr: sent.pr } : {}),
            };
          });
          d.broadcast();
          return { ...sent, branch: r.branch };
        }
        await d.store.reject(repoId, dropped);
        await d.store.closeJournal(repoId, r.id, {
          as: sent.as,
          kept: kept.length,
          dropped: dropped.length,
          taskName: null,
          branch: r.branch,
          ...(sent.as === 'pr' ? { pr: sent.pr } : {}),
          ...brainCounts(r),
        });
        await d.store.setResult(repoId, null);
        // The branch is on the remote: the local one goes with the worktree and the data. Best effort: what a
        // locked file keeps here, the sweep at the next launch removes (no open result names it any more).
        await removeResult(r, dir, true, PUBLISH_FAILED).catch(() => undefined);
        event(
          'dream.result',
          resultProps(r, kept.length, dropped.length, sent.as),
        );
        d.broadcast();
        return { ...sent, branch: r.branch };
      }),
    );

  const projectsChanged = (): Promise<void> =>
    serial(async () => {
      const s = d.scheduler();
      const existing = d.projects();
      const before = d.settings.get().dreaming;
      const after = await d.settings
        .updateDreaming((cur) => pruneDreaming(cur, d.repos(), existing))
        .then(
          (x) => x.dreaming,
          (e: unknown) => {
            logFailed('[dreams] the dream settings were not pruned', e);
            return null;
          },
        );
      if (after) {
        for (const [project, was] of Object.entries(before.projects))
          if (was.enabled && !after.projects[project]?.enabled)
            event('dream.switched_off', { by: 'narrowed' });
        // A dream of a repo that left its project's block, or of a project that is gone or off, stops. Asked of
        // the scheduler's own record: the repo may be another project's by now.
        const running = s?.runningDream() ?? null;
        const block = running ? after.projects[running.project] : undefined;
        if (
          running &&
          (!block?.enabled || block.repos[running.repoId]?.on !== true)
        )
          s?.stopDream(running.project);
      }
      // The store is loaded once the scheduler started.
      if (s)
        for (const p of d.store.switchedOffProjects())
          if (!existing.includes(p))
            await d.store
              .setSwitchedOff(p, null)
              .catch((e: unknown) =>
                logFailed('[dreams] a removed project’s notice stays', e),
              );
      d.broadcast();
    });

  const testModel: DreamApi['testModel'] = async (model, project) => {
    const listed = async (fresh: boolean) =>
      (await d.models.get(fresh))?.includes(model) ?? false;
    if (
      !isOpencodeModel(model) ||
      !((await listed(false)) || (await listed(true)))
    )
      return { message: `${model} is not available in OpenCode` };
    const failure = await testCall(model, project);
    return failure ? { message: failure.message } : null;
  };
  const holding = (repo: Pick<Repo, 'id' | 'name'>): string | null => {
    if (d.scheduler()?.runningDream()?.repoId === repo.id)
      return `A dream is running on ${repo.name}. Let it end or stop it first.`;
    const st = d.store.repo(repo.id);
    if (st.result || st.opened)
      return `${repo.name} has a dream whose branch is in its folder. Finish or discard the dream first.`;
    return null;
  };
  const stopFor = async (repoId: string): Promise<boolean> => {
    const s = d.scheduler();
    if (!s) return true;
    await s.stopDreamOf(repoId, REMOVED_STOP_MS).catch(() => undefined);
    return s.runningDream()?.repoId !== repoId;
  };
  return {
    handlers,
    taskLink,
    repoRemoved,
    holding,
    stopFor,
    testModel,
    publish,
    projectsChanged,
  };
}
