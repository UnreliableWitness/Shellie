import { useCallback, useState } from 'react';
import {
  cleanSteps,
  sameSteps,
  WAY_LIMITS,
  wayLine,
  whenOf,
  type WayStep,
  type WayWords,
} from '../../../../shared/ways';

/** A way's heading: the sentence its `when` completes. Never its title. */
export const whenLine = (w: { when: string }): string => {
  const when = whenOf(w.when);
  return when ? `When ${when}` : 'A way that does not say when it applies';
};

/** How a way ends as it stands after "Ends well when". */
export const endsOf = (s: string): string =>
  wayLine(s, WAY_LIMITS.ends).replace(/^(?:ends well )?when\s+/i, '');

/** A step being changed: `key` tells it apart while it moves. */
export type DraftStep = WayStep & { key: number };
/** Words being changed, and where the cursor is in them (`caret` null: at the end). */
export type WayDraft = {
  when: string;
  steps: DraftStep[];
  ends: string;
  at: { field: string; caret: number | null };
};

export const emptyStep = (steps: readonly DraftStep[]): DraftStep => ({
  key: Math.max(0, ...steps.map((s) => s.key)) + 1,
  do: '',
  needs: '',
  outside: false,
});

const draftOf = (w: WayWords): WayDraft => ({
  when: whenOf(w.when),
  steps: w.steps.length
    ? w.steps.map((s, key) => ({ ...s, key }))
    : [emptyStep([])],
  ends: endsOf(w.ends),
  at: { field: 'when', caret: null },
});

/** The words as they are sent: on one line each, without steps that say nothing. */
export const cleanWords = (w: WayWords): WayWords => ({
  when: whenOf(w.when),
  steps: cleanSteps(w.steps),
  ends: endsOf(w.ends),
});

export const sameWords = (a: WayWords, b: WayWords): boolean =>
  JSON.stringify(cleanWords(a)) === JSON.stringify(cleanWords(b));

const sameStep = (a: WayStep, b: WayStep) => sameSteps([a], [b]);
const sameDo = (a: WayStep, b: WayStep) =>
  sameStep(
    { ...a, needs: '', outside: false },
    { ...b, needs: '', outside: false },
  );

/** What differs between a way's steps and those proposed: a mark per step, null for one that stays. */
export function stepMarks(now: WayStep[], proposed: WayStep[]) {
  const left = now.map((s) =>
    proposed.some((p) => sameDo(s, p)) ? null : 'Left out',
  );
  const changed = proposed.map((p) =>
    now.some((s) => sameStep(s, p))
      ? null
      : now.some((s) => sameDo(s, p))
        ? 'Changed'
        : 'New',
  );
  const moved =
    now.length === proposed.length &&
    ![...left, ...changed].some(Boolean) &&
    !sameSteps(now, proposed);
  return { left, changed, moved };
}

/** What the words still lack, in plain words; null when they can be kept. */
export function lacking(w: WayWords): string | null {
  if (!whenOf(w.when)) return 'Say when it applies.';
  // Left out, what it needs would be lost without a word.
  const half = w.steps.findIndex(
    (s) => !s.do.trim() && (s.needs.trim() || s.outside),
  );
  if (half >= 0) return `Say what to do in step ${half + 1}.`;
  return cleanSteps(w.steps).length ? null : 'A way needs at least one step.';
}

/** The words being changed, by page or staged way: a card that moves, or a list read again, takes them along. */
export function useDrafts() {
  const [drafts, setDrafts] = useState<ReadonlyMap<string, WayDraft>>(
    new Map(),
  );
  /** Changes a draft, or starts one from the words as they are; null ends it. */
  const change = useCallback(
    (key: string, from: WayWords, patch: Partial<WayDraft> | null) =>
      setDrafts((was) => {
        const next = new Map(was);
        if (patch)
          next.set(key, { ...(was.get(key) ?? draftOf(from)), ...patch });
        else next.delete(key);
        return next;
      }),
    [],
  );
  return { drafts, change };
}
export type Drafts = ReturnType<typeof useDrafts>;
