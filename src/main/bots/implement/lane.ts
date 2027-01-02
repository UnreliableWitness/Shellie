import { existsSync } from 'node:fs';
import { sameName } from '../../../shared/text';
import { openAsked } from '../../../shared/botAsked';
import {
  holdsLane,
  isOpenBuild,
  isUnbilled,
  personHas,
  type Build,
} from '../../../shared/botBuild';
import { whyNoOpencode, type AgentProbe } from '../../../shared/agents';
import { BUILD_REFUSALS, finishWaitsWords } from '../../../shared/buildView';
import type { BudgetStop } from '../../../shared/unattended';
import type { NotBuilt } from '../../../shared/botImplement';
import { isBotModel, whyNoBuild, type BotPage } from '../../../shared/bots';
import { errorMessage } from '../../../shared/errors';
import type { Repo, Task } from '../../../shared/types';
import { activeWorkspaces, taskConnectionId } from '../../../shared/workspaces';
import { samePath } from '../../paths';
import { setupWaits } from '../../services/commandsFor';
import { buildUnreadHere, type TaskServices } from '../../tasks/taskServices';
import type { UsageStore } from '../../usage/UsageStore';
import type { Room } from '../ceiling';
import type { Outbound } from '../outbound';
import type { BuildBlock } from '../scheduler';
import type { BuildTeller } from './buildLive';
import type { BuildStore } from './BuildStore';
import type { ImplementDeps } from './clear';
import { isUnsettled, type Builder } from './handOver';
import { stepCounter, type ImplementEvent } from './implementTelemetry';
import type { ItemDeps } from './item';
import { createLaneActs } from './laneActs';
import { createLaneAsked, type AskedPulls } from './laneAsked';
import { createLaneEnds, type End } from './laneEnds';
import type { TaskRemoval } from './laneTasks';
import { taskBlocked, type RepositoryPlaces } from './look';
import { pluginBlock } from './opencodePlugins';
import { advance, type PipelineSteps, type StopFor } from './pipeline';
import type { PushUrls } from './pushPlace';
import {
  homesThatFailed,
  setupMarkOf,
  setupRest,
  type SetupRest,
} from './setupFails';
import { namedWork } from './steps';
import { tellChanges } from './tellChanges';
import { countUsed } from './used';

/**
 * When the Implementer builds on this computer: one build at a time over all projects, beside the bots' short runs
 * (`scheduler.ts`). It knows nothing of how a step is done (`steps.ts`), nor of what comes next (`pipeline.ts`).
 *
 *   begin   a check came to clear and its item is taken: the only way in for a new build
 *   tick    every minute: the build goes on when the bot's conditions allow
 *   stop    ends the agent; the build waits with all it has, and goes on at a later tick
 *
 * What an end has to do on the item is tried again until the tracker answers (`laneEnds.ts`). After a start and after such a
 * failure the item tags and the builds are first made to agree (`putRight`), before anything goes on.
 */
export type LaneDeps = {
  builds: BuildStore;
  steps: PipelineSteps;
  services: Pick<
    TaskServices,
    'ops' | 'setup' | 'pulls' | 'summaryOf' | 'addHours' | 'commandsFor'
  >;
  tasks: () => Task[];
  repos: () => Repo[];
  /** The projects this computer has bots for. */
  projects: () => string[];
  /** `createLaneTasks`. */
  removeTask: (task: Task) => Promise<TaskRemoval>;
  setupAgain: (task: Task) => Promise<void>;
  /** The wiring's `itemDeps` and `putRight`. */
  item: (
    project: string,
  ) => Promise<
    ItemDeps & ImplementDeps & RepositoryPlaces & { pushUrls: PushUrls }
  >;
  /** `silent`: the builds that are stuck and may not say so on their item now. */
  putRight: (project: string, silent: string[]) => Promise<Build[]>;
  /** Whether the project's connection is still in Shellie. Without it nothing can be said on its items any more. */
  connected: (project: string) => boolean;
  /** `BotScheduler.buildBlock`. */
  blocked: (
    build: Pick<Build, 'project' | 'bot' | 'model' | 'practising'>,
  ) => Promise<BuildBlock | null>;
  /** Whether the monthly budget the model is paid from stops work no person asked for: asked before an item is taken. */
  budgetStops?: (model: string | null) => BudgetStop | null;
  modelOf: (project: string, bot: string) => string | null;
  /** Whether a person lets the bot open the pull requests of this kind of work by itself (`opensNow`). */
  opensItself: (build: Build) => Promise<boolean>;
  /** Since when a person lets the bot answer comments on its pull requests, on this computer; null when they do not. */
  answersSince: (project: string, bot: string) => string | null;
  askedPulls: (project: string) => AskedPulls | null;
  /** What a pull request's text goes through before others can read it. */
  outbound: (project: string) => Outbound;
  /** When a person or an agent last did something in the task; null when that is not known. */
  activeAt: (taskId: string) => number | null;
  /** Whether the person's OK on this computer covers building, with this model or the bot's own. */
  mayBuild: (project: string, bot: BotPage, model?: string) => boolean;
  room: (build: Pick<Build, 'project' | 'bot'>) => Room;
  usage: Pick<UsageStore, 'setBillable'>;
  /** The OpenCode of this computer; null while that is not known. */
  opencode: () => AgentProbe | null;
  /** `StepsDeps.root`. */
  root: string;
  /** Ends every process with this mark of an agent call (`BuildRound.mark`) or of a run of the tests (`testMark`). */
  endMarked: (mark: string, of: 'agent' | 'tests') => Promise<void>;
  event?: ImplementEvent;
  /** Told what goes on, for the pages. */
  live?: BuildTeller;
  changed: () => void;
  /** `TELL_USE_MS` when not given: a test need not wait it out. */
  tellUseMs?: number;
  now: () => number;
  every: (ms: number, fn: () => Promise<void>) => () => void;
};

