import { useCallback, useEffect, useState } from 'react';
import type { ProjectView } from '../../../../shared/projectView';
import { api } from '../../../api';
import { isLeftOut, loadLeftOut, readLeftOut } from './leftOut';

/**
 * The project page is missing, or this computer has repositories the brain lacks, and Shellie could propose them. A
 * repository the person left out on this computer does not count.
 */
const offers = (v: ProjectView, brainId: string): boolean => {
  if (!v.ready) return false;
  if (v.project.state === 'proposed' && v.project.facts !== null) return true;
  const out = readLeftOut(brainId);
  return v.repositories.some(
    (r) => r.state === 'proposed' && !isLeftOut(r, out),
  );
};

/** The read the offer started, by brain, for the Project view to take when it is opened soon after. */
const started = new Map<string, { read: Promise<ProjectView>; at: number }>();
const SHARE_MS = 30_000;

/** The offer's read, once, when it is recent: the Project view opened in the same visit does not read the remotes again. */
export function takeOfferRead(brainId: string): Promise<ProjectView> | null {
  const s = started.get(brainId);
  started.delete(brainId);
  return s && Date.now() - s.at < SHARE_MS ? s.read : null;
}

/**
 * Whether the brain's header offers to describe the project. Asked once when `enabled` turns on (the brain is ready and
 * its connection is on this computer) and not again by itself (`follow` takes the views the Project view reads, after a save too): the read looks at the
 * repositories' remotes, so it never follows a render. A failed read offers nothing.
 */
export function useProjectOffer(brainId: string, enabled: boolean) {
  const [offer, setOffer] = useState(false);
  // The Project view reports each view it reads (after a save too): the offer follows it without a read of its own.
  const follow = useCallback(
    (v: ProjectView) => setOffer(offers(v, brainId)),
    [brainId],
  );
  useEffect(() => {
    if (!enabled) {
      setOffer(false);
      return;
    }
    let live = true;
    const read = api().invoke('brain:project:get', brainId);
    started.set(brainId, { read, at: Date.now() });
    // The repositories left out here come from main: read with the view, so none is offered for a moment.
    Promise.all([read, loadLeftOut(brainId)]).then(
      ([v]) => live && setOffer(offers(v, brainId)),
      () => live && setOffer(false),
    );
    return () => {
      live = false;
    };
  }, [brainId, enabled]);
  return { offer, follow };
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
