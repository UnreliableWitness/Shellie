/** One name for a git repository however its remote is written, and the brain page name it gets. Pure. */

import { parseAzureReposRemote } from './azureReposRemote';
import { parseGithubRemote } from './githubRemote';

const SCHEMES = new Set(['http', 'https', 'ssh', 'git', 'git+ssh']);

/** `host` and the path parts of a remote on any host; null for a local path or an unreadable URL. */
function hostAndPath(url: string): { host: string; path: string } | null {
  // A Windows drive (`C:\`, `C:/`) would read as an scp host of one letter.
  if (/^[a-z]:[\\/]/i.test(url) || url.startsWith('\\\\')) return null;
  const withScheme =
    /^([a-z][a-z0-9+.-]*):\/\/(?:[^@/]*@)?([^/:]+)(?::\d*)?(\/.*)?$/i.exec(url);
  if (withScheme) {
    if (!SCHEMES.has(withScheme[1].toLowerCase())) return null;
    return { host: withScheme[2], path: withScheme[3] ?? '' };
  }
  if (url.includes('://')) return null;
  // The scp form: `[user@]host:path`, with no slash before the colon. A host without a dot is more likely a
  // word with a colon than a server, so it is not read as one.
  const scp = /^(?:[^@/\s]+@)?([^/:\s]+):(.+)$/.exec(url);
  if (!scp || !(scp[1].includes('.') || scp[1].toLowerCase() === 'localhost'))
    return null;
  return { host: scp[1], path: scp[2] };
}

/**
 * One identity for the https, ssh and scp forms of the same repository: lower-cased host and path, no `.git`. Azure
 * DevOps (`_git`, `visualstudio.com` and ssh forms) folds to `dev.azure.com/<org>/<project>/<repo>`, GitHub to
 * `github.com/<owner>/<name>`, any other host to its host and path. Null for a local path or an unreadable URL.
 */
export function remoteIdentity(url: string): string | null {
  const trimmed = url.trim();
  if (!trimmed) return null;
  const azure = parseAzureReposRemote(trimmed);
  if (azure)
    return `dev.azure.com/${azure.org}/${azure.project}/${azure.repo}`.toLowerCase();
  const github = parseGithubRemote(trimmed);
  if (github) return `github.com/${github.owner}/${github.name}`.toLowerCase();
  const found = hostAndPath(trimmed);
  if (!found) return null;
  const host = found.host.toLowerCase();
  const parts = found.path
    .replace(/[?#].*$/, '')
    .split('/')
    .filter(Boolean);
  if (parts.length)
    parts[parts.length - 1] = parts[parts.length - 1].replace(/\.git$/i, '');
  const path = parts.filter(Boolean).join('/').toLowerCase();
  return path ? `${host}/${path}` : null;
}

const slug = (text: string): string =>
  text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');

/** FNV-1a, 32 bits, in base 36: short and the same on every computer. */
function shortHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/**
 * The page name (without `.md`) for a repository identity: `repo-<last path part>`; on a clash with a name in
 * `taken`, `repo-<owner>-<name>` (the owner is the first path part: GitHub owner, Azure DevOps organization, a
 * GitLab group); still taken, that and a short hash of the identity.
 */
export function repositoryPageName(
  identity: string,
  taken: Set<string>,
): string {
  const parts = identity.split('/').filter(Boolean);
  const name = slug(parts.at(-1) ?? '') || 'repository';
  const plain = `repo-${name}`;
  if (!taken.has(plain)) return plain;
  const owner = parts.length > 2 ? slug(parts[1]) : '';
  const owned = owner ? `repo-${owner}-${name}` : plain;
  if (!taken.has(owned)) return owned;
  for (let salt = 0; ; salt++) {
    const hashed = `${owned}-${shortHash(salt ? `${identity}#${salt}` : identity)}`;
    if (!taken.has(hashed)) return hashed;
  }
}
