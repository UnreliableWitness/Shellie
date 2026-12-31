import { lookKey } from '../../shared/botLook';
import { sameName } from '../../shared/text';
import { azRunner } from '../brain/azure/az';
import { readAzureConfig } from '../brain/azure/config';
import { kindOf, kindRecords, opensNow } from '../../shared/botRecord';
import { sizeOf } from '../../shared/botTags';
import { readUses } from '../brain/ways/store';
import { pastScore } from '../../shared/botPast';
import { createPast, type Past } from './implement/past/past';
import { dayKey } from '../../shared/time';
import { beforeReview, moveTidySetting } from '../brain/ways/beforeReview';
import path from 'node:path';
import { isAuditKey } from '../../shared/botAudit';
import { isUnpostedTry } from '../../shared/botFigures';
import { isBuildKey } from '../../shared/botFix';
import { isPrKey } from '../../shared/botPr';
import { botItemKey } from '../../shared/botTracker';
import {
  blocksOf,
  buildLimitOf,
  botAgentOf,
  botModelOf,
  botsOf,
  botsPlace,
  claudeModelOf,
  codexModelOf,
  computerLimitOf,
  mayBuild,
  withoutBot,
  type BotsAll,
  type BotsSettings,
} from '../../shared/bots';
import { isEnded } from '../../shared/botBuild';
import { BOT_REFUSALS } from '../../shared/botView';
import { trackerName } from '../../shared/trackers';
import { errorMessage } from '../../shared/errors';
import type { AgentProbe } from '../../shared/agents';
import type { Connection, Repo, Task } from '../../shared/types';
import type { OpenCodeAsk } from '../budget/openCodeRemote';
import type { OpencodeModelList } from '../dreams/models';
import type { BotRuns } from '../ledger/attribute';
import type { Platform } from '../platform/Platform';
import { gitRemoteUrl, type RemoteReader } from '../projects/remotes';
import { parseAzureReposRemote } from '../services/azureRepos';
import { targetOf } from '../services/effectiveConfig';
import type { GitClient } from '../services/GitClient';
import type { runWithInput } from '../agents/run';
import { parseGithubRemote } from '../trackers/github/remote';
import type { Tracker } from '../trackers/Tracker';
import { createOutbound, guarded } from './outbound';
import type { BotRun, BotStore } from './BotStore';
import { dayWindow } from '../dreams/limit';
import { agentCall } from './agentCall';
import type { CodexHere } from './codexHere';
import type { AskCall } from './ask/askBot';
import { dayRoom } from './ceiling';
import { botLimit, botModelPriced } from './limit';
import {
  customItem,
  postCustomTry,
  tryCustom,
  type CustomDeps,
} from './custom/custom';
import { auditItem, type AuditDeps } from './audit/audit';
import { lookAudit, whyNoLook } from './audit/look';
import { createAuditStore } from './audit/AuditStore';
import { prepareAudit } from './audit/prepare';
import { projectCalls } from './projectCalls';
import {
  keeperItem,
  lookClosed,
  shadowKeeper,
  type KeeperDeps,
} from './keeper/keeper';
import { noteRun, readKeeper } from './keeper/store';
import { endMarked } from '../platform';
import type { TaskServices } from '../tasks/taskServices';
import type { UsageStore } from '../usage/UsageStore';
import { buildAgent, CALL_MARK } from './implement/buildAgent';
import type { BuildTeller } from './implement/buildLive';
import { buildTitle, cleanLeftCalls } from './implement/opencodeCli';
import { opencodeHere } from './implement/opencodeHere';
import type { BuildStore } from './implement/BuildStore';
import type { ImplementEvent } from './implement/implementTelemetry';
import { CHECK_MARK } from './implement/check';
import { createLane, type Lane } from './implement/lane';
import { createLaneTasks } from './implement/laneTasks';
import { createSteps } from './implement/steps';
import { createImplementWiring } from './implement/wiring';
import { listBots, readBotPages } from './pages';
import { readTeamPause } from './teamPause';
import {
  lookPrs,
  postPrTry,
  prItem,
  tryPr,
  type PrDeps,
  type PrSeen,
} from './pr/pr';
import {
  lookMerged,
  mergedItem,
  postMergedTry,
  tryMerged,
  type MergedDeps,
} from './merged/merged';
import { preparePr } from './pr/prepare';
import { discardFix, openFix, pushFix, type Acted } from './fix/act';
import { fixItem, lookBuilds, tryFix, type FixDeps } from './fix/fix';
import { collectFix, prepareFix } from './fix/prepare';
import { prepareRun } from './prepare';
import { createRunLogs, type RunLogs } from './runLog';
import {
  startBotScheduler,
  type BotScheduler,
  type BotSchedulerDeps,
} from './scheduler';
import { releaseOwnClaims } from './run/itemLock';
import { postTry, triageItem, tryItem, type TriageDeps } from './triage';

