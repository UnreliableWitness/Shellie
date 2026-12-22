import type {
  AccessGiven,
  AccessList,
  AccessRow,
  BrainReaders,
} from '../../../shared/brainShare';
import { errorMessage } from '../../../shared/errors';
import { mapLimit } from '../../async';
import { TrackerError, TrackerRateLimited } from '../TrackerError';
import type { GitHubOwner } from './brainRepo';
import type { GitHubClient } from './GitHubClient';
import type { GitHubScope } from './items';

type Client = Pick<GitHubClient, 'rest' | 'restAll'>;
type Scope = Pick<GitHubScope, 'owner' | 'ownerKind' | 'repos'>;

/** A right as GitHub words it: a team or a collaborator on a repo. */
type Right = {
  permissions?: { push?: boolean; maintain?: boolean; admin?: boolean };
  permission?: string;
  role_name?: string;
};
type Team = Right & { slug: string; name: string };
type Person = Right & { login: string };
type Invitation = {
  invitee?: { login: string } | null;
  permissions?: string;
  expired?: boolean;
};

/** What someone has on the brain's repo now. `writes` null: GitHub did not tell. */
type Present = { has: AccessRow['has']; writes: boolean | null };

/** Someone to give access to; `handle` is the team's slug or the person's login, as GitHub gave it. */
type Found = { row: AccessRow; handle: string; present: Present };

/** A list cut short would hide a right that is already there, and giving would lower it. */
const MAX = 10_000;

/** GitHub refuses a burst of calls; a project can have many repos. */
const REPOS_AT_ONCE = 4;

const NOT_ONE = "Not one of this project's people any more";
const NOT_LISTED =
  "GitHub did not list this project's people just now. Try again.";

const UNREAD: Present = { has: null, writes: null };
const NONE: Present = { has: null, writes: false };

/** Who of the owner can open a repo made now, without being given access to it. */
export async function brainReaders(
  client: Pick<GitHubClient, 'rest'>,
  { owner, ownerKind }: GitHubOwner,
): Promise<BrainReaders> {
  if (ownerKind === 'user') return { invited: true };
  try {
    // Only some people are told this; for the others it is left out of the answer.
    const org = await client.rest<{
      default_repository_permission?: string | null;
    }>('GET', `/orgs/${encodeURIComponent(owner)}`);
    const given = org?.default_repository_permission;
    if (!given) return { unknown: owner };
    return given === 'none' ? { invited: true } : { everyone: owner };
  } catch {
    // It only words a screen: that it is not known is an answer too.
    return { unknown: owner };
  }
}

/** The teams and people of the project's repos, and what each has on the brain's repo `repo`. */
export async function brainAccessList(
  client: Client,
  scope: Scope,
  repo: string,
  named: (values: string[]) => void = () => undefined,
): Promise<AccessList> {
  const pageUrl = `https://github.com/${encodeURIComponent(scope.owner)}/${encodeURIComponent(repo)}/settings/access`;
  const read = await readPeople(client, scope, repo, named);
  return typeof read === 'string'
    ? { status: read, pageUrl }
    : {
        status: 'ok',
        rows: read.found.map((f) => f.row),
        partial: read.partial,
        pageUrl,
      };
}

/**
 * Gives each of `ids` the right to write in the brain's repo, one result per id in the order asked. The people are
 * read anew here: nothing of an id goes to GitHub, only what GitHub lists for the project now.
 */
