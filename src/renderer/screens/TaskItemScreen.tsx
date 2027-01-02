import { useState } from 'react';
import { errorMessage } from '../../shared/errors';
import { trackerWords } from '../../shared/trackers';
import type { TaskView, WorkItemRef } from '../../shared/types';
import { api } from '../api';
import { Refused } from '../components/bots/BotBits';
import {
  nameOf,
  NewItem,
  Notes,
  useFacts,
  useNewItem,
  type Words,
} from '../components/GiveItem';
import { PageHeader } from '../components/ui';
import { WorkItemPicker } from '../components/WorkItemPicker';
import { useStore, useTaskConnectionId } from '../store';

/** Gives a task that is there a work item: one from the list, or a new one. Also changes it, or takes it off. */
export function TaskItemScreen({ taskId }: { taskId: string }) {
  const task = useStore((s) => s.tasks.find((t) => t.id === taskId));
  const connectionId = useTaskConnectionId(task ?? null);
  const connection = useStore((s) =>
    s.connections.find((c) => c.id === connectionId),
  );
  if (!task || !connection)
    return (
      <div className="page">
        <PageHeader title="Work item" />
        <div className="page-body">
          <p className="muted">
            {task
              ? 'This task belongs to no project, so there is nothing to choose from.'
              : 'This task is no longer there.'}
          </p>
        </div>
      </div>
    );
  return (
    <ItemPage
      task={task}
      connectionId={connection.id}
      words={trackerWords(connection)}
    />
  );
}

function ItemPage({
  task,
  connectionId,
  words,
}: {
  task: TaskView;
  connectionId: string;
  words: Words;
}) {
  const openTask = useStore((s) => s.openTask);
  const notify = useStore((s) => s.notify);
  const [side, setSide] = useState<'pick' | 'make'>('pick');
  // Once opened it stays, so a look at the list loses neither the draft nor what was typed.
  const [makeOpened, setMakeOpened] = useState(false);
  const [picked, setPicked] = useState<{
    item: WorkItemRef;
    closed: boolean;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const has = task.workItem;
  const fresh = useNewItem(task.id, makeOpened);
  const make = async () => {
    fresh.clearError();
    await change(fresh.make).catch(fresh.refusedWith);
  };
  const facts = useFacts(
    task.id,
    side === 'pick' ? (picked?.item ?? null) : null,
  );

  /** Runs one change and goes back to the task; a failure is the caller's to show. */
  const change = async (run: () => Promise<{ note: string | null }>) => {
    setBusy(true);
    setError(null);
    try {
      const { note } = await run();
      useStore.getState().dropItem(task.id);
      if (note) notify('warn', note);
      // The person may be elsewhere by now.
      const now = useStore.getState().screen;
      if (now.kind === 'task-item' && now.taskId === task.id) openTask(task.id);
    } catch (e) {
      const now = useStore.getState().screen;
      // Shown on this page, or as a notice to a person who left it.
      if (now.kind === 'task-item' && now.taskId === task.id) throw e;
      notify('error', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const give = (item: WorkItemRef | null) =>
    change(() => api().invoke('tasks:setWorkItem', task.id, item)).catch(
      (e: unknown) => setError(errorMessage(e)),
    );
  const notes = (
    <Notes
      facts={facts}
      has={has}
      picked={side === 'pick' ? picked : null}
      words={words}
    />
  );
  const cancel = (
    <button
      type="button"
      className="btn"
      disabled={busy}
      onClick={() => openTask(task.id)}
    >
      Cancel
    </button>
  );

  return (
    <div className="page">
      <PageHeader
        title={
          has
            ? `Change ${words.item}`
            : `Give it ${words.item === 'issue' ? 'an' : 'a'} ${words.item}`
        }
      />
      <div className="page-body task-item">
        <p className="muted">
          {has
            ? `This task counts for ${nameOf(has)} ${has.title}. Its hours and cost move along to the ${words.item} you choose.`
            : `${task.name || 'This task'} has no ${words.item}. Its hours and cost so far move along to the one you give it.`}
        </p>
        <div className="task-item-bar">
          <div className="pivots" role="group" aria-label="Where it comes from">
            <button
              type="button"
              className="pivot"
              aria-pressed={side === 'pick'}
              disabled={busy}
              onClick={() => setSide('pick')}
            >
              Pick one
            </button>
            <button
              type="button"
              className="pivot"
              aria-pressed={side === 'make'}
              disabled={busy}
              onClick={() => {
                setMakeOpened(true);
                setSide('make');
              }}
            >
              Make one
            </button>
          </div>
          {has && (
            <button
              type="button"
              className="btn"
              disabled={busy || facts === null}
              onClick={() => void give(null)}
            >
              {`Take ${nameOf(has)} off`}
            </button>
          )}
        </div>
        {side === 'pick' && (
          <>
            <WorkItemPicker
              connectionId={connectionId}
              selectedId={picked?.item.id ?? null}
              selectedProject={picked?.item.project}
              closedToo
              onPick={(item, _repoId, now) =>
                setPicked({ item, closed: now?.closed === true })
              }
            />
            {notes}
            <Refused why={error} />
            <div className="finish-foot">
              {cancel}
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || !picked || facts === null}
                onClick={() => picked && void give(picked.item)}
              >
                {busy ? 'Giving it' : `Give it this ${words.item}`}
              </button>
            </div>
          </>
        )}
        {makeOpened && (
          <div hidden={side !== 'make'} className="task-item-make">
            <NewItem f={fresh} words={words} busy={busy} />
            {notes}
            <Refused why={fresh.error} />
            <div className="finish-foot">
              {cancel}
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || facts === null || !fresh.isReady}
                onClick={() => void make()}
              >
                {busy ? 'Making it' : 'Make it'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
