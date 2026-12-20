import { useState } from 'react';
import type { OntologyMap } from '../../../../shared/brainOntologyMap';
import { api } from '../../../api';
import { useBrainQuery } from '../../../hooks/useBrains';

/**
 * What the Ontology tab draws, asked on mount and again when this brain changes. A failed ask keeps the map shown
 * before it and sets `failed`; `null` is still loading. While `enabled` is false nothing is asked, and the last map
 * stays: the hidden tab stays mounted and does not fall back to Loading.
 */
export function useOntologyMap(
  brainId: string,
  enabled = true,
): {
  map: OntologyMap | null;
  failed: boolean;
  reload: () => void;
} {
  const { value, error, reload } = useBrainQuery(
    enabled
      ? () =>
          api()
            .invoke('brain:ontology:map', brainId)
            .then((map) => ({ brainId, map }))
      : null,
    brainId,
  );
  const [kept, setKept] = useState(value);
  if (value && value !== kept) setKept(value);
  const got = value ?? kept;
  return {
    map: got?.brainId === brainId ? got.map : null,
    failed: error,
    reload,
  };
}