const LANE_TICK_MS = 60_000;
/** How often a build under way looks whether a person stopped its bot. */
const WATCH_MS = 10_000;
const MINUTE = 60_000;
/** Before a build is tried again after a failure of this computer; longer after the second in a row. */
const RETRY_MS = 10 * MINUTE;
/** The same when a limit ended it while its own still has room: that of the subscription, which says no more. */
const LIMIT_RETRY_MS = 30 * MINUTE;
/** A timer that fires so long after Shellie heard of a sleep: the computer is awake, and nobody told. */
const SLEPT_MS = 5 * MINUTE;
/** A pause a person may have forgotten, while the build in it keeps every other one from starting. */
const LONG_PAUSE_MS = 60 * MINUTE;
/** So long nothing happened in the task of a build a person has: they may have forgotten it. */
const FORGOTTEN_MS = 60 * MINUTE;
/** Waits that end only when a person does something, so they are told at once. */
const STANDS_STILL: LaneWait[] = [
  'off',
  'switched-off',
  'no-bot',
  'needs-tick',
];

/** Why nothing goes on now, for the page. `tracker`: the items could not be asked about yet. */
export type LaneWait =
  | BuildBlock['wait']
  | 'build-limit'
  | 'tracker'
  | 'later'
  | 'no-connection';

export type LaneState = {
  /** The build that holds the lane, over all projects. */
  current: Build | null;
  /** A step of it runs now. */
  going: boolean;
  wait: LaneWait | null;
  /** It waits for the bot to be switched on again, or is paused for long: the person is told. */
  standsStill: boolean;
  /** Builds in the file this Shellie cannot read and that may still go on: their projects start no other. */
  unreadable: { project: string | null; taskId: string | null }[];
  /** Ends the tracker does not know of yet, with why; they are tried again. */
  owed: { id: string; project: string; reason: string }[];
  /** Repositories in which no build starts, for a while or until a person does something. */
  resting: ({ project: string } & SetupRest)[];
  /** The builds a person has, with nothing done in the task for an hour. */
  forgotten: string[];
};

/** What a person's action needs of the lane (`laneActs.ts`). */
export type LaneCore = {
  deps: LaneDeps;
  /** Ends the build's agent and waits until it is gone. */
  stop: (why: StopFor, id?: string) => Promise<void>;
  /** Runs `fn` while nothing else works on the build; a second one for the same build waits for the first. */
  alone: <T>(id: string, fn: () => Promise<T>) => Promise<T>;
  /** Does on the item what the end asks, now or when the tracker answers. True when it is done, or no use any more. */
  end: (build: Build, end: End) => Promise<boolean>;
  /** What an earlier end still had to do on the item is not done any more: the build has it again. */
  forget: (id: string) => Promise<void>;
  /** Waits for an end that is tried again right now. */
  quiet: () => Promise<void>;
  /** What an end has to do on the item is still to be done. */
  owes: (id: string) => boolean;
  taskOf: (build: Build) => Task | null;
  /** Another build holds the lane, or one is about to. */
  taken: () => boolean;
  /**
   * Keeps the lane free for a build that does not hold it yet, while its item is taken and its tab is closed. Null when
   * the lane is taken; else what gives it free again, which also has to be called once the build holds the lane.
   */
  reserve: (id: string) => (() => void) | null;
  /** The build goes on as soon as it may. */
  proceed: (id: string) => void;
  /** The person has a build from here on that was changing its open pull requests. */
  askedToPerson: (build: Build, reason: string) => Promise<Build>;
  /** What was asked on its pull requests is due again as soon as the build is done. */
  askedAgain: (id: string) => void;
  opened: (build: Build, ok: boolean) => void;
  /** The items of the project are read once more before anything goes on: its builds were left alone for a while. */
  doubt: (project: string) => void;
};

