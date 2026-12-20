import { useCallback, useEffect, useState } from 'react';
import type { ProjectView } from '../../../../shared/projectView';
import { api } from '../../../api';

/** The project page is missing, or this computer has repositories the brain lacks, and Shellie could propose them. */
const offers = (v: ProjectView): boolean =>
  v.ready &&
  ((v.project.state === 'proposed' && v.project.facts !== null) ||
    v.repositories.some((r) => r.state === 'proposed'));

/**
 * Whether the brain's header offers to describe the project. Asked once when `enabled` turns on (the brain is ready and
 * its connection is on this computer) and again only when `ask` is called (after a save): the read looks at the
 * repositories' remotes, so it never follows a render. A failed read offers nothing.
 */
export function useProjectOffer(brainId: string, enabled: boolean) {
  const [offer, setOffer] = useState(false);
  const [asked, setAsked] = useState(0);
  const ask = useCallback(() => setAsked((n) => n + 1), []);
  useEffect(() => {
    if (!enabled) {
      setOffer(false);
      return;
    }
    let live = true;
    api()
      .invoke('brain:project:get', brainId)
      .then(
        (v) => live && setOffer(offers(v)),
        () => live && setOffer(false),
      );
    return () => {
      live = false;
    };
  }, [brainId, enabled, asked]);
  return { offer, ask };
}

/** One quiet chip in the brain's header: no spark, no count. */
export function ProjectOfferChip({ onOpen }: { onOpen: () => void }) {
  return (
    <button
      type="button"
      className="brain-offer"
      title="See what Shellie found of the project"
      onClick={onOpen}
    >
      Describe the project
    </button>
  );
}