export async function giveBrainAccess(
  client: Client,
  scope: Scope,
  repo: string,
  ids: string[],
  named: (values: string[]) => void = () => undefined,
): Promise<AccessGiven[]> {
  const read = await readPeople(client, scope, repo, named);
  const listed = typeof read === 'string' ? null : read;
  const people = new Map((listed?.found ?? []).map((f) => [f.row.id, f]));
  // With a list that was refused, someone missing may well still be on the project.
  const missing =
    read === 'cannotList' || listed?.partial ? NOT_LISTED : NOT_ONE;
  const owner = encodeURIComponent(scope.owner);
  const at = `${owner}/${encodeURIComponent(repo)}`;
  const results: AccessGiven[] = [];
  /** Why no further call is made. */
  let stopped: string | null = null;
  for (const id of new Set(ids)) {
    if (stopped !== null) {
      results.push({ id, ok: false, message: stopped });
      continue;
    }
    const found = people.get(id);
    if (!found) {
      results.push({ id, ok: false, message: missing });
      continue;
    }
    const { has, writes } = found.present;
    if (writes === null) {
      results.push({
        id,
        ok: false,
        message:
          'Shellie could not see what access they have now, so it left it as it is.',
      });
      continue;
    }
    // Sending `push` to someone who has more would lower it.
    if (writes) {
      results.push({ id, ok: true, invited: has === 'invited' });
      continue;
    }
    const handle = encodeURIComponent(found.handle);
    try {
      const answer = await client.rest<unknown>(
        'PUT',
        found.row.kind === 'team'
          ? `/orgs/${owner}/teams/${handle}/repos/${at}`
          : `/repos/${at}/collaborators/${handle}`,
        { permission: 'push' },
      );
      // An outside person is answered with their invitation; a member gets the right at once, with no body.
      results.push({ id, ok: true, invited: !!answer || has === 'invited' });
    } catch (e) {
      // Every further call would fail the same way, and asking on makes a request limit last longer.
      if (
        e instanceof TrackerRateLimited ||
        (e instanceof TrackerError && e.kind === 'unauthorized')
      )
        stopped = e.message;
      results.push({
        id,
        ok: false,
        message: isRefusal(e)
          ? `GitHub did not let you give this access. You need to be an admin of ${scope.owner}/${repo}.`
          : errorMessage(e),
      });
    }
  }
  return results;
}

/** GitHub will not show or do this for this person; anything else passes, or needs a new sign-in. */
const isRefusal = (e: unknown): boolean =>
  e instanceof TrackerError &&
  !(e instanceof TrackerRateLimited) &&
  (e.kind === 'not-found' || (e.kind === 'http' && e.status === 403));

/** A repo's list; null when GitHub will not show it to this person. */
async function listOf<T>(client: Client, path: string): Promise<T[] | null> {
  try {
    return await client.restAll<T>(path, MAX);
  } catch (e) {
    if (isRefusal(e)) return null;
    throw e;
  }
}

async function teamsAndPeople(
  client: Client,
  { owner, ownerKind }: GitHubOwner,
  repo: string,
  /** `direct`: added to the repo itself. `all`: also through a team or the organization, with what that gives them. */
  affiliation: 'direct' | 'all',
) {
  const at = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const [teams, people] = await Promise.all([
    // A person's account has no teams.
    ownerKind === 'user'
      ? Promise.resolve<Team[]>([])
      : listOf<Team>(client, `${at}/teams`),
    listOf<Person>(client, `${at}/collaborators?affiliation=${affiliation}`),
  ]);
  return { teams, people };
}

/** Whether a right is `push` or higher; null when it cannot be told (a custom role named alone). */
function mayWrite({
  permissions,
  permission,
  role_name,
}: Right): boolean | null {
  if (permissions)
    return !!(permissions.push || permissions.maintain || permissions.admin);
  return wordWrites(permission ?? role_name);
}

function wordWrites(word: string | undefined): boolean | null {
  if (['push', 'write', 'maintain', 'admin'].includes(word ?? '')) return true;
  if (['pull', 'read', 'triage'].includes(word ?? '')) return false;
  return null;
}

const present = (writes: boolean | null): Present =>
  writes === null ? UNREAD : { has: writes ? 'write' : 'read', writes };

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** A list of the brain's repo that was cut short may leave out a right that sending `push` would lower: unread. */
const whole = <T>(list: T[] | null): T[] | null =>
  list && list.length < MAX ? list : null;

