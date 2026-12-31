import { useCallback, useEffect, useRef, useState } from 'react';
import {
  commandsWaitSentence,
  type CommandsReview,
  type ShownCommands,
} from '../../../../shared/commandsReview';
import { errorMessage } from '../../../../shared/errors';
import type { PageSettings } from '../../../../shared/projectPages';
import { PAGE_COMMAND_KEYS, PAGE_FIELD } from '../../../../shared/repoConfig';
import { written } from '../../../../shared/settingsEdit';
import { api } from '../../../api';
import { useStore } from '../../../store';
import { Loading } from '../../ui/LoadState';
import { trackBrain } from '../brainActions';
import { SettingsBeside, type SettingKey } from './SettingValue';
import { useProjectRead } from './useProjectRead';

/** The commands as the page's settings fields; a field that is not shown is absent. */
const asSettings = (c: ShownCommands) =>
  Object.fromEntries(
    (Object.keys(c) as (keyof ShownCommands)[]).map((k) => [
      PAGE_FIELD[k],
      c[k],
    ]),
  ) as Partial<PageSettings>;

const COMMAND_KEYS: SettingKey[] = PAGE_COMMAND_KEYS.map((k) => PAGE_FIELD[k]);

/**
 * The Review: a repository's commands from the project, whole and as plain text, beside the ones this computer uses
 * now, and Accept. What it shows never changes under the person: a page changed meanwhile makes the accept refuse,
 * and Look again reads it anew.
 */
export function CommandsReviewPanel({
  repoId,
  onClose,
}: {
  repoId: string;
  onClose: () => void;
}) {
  // Undefined while it is read; null when nothing waits.
  const [review, setReview] = useState<CommandsReview | null | undefined>();
  const notify = useStore((s) => s.notify);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const look = useCallback(async () => {
    setReview(undefined);
    setRefused(null);
    try {
      const r = await api().invoke('project:commands', repoId);
      if (live.current) setReview(r);
    } catch (e) {
      if (live.current) setRefused(errorMessage(e));
    }
  }, [repoId]);
  useEffect(() => void look(), [look]);

  const accept = async (seen: ShownCommands, packages?: boolean) => {
    setBusy(true);
    try {
      const r = await api().invoke(
        'project:acceptCommands',
        repoId,
        seen,
        packages,
      );
      trackBrain('project-commands-accept', {
        outcome: r.ok ? 'done' : 'refused',
      });
      // The panel goes away with the line it is in: what is left to do is said where it stays.
      if (r.ok && r.note) notify('info', r.note);
      if (!live.current) return;
      if (r.ok) onClose();
      else setRefused(r.reason);
    } catch (e) {
      if (live.current) setRefused(errorMessage(e));
    } finally {
      if (live.current) setBusy(false);
    }
  };

  const next = review ? asSettings(review.next) : {};
  const old = review?.old ? asSettings(review.old) : null;
  const keys = COMMAND_KEYS.filter(
    (k) => (next[k] ?? null) !== null || (old?.[k] ?? null) !== null,
  );
  const same = (k: SettingKey) => written(next[k]) === written(old?.[k]);
  return (
    <div
      className="project-review"
      role="group"
      aria-label={review ? `${review.name}'s commands` : 'Commands'}
    >
      {review === undefined && !refused && <Loading />}
      {review === null && <p className="muted small">Nothing waits here.</p>}
      {review && (
        <>
          <p className="small">
            {review.state === 'waiting'
              ? 'These commands come from the project. Until you accept them, this computer uses the old ones.'
              : 'These commands come from the project. Nothing of them runs on this computer until you accept them.'}
          </p>
          <SettingsBeside
            keys={keys}
            sides={[
              ...(old
                ? [
                    {
                      title: 'On this computer now',
                      settings: old,
                      absent: 'Nothing accepted yet',
                    },
                  ]
                : []),
              { title: 'In the project', settings: next },
            ]}
            note={old ? (k) => (same(k) ? '(not changed)' : null) : undefined}
          />
          {review.packages && (
            <p className="small">
              Tasks then also install the agent packages in its apm.yml.
            </p>
          )}
        </>
      )}
      {refused && (
        <p className="brain-error small" role="alert">
          {refused}
        </p>
      )}
      <div className="actions actions-start">
        {refused ? (
          // Accept comes back only with what Look again shows: a second click never accepts something unseen.
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => void look()}
          >
            Look again
          </button>
        ) : (
          review && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={busy}
              onClick={() => void accept(review.next, review.packages)}
            >
              Accept
            </button>
          )
        )}
        <button
          type="button"
          className="btn btn-sm"
          disabled={busy}
          onClick={onClose}
        >
          {review === null ? 'Close' : 'Not now'}
        </button>
      </div>
    </div>
  );
}

/**
 * "<repo>'s commands changed." and a Review button where the person is (New task, the repository's card, the task
 * page), with the Review in place. Nothing when nothing waits.
 */
export function CommandsWaitLine({
  repoId,
  brainId,
  hidden,
  className = '',
  sentence = (r) => commandsWaitSentence(r.name, r.state),
  role,
}: {
  repoId: string;
  /** The words before the Review button: the project's by default. */
  sentence?: (review: CommandsReview) => string;
  /** `status` where the line is a note beside others (the task page). */
  role?: 'status';
  /** The brain the repository's settings are in, when the screen knows it: other brains' changes are not read for. */
  brainId?: string;
  hidden?: boolean;
  className?: string;
}) {
  // A box: nothing waiting (null) is an answer too.
  const { value } = useProjectRead(
    () =>
      api()
        .invoke('project:commands', repoId)
        .then((review) => ({ review })),
    { brainId, hidden },
    [repoId],
  );
  const waits = value?.review ?? null;
  const [open, setOpen] = useState(false);
  if (!waits) return null;
  return (
    <div
      className={`project-commands-wait small ${className}`.trim()}
      role={role}
      data-testid="commands-wait"
    >
      <div className="setup-line-fix">
        <span>{sentence(waits)}</span>
        <button
          type="button"
          className="btn btn-sm"
          aria-label={`Review ${waits.name}'s commands`}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          Review
        </button>
      </div>
      {open && (
        <CommandsReviewPanel repoId={repoId} onClose={() => setOpen(false)} />
      )}
    </div>
  );
}
