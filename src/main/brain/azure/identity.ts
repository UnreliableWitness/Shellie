import { isRecord } from '../../../shared/guards';
import type { AzResource, RoleAssignment } from './az';
import { redact } from './clean';
import { at, lastSegment, str } from './readers/common';
import type { SummaryLine } from './readers/types';

// `/subscriptions/<id>/resourceGroups/<name>` and nothing below it.
const GROUP_SCOPE = /^\/subscriptions\/[^/]+\/resourceGroups\/([^/]+)\/?$/i;
// Below a resource group's `/providers/<namespace>/`: the resource's own id (type and name), then any sub path.
const RESOURCE_SCOPE =
  /^(\/subscriptions\/[^/]+\/resourceGroups\/[^/]+\/providers\/[^/]+\/[^/]+\/[^/]+)(\/.+)?$/i;

/**
 * The `Identity` line of a resource and one `May` line per role assignment held by its identity:
 * `<role> on <target> (<resource | resource group | part of a resource>)`. The caller reads the assignments once per resource group and
 * passes them all; subscription-wide ones (and anything above a group) are left out. A target among `all` is named
 * as read; one outside the read groups by the last segment of its id. Lines are sorted so a new read in another order
 * changes nothing. A scope below a resource (a Key Vault secret, a blob container) is
 * `<resource name>/<sub path> (part of a resource)`. A missing `identity` leaves every line out; `identity: null` is Azure saying there is none.
 */
export function identityLines(
  _res: AzResource,
  props: unknown,
  assignments: RoleAssignment[],
  all: AzResource[],
): SummaryLine[] {
  const top = redact(props);
  if (!isRecord(top) || !('identity' in top)) return [];
  const identity = top.identity;
  const type = (str(at(identity, 'type')) ?? '').toLowerCase();

  const nameOf = (id: string) =>
    all.find((r) => r.id.toLowerCase() === id.toLowerCase())?.name ??
    lastSegment(id);

  // The resource is the longest id among `all` the scope starts with, else the top resource in the scope's own id.
  const targetOf = (raw: string): string | undefined => {
    const scope = raw.replace(/\/+$/, '');
    const lower = scope.toLowerCase();
    const known = all
      .filter((r) => {
        const id = r.id.toLowerCase();
        return lower === id || lower.startsWith(`${id}/`);
      })
      .sort((x, y) => y.id.length - x.id.length)[0];
    const base = known?.id ?? RESOURCE_SCOPE.exec(scope)?.[1];
    if (base === undefined) return undefined;
    const name = known?.name ?? lastSegment(base);
    const sub = scope.slice(base.length);
    return sub === ''
      ? `${name} (resource)`
      : `${name}${sub} (part of a resource)`;
  };

  const principals = new Set<string>();
  const kinds: string[] = [];
  if (type.includes('systemassigned')) {
    kinds.push('system-assigned');
    const principal = str(at(identity, 'principalId'));
    if (principal) principals.add(principal);
  }
  const userAssigned = at(identity, 'userAssignedIdentities');
  if (type.includes('userassigned') && isRecord(userAssigned)) {
    const names = Object.keys(userAssigned).map(nameOf);
    if (names.length > 0) kinds.push(`user-assigned: ${names.join(', ')}`);
    for (const value of Object.values(userAssigned)) {
      const principal = str(at(value, 'principalId'));
      if (principal) principals.add(principal);
    }
  }

  const lines: SummaryLine[] = [
    { label: 'Identity', text: kinds.length > 0 ? kinds.join('; ') : 'none' },
  ];

  const may = new Set<string>();
  for (const a of redact(assignments)) {
    if (!principals.has(a.principalId)) continue;
    const group = GROUP_SCOPE.exec(a.scope);
    if (group) may.add(`${a.role} on ${group[1]} (resource group)`);
    else {
      const target = targetOf(a.scope);
      if (target) may.add(`${a.role} on ${target}`);
    }
  }
  for (const text of [...may].sort()) lines.push({ label: 'May', text });
  return lines;
}
