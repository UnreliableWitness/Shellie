import type { TrackerProvider } from './trackers';
import { StartSettingsSchema } from './types';
import type { Connection, Repo, StartSettings } from './types';

/** Where a repo's start settings come from: its own value, else its project's (connection), else the app default. */
export function startSettingsSource(
  repo: Pick<Repo, 'workItemOnStart'>,
  connection: Pick<Connection, 'workItemOnStart'> | null,
): 'repo' | 'project' | 'default' {
  if (repo.workItemOnStart) return 'repo';
  return connection ? 'project' : 'default';
}

/** The setup summary's start arguments: the effective settings, where they came from and the project's name. */
export function startOf(
  repo: Pick<Repo, 'workItemOnStart'>,
  connection: Pick<
    Connection,
    'workItemOnStart' | 'project' | 'provider' | 'github'
  > | null,
): {
  start: StartSettings;
  startSource: 'repo' | 'project' | 'default';
  project: string | null;
  provider: TrackerProvider;
} {
  return {
    provider: connection?.provider ?? 'azure-devops',
    start: appliedStartSettings(repo, connection),
    startSource: startSettingsSource(repo, connection),
    project: connection?.project ?? null,
  };
}

export function effectiveStartSettings(
  repo: Pick<Repo, 'workItemOnStart'>,
  connection: Pick<Connection, 'workItemOnStart'> | null,
): StartSettings {
  return (
    repo.workItemOnStart ??
    connection?.workItemOnStart ??
    StartSettingsSchema.parse({})
  );
}

/**
 * What Start does to the work item: the effective settings, except that a GitHub project without a board, or whose
 * board has no Status field, has nothing to move (Settings hides the row; the stored value stays as it was).
 */
export function appliedStartSettings(
  repo: Pick<Repo, 'workItemOnStart'>,
  connection: Pick<
    Connection,
    'workItemOnStart' | 'provider' | 'github'
  > | null,
): StartSettings {
  const settings = effectiveStartSettings(repo, connection);
  return connection?.provider === 'github' &&
    !connection.github?.board?.statusFieldId
    ? { ...settings, moveToInProgress: false }
    : settings;
}
