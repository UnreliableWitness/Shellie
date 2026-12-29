import { useEffect, useRef } from 'react';
import { api } from '../api';
import { useLiveQuery } from '../hooks/useLiveQuery';
import { useStore } from '../store';
import { taughtLine, taughtLook } from '../taughtWords';
import { HelpTip } from './ui';

const TITLE = 'What this taught the brain';

/** What looking back at a finished task gave its brain, in one line; nothing for a task Shellie did not look back at. */
export function TaughtLine({ taskId }: { taskId: string }) {
  const go = useStore((s) => s.go);
  // Known once it was read: another brain's changes are no reason to read again.
  const brain = useRef<string | null>(null);
  const { value: taught } = useLiveQuery(
    () => api().invoke('brain:taught', taskId),
    (refetch) =>
      api().on('brain:changed', (e) => {
        if (!brain.current || e.brainId === brain.current) refetch();
      }),
    [taskId],
    { throttleMs: 200 },
  );
  useEffect(() => {
    brain.current = taught?.brainId ?? null;
  }, [taught]);
  if (!taught) return null;
  const focus = taughtLook(taught);
  return (
    <section aria-label={TITLE} className="done-taught">
      <span className="muted">
        {TITLE}{' '}
        <HelpTip label={TITLE}>
          <span>
            Shellie looks back once at a finished task and keeps what helps the
            next one: ways of working and things to know.
          </span>
          <span>
            It counts what was found then, also when it was taken back or
            changed since. A way of working that was only seen again is not
            counted. Rules for a repository are not in it.
          </span>
        </HelpTip>
      </span>
      <span>
        {taughtLine(taught)}{' '}
        {focus && (
          <button
            type="button"
            className="link"
            onClick={() =>
              go({ kind: 'brain', brainId: taught.brainId, focus })
            }
          >
            Look
          </button>
        )}
      </span>
    </section>
  );
}