async function readPeople(
  client: Client,
  scope: Scope,
  brainRepo: string,
  named: (values: string[]) => void,
): Promise<{ found: Found[]; partial: boolean } | 'noRepos' | 'cannotList'> {
  // A brain's repo among the project's says who was given the brain, not who works on the project.
  const repos = (await scope.repos()).filter((r) => !sameName(r, brainRepo));
  if (repos.length === 0) return 'noRepos';
  const lists = await mapLimit(repos, REPOS_AT_ONCE, async (name) => ({
    name,
    // Direct: everyone of the organization would be listed otherwise.
    ...(await teamsAndPeople(client, scope, name, 'direct')),
  }));
  // A person's account has no teams to refuse: `teamsAndPeople` does not ask for them.
  const partial = lists.some((l) => !l.teams || !l.people);

  const found = new Map<string, Found>();
  const add = (
    kind: AccessRow['kind'],
    handle: string,
    name: string,
    repo: string,
    right: Right,
  ) => {
    const id =
      kind === 'team' ? `team:${scope.owner}/${handle}` : `user:${handle}`;
    // GitHub's names are the same in any casing.
    const key = id.toLowerCase();
    const f = found.get(key) ?? {
      row: { id, kind, name, writes: [], reads: [], has: null },
      handle,
      present: NONE,
    };
    found.set(key, f);
    (mayWrite(right) ? f.row.writes : f.row.reads).push(repo);
  };
  for (const { name: repo, teams, people } of lists) {
    for (const t of teams ?? []) add('team', t.slug, t.name, repo, t);
    for (const p of people ?? []) add('person', p.login, p.login, repo, p);
  }
  if (found.size === 0) {
    // Nobody is only an answer when at least one repo could be read whole.
    return lists.some((l) => l.teams && l.people)
      ? { found: [], partial }
      : 'cannotList';
  }
  // Said before the calls below, any of which can fail.
  named(
    [...found.values()].flatMap((f) => [...new Set([f.handle, f.row.name])]),
  );

  const at = `/repos/${encodeURIComponent(scope.owner)}/${encodeURIComponent(brainRepo)}`;
  const [me, brain, invited] = await Promise.all([
    client.rest<{ login: string }>('GET', '/user'),
    // All: who can open it through the organization or a team has that right already.
    teamsAndPeople(client, scope, brainRepo, 'all'),
    listOf<Invitation>(client, `${at}/invitations`),
  ]);
  const teams = whole(brain.teams);
  const people = whole(brain.people);
  const invitations = whole(invited);
  const onBrain = ({ row, handle }: Found): Present => {
    if (row.kind === 'team') {
      if (!teams) return UNREAD;
      const team = teams.find((t) => sameName(t.slug, handle));
      return team ? present(mayWrite(team)) : NONE;
    }
    const listed = people?.find((p) => sameName(p.login, handle));
    const right = listed && mayWrite(listed);
    if (right === true || right === null) return present(right);
    // Not seen to write: an invitation may hold more than that, so both lists are needed.
    if (!people || !invitations)
      return listed ? { has: 'read', writes: null } : UNREAD;
    // One that has run out cannot be accepted: it is no right, and they are to be invited again.
    const invitation = invitations.find(
      (i) => !i.expired && sameName(i.invitee?.login ?? '', handle),
    );
    if (invitation) {
      const writes = wordWrites(invitation.permissions);
      // One to read adds nothing to someone who may read already.
      if (!listed || writes !== false) return { has: 'invited', writes };
    }
    return listed ? present(false) : NONE;
  };
  const rows = [...found.values()]
    .filter((f) => f.row.kind === 'team' || !sameName(f.handle, me.login))
    .map((f) => {
      const now = onBrain(f);
      return { ...f, row: { ...f.row, has: now.has }, present: now };
    })
    // Teams first, then people, each by name.
    .sort(
      (a, b) =>
        b.row.kind.localeCompare(a.row.kind) ||
        a.row.name.localeCompare(b.row.name),
    );
  return { found: rows, partial };
}
