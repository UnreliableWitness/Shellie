import { openModels } from '../../shared/agentRoles';
import type { AgentModels, TaskStep } from '../../shared/taskOrder';
import { StartsOn } from '../components/budget/StartsOn';
import { useRoomToday } from '../hooks/useRoomToday';
import { type AgentMoved, agentsFor } from '../../shared/roomToday';
import { askRoom, tellStart } from '../startTask';
import { useEffect, useMemo, useRef, useState } from 'react';
import { projectBrainOf } from '../../shared/brain';
import { defaultEditorPrefs, type EditorPrefs } from '../../shared/editors';
import { renderBranch, taskSlug } from '../../shared/naming';
import {
  buildSetupSummary,
  setupAgents,
  setupTabLabels,
} from '../../shared/setupSummary';
import { proposedRepository } from '../../shared/proposedRepository';
import {
  defaultTerminals,
  type DefaultTerminals,
  setupTabsFrom,
  type SetupTabs,
} from '../../shared/terminals';
import { AGENT_IDS, AGENTS } from '../../shared/agents';
import type {
  CopyEntry,
  CreateTaskInput,
  ShellieConfig,
  WorkItemRef,
  WorkItemType,
} from '../../shared/types';
import {
  ENVIRONMENT_LABEL,
  ENVIRONMENTS,
  type Environment,
  type GivenTo,
  isGuarded,
} from '../../shared/secrets';
import { api, tryInvoke } from '../api';
import { EnvironmentConfirm } from '../components/secrets/EnvironmentMenu';
import { TaskSummaryCard } from '../components/TaskSummaryCard';
import { PageHeader, Pivots, WorkItemTypeIcon } from '../components/ui';
import { WorkItemPicker } from '../components/WorkItemPicker';
import { useActiveBrains } from '../hooks/useBrains';
import { useEscape } from '../hooks/useEscape';
import { startOf } from '../../shared/startSettings';
import {
  NewTaskCommandsLine,
  NewTaskComputerLine,
} from '../components/brain/project/NewTaskComputerLine';
import { useProjectRead } from '../components/brain/project/useProjectRead';
import { startRepoFor } from '../startTask';
import { activeConnection, type NewTaskDream, useStore } from '../store';
import { useTypeMeta } from '../workItemTypes';

type Mode = 'pick' | 'typed' | 'blank';
const TYPES: WorkItemType[] = ['Issue', 'User Story', 'Bug', 'Task', 'Epic'];

/**
 * Where a repository's setup comes from: this computer's own setting, its page in the project, its `.shellie.yml`, or
 * Shellie's own defaults. A page whose setup waits for a yes here lists Shellie's default; an older accepted setup is
 * still the project's.
 */
const setupSourceOf = (
  c: {
    config: { found: boolean; setup: string[] };
    sources?: { setup: string };
    page?: { defaults: { setup: string[] | null }; waits: string[] };
    pageUnread?: true;
  } | null,
): string => {
  if (!c) return 'the repository';
  // Settings › Repository says "From this computer" for it.
  if (c.sources?.setup === 'override') return 'this computer';
  if (c.pageUnread) return 'the project';
  if (c.page) {
    const defaults = c.page.defaults.setup ?? [];
    const isDefault =
      c.page.waits.includes('setup') &&
      c.config.setup.length === defaults.length &&
      c.config.setup.every((x, i) => x === defaults[i]);
    return isDefault ? "Shellie's defaults" : 'the project';
  }
  return c.config.found ? '.shellie.yml' : "Shellie's defaults";
};

/** The tabs New task offers, in the order it lists them. */
const TAB_CHOICES: { flag: keyof SetupTabs; text: string }[] = [
  {
    flag: 'startClaude',
    text: 'Open Claude Code with the task loaded (it waits for you)',
  },
  { flag: 'openShell', text: 'Open a shell tab' },
  ...AGENT_IDS.filter((id) => id !== 'claude').map((id) => ({
    flag: AGENTS[id].setupFlag,
    text: AGENTS[id].briefed
      ? `Start ${AGENTS[id].tab} with the task`
      : `Open ${AGENTS[id].tab} (counted, but it does not get the task)`,
  })),
];

