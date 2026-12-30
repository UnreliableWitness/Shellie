import type { OntologyStatus } from '../../../../shared/brainOntologyMap';
import { askBrain } from '../../../hooks/brainAnswers';
import { useBrainQuery } from '../../../hooks/useBrains';

/**
 * The brain's ontology status (`brain:ontology:status`, no page read): asked on mount and again when this brain
 * changes, for the Ontology tab's mark and Health. Null while loading (nothing is marked then); a failed ask keeps
 * the last status. While `enabled` is false nothing is asked.
 */
export function useOntologyStatus(
  brainId: string,
  enabled: boolean,
): { status: OntologyStatus | null; reload: () => void } {
  const { value, reload } = useBrainQuery(
    enabled ? () => askBrain('brain:ontology:status', brainId) : null,
    brainId,
  );
  return { status: value, reload };
}
