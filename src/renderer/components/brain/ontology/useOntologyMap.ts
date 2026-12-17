import { useCallback, useEffect, useRef, useState } from 'react';
import type { OntologyMap } from '../../../../shared/brainOntologyMap';
import { api } from '../../../api';
import { useBrainChanged } from '../../../hooks/useBrains';

/**
 * What the Ontology tab draws, asked on mount and again when this brain changes. A failed ask keeps the map shown
 * before it and sets `failed`; `null` is still loading. While `enabled` is false nothing is asked.
 */
export function useOntologyMap(
  brainId: string,
  enabled = true,
): {
  map: OntologyMap | null;
  failed: boolean;
  reload: () => void;
} {
  const [got, setGot] = useState<{
    brainId: string;
    map: OntologyMap | null;
    failed: boolean;
  } | null>(null);
  const asked = useRef(0);

  const load = useCallback(() => {
    const n = ++asked.current;
    api()
      .invoke('brain:ontology:map', brainId)
      .then(
        (map) => {
          if (n === asked.current) setGot({ brainId, map, failed: false });
        },
        () => {
          if (n !== asked.current) return;
          setGot((g) => ({
            brainId,
            map: g?.brainId === brainId ? g.map : null,
            failed: true,
          }));
        },
      );
  }, [brainId]);

  useEffect(() => {
    if (!enabled) return;
    load();
    return () => {
      asked.current++;
    };
  }, [load, enabled]);
  useBrainChanged(brainId, () => {
    if (enabled) load();
  });

  const mine = got?.brainId === brainId ? got : null;
  return {
    map: mine?.map ?? null,
    failed: mine?.failed ?? false,
    reload: load,
  };
}
