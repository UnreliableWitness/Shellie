/**
 * The tracker connection a brain's project page names: the one on this computer when there is one, else made from
 * the page and a sign-in through the connect screens' own check and save. Before anything is made Shellie looks
 * again under the values it would save, so no duplicate is made by this check and not only by the save's. A token
 * never appears in a result, a message or a thrown error.
 */

import type {
  ConnectionForProject,
  SignInForProject,
} from '../../shared/projectConnection';
import { errorMessage } from '../../shared/errors';
import { andList } from '../../shared/text';
import type { ProjectFacts } from '../../shared/projectPages';
import type {
  Connection,
  ConnectionInput,
  GithubBoard,
} from '../../shared/types';
import { isTrackerOf, sameName } from './projectTracker';
import { connectProbe } from '../github/connectProbe';
import { AdoError } from '../services/AdoClient';
import { organizationOf, orgKeyOf } from '../services/azureRepos';
import type { ConnectionStore } from '../services/ConnectionStore';

export type ConnectionForProjectDeps = {
  connections: Pick<ConnectionStore, 'list' | 'token'>;
  /** Everything the connect screens check before a save, writing nothing: the store's refusals, then the token's account. */
  check: (input: ConnectionInput) => Promise<unknown>;
  /** The connect screens' save (`saveConnection`): the same check, then the write. */
  save: (
    input: ConnectionInput,
    way?: 'sign-in' | 'token',
  ) => Promise<Connection>;
  /** The token of a GitHub sign-in just made in Shellie, used before a stored one when it reaches the owner. */
  heldGithub?: () => string | null;
  githubFetch?: typeof fetch;
};

type Tracker = ProjectFacts['tracker'];

/**
 * A token and where it may go: a stored one only ever to its own connection's address. `way`: how a given token
 * came, for the save (a sign-in in Shellie, or typed).
 */
type Token = {
  pat: string;
  organizationUrl: string | null;
  given: boolean;
  way?: 'sign-in' | 'token';
};

/** An Azure DevOps organization or a GitHub owner as a plain name: letters, digits and hyphens. */
const PLAIN_NAME = /^[A-Za-z0-9][A-Za-z0-9-]*$/;

/** The page's GitHub boards a sign-in could not list: what it lacks, in words. */
const BOARDS_UNSEEN =
  "This sign-in cannot see the owner's boards. It needs the project and read:org permissions, and for a company organization it must be authorised for single sign-on.";

/**
 * The connections on this computer that are the page's tracker (`isTrackerOf`, the Health check's comparison):
 * null for none, `there` for one, `several` for more. `only` narrows the list further.
 */
function lookUp(
  d: ConnectionForProjectDeps,
  tracker: Tracker,
  only: (c: Connection) => boolean = () => true,
): ConnectionForProject | null {
  return answer(
    d.connections.list().filter((c) => isTrackerOf(tracker, c) && only(c)),
  );
}

/** One connection is `there`, more are `several`, none is null. */
function answer(found: Connection[]): ConnectionForProject | null {
  if (found.length === 0) return null;
  if (found.length === 1) return { state: 'there', connectionId: found[0].id };
  return {
    state: 'several',
    connections: found.map((c) => ({
      id: c.id,
      name: `${c.project} in ${c.name}`,
    })),
  };
}

/**
 * The token to make a connection with: the one given, else one stored for the same organization or owner (the
 * named connection first). A stored token that cannot be read is passed over.
 */
async function tokenFor(
  d: ConnectionForProjectDeps,
  key: string,
  signIn: SignInForProject,
): Promise<Token | null> {
  if (signIn && 'pat' in signIn)
    return signIn.pat.trim()
      ? {
          pat: signIn.pat.trim(),
          organizationUrl: null,
          given: true,
          way: signIn.way ?? 'token',
        }
      : null;
  const same = d.connections.list().filter((c) => orgKeyOf(c) === key);
  if (signIn)
    same.sort(
      (a, b) =>
        Number(b.id === signIn.connectionId) -
        Number(a.id === signIn.connectionId),
    );
  for (const c of same) {
    try {
      const pat = await d.connections.token(c.id);
      if (pat.trim())
        return { pat, organizationUrl: c.organizationUrl, given: false };
    } catch {
      // Not readable on this computer: a sign-in replaces it.
    }
  }
  return null;
}

