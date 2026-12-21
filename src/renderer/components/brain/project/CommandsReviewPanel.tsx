import { useCallback, useEffect, useRef, useState } from 'react';
import {
  commandsWaitSentence,
  type CommandsReview,
  type ShownCommands,
} from '../../../../shared/commandsReview';
import { errorMessage } from '../../../../shared/errors';
import type { PageSettings } from '../../../../shared/projectPages';
import { PAGE_FIELD } from '../../../../shared/repoConfig';
import { api } from '../../../api';
import { useLiveQuery } from '../../../hooks/useLiveQuery';
import { Loading } from '../../ui/LoadState';
import { trackBrain } from '../brainActions';
import { SettingsBeside, type SettingKey } from './SettingValue';

/** The commands as the page's settings fields; a field that is not shown is absent. */
const asSettings = (c: ShownCommands) =>
  Object.fromEntries(
    (Object.keys(c) as (keyof ShownCommands)[]).map((k) => [
      PAGE_FIELD[k],
      c[k],
    ]),
  ) as Partial<PageSettings>;

const COMMAND_KEYS: SettingKey[] = [
  'setupCommands',
  'runCommands',
  'agentPackages',
];

/** What waits for a yes for a repository on this computer, read again when the project or the repositories change. */
export function useCommandsWait(repoId: string | null): CommandsReview | null {
  const { value } = useLiveQuery(
    repoId
      ? () =>
          api()
            .invoke('project:commands', repoId)
            // A box: nothing waiting (null) is an answer too.
            .then((review) => ({ review }))
      : null,
    (refetch) => {
      const offs = [
        api().on('repos:changed', refetch),
        api().on('brain:changed', refetch),
      ];
      return () => offs.forEach((off) => off());
    },
    [repoId],
  );
  return value?.review ?? null;
}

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

  const accept = async (seen: ShownCommands) => {
    setBusy(true);
    try {
      const r = await api().invoke('project:acceptCommands', repoId, seen);
      trackBrain('project-commands-accept', {
        outcome: r.ok ? 'done' : 'refused',
      });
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
  // The order of runs says nothing; the order of setup commands does.
  const written = (v: Partial<PageSettings>[SettingKey] | undefined) =>
    JSON.stringify(
      v && typeof v === 'object' && !Array.isArray(v)
        ? Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))
        : (v ?? null),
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
                ? [{ title: 'On this computer now', settings: old }]
                : []),
              { title: 'In the project', settings: next },
            ]}
            note={old ? (k) => (same(k) ? '(not changed)' : null) : undefined}
          />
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
              onClick={() => void accept(review.next)}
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
 * "<repo>'s commands changed. Review." where the person is (New task, the repository's card), with the Review in
 * place. Nothing when nothing waits.
 */
export function CommandsWaitLine({
  repoId,
  className = '',
}: {
  repoId: string;
  className?: string;
}) {
  const waits = useCommandsWait(repoId);
  const [open, setOpen] = useState(false);
  if (!waits) return null;
  return (
    <div
      className={`project-commands-wait small ${className}`.trim()}
      data-testid="commands-wait"
    >
      <div className="setup-line-fix">
        <span>{commandsWaitSentence(waits.name, waits.state)}</span>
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
