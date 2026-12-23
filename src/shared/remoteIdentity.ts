/** One name for a git repository however its remote is written, its address without secrets, and its page name. Pure. */

import { parseAzureReposRemote } from './azureReposRemote';
import { parseGithubRemote } from './githubRemote';

const SCHEMES = new Set(['http', 'https', 'ssh', 'git', 'git+ssh']);
const SSH_SCHEMES = new Set(['ssh', 'git+ssh']);

const TOKEN_PREFIX =
  /^(gh[pousr]_|github_pat_|glpat-|gldt-|glcbt-|glrt-|ATBB|xox[abprs]-|sk-|AKIA[0-9A-Z]{12,}|-----BEGIN)/;

/** A GUID, with or without its braces: an id in a name, never a token. */
const GUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/**
 * One part of a name that has a token's shape: a known prefix, or a long run (40 or more) of letters and digits mixed,
 * with no dot (a host name or an address) and no GUID in it. A version, a word or a host name is not one.
 */
const tokenWord = (s: string): boolean =>
  TOKEN_PREFIX.test(s) ||
  (/^[A-Za-z0-9_\-+/=~%]{40,}$/.test(s) &&
    /\d/.test(s) &&
    /[A-Za-z]/.test(s) &&
    !GUID.test(s));

/**
 * A sign-in name that holds a token: any of its parts, split on spaces and `:=,;"'()@<>[]{}!?` and with a full
 * stop at its end dropped, has a token's shape (`tokenWord`). So "npm ghp_…" and "token: ghp_…" are refused, and "NuGet <a GUID>", "npm https://pkgs.dev.azure.com/…"
 * or "Node 22.11.0" are names. Not for addresses: see `checkAddress`.
 */
