import fs from 'node:fs/promises';
import path from 'node:path';
import { holdsLane, isUnbilled, type Build } from '../../../shared/botBuild';
import { botItemKey } from '../../../shared/botTracker';
import { isOpencodeModel } from '../../../shared/brain';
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
import { placeBrain, type BrainFiles } from '../brainFolder';
import { withCeiling, type Room } from '../ceiling';
import { BotLimitReached } from '../opencodeBot';
import { repoFolder } from '../prepare';
import { buildLogId, type buildAgent, type BuildAgentCall } from './buildAgent';
import { buildPrompt, nextRoundPrompt, reviewPrompt } from './buildPrompts';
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
import type { AgentEnd, Heard, PipelineSteps } from './pipeline';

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
  sessionOfMark: (mark: string) => string | null;
  brainOf: (project: string) => { dir: string } | null;
  /** The bot's job, in the team's words, as its page has it now. */
  jobOf: (project: string, bot: string) => Promise<string>;
  /** What is left today for the builds of this bot. */
  room: (build: Pick<Build, 'project' | 'bot'>) => Room;
  /**
   * Where the agents' folders of builds are. Outside the bots' folder and every worktree: what is used inside those is
   * counted by the folder, and here it is counted by the session.
   */
  root: string;
  /** Each line an agent of the build prints, without secrets. */
  onLine?: (build: Build, line: string) => void;
  now: () => number;
};

/** What the task's `task.md` says was agreed. */
export const agreedOf = (b: Pick<Build, 'criteria' | 'approach'>): string =>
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

  const maskOf = (b: Build) => (text: string) =>
    leaks.mask({ id: b.id, taskId: b.taskId ?? '' }, text, '', true).text;

  const checkDeps = async (b: Build): Promise<CheckDeps> => {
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
    const files: BrainFiles = await placeBrain({
      brainDir: brain.dir,
      dest,
      texts: [b.item.title, ...details.texts.map((t) => t.text)],
      prefix,
    });
    return { prefix, files };
  };

  /** Keeps a session on the task before its process is there: what it uses is the task's from the first request. */
  const keepSession = async (b: Build, id: string): Promise<void> => {
    const { taskId } = b;
    if (taskId === null) return;
    // A build that practised costs a customer nothing until a person uses what it made.
    if (isUnbilled(b)) await d.usage.setBillable(taskId, id, false);
    if (!taskOf(b).botSessions?.includes(id))
      await ops.mutateTask(taskId, (t) => {
        t.botSessions = [...new Set([...(t.botSessions ?? []), id])];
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
        'task' | 'model' | 'practising' | 'mask' | 'heard' | 'signal' | 'onLine'
      >,
    ) => BuildAgentCall,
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
    if (lost !== null) await keepSession(b, lost);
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
              model: b.model,
              practising: isUnbilled(b),
              mask: maskOf(b),
              heard: {
                session: async (id) => {
                  await keepSession(b, id);
                  await heard.session(id);
                },
                helper: (id) => keepSession(b, id),
                mark: heard.mark,
                used: (total) => {
                  used = total;
                  return heard.used(total);
                },
              },
              signal: held,
              onLine: (line) => d.onLine?.(b, line),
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
      const task = taskOf(b);
      const done = await setup.setupDone(task.id, signal);
      if (done.ok || !done.cutOff || signal.aborted) return done;
      await d.setupAgain(taskOf(b));
      return setup.setupDone(task.id, signal);
    },

    // `startItem` knows a start of its own (`Task.itemStart`) and does nothing twice; what was stored before a crash
    // does not tell whether the tracker got it.
    isStarted: async () => false,

    startItem: async (b) => {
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

    baseline: async (b, signal) => baselineOf(await checkDeps(b), b, signal),
    check: async (b, signal) => checkRound(await checkDeps(b), b, signal),
    unchanged: async (b, signal) => isAsChecked(await checkDeps(b), b, signal),

    build: async (b, ask, heard, signal) => {
      const dir = buildDir(d.root, b.id);
      const out = path.join(dir, 'build', 'out');
      const task = taskOf(b);
      const { criteria } = b;
      const last = ask.last ?? undefined;
      const refused = ask.refused ?? undefined;
      const { cutOff, replies } = ask;
      let prompt: string;
      if (ask.resume !== null)
        prompt = nextRoundPrompt({
          out,
          criteria,
          last,
          refused,
          cutOff,
          replies,
        });
      else {
        const places = await placesOf(b);
        // Only what the project lets the agents of its tasks read.
        const brain = launch.brainToRead(task)
          ? await brainFor(
              b,
              path.join(dir, 'build', 'brain'),
              await detailsOf(b),
            )
          : null;
        prompt = buildPrompt({
          job: await d.jobOf(b.project, b.bot),
          out,
          itemFile: taskFileOf(task),
          brain,
          criteria,
          approach: b.approach,
          repositories: [
            ...places.map((p) => ({ name: p.name, path: p.w.worktreePath })),
            ...b.repositories
              .filter((name) => !places.some((p) => p.name === name))
              .map((name) => ({ name, path: null })),
          ],
          baseline: b.baseline,
          halfDone: cutOff,
          last,
          refused,
          replies,
        });
      }
      return agentCall(b, heard, signal, (common) => ({
        ...common,
        kind: 'build',
        resume: ask.resume,
        timeLeftMs: ask.timeLeftMs,
        prompt,
        out,
        log: {
          project: b.project,
          id: buildLogId(b.id, 'build', b.rounds.length),
        },
      }));
    },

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
      });
      return agentCall(b, heard, signal, (common) => ({
        ...common,
        kind: 'review',
        work,
        prompt,
        out,
        log: {
          project: b.project,
          id: buildLogId(b.id, 'review', b.rounds.length),
        },
      }));
    },
  };
}
