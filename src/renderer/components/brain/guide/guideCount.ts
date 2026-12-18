import { useEffect, useRef } from 'react';
import { track } from '../../../telemetry';

type Opening = {
  way: 'teams' | 'git';
  kind: 'share' | 'join';
  /** The step that is open: its id, never its title (that can hold a name). */
  step: string;
  /** What the guide shares (`share:<brain>`) or joins (the join's place); null while that is not known. Never sent. */
  key: string | null;
  closed: boolean;
};

/** The openings whose end was not counted. A closed one is kept while its share or join goes on. */
const openings = new Set<Opening>();

export const shareKey = (brainId: string): string => `share:${brainId}`;

const count = (o: Opening, outcome: 'opened' | 'done' | 'left') =>
  track('brain.guide', { way: o.way, kind: o.kind, step: o.step, outcome });
const end = (o: Opening, outcome: 'done' | 'left') => {
  if (openings.delete(o)) count(o, outcome);
};

/**
 * A share or join ended. Well: its guides are done. Not: one that was closed meanwhile was left, and one that is open
 * shows why and goes on.
 */
export function guideRunEnded(key: string, well: boolean): void {
  for (const o of openings) {
    if (o.key !== key) continue;
    if (well) end(o, 'done');
    else if (o.closed) end(o, 'left');
  }
}

/**
 * Counts where people stop in a guide (`brain.guide`): one `opened`, then one `done` or `left` with the step that was
 * open. A guide closed while its share or join goes on is neither until that ends; one that opens on it meanwhile is
 * the same opening. A guide that opens on something shared or joined already counts nothing.
 */
export function useGuideCount(g: {
  way: 'teams' | 'git';
  kind: 'share' | 'join';
  step: string | undefined;
  key: string | null;
  /** Its share or join goes on. */
  under: boolean;
  /** It is shared, or joined. */
  over: boolean;
}): void {
  const { way, kind, step, key, under, over } = g;
  const mine = useRef<Opening | null>(null);
  const now = useRef({ under, over });
  useEffect(() => {
    now.current = { under, over };
    const o = mine.current;
    if (o) {
      o.key = key;
      if (step) o.step = step;
      return;
    }
    if (over || !step) return;
    const before = [...openings].find(
      (x) => x.closed && x.key !== null && x.key === key && x.way === way,
    );
    if (before) {
      mine.current = Object.assign(before, { closed: false, step });
      return;
    }
    const fresh: Opening = { way, kind, step, key, closed: false };
    mine.current = fresh;
    openings.add(fresh);
    count(fresh, 'opened');
  });
  useEffect(
    () => () => {
      const o = mine.current;
      mine.current = null;
      if (!o) return;
      if (now.current.over) end(o, 'done');
      else if (now.current.under) o.closed = true;
      else end(o, 'left');
    },
    [],
  );
}

/** Tests only. */
export const forgetGuides = () => openings.clear();
