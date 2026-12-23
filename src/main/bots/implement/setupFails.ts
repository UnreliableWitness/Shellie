import { createHash } from 'node:crypto';
import { holdsLane, type Build } from '../../../shared/botBuild';
import type { GatedConfig } from '../../services/commandsFor';
import { isUnsettled } from './handOver';

/** How long a repository rests after a task could not be set up in it. */
export const SETUP_REST_MS = 60 * 60_000;
/** After so many in a row the repository waits for a person: each one more would cost a task, and maybe a check. */
export const SETUPS_IN_A_ROW = 2;

/** Why nothing is built in a repository now. */
export type SetupRest = {
  /** The last build that failed there: a person tries that one again. */
  build: string;
  repository: string;
  reason: string;
  /** In epoch ms; null: until a person tries it again or the settings of the repository change. */
  until: number | null;
};

/** The repository a build's task has as its home: its setup is the one that counts. */
const homeOf = (b: Pick<Build, 'repositories'>): string =>
  (b.repositories[0] ?? '').toLowerCase();

const isSetupFailure = (b: Build): boolean =>
  b.state === 'failed' && b.step === 'task' && !isUnsettled(b);

/** The settings of a repository that its setup depends on, as one short text (`Build.setupMark`). */
export function setupMarkOf({ config }: Pick<GatedConfig, 'config'>): string {
  const { pageUnread: _unread, fileError: _error, ...settings } = config;
  return createHash('sha256')
    .update(JSON.stringify(settings))
    .digest('hex')
    .slice(0, 16);
}

/** The home repositories of the project with a build whose task could not be set up. */
export const homesThatFailed = (builds: Build[]): string[] => [
  ...new Set(builds.filter(isSetupFailure).map((b) => b.repositories[0] ?? '')),
];

/**
 * Whether a repository rests, by the builds that are kept: so it is the same after a restart. The failures in a row
 * are those since a task was last set up there, with the same settings. One that a person tried again or let go of is
 * none any more.
 *
 * `mark`: the settings as they are now; null when they could not be read, which is no change.
 */
export function setupRest(
  builds: Build[],
  repository: string,
  mark: string | null,
  now: number,
): SetupRest | null {
  /** A build that a person started again is newer than its place in the list. */
  const at = (b: Build): number =>
    isSetupFailure(b)
      ? Date.parse(b.endedAt ?? b.startedAt)
      : b.rounds[0]
        ? Date.parse(b.rounds[0].startedAt)
        : holdsLane(b)
          ? Infinity
          : Date.parse(b.endedAt ?? b.startedAt);
  const all = builds
    .filter(
      (b) =>
        homeOf(b) === repository.toLowerCase() &&
        (b.setUp || isSetupFailure(b)),
    )
    .toSorted((a, b) => at(b) - at(a));
  const [last] = all;
  if (!last || !isSetupFailure(last)) return null;
  if (mark !== null && last.setupMark !== undefined && last.setupMark !== mark)
    return null;
  const other = all.findIndex(
    (b) => !isSetupFailure(b) || b.setupMark !== last.setupMark,
  );
  const inARow = other < 0 ? all.length : other;
  const until = inARow >= SETUPS_IN_A_ROW ? null : at(last) + SETUP_REST_MS;
  return until !== null && until <= now
    ? null
    : {
        build: last.id,
        repository: last.repositories[0] ?? repository,
        reason: last.reason ?? 'The task could not be set up.',
        until,
      };
}