/**
 * Opening New task from a sprint row passes the work item and its repo; from a dream (`dream`), its repo and the
 * branch `dream:openAsTask` returned, which the task is made on as it is.
 */
export function NewTaskScreen({
  initial = {},
}: {
  initial?: {
    workItem?: WorkItemRef;
    repoId?: string;
    connectionId?: string;
    search?: string;
    blank?: true;
    dream?: NewTaskDream;
  };
}) {
  const dream = initial.dream ?? null;
  const repos = useStore((s) => s.repos);
  const tasks = useStore((s) => s.tasks);
  const go = useStore((s) => s.go);
  const back = useStore((s) => s.back);
  const select = useStore((s) => s.select);
  const notify = useStore((s) => s.notify);
  const connections = useStore((s) => s.connections);
  const active = useStore(activeConnection);
  // The active project's repos (and repos linked to none), never another project's (#225); a sprint row's own
  // repo always stays.
  const projectId = initial.connectionId ?? active?.id;
  const candidates = repos.filter(
    (r) =>
      !projectId ||
      r.id === initial.repoId ||
      r.connectionId === projectId ||
      r.connectionId === null,
  );

  // '' is No repo: a task in a scratch folder, for working with the project's brain. It starts on the repo it was
  // opened with, else the project's default or first repo, and only then on a repo linked to no project.
  const [repoId, setRepoId] = useState(
    candidates.find((r) => r.id === initial.repoId)?.id ??
      (projectId
        ? startRepoFor(repos, connections, projectId, tasks)?.id
        : null) ??
      // Sent to look for an item of the project: not on a repository linked to none, which cannot.
      (initial.search !== undefined ? '' : candidates[0]?.id) ??
      '',
  );
  const noRepo = repoId === '';
  const connectionOf = (rid: string) => {
    const cid = repos.find((x) => x.id === rid)?.connectionId;
    return cid ? (connections.find((c) => c.id === cid) ?? null) : null;
  };
  // No repository yet belongs to the project New task is for: its work items can still be picked.
  const connectionFor = (rid: string) =>
    rid === ''
      ? (connections.find((c) => c.id === projectId) ?? null)
      : connectionOf(rid);
  // A dream's task needs no work item: it starts as Blank, with its name (one can still be picked).
  const [rawMode, setMode] = useState<Mode>(() =>
    dream || initial.blank
      ? 'blank'
      : connectionOf(repoId) || initial.search !== undefined
        ? 'pick'
        : 'typed',
  );
  const modeChosen = useRef(
    dream !== null || initial.blank === true || initial.search !== undefined,
  );
  // The person chose the repository in the select: a picked item no longer moves it.
  const repoChosen = useRef(false);
  const lastRepo = useRef(repoId);
  const lastConnection = useRef<string | null>(
    connectionFor(repoId)?.id ?? null,
  );
  const blank = useRef(false);
  blank.current = rawMode === 'blank';
  const [picked, setPicked] = useState<WorkItemRef | null>(
    initial.workItem ?? null,
  );
  const pickedRef = useRef(picked);
  pickedRef.current = picked;
  // The picked item's state and assignee as the list showed them; unknown for an item given at the start.
  const [pickedNow, setPickedNow] =
    useState<CreateTaskInput['workItemNow']>(null);
  useEscape(back);
  const [config, setConfig] = useState<{
    config: ShellieConfig;
    fileError: string | null;
    pageUnread?: true;
  } | null>(null);
  const [id, setId] = useState('');
  const [type, setType] = useState<WorkItemType>('User Story');
  const [title, setTitle] = useState('');
  const [name, setName] = useState(dream?.name ?? '');
  /** What Shellie calls a blank task left without a name; null until it is there, or when it could not be given. */
  const [proposed, setProposed] = useState<string | null>(null);
  const [noName, setNoName] = useState(false);
  const [baseRef, setBaseRef] = useState('');
  // A hand-typed branch; null follows the repo's template.
  const [editedBranch, setEditedBranch] = useState<string | null>(null);
  const [copy, setCopy] = useState(true);
  const [commands, setCommands] = useState<Record<string, boolean>>({});
  // The tabs to open, pre-ticked from Settings > Terminals and agents once they load.
  const [tabs, setTabs] = useState(() => setupTabsFrom(defaultTerminals()));
  const [ownShell, setOwnShell] = useState(false);
  /** The tabs of Settings; null until read. */
  const [ticked, setTicked] = useState<{
    tabs: DefaultTerminals;
    order?: TaskStep[];
    /** The models of the agents outside the order. */
    own?: AgentModels;
  } | null>(null);
  const room = useRoomToday();
  const live = useMemo(
    () => (ticked ? agentsFor(room, ticked.tabs, ticked.order) : null),
    [ticked, room],
  );
  /** Set once an agent is ticked by hand: the reason as it was then. The budgets change no tick any more. */
  const [own, setOwn] = useState<{
    moved: AgentMoved | null;
    models: AgentModels;
  } | null>(null);
  useEffect(() => {
    if (!live || own) return;
    const next = setupTabsFrom(live.tabs);
    setTabs((t) => (ownShell ? { ...next, openShell: t.openShell } : next));
  }, [live, own, ownShell]);
  const reason = (own ?? live)?.moved ?? null;
  // A tick beside it (Copilot CLI) leaves it true; the own agent back, or the other one off, does not.
  const moved =
    reason &&
    tabs[AGENTS[reason.to].setupFlag] &&
    (reason.from === reason.to || !tabs[AGENTS[reason.from].setupFlag])
      ? reason
      : null;
  const noRoom = own ? null : (live?.noRoom ?? null);
  const withOwn = (m: AgentModels) => openModels(m, ticked?.order, ticked?.own);
  const models = withOwn((own ?? live)?.models ?? {});
  const agentMoved = {
    ...(moved ? { agentMoved: moved } : {}),
    ...(Object.keys(models).length > 0 ? { agentModels: models } : {}),
  };
  // The repo's default once it loads; UAT and Production ask before the task is created.
  const [environment, setEnvironment] = useState<Environment>('development');
  const [asking, setAsking] = useState(false);
  const [askKeys, setAskKeys] = useState<string[] | null>(null);
  /** The tabs the confirm names: only those a stored value for the environment goes into. */
  const [askTabs, setAskTabs] = useState<string[]>([]);
  const [productionMinutes, setProductionMinutes] = useState<number | null>(
    null,
  );
  const [editorPrefs, setEditorPrefs] =
    useState<EditorPrefs>(defaultEditorPrefs);
  const [copyStates, setCopyStates] = useState<CopyEntry[] | undefined>();
  useEffect(() => {
    let live = true;
    void tryInvoke(() => api().invoke('settings:get'), notify).then((s) => {
      if (!live || !s) return;
      setProductionMinutes(s.secrets.productionMinutes);
      setEditorPrefs(s.editor);
      setTicked({
        tabs: s.defaultTerminals,
        order: s.taskOrder,
        own: s.agentModels,
      });
    });
    return () => {
      live = false;
    };
  }, [notify]);
  const [busy, setBusy] = useState(false);

  const repo = repos.find((r) => r.id === repoId) ?? null;
  const connection = connectionFor(repoId);
  const connectionId = connection?.id ?? null;
  // A GitHub issue must be picked, so the task knows its repository: no typed mode.
  const github = connection?.provider === 'github';
  // A task without a repo has a name (Blank) or a picked work item of its project, never a typed one.
  const mode: Mode = noRepo
    ? rawMode === 'pick' && connection
      ? 'pick'
      : 'blank'
    : rawMode === 'pick' && !connection
      ? 'typed'
      : rawMode === 'typed' && github
        ? 'pick'
        : rawMode;

  // A dream's task has a name of its own.
  const proposes = mode === 'blank' && !dream;
  useEffect(() => {
    if (!proposes) return;
    let live = true;
    setProposed(null);
    setNoName(false);
    api()
      .invoke('tasks:proposeName', repoId || null)
      .then((n) => {
        if (live) setProposed(n);
      })
      // The field then asks for a name, as it did before Shellie gave any.
      .catch(() => {
        if (live) setNoName(true);
      });
    return () => {
      live = false;
    };
  }, [repoId, proposes]);
  const byShellie = proposes && name.trim() === '' && proposed !== null;
  const blankName = byShellie ? proposed : name;

  // The roles of the connection's repositories (the brain's pages), for the repository a picked item proposes.
  const [roles, setRoles] = useState<Map<string, string | null>>(
    () => new Map(),
  );
  useEffect(() => {
    let live = true;
    setRoles(new Map());
    if (!connectionId) return;
    void api()
      .invoke('project:repositories', connectionId)
      .then((rows) => {
        if (live) setRoles(new Map(rows.map((r) => [r.repoId, r.role])));
      })
      // Without the pages nothing is proposed: the select stays as it is.
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [connectionId]);

  useEffect(() => {
    const repoChanged = lastRepo.current !== repoId;
    lastRepo.current = repoId;
    const connectionChanged = lastConnection.current !== connectionId;
    lastConnection.current = connectionId;
    // Blank stays Blank for another repository: the person chose to start without a work item.
    if (repoChanged && !(modeChosen.current && blank.current))
      modeChosen.current = false;
    // A pick belongs to one connection; drop it when that changes, keep it for another repo on the same one.
    if (connectionChanged) setPicked(null);
    // No repository yet keeps a picked item; without one it starts as Blank.
    const pick: Mode =
      repoId === '' && (connectionChanged || !pickedRef.current)
        ? 'blank'
        : 'pick';
    setMode((m) =>
      connectionId
        ? !modeChosen.current
          ? pick
          : m
        : m === 'pick'
          ? 'typed'
          : m,
    );
  }, [repoId, connectionId]);

  // The repo whose settings were last applied: its next answer keeps the person's choices.
  const appliedFor = useRef<string | null>(null);
  useEffect(() => {
    appliedFor.current = null;
    if (!repoId) return;
    let live = true;
    setConfig(null);
    setCopyStates(undefined);
    setBaseRef('');
    setCopy(true);
    setCommands({});
    setEditedBranch(null);
    setEnvironment('development');
    setAsking(false);
    void tryInvoke(
      () => api().invoke('secrets:repoDefault', repoId),
      notify,
    ).then((env) => {
      if (live && env) setEnvironment(isGuarded(env) ? 'development' : env);
    });
    void tryInvoke(
      () => api().invoke('repos:copyEntries', repoId),
      notify,
    ).then((result) => {
      if (live && result) setCopyStates(result.entries);
    });
    return () => {
      live = false;
    };
  }, [repoId, notify]);

  // The repo's settings, read again (throttled) when the repositories change or its project's brain does, never for
  // another brain's sync or job. The first answer for a repo sets the branch and ticks every command; later ones
  // (commands accepted in the Review below, a setting changed elsewhere, the page changed in a sync) keep what the
  // person ticked and the branch they chose.
  const repoProject = useStore(
    (s) => s.connections.find((c) => c.id === repo?.connectionId)?.project,
  );
  const repoBrain = projectBrainOf(
    useActiveBrains(),
    repo?.connectionId ?? null,
    repoProject,
  );
  const { value: read } = useProjectRead(
    async () => ({
      repoId,
      result: repoId
        ? await tryInvoke(() => api().invoke('repos:config', repoId), notify)
        : undefined,
    }),
    { brainId: repoBrain?.id ?? null, hidden: !repoId },
    [repoId, notify],
  );
  useEffect(() => {
    if (!read?.result || read.repoId !== repoId) return;
    const result = read.result;
    setConfig(result);
    if (appliedFor.current !== repoId) {
      appliedFor.current = repoId;
      setBaseRef(`origin/${result.config.base}`);
      setCommands(
        Object.fromEntries(result.config.setup.map((c) => [c, true])),
      );
    } else
      setCommands((was) =>
        Object.fromEntries(result.config.setup.map((c) => [c, was[c] ?? true])),
      );
  }, [read, repoId]);

  const changeMode = (next: Mode) => {
    modeChosen.current = true;
    setMode(next);
    setEditedBranch(null);
  };

  const workItem: WorkItemRef | null = useMemo(
    () =>
      mode === 'pick'
        ? picked
        : mode === 'typed' && (id.trim() || title.trim())
          ? {
              id: id.trim(),
              type,
              title: title.trim(),
              url: null,
              project: null,
            }
          : null,
    [mode, picked, id, type, title],
  );
  const label =
    mode === 'blank'
      ? blankName
      : (workItem?.title ?? (mode === 'typed' ? title : ''));
  const template = config?.config.branch ?? '{type}/{id}-{slug}';

  const branch =
    dream?.branch ??
    editedBranch ??
    (label.trim() || workItem?.id
      ? renderBranch(template, { workItem, name: blankName })
      : '');

  const slug =
    label.trim() || workItem?.id
      ? taskSlug(workItem && workItem.id ? workItem : null, label)
      : '...';
  // Where main will make the task (a project's task folder, else beside the repository). Its last answer stays while
  // the next is on its way; nothing is shown before the first, or after the repository changed.
  const [placed, setPlaced] = useState<string | null>(null);
  const previewSlug = slug === '...' ? null : slug;
  useEffect(() => setPlaced(null), [repoId]);
  useEffect(() => {
    let live = true;
    if (!repoId || !previewSlug) return;
    void api()
      .invoke('tasks:folderPreview', repoId, null, previewSlug)
      .then((p) => {
        if (live) setPlaced(p || null);
      })
      // Without an answer the line keeps the layout beside the repository.
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [repoId, previewSlug]);
  const folder = placed ?? '';
  const baseOptions = config
    ? [`origin/${config.config.base}`, config.config.base]
    : [];

  const typeMeta = useTypeMeta(
    connectionId,
    workItem?.id ? workItem.type : null,
  );
  const chosenCommands = (config?.config.setup ?? []).filter(
    (c) => commands[c],
  );
  const summaryWorkItem = mode === 'blank' || !workItem?.id ? null : workItem;
  // The brain main gives the task: the work item's project's, else the connection's (a blank task, #359).
  const brainProject = summaryWorkItem?.project ?? null;
  const [brainName, setBrainName] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setBrainName(null);
    if (!connectionId) return;
    void tryInvoke(
      () => api().invoke('brain:forNewTask', connectionId, brainProject),
      notify,
    ).then((name) => {
      if (live) setBrainName(name ?? null);
    });
    return () => {
      live = false;
    };
  }, [connectionId, brainProject, notify]);
  /** What the task will get, live from the form and the repo's current settings. */
  const summary =
    repo && config
      ? buildSetupSummary({
          repoId: repo.id,
          branch,
          base: baseRef,
          config: config.config,
          copy,
          commands: chosenCommands,
          tabs: setupTabLabels(tabs, 'Shell'),
          agents: setupAgents(tabs),
          workItem: summaryWorkItem,
          current: mode === 'pick' ? pickedNow : null,
          ...startOf(repo, connectionOf(repo.id)),
          types: typeMeta ? [typeMeta] : null,
          editor: editorPrefs,
          brain: brainName,
        })
      : null;

  /** Why Create is off, in the order the form is filled in; null when it can be pressed (or a create is running). */
  const whyNot: string | null = (() => {
    const missing =
      mode === 'pick'
        ? picked
          ? null
          : 'Pick a work item'
        : mode === 'typed'
          ? id.trim() && title.trim()
            ? null
            : id.trim()
              ? 'Enter the title'
              : title.trim()
                ? 'Enter the work item id'
                : 'Enter the id and the title'
          : blankName.trim()
            ? null
            : proposes && !noName
              ? 'Finding a name'
              : 'Give the task a name';
    if (noRepo) return missing;
    if (!repo) return 'Pick a repo';
    if (config && config.fileError !== null)
      return config.pageUnread
        ? "The project's settings cannot be read"
        : 'Fix .shellie.yml first';
    if (missing) return missing;
    if (!config) return "Reading the repo's settings";
    if (!baseRef) return 'Pick a branch to start from';
    if (!branch) return 'Give the branch a name';
    return null;
  })();

  /** The tabs setup opens that can hold secrets, as the confirm names them. */
  const setupTabs = [
    ...((config?.config.setup ?? []).some((c) => commands[c]) ? ['Setup'] : []),
    ...(tabs.openShell ? ['your shell'] : []),
  ];

  /** Creates the task and opens its Setup page. */
  const submit = async (input: CreateTaskInput) => {
    setBusy(true);
    // Just after a launch the budgets may not be read yet: asked once more, as Start does.
    const late =
      ticked && !own && room === null
        ? agentsFor(await askRoom(), ticked.tabs, ticked.order)
        : null;
    const task = await tryInvoke(
      () =>
        api().invoke('tasks:create', {
          ...input,
          ...(late ? { agentModels: withOwn(late.models) } : {}),
          ...(late?.moved
            ? {
                ...setupTabsFrom(late.tabs),
                openShell: input.openShell,
                agentMoved: late.moved,
              }
            : {}),
        }),
      notify,
    );
    setBusy(false);
    if (task) {
      if (late) tellStart(late, notify);
      select(task.id);
      go({ kind: 'setup', taskId: task.id });
    }
  };

  const create = async (confirmed = false) => {
    if (busy) return;
    if (noRepo)
      return submit({
        repoId: null,
        connectionId: connection?.id ?? active?.id ?? null,
        baseRef: '',
        name: mode === 'blank' ? blankName : '',
        ...(byShellie ? { proposed: { branch: true } } : {}),
        workItem: mode === 'pick' && picked ? picked : null,
        branch: '',
        copy: false,
        commands: [],
        ...tabs,
        ...agentMoved,
      });
    if (!repo) return notify('error', 'Add a repository in Settings first');
    if (isGuarded(environment) && !confirmed) {
      setAsking(true);
      setAskKeys(null);
      setAskTabs([]);
      const env = environment;
      // Only names that reach a tab setup opens, as the task bar's confirm lists them.
      const given = new Set<GivenTo>([
        ...(setupTabs.includes('Setup') ? (['setup'] as const) : []),
        ...(tabs.openShell ? (['shell'] as const) : []),
      ]);
      void tryInvoke(() => api().invoke('secrets:list', repo.id), notify).then(
        (list) => {
          if (!list) return;
          const reaching = list.filter(
            (v) => v.values[env] && v.givenTo.some((g) => given.has(g)),
          );
          const gets = (g: GivenTo) =>
            reaching.some((v) => v.givenTo.includes(g));
          setAskTabs([
            ...(given.has('setup') && gets('setup') ? ['Setup'] : []),
            ...(given.has('shell') && gets('shell') ? ['your shell'] : []),
          ]);
          setAskKeys([...new Set(reaching.map((v) => v.name))]);
        },
      );
      return;
    }
    setAsking(false);
    return submit({
      repoId: repo.id,
      baseRef,
      name: mode === 'blank' ? blankName : '',
      ...(byShellie ? { proposed: { branch: editedBranch === null } } : {}),
      workItem:
        mode === 'blank' ? null : workItem && workItem.id ? workItem : null,
      ...(mode === 'pick' && pickedNow ? { workItemNow: pickedNow } : {}),
      branch,
      copy,
      commands: chosenCommands,
      ...tabs,
      ...agentMoved,
      environment,
      ...(confirmed ? { environmentConfirmed: true } : {}),
      ...(dream ? { fromDream: dream.id } : {}),
    });
  };

  const pivots: { key: Mode; label: string }[] = [
    ...(connection ? [{ key: 'pick' as const, label: 'Work item' }] : []),
    ...(noRepo || github
      ? []
      : [{ key: 'typed' as const, label: 'Enter by hand' }]),
    { key: 'blank', label: 'Blank' },
  ];

  return (
    <div className="page page-newtask">
      <PageHeader
        title="New task"
        pivots={
          <Pivots
            label="Start from"
            items={pivots}
            selected={mode}
            onSelect={changeMode}
          />
        }
      />
      <div className="newtask">
        <section
          className="newtask-main"
          aria-label={mode === 'blank' ? 'Task' : 'Work item'}
        >
          {mode === 'pick' && connection ? (
            <WorkItemPicker
              key={connection.id}
              connectionId={connection.id}
              selectedId={picked?.id ?? null}
              selectedProject={picked?.project ?? null}
              initialSearch={initial.search}
              onPick={(item, issueRepo, now) => {
                setPicked(item);
                setPickedNow(now ?? null);
                // The repository the item clearly belongs to, unless the person chose one; they can still change it.
                if (repoChosen.current) return;
                const proposed = proposedRepository(
                  item,
                  connection,
                  repos,
                  roles,
                  issueRepo,
                );
                if (proposed && candidates.some((r) => r.id === proposed))
                  setRepoId(proposed);
              }}
            />
          ) : mode === 'typed' ? (
            <div className="form-stack">
              <label>
                Work item id
                <input
                  className="field mono"
                  value={id}
                  onChange={(e) => setId(e.target.value)}
                />
              </label>
              <label>
                Type
                <select
                  className="field"
                  value={type}
                  onChange={(e) => setType(e.target.value as WorkItemType)}
                >
                  {TYPES.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </label>
              <label>
                Title
                <input
                  className="field"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </label>
            </div>
          ) : (
            <div className="form-stack">
              <label>
                Task name
                <input
                  className="field"
                  value={name}
                  placeholder={proposed ?? undefined}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              {proposes && proposed !== null && (
                <div className="small muted">
                  Leave it empty, or type your own.
                </div>
              )}
            </div>
          )}
        </section>
        <section className="newtask-details" aria-label="Task preview">
          <div className="newtask-details-body">
            <div>
              <div className="muted small newtask-preview-type">
                {workItem?.id && (
                  <WorkItemTypeIcon
                    type={workItem.type}
                    connectionId={connectionId}
                    size={14}
                  />
                )}
                {workItem?.id
                  ? `${workItem.type} ${workItem.id}`
                  : mode === 'blank'
                    ? 'Blank task'
                    : mode === 'pick'
                      ? 'Work item'
                      : 'Work item, entered by hand'}
              </div>
              <div className="newtask-preview-title">
                {label ||
                  (mode === 'blank'
                    ? 'New task'
                    : mode === 'pick'
                      ? 'Pick a work item'
                      : 'Enter its id and title')}
              </div>
            </div>
            <div className="form-grid">
              <label htmlFor="nt-repo">Repo</label>
              <select
                id="nt-repo"
                className="field"
                value={repoId}
                // A dream's branch is in its own repo.
                disabled={dream !== null}
                onChange={(e) => {
                  repoChosen.current = true;
                  setRepoId(e.target.value);
                }}
              >
                {candidates.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
                {!dream && <option value="">No repository yet</option>}
              </select>
              {noRepo && (
                <p className="muted small form-grid-full">
                  A folder of its own with terminals and the project&apos;s
                  brain: no branch, no changes to review, no pull request.
                </p>
              )}
              {!noRepo && repo && (
                <NewTaskComputerLine
                  connectionId={connectionId}
                  repoId={repo.id}
                />
              )}
              {!noRepo && repo && (
                <NewTaskCommandsLine
                  key={repo.id}
                  connectionId={repo.connectionId}
                  repoId={repo.id}
                />
              )}
              {!noRepo && config?.fileError != null && (
                // A task never starts on a broken file's defaults: Create stays off until it is fixed.
                <p className="text-red small form-grid-full" role="alert">
                  {config.fileError}
                </p>
              )}
              {!noRepo && (
                <>
                  <label htmlFor="nt-base">From</label>
                  <select
                    id="nt-base"
                    className="field mono"
                    value={baseRef}
                    onChange={(e) => setBaseRef(e.target.value)}
                  >
                    {baseOptions.map((b) => (
                      <option key={b}>{b}</option>
                    ))}
                  </select>
                  <label htmlFor="nt-branch">Branch</label>
                  <input
                    id="nt-branch"
                    className="field mono"
                    value={branch}
                    readOnly={dream !== null}
                    onChange={(e) => setEditedBranch(e.target.value)}
                    onBlur={(e) => {
                      if (!e.target.value) setEditedBranch(null);
                    }}
                  />
                  <span className="label">Folder</span>
                  {/* One line, cut at its start: the end of the path is what tells tasks apart. */}
                  <span className="mono small newtask-folder" title={folder}>
                    <bdi>{folder}</bdi>
                  </span>
                  <label htmlFor="nt-env">Environment</label>
                  <select
                    id="nt-env"
                    className="field"
                    value={environment}
                    onChange={(e) => {
                      setEnvironment(e.target.value as Environment);
                      setAsking(false);
                    }}
                  >
                    {ENVIRONMENTS.map((e) => (
                      <option key={e} value={e}>
                        {ENVIRONMENT_LABEL[e]}
                      </option>
                    ))}
                  </select>
                </>
              )}
            </div>
            {!noRepo && summary && repo && (
              <TaskSummaryCard
                summary={summary}
                repoId={repo.id}
                copyStates={copyStates}
              />
            )}
            {!noRepo && (
              <fieldset className="group newtask-setup">
                <legend>Setup from {setupSourceOf(config)}</legend>
                {config && config.config.copy.length > 0 && (
                  <label className="checkbox">
                    <input
                      type="checkbox"
                      checked={copy}
                      onChange={(e) => setCopy(e.target.checked)}
                    />
                    Copy{' '}
                    <span className="mono small">
                      {config.config.copy.join(', ')}
                    </span>
                  </label>
                )}
                {(config?.config.setup ?? []).map((c) => (
                  <label key={c} className="checkbox">
                    <input
                      type="checkbox"
                      checked={commands[c] ?? false}
                      onChange={(e) => {
                        const { checked } = e.target;
                        setCommands((prev) => ({ ...prev, [c]: checked }));
                      }}
                    />
                    <span className="mono">{c}</span>
                  </label>
                ))}
                {(config?.config.setup.length ?? 0) > 0 && (
                  <span className="muted small">
                    Commands run in a Setup tab while you work.
                  </span>
                )}
                {config &&
                  config.config.setup.length === 0 &&
                  config.config.copy.length === 0 && (
                    <span className="muted small">
                      Nothing to run for this repo.
                    </span>
                  )}
              </fieldset>
            )}
            <fieldset className="group">
              <legend>When ready</legend>
              <StartsOn choice={{ moved, noRoom }} />
              {TAB_CHOICES.map(({ flag, text }) => (
                <label key={flag} className="checkbox">
                  <input
                    type="checkbox"
                    checked={tabs[flag]}
                    onChange={(e) => {
                      const on = e.target.checked;
                      setTabs((t) => ({ ...t, [flag]: on }));
                      if (flag === 'openShell') setOwnShell(true);
                      else
                        setOwn(
                          (o) =>
                            o ?? {
                              moved: live?.moved ?? null,
                              models: live?.models ?? {},
                            },
                        );
                    }}
                  />
                  {text}
                </label>
              ))}
            </fieldset>
            {dream && (
              <p className="muted small">
                This task uses the branch{' '}
                <span className="mono">{dream.branch}</span> that the dream
                left. If you leave now, Dreams keeps offering to make the task.
              </p>
            )}
          </div>
          <div className="newtask-foot">
            {asking && isGuarded(environment) && (
              <EnvironmentConfirm
                title={`Start ${(workItem?.id || label.trim() || 'this task').trim()} on ${ENVIRONMENT_LABEL[environment]}?`}
                env={environment as 'uat' | 'production'}
                tabs={askTabs}
                keys={askKeys}
                minutes={productionMinutes}
                busy={busy}
                onCancel={() => setAsking(false)}
                onConfirm={() => void create(true)}
              />
            )}
            <div className="newtask-foot-row">
              <span id="nt-create-why" className="muted small newtask-why">
                {busy ? '' : whyNot}
              </span>
              <button type="button" className="btn" onClick={back}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                aria-describedby="nt-create-why"
                disabled={busy || whyNot !== null}
                onClick={() => void create()}
              >
                Create task
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
