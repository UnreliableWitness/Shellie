import { useState } from 'react';
import type { AgentId } from '../shared/agents';
import {
  type AgentChoice,
  agentsFor,
  pickedModel,
  movedTarget,
  noRoomWords,
  type RoomToday,
  whyMoved,
} from '../shared/roomToday';
import { isGuarded } from '../shared/secrets';
import { defaultTaskInput } from '../shared/taskInput';
import { openModels } from '../shared/agentRoles';
import { onlyAgent, setupTabsFrom } from '../shared/terminals';
import type { Connection, Repo, Task, WorkItemRef } from '../shared/types';
import { api, tryInvoke } from './api';
import { activeConnection, useStore } from './store';

/** The repos a Start for this connection can go to: linked ones, never discovered ones. */
export function reposForConnection(
  repos: Repo[],
  connectionId: string,
): Repo[] {
  return repos.filter((r) => r.connectionId === connectionId && !r.discovered);
}

/**
 * The repo a Start for this project begins on: the project's default repository (Settings > Project) while it is
 * still one of its repos, else, given `tasks`, the repo of the project's newest task (the last used), else the first
 * one added.
 */
export function startRepoFor(
  repos: Repo[],
  connections: Pick<Connection, 'id' | 'defaultRepoId'>[],
  connectionId: string,
  tasks: Pick<Task, 'repoId' | 'createdAt'>[] = [],
): Repo | null {
  const linked = reposForConnection(repos, connectionId);
  const preferred = connections.find(
    (c) => c.id === connectionId,
  )?.defaultRepoId;
  const lastUsed = tasks
    .filter((t) => linked.some((r) => r.id === t.repoId))
    .reduce<Pick<Task, 'repoId' | 'createdAt'> | null>(
      (a, t) => (!a || t.createdAt > a.createdAt ? t : a),
      null,
    )?.repoId;
  return (
    linked.find((r) => r.id === preferred) ??
    linked.find((r) => r.id === lastUsed) ??
    linked[0] ??
    null
  );
}

/** What each agent has left now; null when it could not be read, and the start goes on as chosen. */
export const askRoom = (): Promise<RoomToday | null> =>
  api()
    .invoke('agents:room')
    .catch(() => null);

/** Tells that a task started on another agent, or on one with nothing left. */
export function tellStart(
  { moved, noRoom }: Pick<AgentChoice, 'moved' | 'noRoom'>,
  notify: (level: 'info' | 'warn', message: string) => void,
): void {
  if (moved)
    notify('info', `Started on ${movedTarget(moved)}: ${whyMoved(moved)}.`);
  if (noRoom) notify('warn', noRoomWords(noRoom, true));
}

/**
 * Creates a task for a work item with the repo's .shellie.yml defaults, the tabs chosen in Settings and the repo's
 * default environment, the same as New task with nothing changed. An `agent` opens that agent instead of the ones
 * ticked in Settings (the shell stays as Settings has it), so apm installs for it too (#313). `what` is a work item, or
 * the name of a task of the person's own (`proposed`: one Shellie gave).
 */
export async function startTaskFor(
  repoId: string,
  what: WorkItemRef | { name: string; proposed?: true },
  notify: (level: 'error' | 'info' | 'warn', message: string) => void,
  agent?: AgentId,
): Promise<Task | undefined> {
  const loaded = await tryInvoke(
    () =>
      Promise.all([
        api().invoke('repos:config', repoId),
        api().invoke('settings:get'),
        api().invoke('secrets:repoDefault', repoId),
        // Asked now, not as the button said it: another task may have used the rest. No answer: as before.
        askRoom(),
      ]),
    notify,
  );
  if (!loaded) return undefined;
  const [{ config, fileError }, settings, repoDefault, room] = loaded;
  // repos:config is lenient for Settings; a task never starts on a broken file's defaults.
  if (fileError !== null) {
    notify('error', fileError);
    return undefined;
  }
  const { taskOrder, agentModels } = settings;
  const model = agent && pickedModel(room, taskOrder, agent, agentModels);
  const { tabs, moved, noRoom, models } = agent
    ? {
        tabs: onlyAgent(agent, settings.defaultTerminals.shell),
        moved: null,
        noRoom: null,
        // An agent picked here still opens with the model the person gave it.
        models: model ? { [agent]: model } : {},
      }
    : agentsFor(room, settings.defaultTerminals, settings.taskOrder);
  const task = await tryInvoke(
    () =>
      api().invoke(
        'tasks:create',
        defaultTaskInput({
          repoId,
          config,
          ...('id' in what
            ? { workItem: what }
            : { workItem: null, name: what.name, proposed: what.proposed }),
          tabs: setupTabsFrom(tabs),
          moved,
          models: agent ? models : openModels(models, taskOrder, agentModels),
          // Start never puts a task on UAT or Production: those take New task and a confirm.
          environment: isGuarded(repoDefault) ? 'development' : repoDefault,
        }),
      ),
    notify,
  );
  if (task) tellStart({ moved, noRoom }, notify);
  return task;
}

let startingBlank = false;

/**
 * A blank task of the active project at once, with a name of Shellie's and the defaults of Start. New task opens on
 * Blank instead when it is not clear which repository it is for.
 */
export async function startBlankTask(): Promise<void> {
  if (startingBlank) return;
  const s = useStore.getState();
  const connection = activeConnection(s);
  const linked = connection
    ? reposForConnection(s.repos, connection.id)
    : s.repos.filter((r) => !r.discovered);
  const repo =
    linked.find((r) => r.id === connection?.defaultRepoId) ??
    (linked.length === 1 ? linked[0] : null);
  if (!repo) {
    s.go({
      kind: 'new-task',
      blank: true,
      ...(connection ? { connectionId: connection.id } : {}),
    });
    return;
  }
  startingBlank = true;
  try {
    const name = await tryInvoke(
      () => api().invoke('tasks:proposeName', repo.id),
      s.notify,
    );
    if (!name) return;
    const made = await startTaskFor(
      repo.id,
      { name, proposed: true },
      s.notify,
    );
    if (!made) return;
    s.select(made.id);
    s.go({ kind: 'setup', taskId: made.id });
  } finally {
    startingBlank = false;
  }
}

/**
 * Start on a work item row (Up next, Sprint): New task when `chooseRepo` (several repos share the project, so it asks
 * which one), else startTaskFor and the new task's setup. `starting` is true while the task is created.
 */
export function useStartTask(
  repoId: string | null,
  item: Omit<WorkItemRef, 'project'> & { project?: string | null },
  chooseRepo: boolean,
) {
  const go = useStore((s) => s.go);
  const select = useStore((s) => s.select);
  const notify = useStore((s) => s.notify);
  const [starting, setStarting] = useState(false);
  /** Whether it led on: a task was made, or New task asks for the repository. */
  const start = async (agent?: AgentId): Promise<boolean> => {
    if (!repoId || starting) return false;
    const workItem = {
      id: item.id,
      type: item.type,
      title: item.title,
      url: item.url,
      project: item.project ?? null,
    };
    if (chooseRepo) {
      go({ kind: 'new-task', workItem, repoId });
      return true;
    }
    setStarting(true);
    const created = await startTaskFor(repoId, workItem, notify, agent);
    setStarting(false);
    if (created) {
      select(created.id);
      go({ kind: 'setup', taskId: created.id });
    }
    return !!created;
  };
  return { starting, start };
}
