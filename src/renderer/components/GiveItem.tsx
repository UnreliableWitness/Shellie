import { useEffect, useRef, useState } from 'react';
import { errorMessage } from '../../shared/errors';
import { eur } from '../../shared/text';
import type { trackerWords } from '../../shared/trackers';
import type { WorkItemFacts, WorkItemRef } from '../../shared/types';
import { api } from '../api';
import { useStore } from '../store';
import { useItemForm } from '../hooks/useItemForm';
import { ItemFormFields } from './ItemFormFields';

export type Words = ReturnType<typeof trackerWords>;
type Facts = WorkItemFacts | 'failed';

export const nameOf = (i: WorkItemRef) => `${i.type} ${i.id}`;
const monthName = (month: string) =>
  new Date(`${month}-15T12:00:00`).toLocaleDateString('en-GB', {
    month: 'long',
    year: 'numeric',
  });
const listed = (all: string[]) =>
  all.length < 2
    ? all.join('')
    : `${all.slice(0, -1).join(', ')} and ${all[all.length - 1]}`;

/** What to know before the change; null while it is asked, and without a task. What cannot be told stops nobody, and is said. */
export function useFacts(
  taskId: string | null,
  item: WorkItemRef | null,
): Facts | null {
  const key = `${item?.project ?? ''}#${item?.id ?? ''}`;
  const [facts, setFacts] = useState<{ key: string; of: Facts }>();
  useEffect(() => {
    if (taskId === null) return;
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

/** What a person should know before they give the item. */
export function Notes({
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
    picked && `Picked: ${nameOf(picked.item)} ${picked.item.title}.`,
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

/**
 * A new item for the task, drafted by an agent from what was done once `isOpen`. What the person typed is never
 * written over; the draft stops when the page is left.
 */
export function useNewItem(taskId: string, isOpen: boolean, isWanted = true) {
  const [kept] = useState(() => useStore.getState().newItems[taskId]);
  const keep = useStore((s) => s.keepItem);
  const f = useItemForm({
    title: kept?.title,
    text: kept?.text,
    of: isOpen ? taskId : null,
    load: () => api().invoke('tasks:itemForm', taskId),
    loadFields: (type) => api().invoke('tasks:itemFields', taskId, type),
  });
  const [draft, setDraft] = useState<'runs' | 'done' | { failed: string }>(
    kept?.isDrafted ? 'done' : 'runs',
  );
  const touched = useRef({
    title: kept?.title !== undefined,
    text: kept?.text !== undefined,
  });
  const isDrafted = useRef(kept?.isDrafted === true);
  const { setTitle, setText } = f;
  useEffect(() => {
    if (!isOpen || !isWanted || isDrafted.current) return;
    let live = true;
    setDraft('runs');
    void api()
      .invoke('tasks:draftItem', taskId)
      .then(
        (d) => {
          if (!live) return;
          if (!d) return setDraft({ failed: 'it was stopped' });
          if ('error' in d) return setDraft({ failed: d.error });
          if (!touched.current.title) {
            setTitle(d.title);
            keep(taskId, { title: d.title });
          }
          if (!touched.current.text) {
            setText(d.text);
            keep(taskId, { text: d.text });
          }
          isDrafted.current = true;
          keep(taskId, { isDrafted: true });
          setDraft('done');
        },
        (e: unknown) => live && setDraft({ failed: errorMessage(e) }),
      );
    return () => {
      live = false;
      if (isDrafted.current) return;
      void api()
        .invoke('tasks:stopItemDraft', taskId)
        .catch(() => undefined);
    };
  }, [taskId, isOpen, isWanted, setTitle, setText, keep]);
  return {
    ...f,
    draft,
    setTitle: (v: string) => {
      touched.current.title = true;
      setTitle(v);
      keep(taskId, { title: v });
    },
    setText: (v: string) => {
      touched.current.text = true;
      setText(v);
      keep(taskId, { text: v });
    },
    make: () => api().invoke('tasks:makeWorkItem', taskId, f.asked()),
  };
}

/** The form of `useNewItem`. */
export function NewItem({
  f,
  words,
  busy,
}: {
  f: ReturnType<typeof useNewItem>;
  words: Words;
  busy: boolean;
}) {
  return (
    <>
      <p className="small muted" role="status">
        {f.draft === 'runs'
          ? 'Drafting it from what was done. You can type already; what you type stays.'
          : f.draft === 'done'
            ? 'Drafted from what was done. Read it before you make it.'
            : `No draft: ${f.draft.failed}. Write it yourself.`}
        {' It will be assigned to you.'}
      </p>
      <div
        className="audit-fine-page"
        role="group"
        aria-label={`The ${words.item}`}
      >
        <ItemFormFields
          f={f}
          busy={busy}
          note="Change what they should not read."
        />
      </div>
    </>
  );
}