export function createLane(d: LaneDeps) {
  const { builds } = d;
  const ANOTHER = 'Another build is going on this computer.';
  const windows = tellChanges(d.changed, d.tellUseMs);
  let closed = false;
  /** Since when the computer sleeps, as far as Shellie heard. */
  let asleep: number | null = null;
  let wait: LaneWait | null = null;
  let standsStill = false;
  let going: {
    id: string;
    abort: AbortController;
    done: Promise<void>;
  } | null = null;
  /** The builds that may go on: those of an earlier start, and those begun or started again since. */
  const mine = new Set(builds.current() ? [builds.current()!.id] : []);
  /** A new build that is saved while its item is being taken, and one that is about to go on again (`reserve`). */
  const handing = new Set<string>();
  /** The projects whose items and builds agree, as far as is known. */
  const righted = new Set<string>();
  const righting = new Map<string, Promise<void>>();
  /** Those where something went wrong since: they are read once more when the tracker answers. */
  const doubted = new Set<string>();
  const notBefore = new Map<string, number>();
  /** The settings of the repositories whose setup failed, as last read (`setupFails.ts`). */
  const setupMarks = new Map<string, string | null>();
  /** The builds a person's action is at, with the end of the last one. */
  const acting = new Map<string, Promise<unknown>>();
  const counter = stepCounter(d);
  /**
   * An agent or tests that a crash of Shellie left running, ended before anything else works in the task: two in one
   * worktree would write over each other. By the mark of that very call, for other agents run on this computer too.
   */
  const before = builds.current();
  const lastMark = before?.rounds.at(-1)?.mark;
  const swept: Promise<unknown> = Promise.all(
    [
      ...(lastMark ? [d.endMarked(lastMark, 'agent')] : []),
      ...(before?.testMark ? [d.endMarked(before.testMark, 'tests')] : []),
    ].map((ended) =>
      ended.catch((e: unknown) =>
        console.warn('[builds] a process was not ended', errorMessage(e)),
      ),
    ),
  );

  const doubt = (project: string): void => {
    if (righted.delete(project)) doubted.add(project);
  };

  const restKey = (project: string, repository: string) =>
    `${project}\n${repository.toLowerCase()}`;
  /** Reads the settings of a build's home repository as they are now; null when that cannot be done. */
  const setupMark = async (
    project: string,
    repository: string,
  ): Promise<string | null> => {
    try {
      const work = await (await d.item(project)).workRepositories();
      const at = namedWork(work).find((r) => sameName(r.name, repository));
      const repo = at && d.repos().find((r) => samePath(r.path, at.path));
      return repo ? setupMarkOf(await d.services.commandsFor(repo)) : null;
    } catch {
      return null;
    }
  };
  const restOf = (project: string, repository: string): SetupRest | null =>
    setupRest(
      builds.all(project),
      repository,
      setupMarks.get(restKey(project, repository)) ?? null,
      d.now(),
    );
  /** `restOf`, by the settings of this moment. */
  const restNow = async (
    project: string,
    repository: string,
  ): Promise<SetupRest | null> => {
    // By the builds alone: settings that were read before may be older than those the last build failed with.
    if (setupRest(builds.all(project), repository, null, d.now()) === null)
      return null;
    setupMarks.set(
      restKey(project, repository),
      await setupMark(project, repository),
    );
    return restOf(project, repository);
  };
  const resting = (): LaneState['resting'] =>
    d.projects().flatMap((project) =>
      homesThatFailed(builds.all(project)).flatMap((repository) => {
        const rest = restOf(project, repository);
        return rest ? [{ project, ...rest }] : [];
      }),
    );

  /** Also the task of a build that ended before it knew it. */
  const taskOf = (b: Build): Task | null =>
    d.tasks().find((t) => t.id === b.taskId) ??
    d.services.setup.taskOfBuild(b.id);

  /** The builds a person took over for a while: the bot does nothing with them by itself. */
  const persons = (): Build[] =>
    d.projects().flatMap((p) => builds.all(p).filter(personHas));
  const forgotten = (): string[] =>
    persons()
      .filter((b) => {
        const since = Date.parse(personHas(b)?.from ?? '');
        const task = taskOf(b);
        const active = task ? (d.activeAt(task.id) ?? since) : since;
        return d.now() - Math.max(since, active) >= FORGOTTEN_MS;
      })
      .map((b) => b.id);
  let toldForgotten = '';

  const isUnread = (project: string): boolean =>
    builds
      .unreadable()
      .some((u) => u.project === null || u.project === project);

  /** Why the bot may not go on with the build, or write of its own accord. One that cannot be told is none. */
  const blockOf = (b: Build): Promise<BuildBlock | null> =>
    d.blocked(b).catch(() => null);
  /** A bot that a person put back to practising writes nothing by itself, not for a build from before either. */
  const isPractising = async (b: Build): Promise<boolean> =>
    !b.practising && (await blockOf(b))?.wait === 'practising';

  const ends = createLaneEnds({
    ...d,
    isPractising,
    changed: windows.now,
    taskOf,
    // The tracker answers again: whatever else went wrong meanwhile is put right before the next step.
    recovered: doubt,
  });
  const { end } = ends;

  /**
   * What happened to the tasks of builds without the lane being asked, or with a quit in between: a person finished
   * or discarded one, or it can go only now.
   */
  const tidy = async (): Promise<void> => {
    const all = d.projects().flatMap((p) => builds.all(p).map((b) => b.id));
    for (const id of all) {
      // Afresh: a person can have done something with it while another one was looked at.
      const b = builds.get(id);
      if (!b) continue;
      if (acting.has(b.id) || going?.id === b.id || ends.owes(b.id)) continue;
      if (b.taskLeaves) await ends.leave(b);
      if (!isOpenBuild(b) || (holdsLane(b) && !b.discarded)) continue;
      // A discard that a quit cut off is still the person's word.
      if (personHas(b) && !b.discarded) continue;
      const task = taskOf(b);
      if (openAsked(b) && !holdsLane(b)) {
        if (!task || task.status === 'done')
          await asked.toPerson(b, 'Its task is gone or was finished.');
        continue;
      }
      if (task && task.status !== 'done') {
        // The discard did not get to the task.
        if (b.discarded) await builds.save({ ...b, discarded: undefined });
        continue;
      }
      const over = {
        waitsFor: null,
        endedAt: new Date(d.now()).toISOString(),
      };
      if (!task) {
        const kept = await builds.save({
          ...b,
          ...over,
          state: 'let-go',
          reason: 'Its task is gone.',
          discarded: true,
        });
        await end(kept, 'discarded');
        continue;
      }
      const isUsed =
        isUnbilled(b) && activeWorkspaces(task).some((w) => w.pullRequest);
      const kept = await builds.save({
        ...b,
        ...over,
        ...(isUsed ? await countUsed(d, b, task) : {}),
        ...(b.state === 'ready' ? { usedReady: true as const } : {}),
        state: 'taken-over',
        reason: 'Its task was finished.',
      });
      await end(kept, 'takenOver');
    }
  };

  /** Where a call of `advance` left the build. */
  const left = async (b: Build): Promise<void> => {
    if (openAsked(b) && (b.state === 'ready' || b.state === 'stuck')) {
      // An act that waits for this very end goes first; the look after it settles what is left.
      if (acting.has(b.id)) return;
      return asked.settle(b.id);
    }
    const count = b.failures?.count ?? 1;
    switch (b.state) {
      case 'waiting':
        if (b.waitsFor === 'computer')
          notBefore.set(b.id, d.now() + RETRY_MS * count);
        if (b.waitsFor === 'limit')
          notBefore.set(b.id, d.now() + LIMIT_RETRY_MS);
        return;
      case 'failed':
        await end(b, 'giveBack');
        return;
      case 'let-go':
        await end(b, b.discarded ? 'discarded' : 'letGo');
        return;
      case 'stuck':
        await end(b, 'stuck');
        return;
      default:
        return;
    }
  };

  // Going on

  /** What of the task's folders is not there any more; null when all are, or there is no task yet. */
  const missing = (b: Build): string | null => {
    if (b.taskId === null) return null;
    const task = d.tasks().find((t) => t.id === b.taskId);
    if (!task) return 'Its task is gone.';
    // A setup that was cut off may not have made them yet.
    if (!b.setUp) return null;
    const gone = activeWorkspaces(task).find(
      (w) => !existsSync(w.worktreePath),
    );
    return gone ? `The task’s folder is gone: ${gone.worktreePath}` : null;
  };
  /** Such a build waits for a person: trying again changes nothing, and it is no failure of the item. */
  const withFolders = async (b: Build): Promise<Build> => {
    const reason = holdsLane(b) ? missing(b) : null;
    return reason === null
      ? b
      : builds.save({ ...b, state: 'waiting', waitsFor: 'person', reason });
  };

  /**
   * So does one with a repository in its task that others can see, or that OpenCode may not build in: only a person can
   * take that out.
   */
  const inPrivate = async (b: Build): Promise<Build> => {
    const task = taskOf(b);
    if (!holdsLane(b) || !task) return b;
    const reason = await d
      .item(b.project)
      .then(
        async (item) =>
          (await taskBlocked(item, d.repos(), task)) ??
          pluginBlock(
            b.model,
            activeWorkspaces(task).map((w) => ({
              name:
                d.repos().find((r) => r.id === w.repoId)?.name ??
                'The repository',
              path: w.worktreePath,
            })),
          ),
      )
      // Each agent call asks again, and is a failure of this computer then.
      .catch(() => null);
    return reason === null
      ? b
      : builds.save({ ...b, state: 'waiting', waitsFor: 'person', reason });
  };

  const steps: PipelineSteps = {
    ...d.steps,
    // It writes on the item. What stops a build stops it here too, before the next time that is asked.
    startItem: async (b) => {
      const block = await blockOf(b);
      if (block?.stops) {
        going?.abort.abort('paused' satisfies StopFor);
        throw new Error('The bot may not go on now.');
      }
      return d.steps.startItem(b);
    },
    save: async (b) => {
      const was = builds.get(b.id);
      const kept = await d.steps.save(b);
      counter.saved(was, kept);
      windows.saved(was, kept);
      return kept;
    },
  };

  /** Ends the agent when its bot may not go on, and looks then why. */
  const watch = async (): Promise<void> => {
    const now = going;
    const b = now && builds.get(now.id);
    if (!now || !b || !(await blockOf(b))?.stops) return;
    now.abort.abort('paused' satisfies StopFor);
    await now.done;
    await tick();
  };

  const go = (from: Build): void => {
    const build = { ...from, pausedAt: undefined };
    const abort = new AbortController();
    const run = async () => {
      const unwatch = d.every(WATCH_MS, async () => void watch());
      let b: Build = build;
      try {
        await swept;
        if (b.step === 'task' && !b.setUp)
          b = {
            ...b,
            setupMark:
              (await setupMark(b.project, b.repositories[0] ?? '')) ??
              undefined,
          };
        b = await inPrivate(await withFolders(b));
        if (b.waitsFor !== 'person' || b.state !== 'waiting') {
          counter.begin(b);
          b = await withFolders(await advance(b, steps, abort.signal));
        }
      } finally {
        unwatch();
      }
      await left(b);
    };
    going = {
      id: build.id,
      abort,
      done: run()
        .catch((e: unknown) => {
          console.error('[builds] a build stopped', errorMessage(e));
          notBefore.set(build.id, d.now() + RETRY_MS);
        })
        .finally(() => {
          going = null;
          windows.now();
        }),
    };
    windows.now();
  };

  const stop = async (why: StopFor, id?: string): Promise<void> => {
    if (!going || (id !== undefined && going.id !== id)) return;
    going.abort.abort(why);
    await going.done;
  };

  /** Makes the builds and the tags on their items agree, once until something goes wrong again. */
  const right = (project: string): Promise<void> => {
    if (righted.has(project)) return Promise.resolve();
    const now = righting.get(project);
    if (now) return now;
    const run = (async () => {
      const silent: Build[] = [];
      for (const b of builds.all(project))
        if (
          b.state === 'stuck' &&
          !openAsked(b) &&
          !personHas(b) &&
          (await isPractising(b))
        )
          silent.push(b);
      const gone = await d.putRight(
        project,
        silent.map((b) => b.id),
      );
      righted.add(project);
      doubted.delete(project);
      // Said on the item once the bot is live again.
      for (const b of silent) if (!ends.owes(b.id)) await end(b, 'stuck');
      for (const b of gone) {
        // One that goes on sees that it ended, and does the rest itself.
        if (going?.id === b.id) await stop('restart', b.id);
        else await left(b);
      }
    })().finally(() => righting.delete(project));
    righting.set(project, run);
    return run;
  };

  /** Why the build cannot go on now; null when it may. */
  const waitOf = async (
    b: Build,
  ): Promise<{ wait: LaneWait | null; stops: boolean }> => {
    if (!d.connected(b.project)) return { wait: 'no-connection', stops: false };
    const block = await d.blocked(b);
    // What only a person ends is said before what ends by itself.
    if (block?.stops) return block;
    if ((notBefore.get(b.id) ?? 0) > d.now())
      return { wait: 'later', stops: false };
    if (d.room(b).left <= 0) return { wait: 'build-limit', stops: false };
    return block ?? { wait: null, stops: false };
  };

  /** Keeps since when the bot is off or paused, also over a restart, and tells the person when that is long. */
  const setPaused = async (id: string, stops: boolean): Promise<void> => {
    const b = builds.get(id);
    let since = b?.pausedAt;
    if (
      b &&
      holdsLane(b) &&
      !acting.has(id) &&
      stops !== (since !== undefined)
    ) {
      since = stops ? new Date(d.now()).toISOString() : undefined;
      await builds.save({ ...b, pausedAt: since });
    }
    setStill(
      stops &&
        ((wait !== null && STANDS_STILL.includes(wait)) ||
          (since !== undefined &&
            d.now() - Date.parse(since) >= LONG_PAUSE_MS)),
    );
  };
  const setStill = (now: boolean) => {
    if (standsStill === now) return;
    standsStill = now;
    windows.now();
  };

  const isOff = () => closed || asleep !== null;
  /**
   * Opens the pull requests of the builds that became ready and may go by themselves, by the way of a person's press.
   * Each once: what stands in the way is then for the person.
   */
  const openThem = async (): Promise<void> => {
    for (const { id } of d.projects().flatMap((p) => builds.all(p))) {
      const b = builds.get(id);
      if (b?.state !== 'ready' || b.practising || b.byItself) continue;
      if (openAsked(b) || personHas(b)) continue;
      if (isOff() || acting.has(id) || !d.connected(b.project)) continue;
      const may = await d.opensItself(b).catch(() => false);
      if (!may || (await d.blocked(b))) continue;
      const as = await alone(id, async () => {
        const now = builds.get(id);
        if (isOff() || now?.state !== 'ready' || now.byItself) return null;
        if (personHas(now)) return null;
        await builds.save({ ...now, byItself: true });
        return d.steps
          .unchanged(now, new AbortController().signal)
          .catch(() => false);
      });
      if (as === null) continue;
      const r = as
        ? await acts.openPulls(id)
        : { ok: false, reason: 'The branch was changed after the last check.' };
      if (!r.ok)
        await alone(id, async () => {
          const left = builds.get(id);
          if (left?.state === 'ready' && !personHas(left))
            await builds.save({
              ...left,
              reason: `The bot did not open it by itself: ${'reason' in r ? r.reason : ''}`,
            });
        });
      windows.now();
    }
  };
  const look = async (): Promise<void> => {
    // Before the page says it: a person may have changed what failed.
    for (const project of d.projects())
      for (const repository of homesThatFailed(builds.all(project)))
        await restNow(project, repository);
    await ends.pay((id) => acting.has(id));
    await tidy();
    const now = forgotten().join();
    if (now !== toldForgotten) {
      toldForgotten = now;
      windows.now();
    }
    await openThem();
    await asked.look((id) => acting.has(id) || going?.id === id);
    if (isOff() || going) return;
    const isFree = (b: Build | null): b is Build =>
      b !== null && mine.has(b.id) && !acting.has(b.id);
    const first = builds.current();
    // A project with an end the tracker does not know of is put right after that end: it knows better.
    for (const project of new Set([
      ...doubted,
      ...(isFree(first) ? [first.project] : []),
    ])) {
      if (righted.has(project) || !d.connected(project)) continue;
      if (handing.size > 0 || ends.owesIn(project)) {
        if (project !== first?.project) continue;
        // An end the tracker did not take is why; a hand-over is over in a moment.
        if (ends.owesIn(project)) setWait('tracker');
        return;
      }
      try {
        await right(project);
      } catch (e) {
        console.warn('[builds] the items were not read', errorMessage(e));
        setWait('tracker');
        return;
      }
    }
    const b = builds.current();
    if (
      !isFree(b) ||
      personHas(b) ||
      (b.state === 'waiting' && b.waitsFor === 'person')
    ) {
      setStill(false);
      return setWait(null);
    }
    const { wait: why, stops } = await waitOf(b);
    setWait(why);
    await setPaused(b.id, stops);
    // Meanwhile a person can have ended it, or the computer went to sleep.
    if (why !== null || isOff() || going || acting.has(b.id)) return;
    const kept = builds.get(b.id);
    if (kept && holdsLane(kept) && !personHas(kept)) go(kept);
  };
  const setWait = (now: LaneWait | null) => {
    if (wait === now) return;
    wait = now;
    windows.now();
  };

  let looking: Promise<void> | null = null;
  let again = false;
  /** Looks whether something can go on. Asked during a look, it looks once more after it. */
  const tick = (): Promise<void> => {
    if (isOff()) return Promise.resolve();
    if (looking) {
      again = true;
      return looking;
    }
    looking = (async () => {
      do {
        again = false;
        await look().catch((e: unknown) =>
          console.error('[builds] the look failed', errorMessage(e)),
        );
      } while (again && !isOff());
    })().finally(() => {
      looking = null;
    });
    return looking;
  };
  const stopTimer = d.every(LANE_TICK_MS, () => {
    // Timers stand still in a sleep: one that runs so much later tells that it is over, whoever missed to say so.
    if (asleep !== null && d.now() - asleep >= SLEPT_MS) asleep = null;
    return tick();
  });

  const alone = async <T>(id: string, fn: () => Promise<T>): Promise<T> => {
    const before = acting.get(id);
    const run = (async () => {
      await before?.catch(() => undefined);
      await swept;
      return fn();
    })();
    acting.set(id, run);
    try {
      return await run;
    } finally {
      if (acting.get(id) === run) acting.delete(id);
      windows.now();
      void tick();
    }
  };

  const core: LaneCore = {
    deps: d,
    stop,
    alone,
    end,
    forget: ends.forget,
    quiet: ends.quiet,
    owes: ends.owes,
    taskOf,
    taken: () =>
      builds.current() !== null || handing.size > 0 || going !== null,
    reserve: (id) => {
      if (core.taken()) return null;
      handing.add(id);
      return () => void handing.delete(id);
    },
    proceed: (id) => {
      mine.add(id);
      notBefore.delete(id);
    },
    opened: counter.opened,
    askedToPerson: (b, reason) => asked.toPerson(b, reason),
    askedAgain: (id) => asked.again(id),
    doubt,
  };
  const asked = createLaneAsked(core, isOff);
  const acts = createLaneActs(core);

  const whyNot: NonNullable<Builder['whyNot']> = ({
    project,
    bot,
    model,
    practising,
    wish,
  }) => {
    const no = (why: NotBuilt['why'], says: string | null = null) => ({
      why,
      says,
    });
    // Without a model, by the one the bot would use: the look and the job must get the same answer.
    const by = model ?? d.modelOf(project, bot.id);
    if (!d.mayBuild(project, bot, model)) return no('ok');
    if (by === null || !isBotModel(by)) return no('agent');
    const cannot = whyNoBuild(by, whyNoOpencode(d.opencode()));
    if (cannot !== null) return no('agent', cannot);
    if (practising && wish === undefined && builds.practisedToday())
      return no('day');
    if (core.taken()) return no('turn');
    if (d.room({ project, bot: bot.id }).left <= 0) return no('limit');
    const stop = wish === undefined && d.budgetStops?.(by);
    if (stop)
      return no(
        'other',
        stop === 'month'
          ? 'The monthly budget is used up.'
          : stop === 'plan'
            ? 'Its agent has reached the limit of your plan.'
            : 'Today’s share of the monthly budget is used.',
      );
    if (isUnread(project))
      return no('other', 'A newer Shellie began a build in this project.');
    return isOff() ? no('other', 'Shellie was closing.') : null;
  };
  const builder: Builder = {
    free: (o) => whyNot(o) === null,
    whyNot,
    mayBuild: d.mayBuild,
    rests: async (project, repository) =>
      (await restNow(project, repository)) !== null,
    setupWaits: async (folder) => {
      const repo = d.repos().find((r) => samePath(r.path, folder));
      return (
        repo !== undefined &&
        setupWaits(repo, (await d.services.commandsFor(repo)).gate)
      );
    },
    builds: {
      all: (project) => builds.all(project),
      unreadable: () => builds.unreadable(),
      save: async (b) => {
        const isNew = builds.get(b.id) === null;
        if (!isNew) {
          handing.delete(b.id);
          return builds.save(b);
        }
        if (isOff()) throw new Error('Shellie is closing.');
        // It would find a build whose item is not taken yet, and take it away.
        if (righting.size > 0)
          throw new Error('Shellie is still reading the items of its builds.');
        const rest = await restNow(b.project, b.repositories[0] ?? '');
        if (rest)
          throw new Error(
            `The last task in ${rest.repository} could not be set up: ${rest.reason}`,
          );
        // Another one was faster while the settings were read.
        if (core.taken()) throw new Error(ANOTHER);
        handing.add(b.id);
        try {
          return await builds.save(b);
        } catch (e) {
          handing.delete(b.id);
          throw e;
        }
      },
      remove: async (id) => {
        handing.delete(id);
        await builds.remove(id);
      },
    },
    begin: (b) => {
      handing.delete(b.id);
      mine.add(b.id);
      windows.now();
      void tick();
    },
    taskOf: (id) => d.services.setup.taskOfBuild(id),
  };

  /** The build that something can still be done with in this task. */
  const buildIn = (taskId: string): Build | null => {
    const task = d.tasks().find((t) => t.id === taskId);
    const all = d.projects().flatMap((p) => builds.open(p));
    const now = builds.current();
    return (
      [...(now ? [now] : []), ...all].find(
        (b) => b.taskId === taskId || b.id === task?.botBuild,
      ) ?? null
    );
  };

  return {
    /** What the Implementer hands its clear items to. */
    builder,
    /** To be called before the first look at a project's items, and before `releaseOwnClaims`. */
    putRight: right,
    begin: builder.begin,
    tick,
    /** Ends the agent. The build goes on at the next tick, unless its bot is paused by then. */
    stop: (why: StopFor = 'paused') => stop(why),
    /** Ends the agent for good, within what a quit waits; the build goes on at the next start. */
    quit: async (): Promise<void> => {
      closed = true;
      stopTimer();
      await stop('restart');
      windows.end();
    },
    sleep: (): void => {
      asleep = d.now();
      void stop('restart');
    },
    wake: (): void => {
      asleep = null;
      void tick();
    },
    whyNoOpencode: (): string | null => whyNoOpencode(d.opencode()),
    /** A person paused a bot, switched it off or on, or changed whether it practises: heard at once, not in a while. */
    recheck: async (): Promise<void> => {
      await watch();
      await tick();
    },
    /** Whether an agent or a command of a build runs now. */
    busy: (): boolean => going !== null,
    current: (): Build | null => builds.current(),
    state: (): LaneState => ({
      current: builds.current(),
      going: going !== null,
      wait,
      standsStill,
      unreadable: builds.unreadable(),
      owed: ends.list(),
      resting: resting(),
      forgotten: forgotten(),
    }),
    /** The project's builds for its page, newest first. */
    all: (project: string): Build[] =>
      builds.all(project).filter((b) => !isUnsettled(b)),
    /**
     * Why a person cannot finish this task now: the build that holds the lane is in it, or one that cannot be read is,
     * or may be. Null when they can.
     */
    whyNotFinish: (taskId: string): string | null => {
      const b = buildIn(taskId);
      if (b !== null && personHas(b)) return BUILD_REFUSALS.has;
      if (b !== null && holdsLane(b))
        return finishWaitsWords(
          'Implementer',
          going?.id === b.id,
          b.step === 'task',
        );
      const unread = builds.unreadable();
      if (unread.some((u) => u.taskId === taskId)) return buildUnreadHere(true);
      const task = d.tasks().find((t) => t.id === taskId);
      const project = task && taskConnectionId(task, d.repos());
      return project &&
        unread.some((u) => u.taskId === null && u.project === project)
        ? buildUnreadHere(false)
        : null;
    },
    /** `TaskBuilds.reportOf`: of the newest round that has one. */
    reportOf: (taskId: string): string | null => {
      const id = d.tasks().find((t) => t.id === taskId)?.botBuild;
      const of = d
        .projects()
        .flatMap((p) => builds.all(p))
        .filter((b) => b.taskId === taskId || (id !== undefined && b.id === id))
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
      const report = of?.rounds.findLast((r) => r.report)?.report;
      if (!report) return null;
      return report.result === 'done'
        ? [
            report.summary,
            ...report.unchecked.map((u) => `Not checked: ${u}`),
          ].join('\n')
        : `It stopped and did not finish: ${report.reason}`;
    },
    /**
     * Why the project's connection cannot be removed now: a build of it goes on, or the item still has the hold of one
     * that ended. What an end still had to do is done here, when the tracker answers; when it does not, there is
     * nothing to wait for. Null when it can be removed.
     */
    whyNotDisconnect: async (project: string): Promise<string | null> => {
      const b = builds.current();
      // While the task is made there is no Take over.
      const first = (x: Build) =>
        `${x.step === 'task' ? 'Keep the task' : 'Take the task over and keep it'}, or let go of the item, first.`;
      if (b?.project === project)
        return `The Implementer has not finished its build of #${b.item.itemId} ${b.item.title} in this project. ${first(b)}`;
      // Built and waiting for the person: nobody could open its pull requests any more, and it holds its item.
      const ready = builds
        .all(project)
        .find((x) => x.state === 'ready' && !x.practising);
      if (ready)
        return `The Implementer built #${ready.item.itemId} ${ready.item.title} in this project, and it waits for you. Open its pull request, take the task over and keep it, or let go of the item, first.`;
      await ends.payFor(project);
      // What a crash left on the items; without the tracker there is no telling, and nothing to wait for.
      if (d.connected(project) && !ends.owesIn(project))
        await right(project).catch(() => undefined);
      const held = ends.silentIn(project);
      return held
        ? `The Implementer is stuck on #${held.item.itemId} ${held.item.title} in this project, and still holds the item. ${first(held)}`
        : null;
    },
    /** Whether the build works in this repository: it is not removed or moved meanwhile. */
    usesRepo: (repo: Pick<Repo, 'id' | 'connectionId'>): boolean => {
      const isIn = (task: Task | null | undefined, project: string | null) =>
        task
          ? activeWorkspaces(task).some((w) => w.repoId === repo.id)
          : project !== null && repo.connectionId === project;
      const b = builds.current();
      return (
        (b !== null && isIn(taskOf(b), b.project)) ||
        builds.unreadable().some((u) =>
          isIn(
            d.tasks().find((t) => t.id === u.taskId),
            u.project,
          ),
        )
      );
    },
    /** `TaskBuilds.discarding`. */
    discarding: async (taskId: string): Promise<(gone: boolean) => void> => {
      const b = buildIn(taskId);
      if (!b) return () => undefined;
      let tell: (gone: boolean) => void = () => undefined;
      const told = new Promise<boolean>((resolve) => (tell = resolve));
      const stopped = new Promise<void>((resolve, reject) => {
        void alone(b.id, async () => {
          await stop('restart', b.id).catch((e: unknown) => {
            reject(e);
            throw e;
          });
          const change = async (over: Partial<Build>) => {
            const now = builds.get(b.id);
            return now && isOpenBuild(now)
              ? builds.save({ ...now, ...over })
              : null;
          };
          // Before the task goes, so that also after a quit in between the item is marked. A full disk does not keep
          // a person from discarding.
          await change({ discarded: true }).catch((e: unknown) =>
            console.warn('[builds] a discard was not kept', errorMessage(e)),
          );
          resolve();
          const gone = await told;
          const now = builds.get(b.id);
          if (gone && now && openAsked(now)) {
            await asked.toPerson(
              { ...now, discarded: true },
              'Its task was discarded.',
            );
            return;
          }
          const kept = await change(
            gone
              ? {
                  state: 'let-go',
                  waitsFor: null,
                  reason: 'Its task was discarded.',
                  discarded: true,
                  endedAt: new Date(d.now()).toISOString(),
                }
              : { discarded: undefined },
          );
          if (kept?.state === 'let-go') await end(kept, 'discarded');
        }).catch((e: unknown) =>
          console.error('[builds] a discard was not kept', errorMessage(e)),
        );
      });
      await stopped;
      return tell;
    },
    ...acts,
  };
}

export type Lane = ReturnType<typeof createLane>;
