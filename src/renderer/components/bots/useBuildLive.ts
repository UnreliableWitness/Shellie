import { useEffect, useMemo, useRef, useState } from 'react';
import {
  withChange,
  type BuildLive,
  type BuildLiveChange,
} from '../../../shared/buildLive';
import { FOLLOW_MS } from '../../../shared/buildView';
import type { ReviewCount } from '../../../shared/review';
import { api } from '../../api';
import { local } from '../../localStorage';
import { botError } from './useBotActions';

/** Before the changed files are counted again while the bot works; each count runs git. */
export const COUNT_MS = 30_000;

/**
 * What goes on in a build and what went on (`build:log`). While `follows` the changes come by themselves
 * (`build:live`); when `wants` is false nothing is asked. It is read again when `stamp` changes.
 */
export function useBuildLive(
  project: string,
  buildId: string,
  o: { wants: boolean; follows: boolean; stamp: string },
): { live: BuildLive | null; error: string | null } {
  const { wants, follows, stamp } = o;
  const [live, setLive] = useState<BuildLive | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!wants) return;
    let isHere = true;
    /** What came since the last read was asked for: that may not have it. */
    let since: BuildLiveChange[] = [];
    const read = () => {
      const missed: BuildLiveChange[] = [];
      since = missed;
      const asked = follows
        ? api().invoke('build:log', project, buildId, true)
        : api().invoke('build:log', project, buildId);
      asked.then(
        (all) => {
          if (!isHere || since !== missed) return;
          setLive(missed.reduce<BuildLive>(withChange, all));
          setError(null);
        },
        (e: unknown) => isHere && setError(botError(e)),
      );
    };
    const off = follows
      ? api().on('build:live', (c) => {
          if (c.project !== project || c.buildId !== buildId) return;
          since.push(c);
          setLive((l) => l && withChange(l, c));
        })
      : null;
    read();
    const again = follows ? setInterval(read, FOLLOW_MS / 2) : undefined;
    return () => {
      isHere = false;
      off?.();
      clearInterval(again);
      if (follows)
        void api()
          .invoke('build:log', project, buildId, false)
          .catch(() => undefined);
    };
  }, [project, buildId, wants, follows, stamp]);
  return { live, error };
}

export type ChangedSoFar = { files: number; added: number; removed: number };

/**
 * The files and lines the task changed in each worktree that could be counted; null until that is known. Counted
 * when `stamp` changes and, while `ticks`, every `COUNT_MS` that the window is to be seen. Without `ticks` nothing
 * would count again, so it counts even when the window is hidden. A failed count keeps the last numbers.
 */
export function useChangedCounts(
  taskId: string | null,
  stamp: string,
  ticks: boolean,
): ReviewCount[] | null {
  const [counts, setCounts] = useState<ReviewCount[] | null>(null);
  useEffect(() => {
    if (taskId === null) return setCounts(null);
    let isHere = true;
    let isBusy = false;
    const count = () => {
      if (isBusy || (ticks && document.visibilityState === 'hidden')) return;
      isBusy = true;
      api()
        .invoke('review:counts', taskId)
        .then(
          (c) => isHere && setCounts(c),
          () => undefined,
        )
        .finally(() => {
          isBusy = false;
        });
    };
    count();
    const timer = ticks ? setInterval(count, COUNT_MS) : undefined;
    return () => {
      isHere = false;
      clearInterval(timer);
    };
  }, [taskId, stamp, ticks]);
  return counts;
}

/** What the task changed so far, over all its worktrees; null until that is known. Counted as `useChangedCounts`. */
export function useChangedSoFar(
  taskId: string | null,
  stamp: string,
  ticks: boolean,
): ChangedSoFar | null {
  const counts = useChangedCounts(taskId, stamp, ticks);
  return useMemo(
    () =>
      counts &&
      counts.reduce<ChangedSoFar>(
        (s, c) => ({
          files: s.files + c.files,
          added: s.added + c.added,
          removed: s.removed + c.removed,
        }),
        { files: 0, added: 0, removed: 0 },
      ),
    [counts],
  );
}

const SHUT = 'shellie.buildLogShut';
const SHUT_KEPT = 20;
const shutLogs = (storage = local()): string[] => {
  try {
    const ids: unknown = JSON.parse(storage?.getItem(SHUT) ?? '[]');
    return Array.isArray(ids) ? ids.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
};

/** Whether the log is open: while the build goes on it is, until the person closes it, which is kept for that build. */
export function useLogOpen(
  buildId: string,
  isGoing: boolean,
): [boolean, (open: boolean) => void] {
  const [said, setSaid] = useState<{ id: string; open: boolean } | null>(null);
  // One that ends while a person reads it stays open.
  const wasGoing = useRef<string | null>(null);
  if (isGoing) wasGoing.current = buildId;
  const isOpen =
    said?.id === buildId
      ? said.open
      : (isGoing || wasGoing.current === buildId) &&
        !shutLogs().includes(buildId);
  return [
    isOpen,
    (open) => {
      setSaid({ id: buildId, open });
      const others = shutLogs().filter((id) => id !== buildId);
      try {
        local()?.setItem(
          SHUT,
          JSON.stringify(
            open ? others : [...others, buildId].slice(-SHUT_KEPT),
          ),
        );
      } catch {
        /* best effort */
      }
    },
  ];
}
