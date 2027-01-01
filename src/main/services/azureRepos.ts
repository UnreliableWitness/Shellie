/** Azure Repos remotes, PR availability and PR text. Pure: no I/O. */

import { remoteIdentity } from '../../shared/remoteIdentity';
import { ENVIRONMENT_LABEL, type Environment } from '../../shared/secrets';
import type { TrackerProvider } from '../../shared/trackers';
import type { Connection } from '../../shared/types';
import { parseGithubRemote } from '../trackers/github/remote';
import { splitRemoteRef } from './GitClient';
import {
  type AzureRepoRef,
  parseAzureReposRemote,
} from '../../shared/azureReposRemote';

export { parseAzureReposRemote };

type PrAvailability = {
  available: boolean;
  reason: string | null;
  target: AzureRepoRef | null;
};

/** The organization name of a connection URL (`https://dev.azure.com/<org>` or `https://<org>.visualstudio.com`). */
export function organizationOf(orgUrl: string): string | null {
  let u: URL;
  try {
    u = new URL(orgUrl);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  if (host === 'dev.azure.com')
    return u.pathname.split('/').filter(Boolean)[0]?.toLowerCase() ?? null;
  if (host.endsWith('.visualstudio.com'))
    return host.slice(0, -'.visualstudio.com'.length);
  return null;
}

/**
 * What makes two connections one organization: the Azure DevOps organization (`organizationOf`), or a GitHub owner's
 * address, lower-cased and without a trailing `/`. A GitHub and an Azure DevOps connection never share a key.
 */
export function orgKeyOf(
  c: Pick<Connection, 'organizationUrl'> & { provider?: TrackerProvider },
): string | null {
  return c.provider === 'github'
    ? `github:${c.organizationUrl.trim().replace(/\/+$/, '').toLowerCase()}`
    : organizationOf(c.organizationUrl);
}

/** The connection for a remote: same organization as the Azure Repos URL, preferring the same project; null for other hosts. */
export function matchConnection<
  C extends Pick<Connection, 'organizationUrl' | 'project'>,
>(remoteUrl: string | null, connections: C[]): C | null {
  const ref = remoteUrl ? parseAzureReposRemote(remoteUrl) : null;
  if (!ref) return null;
  const inOrg = connections.filter(
    (c) => organizationOf(c.organizationUrl) === ref.org,
  );
  return (
    inOrg.find((c) => c.project.toLowerCase() === ref.project.toLowerCase()) ??
    inOrg[0] ??
    null
  );
}

/** What each project works on (`repositoriesListed`), by connection id. */
export type WorksOn = ReadonlyMap<string, readonly string[]>;

/**
 * The connection a discovered repository links to: an Azure Repos remote by `matchConnection`; a GitHub remote to its
 * owner's project that works on it, to none when several do. Else the project that links a repository of its name, else
 * the owner's only project that lists no repositories; else null (unlinked).
 */
export function connectionForRemote<
  C extends Pick<
    Connection,
    'organizationUrl' | 'project' | 'provider' | 'id'
  > & {
    github?: { owner: string; repository?: string };
  },
>(
  remoteUrl: string | null,
  connections: C[],
  linkedRepos: { name: string; connectionId: string | null }[],
  worksOn: WorksOn = new Map(),
): C | null {
  const azure = matchConnection(remoteUrl, connections);
  if (azure) return azure;
  const gh = remoteUrl ? parseGithubRemote(remoteUrl) : null;
  if (!gh) return null;
  const owners = connections.filter(
    (c) =>
      c.provider === 'github' &&
      c.github?.owner.toLowerCase() === gh.owner.toLowerCase(),
  );
  const working = workingOn(remoteUrl, owners, worksOn);
  if (working.length > 0) return working.length === 1 ? working[0] : null;
  const name = gh.name.toLowerCase();
  const wide = owners.filter((c) => listedFor(c, worksOn).length === 0);
  return (
    owners.find((c) =>
      linkedRepos.some(
        (r) => r.connectionId === c.id && r.name.toLowerCase() === name,
      ),
    ) ?? (wide.length === 1 ? wide[0] : null)
  );
}

type Listing = Pick<Connection, 'id'> & {
  github?: { owner: string; repository?: string };
};

/** What a project works on; one whose list was not read: the repository it was made from. */
function listedFor(c: Listing, worksOn: WorksOn): readonly string[] {
  const { owner, repository } = c.github ?? {};
  return (
    worksOn.get(c.id) ??
    (repository
      ? [remoteIdentity(`https://github.com/${owner}/${repository}`) ?? '']
      : [])
  );
}

/** The projects that work on the repository of a remote. */
export function workingOn<C extends Listing>(
  remoteUrl: string | null,
  connections: C[],
  worksOn: WorksOn,
): C[] {
  const id = remoteUrl ? remoteIdentity(remoteUrl) : null;
  return id
    ? connections.filter((c) => listedFor(c, worksOn).includes(id))
    : [];
}

export function prAvailability(input: {
  remoteUrl: string | null;
  connectionOrgUrl: string | null;
  /** The connection's tracker: a GitHub project's pull requests go to its own repositories on github.com. */
  provider?: TrackerProvider;
}): PrAvailability {
  const no = (reason: string): PrAvailability => ({
    available: false,
    reason,
    target: null,
  });
  if (!input.connectionOrgUrl)
    return no(
      input.remoteUrl && parseGithubRemote(input.remoteUrl)
        ? 'this repository has no GitHub project connected'
        : 'this repo has no Azure DevOps connection',
    );
  if (input.provider === 'github') {
    // The place of a GitHub repository is the repository itself: project and repo are both its name.
    const remote = input.remoteUrl ? parseGithubRemote(input.remoteUrl) : null;
    if (!remote) return no('origin is not a GitHub repository');
    const owner = input.connectionOrgUrl.replace(/\/+$/, '').split('/').pop();
    if (owner?.toLowerCase() !== remote.owner.toLowerCase())
      return no('origin belongs to another GitHub owner');
    return {
      available: true,
      reason: null,
      target: {
        org: remote.owner.toLowerCase(),
        project: remote.name,
        repo: remote.name,
      },
    };
  }
  const target = input.remoteUrl
    ? parseAzureReposRemote(input.remoteUrl)
    : null;
  if (!target) return no('origin is not an Azure Repos URL');
  if (organizationOf(input.connectionOrgUrl) !== target.org)
    return no('origin is in another Azure DevOps organization');
  return { available: true, reason: null, target };
}

/** `origin/main` -> `main` when `origin` is a remote; anything else is already a branch name. */
export function targetBranch(baseRef: string, remotes: string[]): string {
  return splitRemoteRef(baseRef, remotes)?.branch ?? baseRef;
}

export function prTitle(task: {
  workItem: { id: string; title: string } | null;
  name: string;
}): string {
  return task.workItem
    ? `${task.workItem.id} ${task.workItem.title}`.trim()
    : task.name;
}

export function prWebUrl(
  orgUrl: string,
  project: string,
  repo: string,
  id: number,
): string {
  return `${orgUrl.replace(/\/+$/, '')}/${encodeURIComponent(project)}/_git/${encodeURIComponent(repo)}/pullrequest/${id}`;
}

export const PR_DESCRIPTION_MAX = 4000;

type PrDescriptionInput = {
  /** e.g. "Bug 42: Fix it", or the task name for a blank task. */
  heading: string;
  commits: { sha: string; subject: string }[];
  /** All commits on the branch; may exceed `commits.length`. */
  commitCount: number;
  /** Named in the description when the PR cannot link the work item (another organization). */
  workItemUrl?: string | null;
  /**
   * What changed and why, in Markdown (written at Finish, #111). Goes between the heading and the commits; the
   * commit list is shortened first to stay under the limit, then this text is cut.
   */
  summary?: string | null;
  /** The task's environment when the PR is made; anything but Development adds a "Run against <Environment>" line. */
  environment?: Environment;
  /** The task's other pull requests, listed under "Also in this task:" (cut with "and N more" when long). */
  alsoInThisTask?: { repo: string; url: string }[];
};

/** Room the task list may take of the description: the commits and the summary keep the rest. */
const ALSO_MAX = 1500;

function alsoSection(also: { repo: string; url: string }[]): string {
  if (also.length === 0) return '';
  const lines = also.map((a) => `- ${a.repo}: ${a.url}`);
  const text = (n: number) => {
    const shown = lines.slice(0, n);
    if (n < lines.length) shown.push(`- and ${lines.length - n} more`);
    return `Also in this task:\n${shown.join('\n')}`;
  };
  for (let n = lines.length; n > 0; n--) {
    const t = text(n);
    if (t.length <= ALSO_MAX) return t;
  }
  return text(0);
}

export function prDescription(input: PrDescriptionInput): string {
  const footer = 'Recorded by Shellie';
  const ranAgainst =
    input.environment && input.environment !== 'development'
      ? `\n\nRun against ${ENVIRONMENT_LABEL[input.environment]}`
      : '';
  const alsoText = alsoSection(input.alsoInThisTask ?? []);
  const top =
    (input.workItemUrl
      ? `${input.heading}\n\nWork item: ${input.workItemUrl}`
      : input.heading) +
    ranAgainst +
    (alsoText ? `\n\n${alsoText}` : '');
  const summary = input.summary?.trim() ?? '';
  const build = (n: number, text: string): string => {
    const head = text ? `${top}\n\n${text}` : top;
    if (input.commits.length === 0 && input.commitCount === 0)
      return `${head}\n\n${footer}`;
    const lines = input.commits
      .slice(0, n)
      .map((c) => `- ${c.sha} ${c.subject}`);
    const more = input.commitCount - n;
    if (more > 0) lines.push(`- …and ${more} more commits`);
    return `${head}\n\n## Commits\n${lines.join('\n')}\n\n${footer}`;
  };
  for (let n = input.commits.length; n >= 0; n--) {
    const text = build(n, summary);
    if (text.length <= PR_DESCRIPTION_MAX) return text;
  }
  if (summary) {
    // Even without any commit listed the summary is too long: cut it to what is left.
    const room = PR_DESCRIPTION_MAX - build(0, '…').length;
    if (room > 0) return build(0, `${summary.slice(0, room).trimEnd()}…`);
  }
  return `${top}\n\n${footer}`.slice(0, PR_DESCRIPTION_MAX);
}
