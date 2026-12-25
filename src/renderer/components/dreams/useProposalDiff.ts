import { useEffect, useRef, useState } from 'react';
import type {
  DreamFileDiff,
  DreamProposal,
  DreamResult,
} from '../../../shared/dreams';
import { errorMessage } from '../../../shared/errors';
import { api } from '../../api';

export type DiffState = { files: DreamFileDiff[] } | { error: string };

/** What the chosen proposal of a dream changes, or with an ask shown (`shownAt`) what that ask changed. */
export function useProposalDiff(
  result: DreamResult,
  chosen: DreamProposal | null,
) {
  // Each proposal's changes, fetched once per commit and kept: a Drop, an Undo or a call under way re-renders none
  // of them, and an ask that changed the proposal (a new commit) fetches them again.
  const [diffs, setDiffs] = useState<Record<string, DiffState>>({});
  const asked = useRef(new Set<string>());
  // The key each proposal's changes are wanted under now: an answer for an older commit is kept, not shown.
  const wanted = useRef(new Map<string, string>());
  const chosenPid = chosen?.id ?? null;
  // A conflict has no files: its claims show instead.
  const diffKey =
    chosen && chosen.kind !== 'conflict'
      ? `${result.repoId}/${result.id}/${chosen.id}/${chosen.commit}`
      : null;
  useEffect(() => {
    if (!chosenPid || !diffKey) return;
    wanted.current.set(chosenPid, diffKey);
    if (asked.current.has(diffKey)) {
      // Fetched before (an Undo went back to this commit): it is the one to show again.
      setDiffs((d) =>
        d[diffKey] && d[`shown/${chosenPid}`] !== d[diffKey]
          ? { ...d, [`shown/${chosenPid}`]: d[diffKey] }
          : d,
      );
      return;
    }
    asked.current.add(diffKey);
    // Kept by its key whenever it comes, also once another proposal is chosen.
    void api()
      .invoke('dream:diff', result.repoId, chosenPid)
      .then(
        (files): DiffState => ({ files }),
        (e: unknown): DiffState => ({ error: errorMessage(e) }),
      )
      .then((state) =>
        setDiffs((d) => ({
          ...d,
          [diffKey]: state,
          // Until the new commit's changes are here the last ones stay on screen: nothing blinks.
          ...(wanted.current.get(chosenPid) === diffKey
            ? { [`shown/${chosenPid}`]: state }
            : {}),
        })),
      );
  }, [chosenPid, diffKey, result.repoId]);

  // The ask whose own change the pane shows, per proposal (its `at`); none shows the whole proposal.
  const [shownAsk, setShownAsk] = useState<Record<string, string>>({});
  const [askDiffs, setAskDiffs] = useState<Record<string, DiffState>>({});
  const askedAsks = useRef(new Set<string>());
  /** Counts up when a change that could not be read is asked for again. */
  const [askAgain, setAskAgain] = useState(0);
  // Only an ask that still stands can be shown: one taken back, or gone with a retry, shows the whole again.
  const shownAt =
    chosen && shownAsk[chosen.id]
      ? (chosen.adjustments?.find(
          (a) => a.at === shownAsk[chosen.id] && a.after && !a.undone,
        )?.at ?? null)
      : null;
  const askKey =
    chosen && shownAt
      ? `${result.repoId}/${result.id}/${chosen.id}/ask/${shownAt}`
      : null;
  useEffect(() => {
    if (!chosenPid || !askKey || !shownAt || askedAsks.current.has(askKey))
      return;
    askedAsks.current.add(askKey);
    void api()
      .invoke('dream:diff', result.repoId, chosenPid, shownAt)
      .then(
        (files): DiffState => ({ files }),
        (e: unknown): DiffState => ({ error: errorMessage(e) }),
      )
      .then((state) => {
        // One that could not be read is asked for again the next time it is wanted.
        if ('error' in state) askedAsks.current.delete(askKey);
        setAskDiffs((d) => ({ ...d, [askKey]: state }));
      });
  }, [chosenPid, askKey, shownAt, result.repoId, askAgain]);

  const onShowAsk = (at: string | null): void => {
    if (chosenPid === null) return;
    // Asked for again after it could not be read: fetched again.
    if (at !== null && at === shownAt && askKey) {
      const was = askDiffs[askKey];
      if (was && 'error' in was) {
        setAskDiffs(({ [askKey]: _gone, ...rest }) => rest);
        setAskAgain((n) => n + 1);
      }
      return;
    }
    setShownAsk((s) => {
      const { [chosenPid]: _was, ...rest } = s;
      return at === null ? rest : { ...rest, [chosenPid]: at };
    });
  };
  const diff = askKey
    ? (askDiffs[askKey] ?? null)
    : diffKey
      ? (diffs[diffKey] ?? diffs[`shown/${chosenPid}`] ?? null)
      : null;
  return { diff, shownAt, onShowAsk };
}
