import { type AgentModels, AgentModelsSchema } from '../../shared/taskOrder';
import { AGENTS, isAgentKind } from '../../shared/agents';
import { AgentMovedSchema } from '../../shared/roomToday';
import { onlyAgent, setupTabsFrom } from '../../shared/terminals';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { taskSlug } from '../../shared/naming';
import {
  ENVIRONMENT_LABEL,
  type Environment,
  isGuarded,
} from '../../shared/secrets';
import {
  buildSetupSummary,
  setupAgents,
  setupTabLabels,
} from '../../shared/setupSummary';
import { startOf } from '../../shared/startSettings';
import { renderBranch, slugify } from '../../shared/naming';
import { freeTaskName } from '../../shared/taskNames';
import { defaultTaskInput } from '../../shared/taskInput';
import {
  type CreateTaskInput,
  EnvironmentSchema,
  type Repo,
  type SetupSummary,
  type Task,
  type WorkItemRef,
  type WorkItemTypeMeta,
} from '../../shared/types';
import { contextBrain } from '../brain/context';
import type { DreamApi } from '../dreams/dreamHandlers';
import { pathExists } from '../fsRetry';
import { samePath, worktreeRoot } from '../paths';
import {
  taskFolderName,
  taskFolderPath,
  taskRepositoryFolderName,
} from '../projects/projectFolder';
import { runnableOf } from '../services/commandsFor';
import type { GitClient } from '../services/GitClient';
import type { RepoRegistry } from '../services/RepoRegistry';
import type { TaskStore } from '../services/TaskStore';
import type { Telemetry } from '../telemetry/AppInsightsClient';
import type { SetupPlanDeps } from './setupPlan';
import type { TaskOps } from './taskOps';

/** Keys (repo:branch, repo:worktree) of tasks being created right now, across handler bundles. */
const creating = new Set<string>();

/** The `creating` mark of a task folder being made. */
const TASK_FOLDER_KEY = 'task-folder:';

/** The `creating` mark of a name Shellie gave. */
const NAME_KEY = 'name:';

type CreateOptions = {
  /** `after`: the setup leaves the work item alone, and `startItem` starts it. A person's task starts it `during`. */
  startItem?: 'during' | 'after';
  /** Markdown for the section "What was agreed" of `task.md`. */
  agreed?: string;
  /** The build of the Implementer it is made for, stored with the task: `taskOfBuild` finds it by that. */
  build?: string;
  /** The agent of that build. */
  buildAgent?: Task['botAgent'];
};

const assertTaskNamed = (input: CreateTaskInput) => {
  if (!input.workItem && input.name.trim().length === 0)
    throw new Error('Give the task a name or a work item');
  if (input.workItem && input.workItem.title.trim().length === 0)
    throw new Error('Give the work item a title');
};

export type NewTaskDeps = Pick<
  SetupPlanDeps,
  'connections' | 'platform' | 'commandsFor' | 'brainFor'
> & {
  ops: Pick<TaskOps, 'tryClaim' | 'release' | 'tasksChanged'>;
  store: Pick<TaskStore, 'state' | 'update'>;
  git: Pick<GitClient, 'branchExists' | 'commitExists' | 'validBranchName'>;
  repos: Pick<RepoRegistry, 'get' | 'refresh'>;
  telemetry: Pick<Telemetry, 'event'>;
  /** When Production started now ends. */
  productionUntil: () => string;
  /** The environment a new task of the repository gets. */
  repoDefaultOf: (repoId: string) => Environment;
  /** Notes the item's estimate when a task starts on it; never throws. */
  recordBaseline: (task: Task) => Promise<void>;
  /** The connection's work item types, when they were read already. */
  typesKnown: (connectionId: string) => WorkItemTypeMeta[] | null;
  /** The editor the person chose, for the summary. */
  editor: () => Parameters<typeof buildSetupSummary>[0]['editor'];
  dreams: DreamApi['taskLink'];
  /** The connection's project folder, made on disk, and the path it would have; null for none. */
  projectFolder: (connectionId: string) => Promise<string | null>;
  projectFolderPath: (connectionId: string) => Promise<string | null>;
  /** Shellie's data folder, for a task of no project. */
  userData: string;
};

