import { LOOK_MS } from '../../../shared/botLook';
import { openLook, type LookDeps } from '../look/look';
import type { LookServer } from '../look/lookServer';
import fs from 'node:fs/promises';
import path from 'node:path';
import { openAsked } from '../../../shared/botAsked';
import { SETUP_MAX_MS } from '../../../shared/buildLive';
import {
  holdsLane,
  isUnbilled,
  directionsOwed,
  steersOf,
  type Build,
  type Steer,
  type TestOutcome,
} from '../../../shared/botBuild';
import { botItemKey } from '../../../shared/botTracker';
import { isOpencodeModel } from '../../../shared/brain';
import { TIDY_WAY_GIVEN } from '../../brain/ways/beforeReview';
import { ideasOf, outsideSteps, type GivenWay } from '../../brain/ways/offer';
import { readWays } from '../../brain/ways/store';
import { errorMessage } from '../../../shared/errors';
import { workItemSection } from '../../../shared/naming';
import type { ItemDetails } from '../../../shared/tracker';
import type { Repo, Task } from '../../../shared/types';
import { activeWorkspaces } from '../../../shared/workspaces';
import { taskFileOf } from '../../docs/worktreeFiles';
import { samePath } from '../../paths';
import type { Platform } from '../../platform/Platform';
import type { GitClient } from '../../services/GitClient';
import type { runWithInput } from '../../services/prSummary';
import type { TaskServices } from '../../tasks/taskServices';
import type { UsageStore } from '../../usage/UsageStore';
import { placeBrain } from '../brainFolder';
import { withCeiling, type Room } from '../ceiling';
import { BotLimitReached } from '../opencodeBot';
import { repoFolder } from '../prepare';
import {
  BUILD_TIMES,
  buildLogId,
  type buildAgent,
  LOOK_MARK,
  type BuildAgentCall,
} from './buildAgent';
import type { BuildTeller, Came, MaskPart } from './buildLive';
import {
  buildOnPrompt,
  buildPrompt,
  directionFirstPrompt,
  directionPrompt,
  lookPrompt,
  nextRoundPrompt,
  reviewPrompt,
  tidyPrompt,
  understandOnPrompt,
  understandPrompt,
} from './buildPrompts';
import type { BuildStore } from './BuildStore';
import { baselineOf, checkRound, isAsChecked, type CheckDeps } from './check';
import type { ImplementDeps } from './clear';
import { isHeld, type ItemDeps } from './item';
import {
  lookBlocked,
  taskBlocked,
  type RepositoryPlaces,
  type WorkRepository,
} from './look';
import { askOpencode } from './opencodeHere';
import { isInGit, pluginBlock } from './opencodePlugins';
import {
  REVIEW_MS,
  type AgentEnd,
  type Heard,
  type PipelineSteps,
} from './pipeline';
import { followSetup, setupOverdue } from './setupWatch';
import {
  putBack,
  setAside,
  sinceLeft,
  tidiedFiles,
  tidyLeft,
} from './tidyBack';

export type StepsDeps = {
  builds: Pick<BuildStore, 'save' | 'get'>;
  /** The very ones the windows use. */
  services: TaskServices;
  /** Runs the setup of a build's task again: one that a quit cut off, or that failed before a person's Try again. */
  setupAgain: (task: Task) => Promise<void>;
  tasks: () => Task[];
  repos: () => Repo[];
  /** The Implementer's wiring for the project (`itemDeps`). */
  item: (
    project: string,
  ) => Promise<ItemDeps & ImplementDeps & RepositoryPlaces>;
  git: GitClient;
  platform: Pick<Platform, 'shellCommand'>;
  run: typeof runWithInput;
  agent: Pick<ReturnType<typeof buildAgent>, 'run'>;
  usage: Pick<UsageStore, 'setBillable'>;
  /** The session OpenCode began for the call with this mark; null when there is none. */
  sessionOfMark: (mark: string) => string | null | Promise<string | null>;
  brainOf: (project: string) => { dir: string } | null;
  /** The bot's job, in the team's words, as its page has it now. */
  jobOf: (project: string, bot: string) => Promise<string>;
  /** What the project's rules have the agent do with its change before the review; none: nothing. */
  beforeReview: (project: string) => Promise<GivenWay[]>;
  /** How it looks at the log of the running app; left out, it does not. */
  look?: LookDeps;
  /** What is left today for the builds of this bot. */
  room: (build: Pick<Build, 'project' | 'bot'>) => Room;
  /**
   * Where the agents' folders of builds are. Outside the bots' folder and every worktree: what is used inside those is
   * counted by the folder, and here it is counted by the session.
   */
  root: string;
  /** Each line an agent of the build prints, without secrets. */
  onLine?: (build: Build, line: string) => void;
  /** Told what goes on, for the pages. */
  live?: BuildTeller;
  /** Tests only: `SETUP_MAX_MS`. */
  setupMaxMs?: number;
  now: () => number;
};

