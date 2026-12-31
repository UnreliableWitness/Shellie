/** What the "Add project" page asks and gets, and how it reads a pasted link. */
import { parseAzureReposRemote } from './azureReposRemote';
import { parseGithubRemote } from './githubRemote';

/** A repository a sign-in can reach, as the page lists it. */
export type RepositoryChoice = {
  owner: string;
  ownerKind: 'organization' | 'user';
  name: string;
  private: boolean;
  /** Its https address, without a sign-in in it. */
  address: string;
  defaultBranch: string;
  /** False when issues are switched off for it on GitHub. */
  issues: boolean;
  /** Whether the sign-in may push to it. */
  mayPush: boolean;
  pushedAt: string | null;
};

export type ProjectLink =
  | { kind: 'github'; owner: string; name: string }
  | {
      kind: 'azure-devops';
      organizationUrl: string;
      project: string | null;
      repository: string | null;
    };

const azure = (
  organization: string,
  project: string | null,
  repository: string | null,
): ProjectLink => ({
  kind: 'azure-devops',
  organizationUrl: `https://dev.azure.com/${organization.toLowerCase()}`,
  project,
  repository,
});

/** Whether the text is an address at all: a scheme, `user@host:`, or a host with a path. `acme/kwito` is a search. */
const isAddress = (text: string): boolean =>
  /^[a-z][a-z+]*:\/\//i.test(text) ||
  /^[^\s/@]+@[^\s/:]+:/.test(text) ||
  /^[^\s/]+\.[a-z]{2,}\/\S/i.test(text);

function partsOf(path: string): string[] | null {
  try {
    return path.split('/').filter(Boolean).map(decodeURIComponent);
  } catch {
    return null;
  }
}

/** What a pasted link points at; `other` for one Shellie does not work with, null for text that is a search. */
export function parseProjectLink(input: string): ProjectLink | 'other' | null {
  const text = input.trim();
  if (!isAddress(text)) return null;
  const repos = parseAzureReposRemote(text);
  if (repos) return azure(repos.org, repos.project, repos.repo);
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z+]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    // `git@github.com:acme/kwito.git`
    const gh = parseGithubRemote(text);
    return gh ? { kind: 'github', owner: gh.owner, name: gh.name } : 'other';
  }
  const host = url.hostname.toLowerCase();
  const parts = partsOf(url.pathname);
  if (!parts) return 'other';
  if (host === 'github.com' || host === 'www.github.com') {
    const [owner, name] = parts;
    const gh =
      owner && name
        ? parseGithubRemote(`https://github.com/${owner}/${name}`)
        : null;
    return gh ? { kind: 'github', owner: gh.owner, name: gh.name } : 'other';
  }
  const vs = /^([^.]+)\.visualstudio\.com$/.exec(host)?.[1];
  const [organization, ...rest] = vs ? [vs, ...parts] : parts;
  if ((!vs && host !== 'dev.azure.com') || !organization) return 'other';
  const [first, second] =
    rest[0] === 'DefaultCollection' ? rest.slice(1) : rest;
  // A project's own repository may leave the project out: `<organization>/_git/<name>`.
  if (first === '_git' && second) return azure(organization, second, second);
  return azure(
    organization,
    first && !first.startsWith('_') ? first : null,
    null,
  );
}
