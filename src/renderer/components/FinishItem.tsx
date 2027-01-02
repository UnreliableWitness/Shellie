import { useRef, useState } from 'react';
import { errorMessage } from '../../shared/errors';
import { trackerWords } from '../../shared/trackers';
import type { TaskView, WorkItemRef } from '../../shared/types';
import { api } from '../api';
import { useStore, useTaskConnectionId } from '../store';
import { Refused } from './bots/BotBits';
import { NewItem, Notes, useFacts, useNewItem } from './GiveItem';
import { WorkItemPicker } from './WorkItemPicker';

type Choice = 'pick' | 'make' | 'none';

/**
 * What Finish asks of a task that has no work item: pick one, make one, or go on without. Not of a task of no project,
 * nor of one from a dream or the Implementer's. `give` comes before the rest of Finish, so that the pull request has
 * the item, and does it once: a Finish that failed after it goes on from there.
 */
export function useFinishItem(task: TaskView | undefined) {
  const connectionId = useTaskConnectionId(task ?? null);
  const connection = useStore((s) =>
    s.connections.find((c) => c.id === connectionId),
  );
  const notify = useStore((s) => s.notify);
  const [choice, setChoice] = useState<Choice | null>(null);
  const [isMakeOpened, setMakeOpened] = useState(false);
  const [picked, setPicked] = useState<{
    item: WorkItemRef;
    closed: boolean;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const given = useRef(false);
  const fresh = useNewItem(task?.id ?? '', isMakeOpened);
  const isAsked =
    task !== undefined &&
    connection !== undefined &&
    task.workItem === null &&
    !task.existingBranch &&
    task.dreamBriefing === undefined &&
    task.botBuild === undefined;
  const gives = isAsked && (choice === 'pick' || choice === 'make');
  const facts = useFacts(
    gives ? task.id : null,
    choice === 'pick' ? (picked?.item ?? null) : null,
  );
  return {
    facts,
    connection: isAsked ? connection : null,
    choice,
    choose: (c: Choice) => {
      setChoice(c);
      setError(null);
      fresh.clearError();
      if (c === 'make') setMakeOpened(true);
    },
    picked,
    setPicked,
    fresh,
    error: choice === 'make' ? fresh.error : error,
    isReady:
      !isAsked ||
      choice === 'none' ||
      (facts !== null && (choice === 'pick' ? picked !== null : fresh.isReady)),
    /** False when the tracker refused: nothing of Finish may run then, and the section says why. */
    give: async (): Promise<boolean> => {
      if (!isAsked || given.current || choice === 'none') return true;
      setError(null);
      fresh.clearError();
      try {
        const { note } =
          choice === 'make'
            ? await fresh.make()
            : await api().invoke('tasks:setWorkItem', task.id, picked!.item);
        given.current = true;
        if (note) notify('warn', note);
        return true;
      } catch (e) {
        if (choice === 'make') fresh.refusedWith(e);
        else setError(errorMessage(e));
        const now = useStore.getState().screen;
        if (now.kind !== 'finish' || now.taskId !== task.id)
          notify('error', errorMessage(e));
        return false;
      }
    },
  };
}

/** The section of the Finish page for `useFinishItem`; nothing when it does not ask. */
export function FinishItem({
  item,
  busy,
}: {
  item: ReturnType<typeof useFinishItem>;
  busy: boolean;
}) {
  if (!item.connection) return null;
  const words = trackerWords(item.connection);
  const CHOICES: [Choice, string][] = [
    ['pick', 'Pick one'],
    ['make', 'Make one'],
    ['none', `No ${words.item}`],
  ];
  return (
    <div
      className="finish-section finish-item"
      role="group"
      aria-label={words.Item}
    >
      <h2>{words.Item}</h2>
      <div className="muted">
        This task has none, so its hours and cost count for the project only.
      </div>
      <div className="finish-item-choices">
        {CHOICES.map(([c, label]) => (
          <label key={c} className="checkbox">
            <input
              type="radio"
              name="finish-item"
              checked={item.choice === c}
              disabled={busy}
              onChange={() => item.choose(c)}
            />
            {label}
          </label>
        ))}
      </div>
      {item.choice === 'pick' && (
        <WorkItemPicker
          connectionId={item.connection.id}
          selectedId={item.picked?.item.id ?? null}
          selectedProject={item.picked?.item.project}
          closedToo
          onPick={(ref, _repoId, now) =>
            item.setPicked({ item: ref, closed: now?.closed === true })
          }
        />
      )}
      {item.choice === 'make' && (
        <NewItem f={item.fresh} words={words} busy={busy} />
      )}
      {(item.choice === 'pick' || item.choice === 'make') && (
        <Notes
          facts={item.facts}
          has={null}
          picked={item.choice === 'pick' ? item.picked : null}
          words={words}
        />
      )}
      <Refused why={item.error} />
    </div>
  );
}

/** Beside the button that waits for the choice. */
export function FinishItemHint({
  item,
}: {
  item: ReturnType<typeof useFinishItem>;
}) {
  if (!item.connection || item.choice !== null) return null;
  const { item: word } = trackerWords(item.connection);
  return (
    <span className="small muted finish-item-hint">
      {`Choose ${word === 'issue' ? 'an' : 'a'} ${word} first, or none.`}
    </span>
  );
}
