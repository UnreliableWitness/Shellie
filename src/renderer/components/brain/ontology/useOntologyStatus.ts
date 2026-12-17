import { useCallback, useEffect, useRef, useState } from 'react';
import type { OntologyStatus } from '../../../../shared/brainOntologyMap';
import { api } from '../../../api';
import { useBrainChanged } from '../../../hooks/useBrains';

/**
 * The brain's ontology status (`brain:ontology:status`, no page read): asked on mount and again when this brain
 * changes, for the Ontology tab's mark and Health. Null while loading, or when it could not be read (nothing is
 * marked then). While `enabled` is false nothing is asked.
 */
export function useOntologyStatus(
  brainId: string,
  enabled: boolean,
): { status: OntologyStatus | null; reload: () => void } {
  const [got, setGot] = useState<{
    brainId: string;
    status: OntologyStatus | null;
  } | null>(null);
  const asked = useRef(0);

  const load = useCallback(() => {
    const n = ++asked.current;
    api()
      .invoke('brain:ontology:status', brainId)
      .then(
        (status) => {
          if (n === asked.current) setGot({ brainId, status });
        },
        () => {
          if (n === asked.current) setGot({ brainId, status: null });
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

  return {
    status: enabled && got?.brainId === brainId ? got.status : null,
    reload: load,
  };
}
