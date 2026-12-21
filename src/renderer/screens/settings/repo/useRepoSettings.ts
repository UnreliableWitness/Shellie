import { useCallback, useEffect, useState } from 'react';
import type { Channels } from '../../../../shared/ipc';
import type { ConfigSource, OverrideKey } from '../../../../shared/repoConfig';
import type { RepoOverrides, ShellieConfig } from '../../../../shared/types';
import { projectBrainOf } from '../../../../shared/brain';
import { api, tryInvoke } from '../../../api';
import { useActiveBrains } from '../../../hooks/useBrains';
import { useStore } from '../../../store';

export type RepoSettings = {
  /**
   * The effective config; null until the first load. A command field from the project holds the page's own value here,
   * never the one that may run on this computer until a person accepts the page's.
   */
  config: ShellieConfig | null;
  sources: Record<OverrideKey, ConfigSource> | null;
  file: Partial<RepoOverrides>;
  fileError: string | null;
  /** The settings come from the repository's page in the project; `.shellie.yml` is not read. */
  fromProject: boolean;
  /** The page's commands wait for a yes on this computer. */
  commandsWait: boolean;
  /** Opens the repository's card in the Project view; null when its project has no brain here. */
  openCard: (() => void) | null;
  /** Stores an override (null resets it to the file's or the default value). */
  set<K extends OverrideKey>(
    key: K,
    value: RepoOverrides[K] | null,
  ): Promise<void>;
  reload(): Promise<void>;
};

/** The config to show: the page's own commands where the page gives them, in place of the ones that may run here. */
function shownConfig({
  config,
  sources,
  page,
}: Channels['repos:config']['result']): ShellieConfig {
  if (!page) return config;
  const { setup, run, apm } = page.commands;
  return {
    ...config,
    ...(sources.setup === 'page' && setup !== null && { setup }),
    ...(sources.run === 'page' && run !== null && { run }),
    ...(sources.apm === 'page' && apm !== null && { apm }),
  };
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
    fromProject: boolean;
    commandsWait: boolean;
  }>({
    config: null,
    sources: null,
    file: {},
    fileError: null,
    fromProject: false,
    commandsWait: false,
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
        fromProject: !!result.page,
        commandsWait: !!result.page?.waits,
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