/** Whether a project of that GitHub owner may be called `name`: no other of theirs on this computer is. */
export const nameIsFree = (
  connections: Pick<Connection, 'id' | 'github' | 'project'>[],
  owner: string,
  name: string,
  but?: string,
): boolean =>
  !connections.some(
    (c) =>
      c.id !== but &&
      !!c.github &&
      sameName(c.github.owner, owner) &&
      sameName(c.project, name),
  );

/** A refusal in words, with the token taken out should a message ever carry it. */
function refusal(message: string, token: string): ConnectionForProject {
  return {
    state: 'refused',
    message: token ? message.split(token).join('[token]') : message,
  };
}

/**
 * Looks again under the values it would save, then checks, or checks and saves, a connection built from the page.
 * `explain` gives an error a sentence about the page, or null to keep the error's own.
 */
async function finish(
  d: ConnectionForProjectDeps,
  made: {
    input: ConnectionInput;
    again: ConnectionForProject | null;
    token: Token;
    note: string | null;
    /** The GitHub account of the token. */
    as?: string;
    explain?: (e: unknown) => string | null;
  },
  dry: boolean,
): Promise<ConnectionForProject> {
  if (made.again) return made.again;
  try {
    if (dry) {
      await d.check(made.input);
      return {
        state: 'would-be-made',
        note: made.note,
        ...(made.as && { as: made.as }),
      };
    }
    const saved = await d.save(
      made.input,
      made.token.given ? made.token.way : undefined,
    );
    return { state: 'made', connectionId: saved.id, note: made.note };
  } catch (e) {
    return refusal(made.explain?.(e) ?? errorMessage(e), made.token.pat);
  }
}

async function azureDevOps(
  d: ConnectionForProjectDeps,
  tracker: Extract<Tracker, { kind: 'azure-devops' }>,
  organization: string,
  signIn: SignInForProject,
  dry: boolean,
): Promise<ConnectionForProject> {
  const address = `https://dev.azure.com/${organization}`;
  const key = orgKeyOf({ organizationUrl: address, provider: 'azure-devops' });
  const token = key ? await tokenFor(d, key, signIn) : null;
  if (!token)
    return {
      state: 'needs-sign-in',
      for: 'azure-devops',
      where: `${organization} on Azure DevOps`,
    };
  const project = tracker.project.trim();
  return finish(
    d,
    {
      input: {
        organizationUrl: token.organizationUrl ?? address,
        project,
        pat: token.pat,
        provider: 'azure-devops',
      },
      again: lookUp(d, { kind: 'azure-devops', organization, project }),
      token,
      note: null,
      // A token that works but cannot open the project: the name is the page's, so the access is what is missing.
      explain: (e) =>
        e instanceof AdoError &&
        e.status === 404 &&
        e.path.includes('/_apis/projects/')
          ? `This sign-in has no access to the project ${project} in ${organization}.`
          : // A refused token: the join needs more than the tracker's read, so all of it is named.
            e instanceof AdoError &&
              (e.status === 401 ||
                e.status === 403 ||
                e.kind === 'unauthorized')
            ? `Azure DevOps refused this token for ${organization}. The join needs a token with Code (Read), for the brain and the repositories, and Work Items (Read), for the project's work.`
            : null,
    },
    dry,
  );
}

/** Whether a sign-in belongs to this GitHub owner. */
const reaches = (d: ConnectionForProjectDeps, token: string, owner: string) =>
  connectProbe(token, d.githubFetch ?? fetch)
    .owners()
    .then(
      ({ owners }) => owners.some((o) => sameName(o.login, owner)),
      () => false,
    );