/** What the task's `task.md` says was agreed. */
const agreedOf = (b: Pick<Build, 'criteria' | 'approach'>): string =>
  [
    'It is done when all of this is true:',
    '',
    ...b.criteria.map((c, i) => `${i + 1}. ${c.text}`),
    ...(b.approach ? ['', `The approach: ${b.approach}`] : []),
  ].join('\n');

/** The sessions of a build, its builder's and its reviewers'. */
export const sessionsOf = (b: Pick<Build, 'rounds'>): string[] => [
  ...new Set(
    b.rounds
      .flatMap((r) => [r.session, r.reviewSession])
      .filter((s): s is string => s !== null),
  ),
];

/** The folder of a build's agents; removed when the build has ended. */
export const buildDir = (root: string, buildId: string): string =>
  path.join(root, buildId.replace(/[^\w.-]/g, '_'));

/** A look while the build may be ending must not hold that up. */
const LAST_LOOK_MS = 5000;

const zeros = (text: string): string[] => text.split('\0').filter(Boolean);

/**
 * The repositories that are here, as the check named them: by their folder in its run, which need not be what they are
 * called in Shellie.
 */
export const namedWork = (
  work: WorkRepository[],
): { name: string; path: string }[] =>
  work
    .filter((r) => r.here)
    .reduce<{ name: string; path: string }[]>(
      (all, r) => [
        ...all,
        {
          name: repoFolder(
            r.name,
            all.map((x) => x.name),
          ),
          path: r.path,
        },
      ],
      [],
    );

/** How an agent's call ended, for the log. What it reported, the build's save says. */
const agentCame = (end: AgentEnd): Came => {
  switch (end.end) {
    case 'report':
      return {};
    case 'failed':
      return { text: `The agent stopped: ${end.reason}`, tone: 'bad' };
    case 'timeout':
      return { text: 'The agent was stopped: its time was over', tone: 'bad' };
    case 'session-gone':
      return { text: 'Its conversation is gone, so it starts a new one' };
    default:
      return { text: 'The agent stopped: a limit was reached', tone: 'warn' };
  }
};

/** "The tests in web: 12 passed, 1 failed". */
function testsCame(what: 'tests-before' | 'tests', t: TestOutcome): Came {
  const head = `The tests ${what === 'tests' ? '' : 'before the change '}in ${t.repo}`;
  switch (t.result) {
    case 'passed':
    case 'failed': {
      const isGood = t.result === 'passed';
      const counts = [
        t.passed === null ? null : `${t.passed} passed`,
        t.failed ? `${t.failed} failed` : null,
      ].filter(Boolean);
      return {
        text: `${head}: ${counts.join(', ') || (isGood ? 'they pass' : `they fail, with exit code ${t.exitCode}`)}`,
        tone: isGood ? 'good' : what === 'tests' ? 'bad' : 'warn',
      };
    }
    case 'timed-out':
      return { text: `${head}: ended, they took too long`, tone: 'bad' };
    case 'no-command':
      return { text: `${head}: Shellie knows no test command`, tone: 'warn' };
    case 'not-run':
      return { text: `${head} could not be run`, tone: 'bad' };
  }
}

