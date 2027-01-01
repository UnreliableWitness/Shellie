/** What choosing a project's repositories works with: who reaches what, and which projects have it already. */
import type { RepositoryChoice, TeamBrain } from '../../../shared/addProject';
import type { BrainView } from '../../../shared/brain';
import { parseRepoJoin } from '../../../shared/brainShare';
import type { GithubAuth } from '../../../shared/ipc';
import type { RepositoryRole } from '../../../shared/projectPages';
import { remoteIdentity } from '../../../shared/remoteIdentity';
import { sameName } from '../../../shared/text';
import type { Connection } from '../../../shared/types';
import type { Account } from './useAccounts';

/** A sign-in that reaches a repository. */
export type Way = { auth: GithubAuth; login: string | null; mayPush: boolean };
/** A repository with every sign-in that reaches it, the ones that may push first. */
export type Reached = { key: string; choice: RepositoryChoice; ways: Way[] };
/** The repositories of one owner. */
export type Group = { owner: string; rows: Reached[] };

/** Where a repository is on this computer, as main answers; null until it did. */
export type Here = {
  projectId: string | null;
  here: { repoId: string; folder: string } | null;
};
/** A ticked repository. */
export type Pick = {
  key: string;
  choice: RepositoryChoice;
  role: RepositoryRole;
  folder: string | null;
  here: Here | null;
  /** The person starts a project of their own, though the team's works on it. */
  alone: boolean;
};

export const ROLES: { role: RepositoryRole; label: string; note: string }[] = [
  { role: 'work', label: 'We change this code', note: 'we change it' },
  { role: 'reference', label: 'Only to read', note: 'only to read' },
  { role: 'sample', label: 'Example to copy from', note: 'an example' },
];
export const roleNote = (role: RepositoryRole): string =>
  ROLES.find((r) => r.role === role)!.note;

export const keyOf = (r: { owner: string; name: string }): string =>
  `${r.owner}/${r.name}`.toLowerCase();

/** What every sign-in reaches and what a link added, by owner; the last pushed first. */
export function groupsOf(
  accounts: readonly Account[],
  extra: readonly Reached[],
): Group[] {
  const all = new Map<string, Reached>();
  const put = (choice: RepositoryChoice, ways: Way[]) => {
    const key = keyOf(choice);
    const was = all.get(key);
    if (was) was.ways.push(...ways);
    else all.set(key, { key, choice, ways: [...ways] });
  };
  for (const e of extra) put(e.choice, e.ways);
  for (const a of accounts)
    for (const r of a.repositories)
      put(r, [{ auth: a.auth, login: a.login, mayPush: r.mayPush }]);
  const groups = new Map<string, Group>();
  for (const r of all.values()) {
    r.ways.sort((x, y) => Number(y.mayPush) - Number(x.mayPush));
    const owner = r.choice.owner;
    const g = groups.get(owner.toLowerCase());
    if (g) g.rows.push(r);
    else groups.set(owner.toLowerCase(), { owner, rows: [r] });
  }
  return [...groups.values()];
}

const sameAuth = (a: GithubAuth, b: GithubAuth): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

/** The sign-ins that reach all of these, those that may push to each first. */
export function waysToAll(reached: readonly Reached[]): Way[] {
  const [first, ...rest] = reached;
  if (!first) return [];
  const seen: Way[] = [];
  for (const w of first.ways) {
    if (seen.some((s) => sameAuth(s.auth, w.auth))) continue;
    const others = rest.map((r) =>
      r.ways.find((x) => sameAuth(x.auth, w.auth)),
    );
    if (others.every((o) => o !== undefined))
      seen.push({ ...w, mayPush: w.mayPush && others.every((o) => o.mayPush) });
  }
  return seen.sort((x, y) => Number(y.mayPush) - Number(x.mayPush));
}

/** The project on this computer that was made with a repository. */
export const projectMadeWith = (
  connections: readonly Connection[],
  r: { owner: string; name: string },
): Connection | undefined =>
  connections.find(
    (c) =>
      c.github &&
      sameName(c.github.owner, r.owner) &&
      [
        c.github.repository,
        ...(c.github.startsWith ?? []).map((s) => s.name),
      ].some((n) => n && sameName(n, r.name)),
  );

/** The repository a team's brain is in. */
export const identityOf = (joinLink: string): string | null => {
  const url = parseRepoJoin(joinLink)?.remoteUrl;
  return url ? remoteIdentity(url) : null;
};

/** The project here that a shared brain was joined as. */
export function joinedAs(
  local: readonly BrainView[],
  identity: string | null,
): string | null {
  const mine = local.find(
    (x) =>
      !x.archived &&
      x.connectionId &&
      x.sharing &&
      identity !== null &&
      remoteIdentity(x.sharing.remoteUrl) === identity,
  );
  return mine?.connectionId ?? null;
}

/** The team's projects that have a repository: those whose code it is, and those that only read it. */
export function teamsWith(
  brains: readonly TeamBrain[],
  choice: RepositoryChoice,
): { work: TeamBrain[]; read: TeamBrain[] } {
  const identity = remoteIdentity(choice.address);
  const role = (b: TeamBrain) =>
    b.repositories.find((r) => r.identity === identity)?.role;
  return {
    work: brains.filter((b) => role(b) === 'work'),
    read: brains.filter((b) => {
      const r = role(b);
      return r !== undefined && r !== 'work';
    }),
  };
}
