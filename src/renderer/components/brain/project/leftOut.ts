import type { ProjectViewRepository } from '../../../../shared/projectView';
import { remoteIdentity } from '../../../../shared/remoteIdentity';
import { local } from '../../../localStorage';

/**
 * The proposed repositories a person left out of the brain, per computer: by brain and the repository's identity, so
 * another clone of the same repository stays left out. Not shared: a colleague's computer still proposes them.
 */
const KEY = (brainId: string) => `shellie.brain.project.leftOut.${brainId}`;

/** The identities left out of this brain on this computer. */
export function readLeftOut(brainId: string): Set<string> {
  try {
    const raw: unknown = JSON.parse(local()?.getItem(KEY(brainId)) ?? '[]');
    return new Set(
      Array.isArray(raw)
        ? raw.filter((x): x is string => typeof x === 'string')
        : [],
    );
  } catch {
    return new Set();
  }
}

/** Leaves a repository out (`out`) or proposes it again. */
export function setLeftOut(
  brainId: string,
  identity: string,
  out: boolean,
): void {
  const ids = readLeftOut(brainId);
  if (out) ids.add(identity);
  else ids.delete(identity);
  try {
    local()?.setItem(KEY(brainId), JSON.stringify([...ids].sort()));
  } catch {
    // A convenience: the repository is proposed again next time.
  }
}

/** A repository's identity, from its address; null when the view has none (a broken page). */
export const identityOf = (r: ProjectViewRepository): string | null =>
  r.facts && remoteIdentity(r.facts.address);

/** Whether a proposed repository is left out here; a page in the brain never is. */
export const isLeftOut = (r: ProjectViewRepository, ids: Set<string>) => {
  if (r.state !== 'proposed') return false;
  const id = identityOf(r);
  return id !== null && ids.has(id);
};