/** The state machine's steps on the app's services. */
export function createSteps(d: StepsDeps): PipelineSteps {
  const { ops, setup, launch, leaks } = d.services;

  const taskOf = (b: Pick<Build, 'taskId'>): Task => {
    const task = d.tasks().find((t) => t.id === b.taskId);
    if (!task) throw new Error('The task of this build is gone.');
    return task;
  };

  const namesOf = async (b: Build) =>
    namedWork(await (await d.item(b.project)).workRepositories());
  const nameIn = (
    names: { name: string; path: string }[],
    repo: Repo,
  ): string =>
    names.find((n) => samePath(n.path, repo.path))?.name ?? repo.name;

  /** The task's worktrees, by the names the build knows. */
  const placesOf = async (b: Build) => {
    const names = await namesOf(b);
    return activeWorkspaces(taskOf(b)).map((w) => {
      const repo = d.repos().find((r) => r.id === w.repoId);
      if (!repo)
        throw new Error('A repository of the task is gone from Shellie.');
      return { w, name: nameIn(names, repo) };
    });
  };

  const maskPartOf =
    (b: Build): MaskPart =>
    (data, carry, final) =>
      leaks.mask({ id: b.id, taskId: b.taskId ?? '' }, data, carry, final);
  const maskOf = (b: Build) => (text: string) =>
    maskPartOf(b)(text, '', true).text;

  const { live } = d;
  /** Runs a phase of the build. One that throws was stopped, or failed: the build's save says which. */
  const during = async <T>(
    b: Build,
    phase: Parameters<BuildTeller['phase']>[1],
    fn: () => Promise<T>,
    came: (x: T) => Came = () => ({}),
  ): Promise<T> => {
    live?.phase(b, phase);
    try {
      const x = await fn();
      live?.came(b, came(x));
      return x;
    } catch (e) {
      live?.came(b, { cut: true });
      throw e;
    }
  };

  /** The page's look at a run of the tests. `null`: only looks, which are over in a moment. */
  const watchOf = (
    b: Build,
    what: 'tests-before' | 'tests' | null,
  ): CheckDeps['watch'] => {
    if (!live || what === null) return undefined;
    return {
      looks: () => live.phase(b, { what: 'commits' }),
      tests: (repo, command, limitMs) => {
        live.phase(b, { what, repo, limitMs });
        live.command(b, { command, mask: maskPartOf(b) });
      },
      print: (text) => live.print(b, text),
      tested: (outcome) => {
        // One that did not begin has no phase yet.
        live.phase(b, { what, repo: outcome.repo });
        live.came(b, testsCame(what, outcome));
      },
    };
  };

  const checkDeps = async (
    b: Build,
    what: 'tests-before' | 'tests' | null = null,
  ): Promise<CheckDeps> => {
    const names = await namesOf(b);
    await leaks.prepare(b.taskId ?? '');
    return {
      git: d.git,
      platform: d.platform,
      run: d.run,
      task: (id) => d.tasks().find((t) => t.id === id),
      repo: (id) => {
        const repo = d.repos().find((r) => r.id === id);
        return repo && { ...repo, name: nameIn(names, repo) };
      },
      commands: d.services.commandsFor,
      mask: maskOf(b),
      watch: watchOf(b, what),
      env: async (repo) => d.services.testsEnv(repo),
      mark: async (testMark) => {
        const now = d.builds.get(b.id);
        if (now && holdsLane(now)) await d.builds.save({ ...now, testMark });
      },
    };
  };

  /** Whether the item is still the build's; else it is somebody else's, and why. */
  const taken = async (b: Build) => {
    const held = await isHeld(await d.item(b.project), b);
    return held.held
      ? null
      : { ok: false as const, taken: true as const, reason: held.reason };
  };

  const brainFor = async (b: Build, dest: string, details: ItemDetails) => {
    const brain = d.brainOf(b.project);
    if (!brain) return null;
    const prefix = `${dest}${path.sep}`;
    const { sources, ontology, related } = await placeBrain({
      brainDir: brain.dir,
      dest,
      texts: [b.item.title, ...details.texts.map((t) => t.text)],
      prefix,
    });
    // The builder's task.md has the ways already, and the reviewer judges the result only.
    return { prefix, files: { sources, ontology, related, ways: false } };
  };

  /** Keeps a session on the task before its process is there: what it uses is the task's from the first request. */
  const keepSession = async (
    b: Build,
    id: string,
    looks = false,
  ): Promise<void> => {
    const { taskId } = b;
    if (taskId === null) return;
    // A build that practised costs a customer nothing until a person uses what it made.
    if (isUnbilled(b)) await d.usage.setBillable(taskId, id, false);
    if (!taskOf(b).botSessions?.includes(id))
      await ops.mutateTask(taskId, (t) => {
        t.botSessions = [...new Set([...(t.botSessions ?? []), id])];
        if (looks)
          t.lookSessions = [...new Set([...(t.lookSessions ?? []), id])];
      });
  };

  /** An agent call, held to what the bot's builds may still use today. */
  const agentCall = async (
    b: Build,
    heard: Heard,
    signal: AbortSignal,
    call: (
      common: Pick<
        BuildAgentCall,
        | 'task'
        | 'build'
        | 'model'
        | 'practising'
        | 'mask'
        | 'heard'
        | 'signal'
        | 'onLine'
      >,
    ) => BuildAgentCall,
    looks = false,
  ): Promise<AgentEnd> => {
    // Also what joined the task since: whoever can write there could tell the agent what to do.
    const blocked = await taskBlocked(
      await d.item(b.project),
      d.repos(),
      taskOf(b),
    );
    if (blocked) throw new Error(blocked);
    await leaks.prepare(b.taskId ?? '');
    // Shellie can stop before it is told the session of the last call.
    const { mark } = b.rounds.at(-1) ?? {};
    const lost =
      mark && isOpencodeModel(b.model)
        ? await askOpencode(() => d.sessionOfMark(mark))
        : null;
    if (lost !== null) await keepSession(b, lost, mark?.startsWith(LOOK_MARK));
    let used: { tokens: number; eur: number | null } = { tokens: 0, eur: 0 };
    try {
      return await withCeiling({
        room: d.room(b),
        signal,
        used: () => used,
        run: (held) =>
          d.agent.run(
            call({
              task: taskOf(b),
              build: { id: b.id, bot: b.bot },
              model: b.model,
              practising: isUnbilled(b),
              mask: maskOf(b),
              heard: {
                session: async (id) => {
                  await keepSession(b, id, looks);
                  await heard.session(id);
                },
                helper: (id) => keepSession(b, id, looks),
                mark: heard.mark,
                used: (total) => {
                  used = total;
                  return heard.used(total);
                },
              },
              signal: held,
              onLine: (line, quietMs) => {
                d.onLine?.(b, line);
                live?.agent(b, line, quietMs);
              },
            }),
          ),
      });
    } catch (e) {
      if (!(e instanceof BotLimitReached)) throw e;
      return e.had === 'nothing'
        ? { end: 'no-room' }
        : { end: 'limit', unused: e.had === 'whole' };
    }
  };

  const detailsOf = async (b: Build): Promise<ItemDetails> => {
    const { tracker, place } = await d.item(b.project);
    return tracker.items.details(botItemKey(place, b.item.repo, b.item.itemId));
  };

  const baseOf = async (w: {
    worktreePath: string;
    baseRef: string;
    baseSha: string | null;
  }): Promise<string> => {
    const base = await d.git.resolveBase(w.worktreePath, w);
    if (!base) throw new Error('It is not known where the branch began.');
    return base;
  };

  /** A call in the builder's session, or in one that takes its place. */
  const builderCall = (
    b: Build,
    what: 'understand' | 'direction' | 'agent' | 'tidy',
    ask: { resume: string | null; timeLeftMs: number },
    texts: { prompt: string; out: string },
    heard: Heard,
    signal: AbortSignal,
  ): Promise<AgentEnd> =>
    during(
      b,
      { what, limitMs: ask.timeLeftMs, quietMs: BUILD_TIMES.quiet },
      () =>
        agentCall(b, heard, signal, (common) => ({
          ...common,
          ...texts,
          kind: 'build',
          resume: ask.resume,
          timeLeftMs: ask.timeLeftMs,
          log: {
            project: b.project,
            id: buildLogId(b.id, 'build', b.rounds.length),
          },
        })),
      agentCame,
    );

  /** Only what the project lets the agents of its tasks read. */
  const builderBrain = async (b: Build, task: Task) =>
    launch.brainToRead(task)
      ? brainFor(
          b,
          path.join(buildDir(d.root, b.id), 'build', 'brain'),
          await detailsOf(b),
        )
      : null;

  /** The times a person steered it, without secrets: with those that are asked about, whatever they did then. */
  const steersTold = async (b: Build): Promise<Steer[]> => {
    const known = new Set([...directionsOwed(b), ...steersOf(b)]);
    const all = (b.steers ?? []).filter((s) => known.has(s));
    if (all.length === 0) return [];
    await leaks.prepare(b.taskId ?? '');
    const mask = maskOf(b);
    return all.map((s) => ({
      ...s,
      note: s.note && mask(s.note),
      direction: s.direction && mask(s.direction),
      commits: s.commits.map(mask),
      files: s.files.map(mask),
    }));
  };

  /** What it found before it builds, or only the plan it made after a hand back. */
  const foundOf = ({ understanding: u }: Build) =>
    u && (u.cause || u.plan.length > 0) ? u : null;
  /** Whether it has a plan for what it builds now: of the last hand back, else of when it looked for the cause. */
  const hasPlan = (b: Build): boolean => {
    const asked = b.steers?.findLast((s) => s.told && s.askedMs !== undefined);
    return asked
      ? asked.refused === null
      : b.understanding?.came === 'understood';
  };

  /** What a new session of the builder is told of the build, whatever it is to do. */
  const toldNew = async (b: Build, task: Task, out: string) => {
    const places = await placesOf(b);
    return {
      job: await d.jobOf(b.project, b.bot),
      out,
      itemFile: taskFileOf(task),
      brain: await builderBrain(b, task),
      criteria: b.criteria,
      approach: b.approach,
      ideas: b.ideas ?? [],
      repositories: [
        ...places.map((p) => ({ name: p.name, path: p.w.worktreePath })),
        ...b.repositories
          .filter((name) => !places.some((p) => p.name === name))
          .map((name) => ({ name, path: null })),
      ],
      baseline: b.baseline,
      looked: b.looked?.found ?? null,
      steers: await steersTold(b),
    };
  };

  /** The builder has these steps too. That they cannot be read is no reason not to look. */
  const stepsToLookAt = async (b: Build): Promise<string[]> => {
    const brain = d.brainOf(b.project);
    const given = taskOf(b).ways ?? [];
    if (!brain || given.length === 0) return [];
    try {
      const ways = await readWays(brain.dir, undefined, { seen: false });
      return outsideSteps(ways, given);
    } catch (e) {
      console.error('[builds] the ways for a look', errorMessage(e));
      return [];
    }
  };

  const lookSteps = (look: LookDeps): PipelineSteps['look'] => ({
    wanted: async (b) => (await look.environments(b.project, b.bot)).length > 0,
    run: async (b, heard, signal, asked) => {
      let way: LookServer | null;
      try {
        way = await openLook(
          look,
          await look.environments(b.project, b.bot),
          asked,
          signal,
        );
      } catch (e) {
        signal.throwIfAborted();
        return { end: 'failed', reason: errorMessage(e) };
      }
      if (!way) return { end: 'failed', reason: 'There is no log in Azure.' };
      const { url, headers, close } = way;
      const dir = path.join(buildDir(d.root, b.id), 'look');
      try {
        const work = path.join(dir, 'work');
        await fs.rm(work, { recursive: true, force: true, maxRetries: 5 });
        await fs.mkdir(work, { recursive: true });
        const itemFile = path.join(work, 'item.md');
        await fs.writeFile(
          itemFile,
          `# Work item ${b.item.itemId}\n\n${workItemSection(await detailsOf(b), b.item.url)}\n`,
        );
        const prompt = lookPrompt({
          itemFile,
          criteria: b.criteria,
          repositories: (await placesOf(b)).map(({ w, name }) => ({
            name,
            path: w.worktreePath,
          })),
          steps: await stepsToLookAt(b),
          minutes: LOOK_MS / 60_000,
        });
        return await during(
          b,
          { what: 'look', limitMs: LOOK_MS, quietMs: BUILD_TIMES.quiet },
          () =>
            agentCall(
              b,
              heard,
              signal,
              (common) => ({
                ...common,
                kind: 'review',
                look: { url, headers },
                work,
                prompt,
                out: path.join(dir, 'out'),
                log: {
                  project: b.project,
                  id: buildLogId(b.id, 'build', b.rounds.length),
                },
              }),
              true,
            ),
          agentCame,
        );
      } finally {
        await close();
        // The key of the server is in it.
        await fs
          .rm(dir, { recursive: true, force: true, maxRetries: 5 })
          .catch(() => undefined);
      }
    },
  });

  return {
    save: (b) => d.builds.save(b),
    kept: (id) => d.builds.get(id),
    now: d.now,

    findTask: async (b) => setup.taskOfBuild(b.id)?.id ?? null,

    makeTask: async (b, signal) => {
      const deps = await d.item(b.project);
      const { itemId, repo, type, title, url } = b.item;
      // Asked anew: what follows runs commands on the word of whoever can write the item.
      const blocked = await lookBlocked(deps, { place: deps.place, repo }, {});
      if (blocked) return { ok: false, reason: blocked };
      const others = await taken(b);
      if (others) return others;
      const names = await namesOf(b);
      const home = names.find((n) => n.name === b.repositories[0]);
      const at = home && d.repos().find((r) => samePath(r.path, home.path));
      if (!at)
        return {
          ok: false,
          reason: `${b.repositories[0] ?? 'The repository'} is not on this computer.`,
        };
      // Only what git has: a worktree gets nothing else of the checkout. Each call asks again in the worktree.
      const plugin = await pluginBlock(
        b.model,
        names.filter((n) => b.repositories.includes(n.name)),
        isInGit(d.git),
      );
      if (plugin) return { ok: false, reason: plugin };
      const input = await setup.defaultInput(at.id, {
        id: String(itemId),
        type,
        title,
        url,
        project: repo ?? deps.place,
      });
      signal.throwIfAborted();
      live?.phase(b, { what: 'worktree' });
      try {
        const task = await setup.create(input, {
          startItem: 'after',
          agreed: agreedOf(b),
          build: b.id,
        });
        return { ok: true, taskId: task.id };
      } catch (e) {
        // A task that was stored all the same is found by the build's id the next time.
        const made = setup.taskOfBuild(b.id);
        if (made) return { ok: true, taskId: made.id };
        return { ok: false, reason: errorMessage(e) };
      }
    },

    setupDone: async (b, signal) => {
      const { id } = taskOf(b);
      const maxMs = d.setupMaxMs ?? SETUP_MAX_MS;
      await leaks.prepare(id);
      /** Waits for the setup, which was waited for `spentMs` before. */
      const waited = async (spentMs: number) => {
        const leftMs = Math.max(0, maxMs - spentMs);
        const from = d.now();
        const late = new AbortController();
        const timer = setTimeout(() => late.abort(), leftMs);
        const unfollow = live
          ? followSetup(live, b, {
              watch: (w) => setup.watchSetup(id, w),
              mask: maskPartOf(b),
              leftMs: () => Math.max(0, leftMs - (d.now() - from)),
            })
          : () => undefined;
        try {
          const done = await setup.setupDone(
            id,
            AbortSignal.any([signal, late.signal]),
          );
          const took = d.now() - from;
          // More than there was, and the time was not over: the computer slept meanwhile.
          const known = took >= 0 && (took <= leftMs || late.signal.aborted);
          const tookMs = spentMs + (known ? Math.min(took, leftMs) : 0);
          if (done.ok || signal.aborted || !late.signal.aborted)
            return { ...done, tookMs };
          const last = live?.printed(b) ?? null;
          await setup.stopSetup(id);
          return {
            ok: false as const,
            reason: setupOverdue(maxMs, last),
            tookMs,
          };
        } finally {
          clearTimeout(timer);
          unfollow();
        }
      };
      let done = await waited(b.setupMs ?? 0);
      if (!done.ok && 'cutOff' in done && done.cutOff && !signal.aborted) {
        await d.setupAgain(taskOf(b));
        done = await waited(0);
      }
      live?.came(
        b,
        done.ok
          ? { tone: 'good' }
          : signal.aborted
            ? { cut: true }
            : { tone: 'bad' },
      );
      return done;
    },

    // `startItem` knows a start of its own (`Task.itemStart`) and does nothing twice; what was stored before a crash
    // does not tell whether the tracker got it.
    isStarted: async () => false,

    startItem: (b) =>
      during(
        b,
        { what: 'start-item' },
        async () => {
          const others = await taken(b);
          if (others) return others;
          const done = await setup.startItem(taskOf(b).id, {
            assignee: b.assignedTo,
          });
          if (done.ok) return done;
          return done.taken
            ? { ok: false, taken: true, reason: done.reason }
            : { ok: false, reason: done.reason };
        },
        (done) => ({ tone: done.ok ? 'good' : 'bad' }),
      ),

    baseline: async (b, signal) =>
      baselineOf(await checkDeps(b, 'tests-before'), b, signal),
    check: async (b, signal) => {
      const checks = await checkRound(await checkDeps(b, 'tests'), b, signal);
      live?.came(b);
      return checks;
    },
    unchanged: async (b, signal) => isAsChecked(await checkDeps(b), b, signal),

    ideas: async (b) => {
      const brain = d.brainOf(b.project);
      const given = taskOf(b).ways ?? [];
      if (!brain || given.length === 0) return [];
      try {
        return ideasOf(
          await readWays(brain.dir, undefined, { seen: false }),
          given,
        );
      } catch (e) {
        console.error('[builds] the ways of a build', errorMessage(e));
        return [];
      }
    },

    ...(d.look ? { look: lookSteps(d.look) } : {}),

    understand: async (b, ask, heard, signal) => {
      const out = path.join(buildDir(d.root, b.id), 'build', 'out');
      const refused = ask.refused ?? undefined;
      const { cutOff, replies } = ask;
      const prompt =
        ask.resume === null
          ? understandPrompt({
              ...(await toldNew(b, taskOf(b), out)),
              replies,
            })
          : understandOnPrompt({
              out,
              ideas: b.ideas ?? [],
              refused,
              cutOff,
              replies,
            });
      return builderCall(b, 'understand', ask, { prompt, out }, heard, signal);
    },

    direct: async (b, ask, heard, signal) => {
      const out = path.join(buildDir(d.root, b.id), 'build', 'out');
      const last = ask.last ?? undefined;
      const refused = ask.refused ?? undefined;
      const { cutOff, replies } = ask;
      let prompt: string;
      if (ask.resume === null)
        prompt = directionFirstPrompt({
          ...(await toldNew(b, taskOf(b), out)),
          understood: foundOf(b),
          halfDone: cutOff,
          last,
          refused,
          replies,
          asks: openAsked(b)?.asks,
        });
      else {
        const steers = directionsOwed({ steers: await steersTold(b) });
        if (steers.length === 0) throw new Error('Nobody steered this build.');
        prompt = directionPrompt({
          out,
          steers,
          ideas: b.ideas ?? [],
          last,
          refused,
          cutOff,
          replies,
        });
      }
      return builderCall(b, 'direction', ask, { prompt, out }, heard, signal);
    },

    build: async (b, ask, heard, signal) => {
      const out = path.join(buildDir(d.root, b.id), 'build', 'out');
      const { criteria, ideas = [] } = b;
      const asks = openAsked(b)?.asks;
      const last = ask.last ?? undefined;
      const refused = ask.refused ?? undefined;
      const { cutOff, replies } = ask;
      let prompt: string;
      if (ask.begins)
        prompt = buildOnPrompt({
          out,
          criteria,
          ideas,
          understood: hasPlan(b),
          cutOff,
          asks,
          steers: await steersTold(b),
        });
      else if (ask.resume !== null)
        prompt = nextRoundPrompt({
          ideas,
          out,
          criteria,
          last,
          refused,
          cutOff,
          replies,
          asks,
          steers: await steersTold(b),
        });
      else
        prompt = buildPrompt({
          ...(await toldNew(b, taskOf(b), out)),
          understood: foundOf(b),
          halfDone: cutOff,
          last,
          refused,
          replies,
          asks,
        });
      return builderCall(b, 'agent', ask, { prompt, out }, heard, signal);
    },

    tidy: {
      wanted: async (b) => {
        try {
          return (await d.beforeReview(b.project)).length > 0;
        } catch (e) {
          console.error('[builds] what to do before the review', e);
          return false;
        }
      },
      run: async (b, ask, heard, signal) => {
        const out = path.join(buildDir(d.root, b.id), 'build', 'out');
        const task = taskOf(b);
        const repositories = await Promise.all(
          (await placesOf(b)).map(async ({ w, name }) => ({
            name,
            path: w.worktreePath,
            from: await baseOf(w),
          })),
        );
        const rules = await d.beforeReview(b.project).catch(() => []);
        const prompt = tidyPrompt({
          out,
          // Taken away while it was at work: it ends what it began.
          rules: rules.length > 0 ? rules : [TIDY_WAY_GIVEN],
          repositories,
          fresh:
            ask.resume === null
              ? {
                  itemFile: taskFileOf(task),
                  brain: await builderBrain(b, task),
                }
              : null,
          cutOff: ask.cutOff,
          minutes: Math.max(1, Math.floor(ask.timeLeftMs / 60_000)),
          steers: await steersTold(b),
        });
        return builderCall(b, 'tidy', ask, { prompt, out }, heard, signal);
      },
      left: async (b, signal) => {
        const late = new AbortController();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const hurry = () => {
          timer = setTimeout(() => late.abort(), LAST_LOOK_MS);
        };
        if (signal.aborted) hurry();
        else signal.addEventListener('abort', hurry, { once: true });
        try {
          return await tidyLeft(await checkDeps(b), b, late.signal);
        } catch {
          return null;
        } finally {
          clearTimeout(timer);
          signal.removeEventListener('abort', hurry);
        }
      },
      files: async (b, signal) => tidiedFiles(await checkDeps(b), b, signal),
      aside: async (b, signal) => setAside(await checkDeps(b), b, signal),
      back: async (b, signal) => putBack(await checkDeps(b), b, signal),
    },

    since: async (b, left, signal) =>
      sinceLeft(await checkDeps(b), b, left, signal),

    reviewWorld: async (b) => {
      const changedFiles: Record<string, string[]> = {};
      const trackedFiles: Record<string, ReadonlySet<string>> = {};
      const worktrees: Record<string, string> = {};
      for (const { w, name } of await placesOf(b)) {
        const git = (args: string[]) => d.git.run(w.worktreePath, args);
        const changed = zeros(
          await git([
            'diff',
            '--name-only',
            '--no-renames',
            '-z',
            await baseOf(w),
            'HEAD',
          ]),
        );
        if (changed.length > 0) changedFiles[name] = changed;
        trackedFiles[name] = new Set(zeros(await git(['ls-files', '-z'])));
        worktrees[name] = w.worktreePath;
      }
      return { changedFiles, trackedFiles, worktrees };
    },

    review: async (b, world, heard, signal) => {
      const dir = path.join(buildDir(d.root, b.id), 'review');
      const work = path.join(dir, 'work');
      const out = path.join(dir, 'out');
      // Nothing of the round before may stand beside what this one is to judge.
      await fs.rm(work, { recursive: true, force: true, maxRetries: 5 });
      await fs.mkdir(work, { recursive: true });
      const details = await detailsOf(b);
      const itemFile = path.join(work, 'item.md');
      await fs.writeFile(
        itemFile,
        `# Work item ${b.item.itemId}\n\n${workItemSection(details, b.item.url)}\n`,
      );
      const repositories: { name: string; path: string; diffFile: string }[] =
        [];
      for (const { w, name } of await placesOf(b)) {
        if (!world.changedFiles[name]) continue;
        const diffFile = path.join(work, `${name}.diff`);
        await fs.writeFile(
          diffFile,
          await d.git.run(w.worktreePath, [
            'diff',
            '--no-color',
            '--no-ext-diff',
            '--no-renames',
            await baseOf(w),
            'HEAD',
          ]),
        );
        repositories.push({ name, path: w.worktreePath, diffFile });
      }
      const prompt = reviewPrompt({
        job: await d.jobOf(b.project, b.bot),
        out,
        itemFile,
        brain: await brainFor(b, path.join(work, 'brain'), details),
        criteria: b.criteria,
        repositories,
        baseline: b.baseline,
        checks: b.rounds.at(-1)?.checks ?? [],
        rounds: b.rounds,
        asks: openAsked(b)?.asks,
        steers: await steersTold(b),
      });
      return during(
        b,
        { what: 'review', limitMs: REVIEW_MS, quietMs: BUILD_TIMES.quiet },
        () =>
          agentCall(b, heard, signal, (common) => ({
            ...common,
            kind: 'review',
            work,
            prompt,
            out,
            log: {
              project: b.project,
              id: buildLogId(b.id, 'review', b.rounds.length),
            },
          })),
        agentCame,
      );
    },
  };
}
