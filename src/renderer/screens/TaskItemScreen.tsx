import { useEffect, useRef, useState } from 'react';
import { errorMessage } from '../../shared/errors';
import { eur } from '../../shared/text';
import { trackerWords } from '../../shared/trackers';
import type { TaskView, WorkItemFacts, WorkItemRef } from '../../shared/types';
import { api } from '../api';
import { Refused } from '../components/bots/BotBits';
import { ItemFormFields } from '../components/ItemFormFields';
import { PageHeader } from '../components/ui';
import { WorkItemPicker } from '../components/WorkItemPicker';
import { useItemForm } from '../hooks/useItemForm';
import { useStore, useTaskConnectionId } from '../store';

type Words = ReturnType<typeof trackerWords>;
type Facts = WorkItemFacts | 'failed';

const nameOf = (i: WorkItemRef) => `${i.type} ${i.id}`;
const monthName = (month: string) =>
  new Date(`${month}-15T12:00:00`).toLocaleDateString('en-GB', {
    month: 'long',
    year: 'numeric',
  });
const listed = (all: string[]) =>
  all.length < 2
    ? all.join('')
    : `${all.slice(0, -1).join(', ')} and ${all[all.length - 1]}`;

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
            <MakeOne
              taskId={task.id}
              words={words}
              busy={busy}
              ready={facts !== null}
              change={change}
              notes={notes}
              cancel={cancel}
              error={error}
            />
          </div>
        )}
      </div>
    </div>
  );
}

/** What to know before the change; null while it is asked. What cannot be told stops nobody, and is said. */
function useFacts(taskId: string, item: WorkItemRef | null): Facts | null {
  const key = `${item?.project ?? ''}#${item?.id ?? ''}`;
  const [facts, setFacts] = useState<{ key: string; of: Facts }>();
  useEffect(() => {
    let live = true;
    api()
      .invoke('tasks:workItemFacts', taskId, item)
      .catch(() => 'failed' as const)
      .then((of) => {
        if (live) setFacts({ key, of });
      });
    return () => {
      live = false;
    };
    // `key` stands for the item.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId, key]);
  return facts?.key === key ? facts.of : null;
}

function Notes({
  facts,
  has,
  picked,
  words,
}: {
  facts: Facts | null;
  has: WorkItemRef | null;
  picked: { item: WorkItemRef; closed: boolean } | null;
  words: Words;
}) {
  const known = facts === 'failed' ? null : facts;
  const earlier = known?.earlier ?? [];
  const lines = [
    picked?.closed && `${nameOf(picked.item)} is closed, and stays closed.`,
    facts === 'failed' &&
      'Shellie could not look up what it cost in earlier months. An export of those may differ when you make it again.',
    known?.otherTask &&
      `The open task ${known.otherTask} has this ${words.item} too.`,
    earlier.length > 0 &&
      `${eur(earlier.reduce((sum, m) => sum + m.costEur, 0))} of its cost is from ${listed(earlier.map((m) => monthName(m.month)))}. Export those months again and they will differ.`,
    known?.hasPullRequest &&
      'The pull request that is there keeps its title and links.',
    has && `${nameOf(has)} keeps the state and the person it has now.`,
  ].filter((l): l is string => typeof l === 'string');
  if (!lines.length) return null;
  return (
    <ul className="task-item-notes small" aria-label="Good to know">
      {lines.map((l) => (
        <li key={l}>{l}</li>
      ))}
    </ul>
  );
}

/** A new item, drafted by an agent from what was done. What the person typed is never written over. */
function MakeOne({
  taskId,
  words,
  busy,
  ready,
  change,
  notes,
  cancel,
  error,
}: {
  taskId: string;
  words: Words;
  busy: boolean;
  /** What to know before is there to read. */
  ready: boolean;
  change: (run: () => Promise<{ note: string | null }>) => Promise<void>;
  notes: React.ReactNode;
  cancel: React.ReactNode;
  error: string | null;
}) {
  const f = useItemForm({
    of: taskId,
    load: () => api().invoke('tasks:itemForm', taskId),
    loadFields: (type) => api().invoke('tasks:itemFields', taskId, type),
  });
  const [draft, setDraft] = useState<'runs' | 'done' | { failed: string }>(
    'runs',
  );
  const touched = useRef({ title: false, text: false });
  const { setTitle, setText } = f;
  useEffect(() => {
    let live = true;
    void api()
      .invoke('tasks:draftItem', taskId)
      .then(
        (d) => {
          if (!live) return;
          if (d && 'error' in d) return setDraft({ failed: d.error });
          if (d && !touched.current.title) setTitle(d.title);
          if (d && !touched.current.text) setText(d.text);
          setDraft('done');
        },
        (e: unknown) => live && setDraft({ failed: errorMessage(e) }),
      );
    return () => {
      live = false;
      void api()
        .invoke('tasks:stopItemDraft', taskId)
        .catch(() => undefined);
    };
  }, [taskId, setTitle, setText]);

  const make = async () => {
    f.clearError();
    await change(() =>
      api().invoke('tasks:makeWorkItem', taskId, f.asked()),
    ).catch(f.refusedWith);
  };
  return (
    <>
      <p className="small muted" role="status">
        {draft === 'runs'
          ? 'Drafting it from what was done. You can type already; what you type stays.'
          : draft === 'done'
            ? 'Drafted from what was done. Read it before you make it.'
            : `No draft: ${draft.failed}. Write it yourself.`}
        {' It will be assigned to you.'}
      </p>
      <div
        className="audit-fine-page"
        role="group"
        aria-label={`The ${words.item}`}
      >
        <ItemFormFields
          f={{
            ...f,
            setTitle: (v) => {
              touched.current.title = true;
              f.setTitle(v);
            },
            setText: (v) => {
              touched.current.text = true;
              f.setText(v);
            },
          }}
          busy={busy}
          note="Change what they should not read."
        />
      </div>
      {notes}
      <Refused why={f.error ?? error} />
      <div className="finish-foot">
        {cancel}
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy || !ready || !f.isReady}
          onClick={() => void make()}
        >
          {busy ? 'Making it' : 'Make it'}
        </button>
      </div>
    </>
  );
}
