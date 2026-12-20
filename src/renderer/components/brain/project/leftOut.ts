import type { ProjectViewRepository } from '../../../../shared/projectView';
import { remoteIdentity } from '../../../../shared/remoteIdentity';
import { api } from '../../../api';
import { local } from '../../../localStorage';

/**
 * The proposed repositories a person left out of the brain, per computer: by brain and the repository's identity, so
 * another clone of the same repository stays left out. Kept by main (`brain:project:leftOut`), which the join uses
 * too; not shared: a colleague's computer still proposes them. The window kept the list in localStorage before: that
 * list goes to main on the first read and is removed here.
 */
const KEY = (brainId: string) => `shellie.brain.project.leftOut.${brainId}`;

/** The lists main gave, by brain: what a render reads without asking again. */
const known = new Map<string, Set<string>>();

/** What the window kept before main did, or undefined when it kept nothing. */
function keptHere(brainId: string): string[] | undefined {
  try {
    const raw = local()?.getItem(KEY(brainId));
    if (raw == null) return undefined;
    const ids: unknown = JSON.parse(raw);
    return Array.isArray(ids)
      ? ids.filter((x): x is string => typeof x === 'string')
      : undefined;
  } catch {
    return undefined;
  }
}

/** The identities left out of this brain on this computer, as last read (empty before the first `loadLeftOut`). */
export function readLeftOut(brainId: string): Set<string> {
  return new Set(known.get(brainId) ?? []);
}

/** Reads the list from main (handing it the window's old list once); an empty list when it cannot be read. */
export async function loadLeftOut(brainId: string): Promise<Set<string>> {
  const before = keptHere(brainId);
  try {
    const ids = await api().invoke('brain:project:leftOut', brainId, before);
    if (before !== undefined)
      try {
        local()?.removeItem(KEY(brainId));
      } catch {
        // Main has the list now; the old copy is only ignored.
      }
    known.set(brainId, new Set(ids));
  } catch {
    // A convenience: the repositories are proposed again for now.
  }
  return readLeftOut(brainId);
}

/** Leaves a repository out (`out`) or proposes it again; the list as it is now. */
export async function setLeftOut(
  brainId: string,
  identity: string,
  out: boolean,
): Promise<Set<string>> {
  // The window's old list goes to main first: a change before it would make main drop it.
  if (!known.has(brainId)) await loadLeftOut(brainId);
  const ids = await api().invoke(
    'brain:project:setLeftOut',
    brainId,
    identity,
    out,
  );
  known.set(brainId, new Set(ids));
  return readLeftOut(brainId);
}

/** A repository's identity, from its address; null when the view has none (a broken page). */
export const identityOf = (r: ProjectViewRepository): string | null =>
  r.facts && remoteIdentity(r.facts.address);

/**
 * Whether a repository is left out on this computer: a proposed one (not put in the brain), or a page in the brain
 * the person chose not to fetch here (at the join or in the Project view). One list serves both.
 */
export const isLeftOut = (r: ProjectViewRepository, ids: Set<string>) => {
  const id = identityOf(r);
  return id !== null && ids.has(id);
};
