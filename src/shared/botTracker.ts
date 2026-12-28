/**
 * What the bots read from and write to an issue tracker, in Shellie's own types: every provider maps its answers to
 * these (`src/main/trackers/Tracker.ts`).
 *
 * A bot's target is a number (a work item's, or a pull request's under `prKey`, a build's under `buildKey`) and the
 * repository that number counts in: null where the tracker numbers them across the whole place (Azure DevOps), the
 * repository's name where it numbers them per repository (GitHub issues and pull requests).
 */

import { isAuditKey } from './botAudit';
import type { ItemKey } from './tracker';

/** A bot's target: its number and the repository the number counts in (null on Azure DevOps). */
export type BotTarget = { repo: string | null; itemId: number };

/**
 * The key a computer keeps a target, or the one of a run, under (its failures, what it leaves alone, what a shadow bot ran on). Without a
 * repository it is the number as it always was, so Azure DevOps keys stay as they are; with one it is
 * `<repo>#<number>`, the form `keyOf` gives an item of a GitHub repository.
 */
export const jobKey = (t: { itemId: number; repo?: string | null }): string =>
  t.repo == null ? String(t.itemId) : `${t.repo}#${t.itemId}`;

/** A target as a bot's look hands it on: the repository only where there is one, so Azure DevOps finds look as they did. */
export type BotFound = {
  itemId: number;
  takeOver: boolean;
  repo?: string;
  /**
   * The answer to a question a person posted from here: a practising bot runs it for real, as they were told when they
   * posted it.
   */
  live?: true;
  /**
   * An item the Implementer found clear before (`implementer-clear`), now that a build can start. `run`: the run on
   * this computer whose check still holds, so it is built from that; null when it is to be checked again first.
   */
  cleared?: { run: string | null };
};

/** `{ repo }` where there is one, nothing on Azure DevOps. */
export const withRepo = (repo: string | null): { repo?: string } =>
  repo === null ? {} : { repo };

/** A key back as the target it was made of. */
export function fromJobKey(key: string): BotTarget {
  const at = key.lastIndexOf('#');
  return at < 0
    ? { repo: null, itemId: Number(key) }
    : { repo: key.slice(0, at), itemId: Number(key.slice(at + 1)) };
}

/**
 * The numbers among `keys` that carry no repository: what a tracker that numbers across the place leaves out. The key
 * of an audit's run is no item's, so it is left out.
 */
export const placeIds = (keys: string[]): number[] =>
  keys
    .map(fromJobKey)
    .flatMap((t) =>
      t.repo === null && !isAuditKey(t.itemId) ? [t.itemId] : [],
    );

/**
 * The key the items part names a bot's item by: in its repository where it has one (a GitHub issue's place is its
 * repository), else in the bot's place.
 */
export const botItemKey = (
  place: string,
  repo: string | null,
  id: number,
): ItemKey => ({ place: repo ?? place, id });

/** An item as a bot needs it: what it is, its tags, and the revision a tag write is tested against. */
export type BotItem = {
  id: number;
  rev: number;
  project: string;
  /** The repository its number counts in; null on Azure DevOps. */
  repo: string | null;
  type: string;
  title: string;
  state: string;
  tags: string[];
  createdDate: string;
  changedDate: string;
  changedBy: string | null;
  /** When the item was closed; null while it is open. */
  closedDate: string | null;
};

/** A pull request linked to an item, as the Brain keeper needs it. */
export type ItemPullRequest = {
  id: number;
  /** The repository's name, and its id. */
  repo: string;
  repoId: string;
  title: string;
  description: string;
  /** Completed: its change is in the target branch. An abandoned or open one is not evidence of anything. */
  merged: boolean;
  closedDate: string | null;
  /**
   * The target branch as it was before the merge, and the commit the merge made on it: what the pull request
   * changed is the difference between the two, and both stay on the target branch after the source branch is gone.
   */
  base: string | null;
  head: string | null;
};

/** A pull request as a bot that starts on one sees it. */
export type BotPr = {
  id: number;
  /** The repository's name, and its id. */
  repo: string;
  repoId: string;
  /** The repository its number counts in, for the run's key (`BotTarget.repo`): null on Azure DevOps. */
  keyRepo: string | null;
  title: string;
  description: string;
  author: string;
  /** Branch names, without `refs/heads/`. */
  source: string;
  target: string;
  isDraft: boolean;
  createdAt: string;
  /** The source branch's commit as the pull request last saw it; null when the tracker did not name one. */
  head: string | null;
  /** When it was completed or abandoned; absent while it is open. */
  closedAt?: string;
  /**
   * There for a completed pull request: the commit the merge left on the target branch, and the target's tip right
   * before it (what the merge brought is the difference of the two). Null when the tracker did not name one.
   * `unsure`: where it began could not be told for certain, so the difference may be only a part of it.
   */
  merged?: { commit: string | null; onto: string | null; unsure?: boolean };
  url: string;
};

/** A wiki page with its text, and the ETag a save must name so it lands on this text and no other. */
export type BotWikiPage = {
  path: string;
  content: string;
  etag: string;
  url: string | null;
};

/** A pushed version of a pull request: the bot runs once per version. */
export type BotPrVersion = {
  id: number;
  createdAt: string;
  /** The source branch's tip, and where it left the target branch. */
  head: string | null;
  base: string | null;
};

/** A status on a pull request: what a bot's claim and its mark are kept in. */
export type BotPrStatus = {
  id: number;
  genre: string;
  name: string;
  state: string;
  description: string;
  /** The version it was posted for; null when for none. */
  version: number | null;
  createdAt: string;
};

/**
 * A bot's claim or mark on a pushed version of a pull request, as every tracker gives it back (`MarksPart.prMarks`).
 *
 *   checking  a computer's claim on the version; it counts for half an hour
 *   checked   the bot's mark: the version is done
 *   failed    one failed run; after `PR_FAILURES` the version is left alone
 */
export type BotPrMark = {
  botId: string;
  /** The version it is for; null when for none. */
  version: number | null;
  state: 'checking' | 'checked' | 'failed';
  /** Whose computer put it there, when the tracker says. */
  person: string | null;
  /** ISO: when it was put there. */
  at: string;
  /** A claim's handle, as `prClaim` gave it and `prRelease` takes it; null for a mark. */
  claim: string | null;
};

/** A build that failed, as a bot that starts on one needs it. */
export type BotBuild = {
  id: number;
  /** The build's own name, as the tracker shows it (`20261206.3` on Azure Pipelines). */
  number: string;
  pipelineId: number;
  pipeline: string;
  /** The repository's name, and its id. */
  repo: string;
  repoId: string;
  /** The branch it built, without `refs/heads/`; for a pull request's build the pull request's source branch. */
  branch: string;
  /** The commit it built; for a pull request's build the tip of the source branch it merged, not the merge. */
  commit: string;
  /** The pull request it validated; null for a build of a branch. */
  prId: number | null;
  /** The id of the pull request's author; null for a build of a branch, or when the tracker names none. */
  prAuthorId: string | null;
  finishedAt: string;
  url: string;
};

/** A step of a build that failed. */
export type BotBuildStep = {
  name: string;
  /** Null when the step left no log. */
  logId: number | null;
  /** What the build itself says went wrong. */
  issues: string[];
};