/**
 * Whether the Implementer builds what it found clear, once the person allowed that. False: main gives `startBots` no
 * `builds`, so nothing is built, no file is made, and a clear item waits with its tag.
 */
export const BUILDS_ON: boolean = true;

/** What building needs beside what the bots have; left out, nothing is built. */
export type BuildNeeds = {
  store: BuildStore;
  /** The very ones the windows use (`Services.onTaskServices`). */
  services: TaskServices;
  handlers: Parameters<typeof createLaneTasks>[0];
  usage: Pick<UsageStore, 'setBillable'>;
  sessionExists: (id: string) => boolean;
  /** Looks for the Claude Code of this computer. */
  probeClaude: () => Promise<AgentProbe>;
  /** Looks for the OpenCode of this computer. */
  probeOpencode: () => Promise<AgentProbe>;
  /** Each line an agent of a build prints, without secrets. */
  onLine?: (buildId: string, line: string) => void;
  /** Told what goes on in the builds, for the pages. */
  live?: BuildTeller;
  /** Told of every change of a build that was kept, after `live`. */
  onSaved?: NonNullable<BuildStore['onSaved']>;
};

/** Where the agents of builds have their folders: outside the bots' (`StepsDeps.root`). */
export const buildsDirOf = (userData: string): string =>
  path.join(userData, 'builds');

/** Where bots run: `<userData>/bots/<connectionId>/{work,out}`. The ledger knows a bot's usage by this folder. */
export const botsDirOf = (userData: string): string =>
  path.join(userData, 'bots');

/** Whether a run is a try nobody posted, as `BotRuns.triedOf` says it: null leaves what the ledger has. */
function triedIn(run: BotRun): boolean | null {
  if (!isUnpostedTry(run)) return false;
  // These were never billed; the others are not since the runs say so themselves.
  const known =
    run.outcome === 'tried' ||
    run.draft === true ||
    run.unbilledUntilPosted === true;
  return known ? true : null;
}

/** What the ledger asks about bot runs: the run of a session, else the project's run that is going now. */
export function botRunsFor(store: BotStore, userData: string): BotRuns {
  return {
    dir: botsDirOf(userData),
    triedOf: (sessionId) => {
      const run = store.bySession(sessionId)?.run;
      return run ? triedIn(run) : null;
    },
    triesKey: () =>
      JSON.stringify(
        store
          .allRuns()
          .filter((r) => triedIn(r) === true)
          .map((r) => [r.sessionId, ...(r.sessions ?? [])])
          // One without a session yet changes nothing that is stored.
          .filter((ids) => ids.some((id) => id !== null)),
      ),
    runOf: (connectionId, sessionId, ask = false) => {
      const known = store.bySession(sessionId);
      // Usage is read while the run goes, before its session is stored: one bot runs at a time, so it is that run's.
      const run =
        known?.project === connectionId
          ? known.run
          : known || ask
            ? null
            : store.unfinished().find((u) => u.project === connectionId)?.run;
      return run
        ? {
            bot: run.botId,
            // A run on a pull request, a failed build or a part of the code is about no work item: its cost carries
            // the title only, and an audit's not even that.
            itemId:
              run.pr ||
              run.fix ||
              run.wiki ||
              isPrKey(run.itemId) ||
              isBuildKey(run.itemId) ||
              isAuditKey(run.itemId)
                ? null
                : run.itemId,
            itemTitle: isAuditKey(run.itemId)
              ? 'Security audit'
              : (run.pr ?? run.wiki?.pr)
                ? `Pull request ${(run.pr ?? run.wiki?.pr)?.id}: ${run.itemTitle}`
                : run.itemTitle,
          }
        : null;
    },
  };
}