export const looksLikeToken = (s: string): boolean =>
  s
    .split(/[\s:=,;"'()@<>[\]{}!?]+/)
    .map((part) => part.replace(/\.+$/, ''))
    .some((part) => part !== '' && tokenWord(part));

/** What the screens say in place of a sign-in name that looks like a token: the text itself is never shown. */
export const TOKEN_LIKE_NAME = 'a name that looks like a token';

/** Prefixes that only a token starts with: a path segment or ssh user name starting so is refused. */
const ADDRESS_TOKEN_PREFIX = /^(gh[pousr]_|github_pat_|glpat-|gldt-)/;

/**
 * Whether a part of an address is certainly a token. Never by length: an Azure DevOps repository GUID or a long name
 * is not one. An Azure DevOps PAT is told only by its current form (84 characters with `AZDO` at 76 to 79); the old
 * 52-character form cannot be told from a name.
 */
const isTokenPart = (s: string): boolean =>
  ADDRESS_TOKEN_PREFIX.test(s) ||
  (/^[A-Za-z0-9]{84}$/.test(s) && s.slice(76, 80) === 'AZDO');

/** Whether text has a character no address has: a control character or a look-alike of `@` (fullwidth, small). */
const hasForeign = (text: string): boolean => {
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0;
    if (c < 0x20 || (c >= 0x7f && c <= 0x9f) || c === 0xff20 || c === 0xfe6b)
      return true;
  }
  return false;
};

type Remote = {
  /** Lower-cased; null for the scp form (`host:path`). */
  scheme: string | null;
  /** The user part as written, still encoded, password included; null when there is none. */
  user: string | null;
  host: string;
  port: string | null;
  /** As written, without query and fragment; starts with `/` in the scheme form. */
  path: string;
};

const decode = (s: string): string => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

/** The parts of a remote on any host; null for a local path or an unreadable URL. */
function parseRemote(url: string): Remote | null {
  const s = url.trim();
  if (!s || /\s/.test(s) || hasForeign(s)) return null;
  // A Windows drive (`C:\`, `C:/`) would read as an scp host of one letter.
  if (/^[a-z]:[\\/]/i.test(s) || s.startsWith('\\\\')) return null;
  const noQuery = (p: string) => p.replace(/[?#].*$/, '');
  const scheme = /^([a-z][a-z0-9+.-]*):\/\/(.*)$/i.exec(s);
  if (scheme) {
    const name = scheme[1].toLowerCase();
    if (!SCHEMES.has(name)) return null;
    const rest = scheme[2];
    const slash = rest.search(/[/?#]/);
    const authority = slash < 0 ? rest : rest.slice(0, slash);
    // The user part is everything before the last `@` of the authority, so `a@b:c@host` keeps nothing of `a@b:c`.
    const at = authority.lastIndexOf('@');
    const hostPort = authority.slice(at + 1);
    // A name, or an IPv6 address in brackets.
    const hp = /^([^:@[\]]+|\[[0-9a-f:.]+\])(?::(\d*))?$/i.exec(hostPort);
    if (!hp) return null;
    return {
      scheme: name,
      user: at < 0 ? null : authority.slice(0, at),
      host: hp[1].toLowerCase(),
      port: hp[2] || null,
      path: noQuery(slash < 0 ? '' : rest.slice(slash)),
    };
  }
  if (s.includes('://')) return null;
  // The scp form: `[user@]host:path`; the host is what follows the last `@` before the colon.
  const scp = /^(?:(.*)@)?([^@/:[\]]+|\[[0-9a-f:.]+\]):(.+)$/i.exec(s);
  if (!scp) return null;
  const host = scp[2].toLowerCase();
  // A host without a dot is more likely a word with a colon than a server.
  if (!host.includes('.') && !host.startsWith('[') && host !== 'localhost')
    return null;
  const path = noQuery(scp[3]);
  if (!path || path.startsWith('/')) return null;
  return {
    scheme: null,
    user: scp[1] === undefined ? null : scp[1],
    host,
    port: null,
    path,
  };
}

/**
 * The scheme (lower-cased; null for the scp form `host:path`), the user part as written (password included; null when
 * there is none) and the host of a remote; null for a local path or an unreadable URL.
 */
export function remoteParts(
  url: string,
): Pick<Remote, 'scheme' | 'user' | 'host'> | null {
  const r = parseRemote(url);
  return r && { scheme: r.scheme, user: r.user, host: r.host };
}

const pathParts = (r: Remote): string[] => r.path.split('/').filter(Boolean);

/** The ssh user name without its password, as written; null when there is none or it is empty. */
const sshUser = (user: string | null): string | null => {
  if (user === null) return null;
  // A password follows the first `:`, written or percent-encoded.
  const name = user.split(/:|%3a/i)[0];
  return name || null;
};

/**
 * The address rebuilt from its parts: scheme, host, port and path. On ssh and scp forms the user name is kept (it
 * is the account to sign in as, not a secret) and its password is dropped; on http and https the user and password
 * are both dropped. A query and a fragment are always dropped. Null when the address cannot be read as a remote.
 */
export function cleanAddress(url: string): string | null {
  const r = parseRemote(url);
  if (!r || !pathParts(r).length) return null;
  const sshLike = r.scheme === null || SSH_SCHEMES.has(r.scheme);
  const name = sshLike ? sshUser(r.user) : null;
  const user = name ? `${name}@` : '';
  if (r.scheme === null) return `${user}${r.host}:${r.path}`;
  return `${r.scheme}://${user}${r.host}${r.port ? `:${r.port}` : ''}${r.path}`;
}

/** Whether a path segment, or the ssh user name, is certainly a token (prefixes only, never length). */
export const tokenInAddress = (url: string): boolean => {
  const r = parseRemote(url);
  if (!r) return false;
  const user = r.user === null ? null : decode(r.user);
  return (
    (user !== null && isTokenPart(user.split(':')[0])) ||
    pathParts(r).some((p) => isTokenPart(decode(p)))
  );
};

export type AddressCheck =
  | { ok: true; clean: string; identity: string }
  | { ok: false; problem: string };

/**
 * Whether an address may go in a page, before anything is written. Refused: a character no address has, a token in
 * it, an address that is not a git remote, and one that carries what a page never keeps (a password, a user name on
 * http or https, a query or a fragment). Otherwise its clean form, which differs from `raw` only in case or
 * surrounding spaces, and its `remoteIdentity`. `problem` ends a sentence that starts with `address`, and never repeats a secret.
 */
export function checkAddress(raw: string): AddressCheck {
  if (hasForeign(raw))
    return {
      ok: false,
      problem: 'has a character that does not belong in an address',
    };
  if (tokenInAddress(raw))
    return {
      ok: false,
      problem:
        'has a part that looks like a token; write the address without it',
    };
  const r = parseRemote(raw);
  const clean = cleanAddress(raw);
  const identity = clean === null ? null : remoteIdentity(clean);
  if (!r || clean === null || identity === null)
    return { ok: false, problem: 'is not a git remote address' };
  const sshLike = r.scheme === null || SSH_SCHEMES.has(r.scheme);
  const dropped =
    /[?#]/.test(raw) ||
    (r.user !== null && (!sshLike || sshUser(r.user) !== r.user));
  if (dropped)
    return {
      ok: false,
      problem: `must be written as ${clean}; an address in a page never carries a password, a query or a fragment, nor a user name on https`,
    };
  return { ok: true, clean, identity };
}

const AZURE_SSH_HOSTS = new Set([
  'ssh.dev.azure.com',
  'vs-ssh.visualstudio.com',
]);
const GITHUB_HOSTS = new Set([
  'github.com',
  'www.github.com',
  'ssh.github.com',
]);

/** An Azure DevOps remote, any form, as `org/project/repo` through `parseAzureReposRemote`; undefined: not Azure. */
function azureIdentity(r: Remote): string | null | undefined {
  const parts = pathParts(r);
  let org: string;
  let rest: string[];
  if (AZURE_SSH_HOSTS.has(r.host)) {
    if (parts[0] !== 'v3' || parts.length !== 4) return null;
    return viaParser(parts[1], parts[2], parts[3]);
  }
  if (r.host === 'dev.azure.com') [org, ...rest] = parts;
  else if (r.host.endsWith('.visualstudio.com')) {
    org = r.host.slice(0, -'.visualstudio.com'.length);
    rest =
      parts[0]?.toLowerCase() === 'defaultcollection' ? parts.slice(1) : parts;
  } else return undefined;
  // `<project>/_git/<repo>`, or `_git/<repo>` when the project and the repository share a name.
  if (rest.length === 3 && rest[1] === '_git')
    return viaParser(org, rest[0], rest[2]);
  if (rest.length === 2 && rest[0] === '_git')
    return viaParser(org, rest[1], rest[1]);
  return null;
}

function viaParser(org: string, project: string, repo: string): string | null {
  const ref = parseAzureReposRemote(
    `https://dev.azure.com/${org}/${project}/_git/${repo}`,
  );
  return ref
    ? `dev.azure.com/${ref.org}/${ref.project}/${ref.repo}`.toLowerCase()
    : null;
}

const USUAL_PORTS: Record<string, string> = {
  https: '443',
  http: '80',
  ssh: '22',
  git: '9418',
};
/**
 * The port an address names when it is another than its scheme's own, which an identity leaves out; null when it names
 * none. GitHub takes ssh on 443 too, at a host of its own.
 */
export function unusualPort(url: string): string | null {
  const r = parseRemote(url);
  if (!r?.port || r.port === USUAL_PORTS[r.scheme ?? 'ssh']) return null;
  return r.host === 'ssh.github.com' && r.port === '443' ? null : r.port;
}

/**
 * One identity for the https, ssh and scp forms of the same repository: lower-cased host and path, no `.git`, no
 * user, port, query or fragment. Azure DevOps (`_git`, the short `_git/<repo>` form, `visualstudio.com` and ssh
 * forms) folds to `dev.azure.com/<org>/<project>/<repo>`, GitHub to `github.com/<owner>/<name>`, any other host to
 * its host and path. Null for a local path or an unreadable URL.
 */
export function remoteIdentity(url: string): string | null {
  const r = parseRemote(url);
  if (!r) return null;
  const azure = azureIdentity(r);
  if (azure !== undefined) return azure;
  const parts = pathParts(r);
  if (GITHUB_HOSTS.has(r.host)) {
    const gh = parseGithubRemote(`https://github.com/${parts.join('/')}`);
    return gh ? `github.com/${gh.owner}/${gh.name}`.toLowerCase() : null;
  }
  if (parts.length)
    parts[parts.length - 1] = parts[parts.length - 1].replace(/\.git$/i, '');
  const path = parts.filter(Boolean).join('/').toLowerCase();
  if (!path || parts.includes('_git')) return null;
  return `${r.host}/${path}`;
}

/**
 * The parts of an identity (`github.com/acme/api`): every part, the host, the path after it, the repository's `name`
 * (the last part) and its `owner` (the part before the name; absent when the path has one part).
 */
export function identityParts(identity: string): {
  parts: string[];
  path: string[];
  owner: string | undefined;
  name: string | undefined;
} {
  const parts = identity.split('/').filter(Boolean);
  return {
    parts,
    path: parts.slice(1),
    owner: parts.length > 2 ? parts.at(-2) : undefined,
    name: parts.at(-1),
  };
}
