import { useCallback, useEffect, useRef, useState } from 'react';
import type { OntologyText } from '../../../../shared/brainOntologyMap';
import { api } from '../../../api';
import { useBrainChanged } from '../../../hooks/useBrains';

/**
 * The ontology as text, asked on mount and again when this brain changes. A failed ask keeps the text shown before
 * it and sets `failed`; `null` is still loading.
 */
export function useOntologyText(brainId: string): {
  text: OntologyText | null;
  failed: boolean;
  reload: () => void;
} {
  const [got, setGot] = useState<{
    brainId: string;
    text: OntologyText | null;
    failed: boolean;
  } | null>(null);
  const asked = useRef(0);

  const load = useCallback(() => {
    const n = ++asked.current;
    api()
      .invoke('brain:ontology:text', brainId)
      .then(
        (text) => {
          if (n === asked.current) setGot({ brainId, text, failed: false });
        },
        () => {
          if (n !== asked.current) return;
          setGot((g) => ({
            brainId,
            text: g?.brainId === brainId ? g.text : null,
            failed: true,
          }));
        },
      );
  }, [brainId]);

  useEffect(() => {
    load();
    return () => {
      asked.current++;
    };
  }, [load]);
  useBrainChanged(brainId, load);

  const mine = got?.brainId === brainId ? got : null;
  return {
    text: mine?.text ?? null,
    failed: mine?.failed ?? false,
    reload: load,
  };
}