type StartBotsDeps = {
  userData: string;
  /** This computer, as its commits in a brain name it. */
  installId: string;
  store: BotStore;
  settings: {
    get(): { bots: BotsAll };
    updateBotsOf(
      connectionId: string,
      fn: (current: BotsSettings) => BotsSettings,
    ): Promise<unknown>;
  };
  git: GitClient;
  platform: Pick<
    Platform,
    | 'opencodeCommand'
    | 'claudeCommand'
    | 'codexCommand'
    | 'shellCommand'
    | 'toolCommand'
  >;
  run: typeof runWithInput;
  reader: Pick<
    OpenCodeAsk,
    'dreamTokens' | 'sessionModels' | 'sessionFolder' | 'sessionTitled'
  >;
  trackers: { tracker(connectionId: string): Tracker };
  connections: () => Connection[];
  repos: () => Repo[];
  /** Checks a connection's sign-in and keeps who it is. */
  verify: (connectionId: string) => Promise<Connection>;
  /** Every task on this computer: an item that has one is somebody's already. */
  tasks: () => Task[];
  /** The app's kept reads of the folders' remotes; left out, each read runs git. */
  remotes?: RemoteReader;
  /** The project's brain; null when it has none this Shellie can use. */
  brainOf: (connectionId: string) => { dir: string } | null;
  /** The base branch a repo's config names. */
  configBase: (repoPath: string) => Promise<string>;
  models: Pick<OpencodeModelList, 'known' | 'get'>;
  onBattery: () => boolean;
  /** Whether the monthly budget the model is paid from stops unattended work. */
  budgetStops?: BotSchedulerDeps['budgetStops'];
  agentWorking: () => boolean;
  dreamRunning: () => boolean;
  changed: () => void;
  /** Another command line than plain `claude` for a Claude Code run (a fake in tests). */
  claudeBase?: string;
  codex: CodexHere;
  /** A line of a run's output, as the agent prints it. */
  onLine?: (project: string, runId: string, line: string) => void;
  /** The identity ids of the project's team members (cached); throws when they cannot be read. */
  teamMembers?: (connectionId: string) => Promise<Set<string>>;
  /** Sends a usage event; left out, nothing is counted. */
  event?: ImplementEvent;
  every?: (ms: number, fn: () => Promise<void>) => () => void;
  /** Left out while nothing is built (`BUILDS_ON`). */
  builds?: BuildNeeds;
};

/** A remote's repository name, an Azure Repos or a github.com one; null for any other remote. */
export const remoteRepoName = (url: string): string | null =>
  parseAzureReposRemote(url)?.repo ?? parseGithubRemote(url)?.name ?? null;

/**
 * The bots of this computer, built from the app's services. Nothing runs, and nothing is asked of Azure DevOps,
 * OpenCode or git, for a project whose bots the colleague has not switched on.
 */
export async function startBots(d: StartBotsDeps): Promise<
  BotScheduler & {
    /** The Implementer's builds; null while nothing is built. */
    lane: Lane | null;
    /** Why nothing is built though it is on: the file with the builds could not be read. Null when it could. */
    buildsUnread: string | null;
    /** The audits of this computer: one store for the app, or a change could be lost under another. */
    audits: ReturnType<typeof createAuditStore>;
    /** The computer is awake again after `suspend`. */
    wake: () => void;
    /** Whether a run or a build has something going that a quit must end. */
    atWork: () => boolean;
    postTry: (project: string, runId: string) => ReturnType<typeof postTry>;
    /** What the colleague does with a fix that waits here: push it, open it as a pull request, or discard it. */
    fixAct: (
      project: string,
      runId: string,
      what: 'push' | 'open' | 'discard',
    ) => Promise<Acted>;
    /** What a run printed and wrote, as kept on this computer. */
    runLog: RunLogs['read'];
    /**
     * The agent call of an ask about a bot: a bot's locked-down call, without the day's ceiling (an ask is the
     * person's own doing), its use counted as the bots'.
     */
    askCall: (project: string) => AskCall;
    /** What the Implementer would have done with items people finished. */
    past: Past;
  }
