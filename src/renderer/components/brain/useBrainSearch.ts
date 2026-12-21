import { useEffect, useRef, useState } from 'react';
import type { BrainSearchHit } from '../../../shared/brain';
import { api } from '../../api';
import { trackBrain } from './brainActions';

const DEBOUNCE_MS = 150;
export const SEARCH_MIN = 2;

/**
 * `brain:search` for what is typed, a moment after the last key. `hits` always answer the query as it is now: a slow
 * answer for an earlier one never shows for a later one.
 */
export function useBrainSearch(
  brainId: string,
  query: string,
): {
  /** The query without the spaces around it. */
  q: string;
  /** Long enough to search for. */
  active: boolean;
  hits: BrainSearchHit[];
  /** The answer to this query is on its way. */
  pending: boolean;
  /** The search itself failed: no hits is then not "nothing found". */
  failed: boolean;
} {
  const [result, setResult] = useState<{
    q: string;
    hits: BrainSearchHit[];
    failed?: boolean;
  }>({ q: '', hits: [] });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const q = query.trim();
  // The query as it is now: an answer for an earlier one is dropped, not stored.
  const latest = useRef(q);
  latest.current = q;
  const active = q.length >= SEARCH_MIN;
  const answered = active && result.q === q;

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (!active) return;
    timer.current = setTimeout(() => {
      trackBrain('search');
      const asked = q;
      api()
        .invoke('brain:search', brainId, asked)
        .then(
          (found) => {
            if (latest.current === asked) setResult({ q: asked, hits: found });
          },
          () => {
            if (latest.current === asked)
              setResult({ q: asked, hits: [], failed: true });
          },
        );
    }, DEBOUNCE_MS);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [brainId, q, active]);

  return {
    q,
    active,
    hits: answered ? result.hits : NO_HITS,
    pending: active && !answered,
    failed: answered && result.failed === true,
  };
}

const NO_HITS: BrainSearchHit[] = [];
