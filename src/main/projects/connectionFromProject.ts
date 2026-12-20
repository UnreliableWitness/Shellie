/**
 * The tracker connection a brain's project page names: the one on this computer when there is one, else made from
 * the page and a sign-in through the connect screens' own check and save, so no duplicate can be made. A token never
 * appears in a result, a message or a thrown error.
 */

import type { ProjectFacts } from '../../shared/projectPages';
import type {
  Connection,
  ConnectionInput,
  GithubBoard,
} from '../../shared/types';
import { isTrackerOf } from '../brain/projectCheck';
import { connectProbe } from '../github/connectProbe';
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
  githubFetch?: typeof fetch;
};

export type SignInForProject =
  | { pat: string }
  | { connectionId: string }
  | null;

export type ConnectionForProject =
  | { state: 'there'; connectionId: string }
  /** `note`: what the connection lacks that the page names, e.g. the board is gone. */
  | { state: 'made'; connectionId: string; note: string | null }
  /** Only with `dry`: what a run without it would make. */
  | { state: 'would-be-made'; note: string | null }
  /** `where`: the organization or owner, in words. */
  | { state: 'needs-sign-in'; for: 'azure-devops' | 'github'; where: string }
  | { state: 'refused'; message: string };

type Tracker = ProjectFacts['tracker'];

/** A token and where it may go: a stored one only ever to its own connection's address. */
type Token = { pat: string; organizationUrl: string | null; given: boolean };

/** The connection on this computer that is the page's tracker; the first when two are (one organization, two addresses). */
const findThere = (d: ConnectionForProjectDeps, tracker: Tracker) =>
  d.connections.list().find((c) => isTrackerOf(tracker, c)) ?? null;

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
      ? { pat: signIn.pat.trim(), organizationUrl: null, given: true }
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

/** An error's message with the token taken out, should a message ever carry it. */
function refusal(e: unknown, token: string): ConnectionForProject {
  const message = e instanceof Error ? e.message : String(e);
  return {
    state: 'refused',
    message: token ? message.split(token).join('[token]') : message,
  };
}

/** Checks, or checks and saves, a connection built from the page. */
async function finish(
  d: ConnectionForProjectDeps,
  input: ConnectionInput,
  token: Token,
  note: string | null,
  dry: boolean,
): Promise<ConnectionForProject> {
  try {
    if (dry) {
      await d.check(input);
      return { state: 'would-be-made', note };
    }
    const saved = await d.save(input, token.given ? 'token' : undefined);
    return { state: 'made', connectionId: saved.id, note };
  } catch (e) {
    return refusal(e, token.pat);
  }
}

async function azureDevOps(
  d: ConnectionForProjectDeps,
  tracker: Extract<Tracker, { kind: 'azure-devops' }>,
  signIn: SignInForProject,
  dry: boolean,
): Promise<ConnectionForProject> {
  // The page holds the bare name; an address there counts as its name, as in the check.
  const organization =
    organizationOf(tracker.organization) ?? tracker.organization;
  const address = `https://dev.azure.com/${organization}`;
  const key = orgKeyOf({ organizationUrl: address, provider: 'azure-devops' });
  const token = key ? await tokenFor(d, key, signIn) : null;
  if (!token)
    return {
      state: 'needs-sign-in',
      for: 'azure-devops',
      where: `${organization} on Azure DevOps`,
    };
  const input: ConnectionInput = {
    organizationUrl: token.organizationUrl ?? address,
    project: tracker.project,
    pat: token.pat,
    provider: 'azure-devops',
  };
  return finish(d, input, token, null, dry);
}

async function gitHub(
  d: ConnectionForProjectDeps,
  tracker: Extract<Tracker, { kind: 'github' }>,
  signIn: SignInForProject,
  dry: boolean,
): Promise<ConnectionForProject> {
  const key = orgKeyOf({
    organizationUrl: `https://github.com/${tracker.owner}`,
    provider: 'github',
  });
  const token = key ? await tokenFor(d, key, signIn) : null;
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
  try {
    const probe = connectProbe(token.pat, d.githubFetch ?? fetch);
    const { owners } = await probe.owners();
    const found = owners.find(
      (o) => o.login.toLowerCase() === tracker.owner.toLowerCase(),
    );
    if (!found)
      return {
        state: 'refused',
        message: `This sign-in cannot reach ${tracker.owner} on GitHub. Sign in as an account that can.`,
      };
    owner = found.login;
    ownerKind = found.kind;
    if (tracker.board !== null) {
      const read = await probe.boards(owner);
      board = read.boards.find((b) => b.number === tracker.board) ?? null;
      if (!board)
        note =
          read.note ??
          `GitHub has no open board ${tracker.board} for ${owner}, so the project is connected without a board.`;
    }
  } catch (e) {
    return refusal(e, token.pat);
  }
  // The board is gone and the owner is connected without one: that connection is the page's now.
  if (!board) {
    const there = findThere(d, { kind: 'github', owner, board: null });
    if (there) return { state: 'there', connectionId: there.id };
  }
  const input: ConnectionInput = {
    provider: 'github',
    organizationUrl: `https://github.com/${owner}`,
    project: board?.title ?? owner,
    pat: token.pat,
    github: { owner, ownerKind, board },
  };
  return finish(d, input, token, note, dry);
}

/**
 * The connection for a project page's tracker. `signIn`: a token given for it, or a connection whose stored token
 * may be used when it is for the same organization or owner (another connection of it is tried anyway). With `dry`
 * nothing is made: the answer says what would be.
 */
export async function connectionForProject(
  d: ConnectionForProjectDeps,
  facts: ProjectFacts,
  signIn: SignInForProject,
  opts: { dry?: boolean } = {},
): Promise<ConnectionForProject> {
  const there = findThere(d, facts.tracker);
  if (there) return { state: 'there', connectionId: there.id };
  const dry = opts.dry ?? false;
  return facts.tracker.kind === 'azure-devops'
    ? azureDevOps(d, facts.tracker, signIn, dry)
    : gitHub(d, facts.tracker, signIn, dry);
}