> {
  await d.store.load();
  const settingsOf = (project: string) =>
    botsOf(d.settings.get().bots, project);
  const limit = botLimit({
    reader: d.reader,
    limit: (project) => {
      const s = settingsOf(project);
      return s.enabled ? s.limit : null;
    },
    reported: (project, day) => d.store.reportedOn(project, day),
    computer: {
      projects: () => Object.keys(d.settings.get().bots.projects),
      limit: () => computerLimitOf(d.settings.get().bots),
    },
    now: Date.now,
  });
  const logs = createRunLogs(botsDirOf(d.userData));
  const connection = (project: string) =>
    d.connections().find((c) => c.id === project) ?? null;
  const outbound = (project: string) =>
    createOutbound(d.brainOf(project)?.dir ?? null);
  /** What bots write on it for people goes through `outbound` first. */
  const tracker = (project: string) => {
    try {
      return guarded(d.trackers.tracker(project), outbound(project));
    } catch {
      return null;
    }
  };
  const baseBranch = targetOf(d);
  let n = 0;
  /** `apart`: for the Security auditor's runs (`projectCalls`). */
  const triageDeps = (
    project: string,
    o: { apart?: boolean } = {},
  ): TriageDeps => {
    const conn = connection(project);
    const t = tracker(project);
    if (!conn || !t) throw new Error('The project’s connection is not there');
    return {
      tracker: t,
      store: d.store,
      prepare: (o) => {
        const brain = d.brainOf(project);
        if (!brain) throw new Error('The project has no brain');
        return prepareRun(
          { git: d.git, baseBranch },
          {
            root: path.join(botsDirOf(d.userData), project),
            brainDir: brain.dir,
            repos: d
              .repos()
              .filter((r) => r.connectionId === project)
              .map((r) => ({ name: r.name, path: r.path })),
            ...o,
          },
        );
      },
      ...projectCalls(
        { ...d, settings: () => d.settings.get().bots, limit, logs },
        project,
        o,
      ),
      workItemUrl: (id, repo) =>
        t.items.link(botItemKey(conn.project, repo, id)),
      wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      random: Math.random,
      now: Date.now,
      newId: () => `${Date.now().toString(36)}-${(n += 1).toString(36)}`,
    };
  };

  /** A keeper's run rests on Triage's: the same agent call, usage and clock, with the brain's keeper file beside it. */
  const keeperDeps = (project: string): KeeperDeps => {
    const base = triageDeps(project);
    const brain = d.brainOf(project);
    const conn = connection(project);
    const t = tracker(project);
    if (!brain || !conn || !t) throw new Error('The project has no brain');
    const person = conn.user ?? 'Shellie';
    return {
      ...base,
      tracker: t,
      // The same folder as Triage's; what a keeper adds (the pull requests) is passed through to it.
      prepare: base.prepare,
      brain: {
        read: () => readKeeper(brain.dir),
        note: (o) =>
          noteRun(
            { git: d.git, person: { installId: d.installId, name: person } },
            brain.dir,
            o,
          ),
      },
      person,
    };
  };

  /**
   * A custom bot's run rests on Triage's too. Its folder holds what its blocks let it read: a bot that reads no code
   * works in a folder of its own, so the repos Triage and the keeper keep are neither shown to it nor torn down.
   */
  const customDeps = (project: string): CustomDeps => {
    const base = triageDeps(project);
    const conn = connection(project);
    const t = tracker(project);
    if (!conn || !t) throw new Error('The project’s connection is not there');
    return {
      ...base,
      tracker: t,
      prepare: ({ reads, ...o }) => {
        const brain = d.brainOf(project);
        if (!brain) throw new Error('The project has no brain');
        const code = reads.includes('repos');
        return prepareRun(
          { git: d.git, baseBranch },
          {
            root: path.join(
              botsDirOf(d.userData),
              project,
              ...(code ? [] : ['plain']),
            ),
            brainDir: brain.dir,
            noBrain: !reads.includes('brain'),
            repos: code
              ? d
                  .repos()
                  .filter((r) => r.connectionId === project)
                  .map((r) => ({ name: r.name, path: r.path }))
              : [],
            ...o,
          },
        );
      },
      person: conn.user ?? 'Shellie',
    };
  };

  /** The colleague's clone of a repository of the project, by the name the tracker (Azure DevOps, GitHub) has for it. */
  const cloneOf = (project: string) => async (repo: string) => {
    for (const r of d.repos().filter((x) => x.connectionId === project)) {
      const name = remoteRepoName(
        (await d.git.remoteUrl(r.path, 'origin').catch(() => null)) ?? '',
      );
      if (name && sameName(name, repo)) return r.path;
    }
    return null;
  };

  /** A failed-build bot's run: Triage's agent call and clock, a worktree the agent may edit, the build's mark. */
  const fixDeps = (project: string): FixDeps => {
    const base = triageDeps(project);
    const conn = connection(project);
    const t = tracker(project);
    if (!conn || !t) throw new Error('The project’s connection is not there');
    return {
      ...base,
      tracker: t,
      clone: cloneOf(project),
      mainBranch: async (repoPath) =>
        (await baseBranch({ path: repoPath })).replace(/^origin\//, ''),
      prepare: (o) =>
        prepareFix(
          { git: d.git },
          {
            root: path.join(botsDirOf(d.userData), project, 'fix'),
            brainDir: d.brainOf(project)?.dir ?? null,
            ...o,
          },
        ),
      collect: (o) => collectFix({ git: d.git }, o),
      person: conn.user ?? 'Shellie',
      // Not wired: no pull request's build is taken, as when the list cannot be read.
      members: () =>
        d.teamMembers
          ? d.teamMembers(project)
          : Promise.reject(new Error('The team’s members are not read here')),
    };
  };

  /** A pull request bot's run: Triage's agent call and clock, the pull request's own folder and lock. */
  const prDeps = (project: string): PrDeps => {
    const base = triageDeps(project);
    const conn = connection(project);
    const t = tracker(project);
    if (!conn || !t) throw new Error('The project’s connection is not there');
    return {
      ...base,
      tracker: t,
      clone: cloneOf(project),
      prepare: (o) =>
        preparePr(
          { git: d.git },
          {
            root: path.join(botsDirOf(d.userData), project, 'pr'),
            brainDir: d.brainOf(project)?.dir ?? null,
            ...o,
          },
        ),
      person: conn.user ?? 'Shellie',
    };
  };

  /** What each pull request bot's looks found, by project and bot, for as long as the app runs. */
  const prSeen = new Map<string, PrSeen>();

  /** Per GitHub project, the repositories whose wiki had no pages, for as long as the app runs. */
  const noWikiPages = new Map<
    string,
    NonNullable<MergedDeps['wikiPerRepo']>['noPages']
  >();

  /** A wiki bot's run: the pull request's folder as what landed, in a folder of its own, and the mark as its lock. */
  const mergedDeps = (project: string): MergedDeps => {
    const base = triageDeps(project);
    const conn = connection(project);
    const t = tracker(project);
    if (!conn || !t) throw new Error('The project’s connection is not there');
    const noPages = noWikiPages.get(project) ?? new Map();
    noWikiPages.set(project, noPages);
    return {
      ...base,
      tracker: t,
      ...(conn.provider === 'github' ? { wikiPerRepo: { noPages } } : {}),
      clone: cloneOf(project),
      prepare: (o) =>
        preparePr(
          { git: d.git },
          {
            root: path.join(botsDirOf(d.userData), project, 'merged'),
            brainDir: d.brainOf(project)?.dir ?? null,
            ...o,
          },
        ),
      person: conn.user ?? 'Shellie',
    };
  };

  const audits = createAuditStore(botsDirOf(d.userData));
  /** The Security auditor's: Triage's agent call and clock with a limit of its own, and nothing of the tracker. */
  const auditDeps = (project: string): AuditDeps => {
    const base = triageDeps(project, { apart: true });
    const brain = d.brainOf(project);
    if (!brain) throw new Error('The project has no brain');
    const repos = () =>
      d
        .repos()
        .filter((r) => r.connectionId === project)
        .map((r) => ({ name: r.name, path: r.path }));
    return {
      ...base,
      audit: audits,
      git: d.git,
      brainDir: brain.dir,
      repos,
      baseBranch,
      prepare: (o) =>
        prepareAudit(
          { git: d.git, baseBranch },
          {
            root: path.join(botsDirOf(d.userData), project),
            brainDir: brain.dir,
            repos: repos(),
            ...o,
          },
        ),
    };
  };

  const every =
    d.every ??
    ((ms: number, fn: () => Promise<void>) => {
      const timer = setInterval(() => void fn(), ms);
      timer.unref();
      return () => clearInterval(timer);
    });

  /** The lane and the wiring need each other: the lane is asked only once both are there. */
  let buildsUnread: string | null = null;
  let laneFree = (): void => undefined;
  const lane = d.builds
    ? await makeLane(d.builds).catch((e: unknown) => {
        // The other bots do not need it.
        buildsUnread = errorMessage(e);
        console.error('[builds] nothing is built', buildsUnread);
        return null;
      })
    : null;
  const implement = createImplementWiring({
    git: d.git,
    remotes: d.remotes ?? { remoteUrl: gitRemoteUrl(d.git) },
    baseBranch,
    connection,
    tracker,
    brainOf: d.brainOf,
    repos: d.repos,
    tasks: d.tasks,
    verify: d.verify,
    triageDeps,
    rootOf: (project) => path.join(botsDirOf(d.userData), project),
    now: Date.now,
    event: d.event,
    ...(lane ? { builder: lane.builder } : {}),
  });

  async function makeLane(b: BuildNeeds): Promise<Lane> {
    const read = await b.store.load();
    b.store.onSaved = (was, now) => {
      b.live?.saved(was, now);
      b.onSaved?.(was, now);
    };
    if (read.recovered)
      console.error('[builds] builds.json was unreadable and was moved away');
    // The page of such a build is that of its run, and a new build of its item goes by it.
    d.store.keepRuns((project, runId) =>
      b.store.all(project).some((x) => x.runId === runId && !isEnded(x)),
    );
    const room = (o: { project: string; bot: string }) =>
      dayRoom(
        buildLimitOf(settingsOf(o.project), o.bot),
        b.store.usedToday(o.bot, o.project),
      );
    const root = buildsDirOf(d.userData);
    const acts = createLaneTasks(b.handlers, b.services);
    const item = (project: string) => implement.itemDeps(project);
    return createLane({
      ...d,
      ...acts,
      // A start that waited for the lane goes on as soon as it is free.
      changed: () => {
        d.changed();
        laneFree();
      },
      builds: b.store,
      services: b.services,
      usage: b.usage,
      opencode: opencodeHere({
        probe: b.probeOpencode,
        changed: () => d.changed(),
        now: Date.now,
      }),
      live: b.live,
      steps: createSteps({
        ...d,
        ...acts,
        builds: b.store,
        services: b.services,
        usage: b.usage,
        item,
        agent: buildAgent({
          launch: b.services.launch,
          platform: d.platform,
          run: d.run,
          endMarked,
          remotes: (folder) => d.git.remotes(folder),
          sessionExists: b.sessionExists,
          claudeVersion: async () => (await b.probeClaude()).version,
          opencode: {
            launch: b.services.launch,
            platform: d.platform,
            git: d.git,
            sessionFolder: (id) => d.reader.sessionFolder(id),
          },
          logs,
        }),
        sessionOfMark: (mark) => d.reader.sessionTitled(buildTitle(mark)),
        jobOf: async (project, bot) => {
          const brain = d.brainOf(project);
          const pages = brain && (await readBotPages(d.git, brain.dir));
          const page = pages?.bots.find((x) => x.id === bot);
          if (!page) throw new Error('The bot is not in the brain now.');
          return page.job;
        },
        beforeReview: async (project) => {
          const brain = d.brainOf(project);
          if (!brain) return [];
          await moveTidySetting(d.git, brain.dir, dayKey(new Date()), {
            settings: () => settingsOf(project),
            update: (fn) => d.settings.updateBotsOf(project, fn),
          });
          return beforeReview(brain.dir);
        },
        room,
        root,
        look: {
          environments: async (project, bot) => {
            const brain = d.brainOf(project);
            const on = settingsOf(project).looks[bot] ?? [];
            if (!brain || on.length === 0) return [];
            const { environments } = await readAzureConfig(brain.dir);
            return environments.filter((e) => on.includes(lookKey(e)));
          },
          az: azRunner(d.platform),
          fetcher: fetch,
        },
        onLine: (build, line) => b.onLine?.(build.id, line),
        live: b.live,
        now: Date.now,
      }),
      projects: () => Object.keys(d.settings.get().bots.projects),
      item,
      putRight: (project, silent) => implement.putRight(project, silent),
      connected: (project) => connection(project) !== null,
      blocked: (build) => scheduler.buildBlock(build),
      budgetStops: d.budgetStops,
      modelOf: (project, bot) => botModelOf(settingsOf(project), bot),
      answersSince: (project, bot) => settingsOf(project).answers[bot] ?? null,
      askedPulls: (project) => {
        const place = connection(project)?.project;
        const pulls = tracker(project)?.pulls;
        return place && pulls ? { place, pulls } : null;
      },
      activeAt: (taskId) => b.services.activeAt(taskId),
      opensItself: async (build) => {
        const answers = settingsOf(build.project).opens[build.bot] ?? [];
        const kind = kindOf(build.item.type, sizeOf(build.itemTags ?? []));
        const brain = d.brainOf(build.project);
        if (!brain || !answers.some((a) => a.on && a.kind === kind))
          return false;
        const records = kindRecords(await readUses(brain.dir), answers);
        return opensNow(records, answers, { kind, endedAt: build.endedAt });
      },
      mayBuild: (project, bot, model) =>
        mayBuild(settingsOf(project), bot, model),
      room,
      outbound,
      root,
      endMarked: (mark, of) =>
        endMarked(of === 'agent' ? CALL_MARK : CHECK_MARK, mark),
      now: Date.now,
      every,
    });
  }

  const scheduler = startBotScheduler({
    installId: d.installId,
    settings: () => d.settings.get().bots,
    noteSince: async (project, since) => {
      await d.settings.updateBotsOf(project, (s) => ({
        ...s,
        acceptedSince: { ...since, ...s.acceptedSince },
      }));
    },
    forgetBots: async (project, ids) => {
      await d.settings.updateBotsOf(project, (s) => ids.reduce(withoutBot, s));
    },
    notePlace: async (project, onFor) => {
      await d.settings.updateBotsOf(project, (s) => ({
        ...s,
        onFor: s.onFor ?? onFor,
      }));
    },
    forgetSwitchOn: async (project) => {
      await d.settings.updateBotsOf(project, (s) => ({
        ...s,
        enabled: false,
        accepted: {},
        acceptedSince: {},
        onFor: null,
      }));
    },
    store: d.store,
    project: (project) => {
      const conn = connection(project);
      return conn
        ? {
            place: conn.project,
            brainDir: d.brainOf(project)?.dir ?? null,
            onFor: botsPlace(conn),
          }
        : null;
    },
    readPages: (brainDir) => readBotPages(d.git, brainDir),
    teamPaused: async (brainDir) =>
      (await readTeamPause(d.git, brainDir)) !== null,
    tracker,
    modelKnown: (model) => {
      switch (botAgentOf(model)) {
        // Claude Code's three are always there; whether Claude Code itself is shows when a run starts.
        case 'claude':
          return claudeModelOf(model) !== null;
        // Codex too says when a run starts whether it is there and has the model.
        case 'codex':
          return codexModelOf(model) !== null;
        case 'opencode': {
          const list = d.models.known();
          if (list !== null) return list.includes(model);
          // Not read yet in this session: ask, and say so once it is.
          void d.models.get().then(
            (read) => read && d.changed(),
            () => undefined,
          );
          return null;
        }
      }
    },
    readModels: () => d.models.get(),
    modelPriced: botModelPriced,
    hasRoom: (project) => limit.hasRoom(project),
    computerHasRoom: () => limit.computerHasRoom(),
    budgetStops: d.budgetStops,
    agentWorking: d.agentWorking,
    onBattery: d.onBattery,
    dreamRunning: d.dreamRunning,
    triage: (job) => triageItem(triageDeps(job.project), job),
    keeper: (job) => keeperItem(keeperDeps(job.project), job),
    shadowKeeper: (job) => shadowKeeper(keeperDeps(job.project), job),
    keeperLook: (o) => lookClosed(keeperDeps(o.project), o),
    custom: (job) => customItem(customDeps(job.project), job),
    tryCustom: (job) => tryCustom(customDeps(job.project), job),
    tryItem: (job) => tryItem(triageDeps(job.project), job),
    pr: (job) => prItem(prDeps(job.project), job),
    tryPr: (job) => tryPr(prDeps(job.project), job),
    prLook: (o) => {
      const key = `${o.project}\n${o.bot.id}`;
      const seen = prSeen.get(key) ?? new Map();
      prSeen.set(key, seen);
      return lookPrs(prDeps(o.project), { ...o, seen });
    },
    merged: (job) => mergedItem(mergedDeps(job.project), job),
    tryMerged: (job) => tryMerged(mergedDeps(job.project), job),
    mergedLook: (o) => lookMerged(mergedDeps(o.project), o),
    fix: (job) => fixItem(fixDeps(job.project), job),
    tryFix: (job) => tryFix(fixDeps(job.project), job),
    fixLook: (o) => lookBuilds(fixDeps(o.project), o),
    implement: implement.run,
    tryImplement: implement.tryRun,
    implementLook: implement.look,
    audit: {
      look: (o) => lookAudit(auditDeps(o.project), o),
      whyNot: async (o) => whyNoLook(auditDeps(o.project), o),
      run: async (job) => {
        const result = await auditItem(auditDeps(job.project), job);
        // A run gives any error back as the setup's; when it was its file, this read says so as a look would.
        if (result.outcome === 'failed' && result.kind === 'setup')
          await audits.read(job.project);
        return result;
      },
    },
    itemBlocked: implement.itemBlocked,
    settleStart: implement.settleStart,
    freeStart: implement.freeStart,
    isRowOver: implement.isRowOver,
    ...(d.builds
      ? {
          // `wish`: only that there is one counts, and here a person asks.
          buildGate: (o) =>
            lane
              ? (lane.builder.whyNot?.({ ...o, wish: '' }) ?? null)
              : {
                  why: 'other',
                  says: `The builds on this computer could not be read, so nothing is built: ${buildsUnread}`,
                },
        }
      : {}),
    releaseOwnClaims: async (o) => {
      // The builds first: a claim that became a build's hold is not given back.
      if (o.only !== 'auditor') await lane?.putRight(o.project);
      await releaseOwnClaims(
        { ...triageDeps(o.project), built: implement.built },
        o,
      );
    },
    now: Date.now,
    every,
    changed: d.changed,
  });
  laneFree = () => {
    if (lane?.state().current === null) scheduler.kick();
  };
  // Whatever agent the bots have now: a crash can have left keys of providers.
  void cleanLeftCalls();
  // A build an earlier start left goes on without waiting for the first minute.
  void lane?.tick();
  const past = createPast({
    git: d.git,
    baseBranch,
    rootOf: (project) => path.join(botsDirOf(d.userData), project),
    brainOf: d.brainOf,
    world: async (project) => {
      const conn = connection(project);
      const t = tracker(project);
      if (!conn || !t) throw new Error('The project’s connection is not there');
      return {
        place: conn.project,
        items: t.items,
        repositories: await implement.repositories(project),
        link: (id, repo) => t.items.link(botItemKey(conn.project, repo, id)),
      };
    },
    agent: triageDeps,
    alone: (project, abort, fn) => scheduler.alone(project, abort, fn),
    ended: (test) => {
      const { good, of } = pastScore(test);
      d.event?.('bot.past', {
        outcome: test.state,
        items: test.items.length,
        judged: of,
        good,
        tokens: test.tokens,
        ms: Date.now() - Date.parse(test.at),
      });
    },
    changed: () => d.changed(),
    now: Date.now,
  });

  return {
    ...scheduler,
    lane,
    buildsUnread,
    audits,
    stop: () => {
      scheduler.stop();
      void lane?.quit();
    },
    suspend: () => {
      scheduler.suspend();
      lane?.sleep();
    },
    wake: () => lane?.wake(),
    quit: async () => {
      await Promise.all([scheduler.quit(), lane?.quit()]);
      await d.builds?.live?.flush();
    },
    atWork: () => scheduler.running() !== null || lane?.busy() === true,
    runLog: (project, runId) => logs.read(project, runId),
    past,
    askCall: (project) => (o) =>
      agentCall(
        {
          platform: d.platform,
          run: d.run,
          sessionModels: (id) => d.reader.sessionModels(id),
          claudeBase: d.claudeBase,
          codex: d.codex,
          onUsed: (used) => {
            void d.store
              .addReported(project, dayWindow(Date.now()).day, used)
              .catch(() => undefined);
          },
        },
        { project, ...o },
      ),
    fixAct: async (project, runId, what) => {
      const conn = connection(project);
      const t = tracker(project);
      if (!conn || !t)
        return {
          ok: false as const,
          reason: 'The project’s connection is not there',
        };
      const act = {
        git: d.git,
        tracker: t,
        store: d.store,
        clone: cloneOf(project),
        trackerName: trackerName(conn),
      };
      const about = { project, place: conn.project, runId };
      return what === 'push'
        ? pushFix(act, about)
        : what === 'open'
          ? openFix(act, about)
          : discardFix(act, about);
    },
    postTry: (project, runId) => {
      const conn = connection(project);
      if (!conn)
        return Promise.resolve({
          ok: false as const,
          reason: 'The project’s connection is not there',
        });
      const about = { project, place: conn.project, runId };
      const run = d.store.run(project, runId);
      if (run?.kind === 'implementer') return implement.post(about);
      // It would be posted as Triage's.
      if (run?.kind === 'auditor')
        return Promise.resolve({
          ok: false as const,
          reason: BOT_REFUSALS.noItem,
        });
      if (run?.kind !== 'custom') return postTry(triageDeps(project), about);
      const onPr = run.pr !== undefined;
      // A custom bot's try is posted as the bot is now: under its name, with the tags it may still set.
      const brain = d.brainOf(project);
      return (brain ? listBots(d.git, brain.dir) : Promise.resolve([])).then(
        (pages) => {
          const page = pages.find((p) => p.ok && p.bot.id === run.botId);
          if (!page?.ok || page.bot.kind !== 'custom')
            return {
              ok: false as const,
              reason: 'That bot is not in the brain',
            };
          if (run.wiki !== undefined)
            return postMergedTry(mergedDeps(project), {
              ...about,
              bot: page.bot,
            });
          return onPr
            ? postPrTry(prDeps(project), { ...about, bot: page.bot })
            : postCustomTry(customDeps(project), {
                ...about,
                bot: { ...page.bot, blocks: blocksOf(page.bot) },
              });
        },
      );
    },
  };
}

/** Why a repository cannot be removed, moved or switched now, for `Services.repoBusy`; null when it can. */
export function repoBusyFor(
  bots: Pick<Bots, 'running' | 'lane'> | null,
  repo: Pick<Repo, 'id' | 'connectionId'>,
): string | null {
  // A bot's run of a project reads every repository of it with git: nothing is deleted or switched under it.
  if (
    repo.connectionId !== null &&
    bots?.running()?.project === repo.connectionId
  )
    return 'A bot is running for this project. Try again when it is done.';
  return bots?.lane?.usesRepo(repo)
    ? 'The Implementer is building in this repository. Try again when it is done.'
    : null;
}
export type Bots = Awaited<ReturnType<typeof startBots>>;
