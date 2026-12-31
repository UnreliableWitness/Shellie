/**
 * `token:check`: what a pasted token can do, one line per permission, before anything is saved. GitHub says a token's
 * scopes; Azure DevOps does not, so a read of each is tried and that writing stays unchecked is said.
 */
import type { TokenCheck, TokenCheckInput, TokenLine } from '../../shared/ipc';
import { errorMessage } from '../../shared/errors';
import { connectProbe } from '../github/connectProbe';
import { AdoClient, AdoError } from '../services/AdoClient';
import { TrackerError } from './TrackerError';

const ADO_REFUSED =
  'Azure DevOps does not accept this token. It may have expired or belong to another organization. An expired token cannot be renewed: make a new one.';
const FIX = 'Edit the token, tick it, save, then Check again.';
const READS = 'can read; writing is not checked';

const refused = (problem: string): TokenCheck => ({
  user: null,
  lines: [],
  problem,
  ok: false,
});

/** Why a text is clearly no token; null when it may be one. It is never sent anywhere then. */
function notAToken(text: string): string | null {
  if (!text) return 'Paste the token first.';
  return /[\s/@:]/.test(text)
    ? 'This is not a token. Copy the token itself from the page where you made it.'
    : null;
}

async function adoLine(
  permission: string,
  needs: 'Read' | 'Read & write',
  read: (() => Promise<unknown>) | null,
): Promise<TokenLine> {
  if (!read)
    return {
      permission,
      state: 'unknown',
      say: 'Not checked: Shellie sees no project to try it on.',
    };
  try {
    await read();
    return needs === 'Read'
      ? { permission, state: 'ok', say: '' }
      : { permission, state: 'read-only-checked', say: READS };
  } catch (e) {
    return e instanceof AdoError && e.kind === 'unauthorized'
      ? { permission, state: 'missing', say: `${needs} is missing. ${FIX}` }
      : {
          permission,
          state: 'unknown',
          say: `Could not be checked: ${errorMessage(e)}`,
        };
  }
}

async function checkAdo(
  input: Extract<TokenCheckInput, { host: 'azure-devops' }>,
  pat: string,
  fetchImpl: typeof fetch,
): Promise<TokenCheck> {
  const client = new AdoClient(
    input.organizationUrl,
    async () => pat,
    fetchImpl,
  );
  let user: string;
  try {
    ({ user } = await client.whoAmI());
  } catch (e) {
    return refused(
      e instanceof AdoError && e.kind === 'unauthorized'
        ? ADO_REFUSED
        : errorMessage(e),
    );
  }
  let first: string | undefined;
  const projects = await adoLine('Project and Team', 'Read', async () => {
    first = (await client.projects())[0]?.name;
  });
  const project = input.project?.trim() || first;
  const on = (read: (project: string) => Promise<unknown>) =>
    project ? () => read(project) : null;
  const [items, code, wiki] = await Promise.all([
    adoLine(
      'Work Items',
      'Read & write',
      on((p) => client.recentWorkItems(p, 1)),
    ),
    adoLine(
      'Code',
      'Read & write',
      on((p) => client.repositories(p)),
    ),
    adoLine(
      'Wiki',
      'Read',
      on((p) => client.wikis(p)),
    ),
  ]);
  return {
    user,
    lines: [items, code, projects, wiki],
    problem: null,
    // Only a brain reads the wiki.
    ok: [items, code, projects].every((l) => l.state !== 'missing'),
  };
}

/** The scopes Shellie uses, those that include each, and whether it works without. */
const GITHUB_SCOPES = [
  { scope: 'repo', by: ['repo'], needed: true },
  { scope: 'project', by: ['project'], needed: true },
  {
    scope: 'read:org',
    by: ['read:org', 'write:org', 'admin:org'],
    needed: true,
  },
  { scope: 'workflow', by: ['workflow'], needed: false },
];

async function checkGithub(
  input: Extract<TokenCheckInput, { host: 'github' }>,
  pat: string,
  fetchImpl: typeof fetch,
): Promise<TokenCheck> {
  let user: string;
  let scopes: string[] | null;
  let problem: string | null = null;
  try {
    // A fine-grained token is refused here, unsent.
    const { client } = connectProbe(pat, fetchImpl);
    user = (await client.rest<{ login: string }>('GET', '/user')).login;
    scopes = client.scopes();
    const owner = input.owner?.trim();
    if (owner)
      await client
        .rest('GET', `/orgs/${encodeURIComponent(owner)}/repos?per_page=1`)
        .catch((e: unknown) => {
          // Not an organization, or one that shows nothing: only single sign-on is said here.
          if (!(e instanceof TrackerError) || e.hint !== 'sso') return;
          const url =
            /https:\/\/github\.com\/\S+/.exec(e.message)?.[0] ??
            `https://github.com/orgs/${encodeURIComponent(owner)}/sso`;
          problem = `Authorise this token for ${owner}: ${url}`;
        });
  } catch (e) {
    return refused(
      e instanceof TrackerError && e.status === 401
        ? 'GitHub does not accept this token. It may have expired: make a new one.'
        : errorMessage(e),
    );
  }
  const lines = GITHUB_SCOPES.map(({ scope, by }): TokenLine => {
    if (scopes === null)
      return {
        permission: scope,
        state: 'unknown',
        say: 'GitHub did not say what this token may do.',
      };
    return by.some((s) => scopes.includes(s))
      ? { permission: scope, state: 'ok', say: '' }
      : { permission: scope, state: 'missing', say: `Missing. ${FIX}` };
  });
  return {
    user,
    lines,
    problem,
    ok:
      problem === null &&
      lines.every((l, i) => l.state !== 'missing' || !GITHUB_SCOPES[i].needed),
  };
}

export async function checkToken(
  input: TokenCheckInput,
  fetchImpl: typeof fetch = fetch,
): Promise<TokenCheck> {
  const pat = input.pat.trim();
  const no = notAToken(pat);
  if (no) return refused(no);
  return input.host === 'github'
    ? checkGithub(input, pat, fetchImpl)
    : checkAdo(input, pat, fetchImpl);
}
