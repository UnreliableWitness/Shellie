/**
 * A project page's tracker against a connection on this computer: in words, and compared as the trackers compare
 * names. Health's check and the connection a joined project gets use the one comparison.
 */
import type { ProjectFacts } from '../../shared/projectPages';
import type { Connection } from '../../shared/types';
import { organizationOf } from '../services/azureRepos';

/** What of a connection the comparison reads. */
export type TrackerConnection = Pick<
  Connection,
  'provider' | 'organizationUrl' | 'project' | 'github'
>;

export type Tracker = ProjectFacts['tracker'];

/** Names compared as the trackers do: case does not count, accents do. */
export const sameName = (a: string, b: string) =>
  a.localeCompare(b, undefined, { sensitivity: 'accent' }) === 0;

/** A tracker in words: `contoso/Shop on Azure DevOps`, `board 3 of acme on GitHub`. */
export function trackerSentence(t: Tracker): string {
  if (t.kind === 'azure-devops')
    return `${organizationOf(t.organization) ?? t.organization}/${t.project} on Azure DevOps`;
  if (t.repository) return `${t.owner}/${t.repository} on GitHub`;
  return t.board === null
    ? `${t.owner} on GitHub`
    : `board ${t.board} of ${t.owner} on GitHub`;
}

/** The connection as the page would say it; null for a GitHub connection without its owner (nothing to compare). */
export function connectionTracker(
  c: TrackerConnection,
): { tracker: Tracker; words: string } | null {
  if (c.provider === 'github') {
    if (!c.github) return null;
    const tracker: Tracker = {
      kind: 'github',
      owner: c.github.owner,
      board: c.github.board?.number ?? null,
      ...(c.github.repository && { repository: c.github.repository }),
    };
    return { tracker, words: trackerSentence(tracker) };
  }
  const org = organizationOf(c.organizationUrl);
  const tracker: Tracker = {
    kind: 'azure-devops',
    organization: org ?? '',
    project: c.project,
  };
  return {
    tracker,
    words: org
      ? trackerSentence(tracker)
      : `${c.project} at ${c.organizationUrl} on Azure DevOps`,
  };
}

/**
 * Whether the page's tracker says something else than the connection. A page without a board or a repository says less,
 * not else, and two made from a repository may have begun with another one of their project.
 */
export function differs(page: Tracker, brain: Tracker): boolean {
  if (page.kind !== brain.kind) return true;
  if (page.kind === 'github' && brain.kind === 'github')
    return (
      !sameName(page.owner, brain.owner) ||
      (page.repository !== undefined && brain.repository === undefined) ||
      (page.board !== null && page.board !== brain.board)
    );
  if (page.kind === 'github' || brain.kind === 'github') return true;
  // A page may give its organization as its address (https://dev.azure.com/contoso): the name in it counts.
  const pageOrganization =
    organizationOf(page.organization) ?? page.organization;
  return (
    // An organization the connection's address does not name cannot be compared.
    (brain.organization !== '' &&
      !sameName(pageOrganization, brain.organization)) ||
    !sameName(page.project, brain.project)
  );
}

/**
 * Whether a connection is the tracker a project page names, by the same comparison as the check: the organization
 * as a name (an address on the page counts as its name) and the project, or the owner and the board number (a page
 * without a board fits any board of its owner; one that names its repository only the project made from it). Stricter than the check in one point: a connection whose organization
 * cannot be read is no one's.
 */
export function isTrackerOf(page: Tracker, c: TrackerConnection): boolean {
  const conn = connectionTracker(c);
  if (!conn) return false;
  const t = conn.tracker;
  if (t.kind === 'azure-devops' && t.organization === '') return false;
  // Two projects of one owner are told apart by the repository each was made from.
  if (
    page.kind === 'github' &&
    t.kind === 'github' &&
    page.repository !== undefined &&
    !sameName(page.repository, t.repository ?? '')
  )
    return false;
  return !differs(page, t);
}