/**
 * Making a task: what is refused, its folder and branch, and its place in the store. `startSetup` then sets it up in
 * the background and releases the task's claim when it ends.
 */
export function createNewTasks(
  deps: NewTaskDeps & { startSetup: (taskId: string) => void },
) {
  const { ops, store, git, repos, connections, platform, startSetup } = deps;
  const { telemetry: tel, commandsFor, brainFor, productionUntil } = deps;
  const { repoDefaultOf, recordBaseline, typesKnown, editor, dreams } = deps;
  const { projectFolder, projectFolderPath, userData } = deps;
  const { release, tasksChanged } = ops;

  /** The brain a new task's summary names: of the work item's project when known, else the connection's (no network). */
  const summaryBrain = (
    connectionId: string | null,
    workItem: WorkItemRef | null,
  ): string | null =>
    contextBrain(brainFor(connectionId, workItem?.project))?.name ?? null;

  /**
   * The project a new task belongs to: the work item's connection (the one the task is made for), else its
   * repository's; null for neither, or one that is gone.
   */
  const taskConnectionFor = (
    input: Pick<CreateTaskInput, 'connectionId'>,
    repo: Repo | null,
  ): string | null =>
    [input.connectionId, repo?.connectionId].find(
      (id): id is string => !!id && !!connections.find(id),
    ) ?? null;

  /**
   * A new task folder for a task of `connectionId`: `<root>/workspaces/<project>/tasks/<name>`, `<name>` from `slug`
   * and not one of the names already in `tasks/`, of stored tasks (done ones too: Reopen writes into theirs) or of
   * tasks being made. The name is reserved in
   * `creating` (`key`) before this returns, so a create running beside it picks another; the caller drops `key` when
   * it fails, or hands it to `registerTask`. Null when the task has no project (no connection, or main gave no
   * project folder): it keeps the layout from before task folders.
   */
  const newTaskFolder = async (
    connectionId: string | null,
    slug: string,
  ): Promise<{ folder: string; key: string } | null> => {
    const folder = await freeTaskFolder(connectionId, slug, projectFolder);
    if (!folder) return null;
    // No await since `freeTaskFolder` read what is taken: the reservation is seen by every create that reads it after.
    const key = `${TASK_FOLDER_KEY}${folder}`;
    creating.add(key);
    return { folder, key };
  };

  /**
   * The task folder a new task of `connectionId` would get now, reserving nothing; null for no project. `projectOf`
   * gives the project folder (made on disk for a create, only named for a preview).
   */
  const freeTaskFolder = async (
    connectionId: string | null,
    slug: string,
    projectOf: (connectionId: string) => Promise<string | null>,
  ): Promise<string | null> => {
    if (!connectionId) return null;
    const project = await projectOf(connectionId);
    if (!project) return null;
    const tasksDir = path.join(project, 'tasks');
    const onDisk = await fs.readdir(tasksDir).catch(() => [] as string[]);
    const inTasks = (folder: string) =>
      samePath(path.dirname(folder), tasksDir) ? [path.basename(folder)] : [];
    const taken = new Set([
      ...onDisk,
      ...store.state.tasks.flatMap((t) =>
        t.taskFolder ? inTasks(t.taskFolder) : [],
      ),
      ...[...creating].flatMap((k) =>
        k.startsWith(TASK_FOLDER_KEY)
          ? inTasks(k.slice(TASK_FOLDER_KEY.length))
          : [],
      ),
    ]);
    return taskFolderPath(
      path.dirname(path.dirname(project)),
      path.basename(project),
      taskFolderName(slug, taken),
    );
  };

  /**
   * A task without a repo (#225), to work with a project's brain: the bare task folder of its project, or for a task
   * of no project a scratch folder under userData, with task.md and the tabs. No branch, worktree, .shellie.yml,
   * copies, setup commands or secrets; always on Development.
   */
  const createWithoutRepo = async (
    input: CreateTaskInput,
    o: CreateOptions,
  ): Promise<Task> => {
    assertTaskNamed(input);
    const connectionId = input.connectionId ?? null;
    if (connectionId && !connections.find(connectionId))
      throw new Error(`Unknown connection ${connectionId}`);
    const baseSlug = taskSlug(input.workItem, input.name);
    const reserved = await newTaskFolder(
      taskConnectionFor(input, null),
      baseSlug,
    );
    if (reserved) {
      const { folder: taskFolder, key } = reserved;
      if (await pathExists(taskFolder)) {
        creating.delete(key);
        throw new Error(`Folder ${taskFolder} already exists`);
      }
      return registerTask(
        newTask(input, o, {
          repoId: null,
          slug: baseSlug,
          branch: '',
          worktreePath: taskFolder,
          baseRef: '',
          copy: false,
          commands: [],
          summary: null,
          connectionId,
          environment: 'development',
          environmentUntil: null,
          taskFolder,
        }),
        [key],
      );
    }
    // A kept folder of an earlier task with the same name gets a short suffix instead of blocking the new one.
    let slug = baseSlug;
    let worktreePath = path.join(userData, 'scratch', slug);
    while (
      (await pathExists(worktreePath)) ||
      creating.has(`scratch:${worktreePath}`)
    ) {
      slug = `${baseSlug}-${randomUUID().slice(0, 6)}`;
      worktreePath = path.join(userData, 'scratch', slug);
    }
    const key = `scratch:${worktreePath}`;
    if (creating.has(key))
      throw new Error(`Task ${slug} is already being created`);
    creating.add(key);
    return registerTask(
      newTask(input, o, {
        repoId: null,
        slug,
        branch: '',
        worktreePath,
        baseRef: '',
        copy: false,
        commands: [],
        summary: null,
        connectionId,
        environment: 'development',
        environmentUntil: null,
      }),
      [key],
    );
  };

  /** A task as it starts, from what every new task shares and `own`: its repo, branch, folder, setup and environment. */
  const newTask = (
    input: CreateTaskInput,
    o: CreateOptions,
    {
      copy,
      commands,
      summary,
      ...own
    }: Pick<
      Task,
      | 'repoId'
      | 'slug'
      | 'branch'
      | 'worktreePath'
      | 'baseRef'
      | 'connectionId'
      | 'environment'
      | 'environmentUntil'
    > &
      Partial<Pick<Task, 'taskFolder'>> &
      Pick<Task['setup'], 'copy' | 'commands' | 'summary'>,
  ): Task => {
    const createdAt = new Date().toISOString();
    // Only while the task opens that agent: the window sent it.
    const said = AgentMovedSchema.safeParse(input.agentMoved);
    const moved =
      said.success && input[AGENTS[said.data.to].setupFlag] ? said.data : null;
    const named = AgentModelsSchema.safeParse(input.agentModels);
    const models: AgentModels = Object.fromEntries(
      Object.entries(named.success ? named.data : {}).filter(
        ([id]) => isAgentKind(id) && input[AGENTS[id].setupFlag],
      ),
    );
    return {
      id: randomUUID(),
      name: input.name.trim(),
      workItem: input.workItem,
      baseSha: null,
      taskFolder: null,
      repoCommits: {},
      status: 'setting-up',
      setup: {
        copy,
        commands,
        startClaude: input.startClaude,
        openShell: input.openShell,
        openCopilot: input.openCopilot ?? false,
        openOpencode: input.openOpencode ?? false,
        openCodex: input.openCodex ?? false,
        ...(moved ? { agentMoved: moved } : {}),
        ...(Object.keys(models).length > 0 ? { agentModels: models } : {}),
        summary,
        ...(o.startItem === 'after' ? { itemLater: true as const } : {}),
      },
      ...(o.agreed?.trim() ? { agreed: o.agreed.trim() } : {}),
      ...(o.build ? { botBuild: o.build } : {}),
      ...(o.buildAgent ? { botAgent: o.buildAgent } : {}),
      terminals: [],
      createdAt,
      finishedAt: null,
      usageSyncedAt: null,
      usageSyncError: null,
      usageCommentId: null,
      summary: null,
      pullRequest: null,
      closedTerminals: [],
      reopen: null,
      extraWorkspaces: [],
      detachedPaths: [],
      homeDropped: false,
      mainCheckoutEdits: [],
      pendingCleanup: [],
      openPeriods: [{ start: createdAt, end: null }],
      time: null,
      ...own,
    };
  };

  /**
   * Stores a new task and starts its setup in the background, which holds the task's claim until it ends. `keys`:
   * the task's marks in `creating`, dropped once the store has (or refused) it.
   */
  const registerTask = async (task: Task, keys: string[]): Promise<Task> => {
    // A new id: nothing else can hold its claim.
    ops.tryClaim(task.id);
    try {
      await store.update((st) => {
        st.tasks.push(task);
      });
    } catch (e) {
      release(task.id);
      throw e;
    } finally {
      for (const k of keys) creating.delete(k);
    }
    startSetup(task.id);
    void recordBaseline(task);
    tel.event('task.created', {
      workItem: task.workItem !== null && task.workItem !== undefined,
      copy: task.setup.copy,
      startClaude: task.setup.startClaude,
      openShell: task.setup.openShell,
      openCopilot: task.setup.openCopilot ?? false,
      openOpencode: task.setup.openOpencode ?? false,
      openCodex: task.setup.openCodex ?? false,
      moved: task.setup.agentMoved?.why ?? 'no',
      model: task.setup.agentModels !== undefined,
      commands: task.setup.commands.length,
    });
    await tasksChanged();
    return task;
  };

  /** Makes a task and starts its setup in the background; the task is stored and `setting-up` when this resolves. */
  const createAs = async (
    input: CreateTaskInput,
    o: CreateOptions = {},
  ): Promise<Task> => {
    if (input.repoId === null) return createWithoutRepo(input, o);
    const repo = repos.get(input.repoId);
    if (repo.removing)
      throw new Error(
        `${repo.name} is being removed. Remove it again to finish.`,
      );
    if (
      input.environment !== undefined &&
      !EnvironmentSchema.safeParse(input.environment).success
    )
      throw new Error(`Unknown environment "${String(input.environment)}"`);
    if (
      input.environment &&
      isGuarded(input.environment) &&
      input.environmentConfirmed !== true
    )
      throw new Error(
        `Starting a task on ${ENVIRONMENT_LABEL[input.environment]} needs your confirm`,
      );
    const environment = input.environment ?? repoDefaultOf(repo.id);
    const branch = input.branch.trim();
    if (!(await git.validBranchName(repo.path, branch)))
      throw new Error(`"${branch}" is not a valid branch name`);
    // A dream's branch exists by design, but only the one `dream:openAsTask` just returned for that dream.
    const fromDream =
      input.fromDream !== undefined &&
      dreams.opened(input.fromDream, repo.id, branch);
    if (!fromDream && (await git.branchExists(repo.path, branch)))
      throw new Error(`Branch ${branch} already exists in ${repo.name}`);
    assertTaskNamed(input);
    const slug = taskSlug(input.workItem, input.name);
    const connectionId = taskConnectionFor(input, repo);
    // A task of a project is made in its task folder, the home worktree inside it; else beside the repository.
    const reserved = await newTaskFolder(connectionId, slug);
    const taskFolder = reserved?.folder ?? null;
    const worktreePath = taskFolder
      ? path.join(taskFolder, taskRepositoryFolderName(repo.name, new Set()))
      : path.join(worktreeRoot(repo.path), slug);
    const keys = [`${repo.id}:${branch}`, `${repo.id}:${worktreePath}`];
    try {
      if (await pathExists(worktreePath))
        throw new Error(`Folder ${worktreePath} already exists`);
      if (
        keys.some((k) => creating.has(k)) ||
        store.state.tasks.some(
          (t) =>
            t.repoId === repo.id &&
            t.status !== 'done' &&
            (t.branch === branch || t.worktreePath === worktreePath),
        )
      )
        throw new Error(`Branch ${branch} is already being created`);
    } catch (e) {
      if (reserved) creating.delete(reserved.key);
      throw e;
    }
    if (reserved) keys.push(reserved.key);
    for (const k of keys) creating.add(k);
    let summary: SetupSummary | null = null;
    let unread: string | null = null;
    // None when the config cannot be read: nothing says they may run here.
    let commands: string[] = [];
    try {
      const { config } = await commandsFor(repo, { lenient: true });
      if (config.pageUnread) unread = config.fileError;
      commands = runnableOf(config, input.commands);
      summary = buildSetupSummary({
        repoId: repo.id,
        branch,
        base: input.baseRef,
        config,
        copy: input.copy,
        commands,
        tabs: setupTabLabels(input, platform.shellLabel),
        agents: setupAgents(input),
        workItem: input.workItem,
        current: input.workItemNow ?? null,
        ...startOf(repo, connections.find(repo.connectionId)),
        types: repo.connectionId ? typesKnown(repo.connectionId) : null,
        editor: editor(),
        brain: summaryBrain(repo.connectionId, input.workItem),
      });
    } catch {
      // The summary is for display; a config that cannot be read now shows up in setup itself.
    }
    if (unread !== null) {
      for (const k of keys) creating.delete(k);
      throw new Error(unread);
    }
    const task = newTask(input, o, {
      repoId: repo.id,
      slug,
      branch,
      worktreePath,
      baseRef: input.baseRef,
      copy: input.copy,
      commands,
      summary,
      connectionId: taskFolder ? connectionId : repo.connectionId,
      environment,
      environmentUntil: environment === 'production' ? productionUntil() : null,
      taskFolder,
    });
    if (!fromDream) return registerTask(task, keys);
    // The agents of a dream's task are told what the dream proposed (the Dream section of `.shellie/task.md`).
    const briefing = dreams.briefing(input.fromDream!, repo.id);
    const created = await registerTask(
      {
        ...task,
        existingBranch: true,
        ...(briefing ? { dreamBriefing: briefing } : {}),
      },
      keys,
    );
    await dreams
      .taskCreated(
        input.fromDream!,
        repo.id,
        created.workItem
          ? `${created.workItem.id} ${created.workItem.title}`
          : created.name,
      )
      .catch((e: unknown) =>
        console.error('[dreams] the journal could not name the task', e),
      );
    return created;
  };

  /** The names of every task, done ones too, and of those being made. */
  const takenNames = (): Set<string> =>
    new Set([
      ...store.state.tasks.flatMap((t) => [t.slug, slugify(t.name)]),
      ...[...creating].flatMap((k) =>
        k.startsWith(NAME_KEY) ? [k.slice(NAME_KEY.length)] : [],
      ),
    ]);

  /**
   * Whether nothing of this name is left in the repository: no branch here or, from a colleague whose Shellie gave the
   * same name, on origin, and no folder beside it. `branch` is null when the branch does not follow the name.
   */
  const unusedIn = async (
    repo: Repo,
    name: string,
    branch: string | null,
  ): Promise<boolean> =>
    !(await pathExists(path.join(worktreeRoot(repo.path), name))) &&
    (branch === null ||
      (!(await git.branchExists(repo.path, branch)) &&
        !(await git.commitExists(repo.path, `refs/remotes/origin/${branch}`))));

  /**
   * A name no task has, whose branch and folder are free in `repo`. `branchOf` gives a name's branch, null for none.
   * `take` is called with it before anything else can run, so that a create beside this one sees the name taken.
   */
  const freeName = async (
    repo: Repo | null,
    branchOf: (name: string) => string | null,
    { first, take }: { first?: string; take?: (name: string) => void } = {},
  ): Promise<string> => {
    const no = new Set<string>();
    for (let name = first; ; name = undefined) {
      name ??= freeTaskName(new Set([...takenNames(), ...no]));
      const free =
        !takenNames().has(name) &&
        (!repo || (await unusedIn(repo, name, branchOf(name))));
      // Asked again: another create may have taken it during the look.
      if (free && !takenNames().has(name)) {
        take?.(name);
        return name;
      }
      no.add(name);
    }
  };

  /** The repository's branch template; null when its settings cannot be read, which is said elsewhere. */
  const templateOf = (repo: Repo): Promise<string | null> =>
    commandsFor(repo, { lenient: true }).then(
      ({ config }) => config.branch,
      () => null,
    );

  const proposeName = async (repoId: string | null): Promise<string> => {
    const repo = repoId ? repos.get(repoId) : null;
    const template = repo ? await templateOf(repo) : null;
    return freeName(repo, branchOfTemplate(template));
  };

  /** A name's branch by this template; null when the template has no place for the name. */
  const branchOfTemplate =
    (template: string | null) =>
    (name: string): string | null =>
      template?.includes('{slug}')
        ? renderBranch(template, { workItem: null, name })
        : null;

  /** `create` for a task Shellie named: with another name when it is taken by now. */
  const createNamed = async (
    input: CreateTaskInput,
    o: CreateOptions,
  ): Promise<Task> => {
    const asked = slugify(input.name);
    const repo = input.repoId ? repos.get(input.repoId) : null;
    const rendered =
      repo && input.proposed?.branch === true
        ? branchOfTemplate(await templateOf(repo))
        : () => null;
    // The branch as the person saw it for the name they saw; made again from the template for another.
    const branchOf = (name: string) => {
      const branch = rendered(name);
      return branch !== null && name === asked ? input.branch : branch;
    };
    const name = await freeName(repo, branchOf, {
      first: asked,
      take: (n) => creating.add(`${NAME_KEY}${n}`),
    });
    try {
      return await createAs(
        { ...input, name, branch: branchOf(name) ?? input.branch },
        o,
      );
    } finally {
      creating.delete(`${NAME_KEY}${name}`);
    }
  };

  const create = (
    input: CreateTaskInput,
    o: CreateOptions = {},
  ): Promise<Task> =>
    input.proposed && !input.workItem && input.name.trim() !== ''
      ? createNamed(input, o)
      : createAs(input, o);

  /** The folder a new task would get, for New task's page; it makes and reserves nothing. */
  const folderPreview = async (
    repoId: string | null,
    connectionId: string | null,
    slug: string,
  ): Promise<string> => {
    const repo = repoId ? repos.get(repoId) : null;
    const folder = await freeTaskFolder(
      taskConnectionFor({ connectionId }, repo),
      slug,
      projectFolderPath,
    );
    if (folder)
      return repo
        ? path.join(folder, taskRepositoryFolderName(repo.name, new Set()))
        : folder;
    return repo
      ? path.join(worktreeRoot(repo.path), slug)
      : path.join(userData, 'scratch', slug);
  };

  /**
   * What a person's Start would send for this item in this repository, on Development and without tabs. A task starts
   * in one repository; the others of the item join with `shellie use`. Settings that cannot be read are thrown.
   */
  const defaultInput = async (
    repoId: string,
    workItem: WorkItemRef,
  ): Promise<CreateTaskInput> => {
    const stored = repos.get(repoId);
    // As `repos:config`: a repository without a file gets its base branch checked first.
    const repo = stored.configFound ? stored : await repos.refresh(repoId);
    const { config } = await commandsFor(repo, { lenient: true });
    if (config.fileError !== null) throw new Error(config.fileError);
    return defaultTaskInput({
      repoId,
      config,
      workItem,
      tabs: setupTabsFrom(onlyAgent(undefined, false)),
      environment: 'development',
    });
  };

  return { create, defaultInput, folderPreview, proposeName };
}