async function gitHub(
  d: ConnectionForProjectDeps,
  tracker: Extract<Tracker, { kind: 'github' }>,
  name: string,
  signIn: SignInForProject,
  dry: boolean,
): Promise<ConnectionForProject> {
  const key = orgKeyOf({
    organizationUrl: `https://github.com/${tracker.owner}`,
    provider: 'github',
  });
  const held = signIn ? null : (d.heldGithub?.() ?? null);
  const stored = key ? await tokenFor(d, key, signIn) : null;
  const token: Token | null =
    held && (!stored || (await reaches(d, held, tracker.owner)))
      ? { pat: held, organizationUrl: null, given: true, way: 'sign-in' }
      : stored;
  if (!token)
    return {
      state: 'needs-sign-in',
      for: 'github',
      where: `${tracker.owner} on GitHub`,
    };
  let owner: string;
  let ownerKind: 'organization' | 'user';
  let board: GithubBoard | null = null;
  let note: string | null = null;
  let as: string | undefined;
  try {
    const probe = connectProbe(token.pat, d.githubFetch ?? fetch);
    const { owners, missingScopes } = await probe.owners();
    const found = owners.find(
      (o) => o.login.toLowerCase() === tracker.owner.toLowerCase(),
    );
    if (!found)
      return refusal(
        missingScopes.includes('read:org')
          ? `This sign-in cannot reach ${tracker.owner} on GitHub. It lacks the read:org permission, which GitHub needs to show the organizations it belongs to.`
          : `This sign-in cannot reach ${tracker.owner} on GitHub. Sign in as an account that can.`,
        token.pat,
      );
    owner = found.login;
    // GitHub's own account comes first in the list.
    as = owners.find((o) => o.kind === 'user')?.login;
    ownerKind = found.kind;
    if (tracker.board !== null) {
      // A board the sign-in cannot see is never taken for a board that is gone.
      const lacking = missingScopes.filter(
        (s) =>
          s === 'project' || (s === 'read:org' && ownerKind === 'organization'),
      );
      if (lacking.length > 0)
        return refusal(
          `This sign-in cannot see the boards of ${owner}. It lacks the ${andList(lacking)} permission${lacking.length > 1 ? 's' : ''}.`,
          token.pat,
        );
      const read = await probe.boards(owner);
      if (read.note !== null) {
        const sso = /https:\/\/\S+/.exec(read.note)?.[0];
        return refusal(
          sso ? `${BOARDS_UNSEEN} Authorise it here: ${sso}` : BOARDS_UNSEEN,
          token.pat,
        );
      }
      board = read.boards.find((b) => b.number === tracker.board) ?? null;
      if (!board)
        note = `GitHub has no open board ${tracker.board} for ${owner}, so the project is connected without a board.`;
    }
  } catch (e) {
    return refusal(errorMessage(e), token.pat);
  }
  const number = board?.number ?? null;
  const { repository } = tracker;
  return finish(
    d,
    {
      input: {
        provider: 'github',
        organizationUrl: `https://github.com/${owner}`,
        project: repository
          ? name.trim() && nameIsFree(d.connections.list(), owner, name)
            ? name.trim()
            : repository
          : (board?.title ?? owner),
        pat: token.pat,
        github: { owner, ownerKind, board, ...(repository && { repository }) },
      },
      // Without a board the comparison takes any board of the owner; the record saved has none, so look for that.
      again: lookUp(
        d,
        {
          kind: 'github',
          owner,
          board: number,
          ...(repository && { repository }),
        },
        (c) =>
          !!repository || number !== null || (c.github?.board ?? null) === null,
      ),
      token,
      note,
      as,
    },
    dry,
  );
}

/** Why a page's tracker cannot name a connection, in words; null when it can. */
function pageProblem(tracker: Tracker, organization: string): string | null {
  if (tracker.kind === 'azure-devops')
    return PLAIN_NAME.test(organization)
      ? null
      : `The project page's organization, "${tracker.organization}", is not an Azure DevOps organization name. Write the name alone, as in https://dev.azure.com/name.`;
  return PLAIN_NAME.test(tracker.owner)
    ? null
    : `The project page's owner, "${tracker.owner}", is not a GitHub owner name.`;
}

/**
 * The connection for a project page's tracker. `signIn`: a token given for it, or a connection whose stored token
 * may be used when it is for the same organization or owner (another connection of it is tried anyway). With `dry`
 * nothing is made: the answer says what would be. `having`: the connections of the projects on this computer that
 * have a repository the brain works on; they come before the one the page names.
 */
export async function connectionForProject(
  d: ConnectionForProjectDeps,
  facts: ProjectFacts,
  signIn: SignInForProject,
  opts: { dry?: boolean; having?: readonly string[] } = {},
): Promise<ConnectionForProject> {
  const t = facts.tracker;
  // The page holds the bare name; an address there counts as its name, as in the check.
  const organization =
    t.kind === 'azure-devops'
      ? (organizationOf(t.organization) ?? t.organization)
      : '';
  const problem = pageProblem(t, organization);
  if (problem) return { state: 'refused', message: problem };
  const having = new Set(opts.having);
  const there = having.size
    ? answer(d.connections.list().filter((c) => having.has(c.id)))
    : lookUp(d, t);
  if (there) return there;
  const dry = opts.dry ?? false;
  return t.kind === 'azure-devops'
    ? azureDevOps(d, t, organization, signIn, dry)
    : gitHub(d, t, facts.name, signIn, dry);
}
