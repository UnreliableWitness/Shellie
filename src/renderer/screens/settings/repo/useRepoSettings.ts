import { useCallback, useEffect, useState } from 'react';
import type { Channels } from '../../../../shared/ipc';
import type { PageSettings } from '../../../../shared/projectPages';
import type { ConfigSource, OverrideKey } from '../../../../shared/repoConfig';
import type { RepoOverrides, ShellieConfig } from '../../../../shared/types';
import { projectBrainOf } from '../../../../shared/brain';
import { api, tryInvoke } from '../../../api';
import { useActiveBrains } from '../../../hooks/useBrains';
import { useStore } from '../../../store';

export type RepoSettings = {
  /** The config to show (`shownConfig`); null until the first load. */
  config: ShellieConfig | null;
  sources: Record<OverrideKey, ConfigSource> | null;
  file: Partial<RepoOverrides>;
  fileError: string | null;
  /** `fileError` is about the settings in the project: whether the file is read is not known. */
  pageUnread: boolean;
  /** The settings come from the repository's page in the project; `.shellie.yml` is not read. */
  fromProject: boolean;
  /** What the page sets, whatever this computer says; null when the settings do not come from the page. */
  project: PageSettings | null;
  /** The command fields whose page value waits for a yes on this computer. */
  commandsWait: OverrideKey[];
  /** Opens the repository's card in the Project view; null when its project has no brain here. */
  openCard: (() => void) | null;
  /** Stores an override (null resets it to the file's or the default value). */
  set<K extends OverrideKey>(
    key: K,
    value: RepoOverrides[K] | null,
  ): Promise<void>;
  reload(): Promise<void>;
};

/**
 * The config to show: for settings from the project, each command field this computer does not override is the page's
 * own or, when the page does not set it, Shellie's default; never the ones that may run here until a yes.
 */
function shownConfig({
  config,
  sources,
  page,
}: Channels['repos:config']['result']): ShellieConfig {
  if (!page) return config;
  const { commands, defaults } = page;
  const out = { ...config };
  if (sources.setup !== 'override')
    out.setup = commands.setup ?? defaults.setup ?? [];
  if (sources.run !== 'override') out.run = commands.run ?? defaults.run ?? {};
  if (sources.apm !== 'override') {
    const apm = commands.apm ?? defaults.apm;
    if (apm === null) delete out.apm;
    else out.apm = apm;
  }
  return out;
}

/**
 * A repo's merged `.shellie.yml` settings with their sources, read while `enabled` (the scope is shown) and again on
 * every `repos:changed`.
 */
export function useRepoSettings(repoId: string, enabled = true): RepoSettings {
  const notify = useStore((s) => s.notify);
  const [state, setState] = useState<{
    config: ShellieConfig | null;
    sources: Record<OverrideKey, ConfigSource> | null;
    file: Partial<RepoOverrides>;
    fileError: string | null;
    pageUnread: boolean;
    fromProject: boolean;
    project: PageSettings | null;
    commandsWait: OverrideKey[];
  }>({
    config: null,
    sources: null,
    file: {},
    fileError: null,
    pageUnread: false,
    fromProject: false,
    project: null,
    commandsWait: [],
  });
  const go = useStore((s) => s.go);
  const connectionId = useStore(
    (s) => s.repos.find((r) => r.id === repoId)?.connectionId ?? null,
  );
  const project = useStore(
    (s) => s.connections.find((c) => c.id === connectionId)?.project ?? null,
  );
  const brain = projectBrainOf(useActiveBrains(), connectionId, project);

  const reload = useCallback(async () => {
    const result = await tryInvoke(
      () => api().invoke('repos:config', repoId),
      notify,
    );
    if (result)
      setState({
        config: shownConfig(result),
        sources: result.sources,
        file: result.file,
        fileError: result.fileError,
        pageUnread: !!result.pageUnread,
        fromProject: !!result.page,
        project: result.page?.settings ?? null,
        commandsWait: result.page?.waits ?? [],
      });
  }, [repoId, notify]);

  useEffect(() => {
    if (!enabled) return;
    void reload();
    return api().on('repos:changed', (repos) => {
      // The repo was just removed (#531): the page unmounts next, nothing to reload.
      if (repos.some((r) => r.id === repoId)) void reload();
    });
  }, [enabled, reload, repoId]);

  const set = useCallback(
    async <K extends OverrideKey>(key: K, value: RepoOverrides[K] | null) => {
      const ok = await tryInvoke(
        () => api().invoke('repos:setOverride', repoId, key, value),
        notify,
      );
      if (ok) await reload();
    },
    [repoId, notify, reload],
  );

  const brainId = brain?.id;
  return {
    ...state,
    openCard: brainId
      ? () => go({ kind: 'brain', brainId, focus: 'project', repoId })
      : null,
    set,
    reload,
  };
}

/** SettingRow props for a `.shellie.yml` key: the blue bar off the default, Reset only for your override. */
export function yamlRow(settings: RepoSettings, key: OverrideKey) {
  const source = settings.sources?.[key];
  if (!source) return { source: 'app' as const };
  return {
    source,
    modified: source !== 'default',
    onReset:
      source === 'override' ? () => void settings.set(key, null) : undefined,
  };
}
