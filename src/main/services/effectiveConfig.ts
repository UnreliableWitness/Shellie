import type {
  Repo,
  RepoOverrides,
  ShellieConfig,
  Task,
} from '../../shared/types';
import type { PageSettings } from '../../shared/projectPages';
import { isPageUnread, type PageSettingsRead } from '../projects/pageSettings';
import {
  mergeConfig,
  pageCommandsOf,
  pageConfig,
  type ConfigSource,
  type OverrideKey,
  type PageCommands,
} from '../../shared/repoConfig';
import { samePath } from '../paths';
import { targetBranch } from './azureRepos';
import {
  loadShellieFile,
  shellieDefaults,
  ShellieConfigError,
} from './ShellieConfig';

export type EffectiveConfig = ShellieConfig & {
  sources: Record<OverrideKey, ConfigSource>;
  /** The values `.shellie.yml` alone gives, for Settings' "file value" hints. */
  file: Partial<RepoOverrides>;
  /** Why the file or the project's page could not be read (lenient loads only); null when it was fine or absent. */
  fileError: string | null;
  /**
   * The repository's settings may be on a page of the project that could not be read (lenient loads only): the values
   * are Shellie's defaults with the overrides, and nothing may act on them as the repository's own.
   */
  pageUnread: boolean;
  /** The settings come from the repository's page in the project; `.shellie.yml` was not read. */
  fromPage: boolean;
  /** The commands the page gives (before any override), for the yes per computer; null when not from the page. */
  pageCommands: PageCommands | null;
  /** The settings as the page has them (before any override); null when not from the page. */
  page: PageSettings | null;
};

type EffectiveConfigDeps = {
  repos: () => Repo[];
  tasks: () => Task[];
  load?: typeof loadShellieFile;
  /**
   * The settings on the brain's repository page of `repo` (matched by remote identity); null when the page has none,
   * there is no page, or the repository has no project or brain here; `unreadable` when they may be there and could
   * not be read. Must be cheap: every config load asks.
   */
  pageSettings?: (repo: Repo) => PageSettingsRead | Promise<PageSettingsRead>;
};

/** The repository's settings in the project could not be read: `.shellie.yml` never takes over. A plain sentence. */
export class PageSettingsUnread extends Error {
  constructor(sentence: string) {
    super(sentence);
    this.name = 'PageSettingsUnread';
  }
}

/** The registered repo a path belongs to: its main checkout, or a task worktree (home or extra) of it. */
function repoFor(p: string, deps: EffectiveConfigDeps): Repo | undefined {
  const repos = deps.repos();
  const direct = repos.find((r) => samePath(r.path, p));
  if (direct) return direct;
  for (const t of deps.tasks()) {
    if (samePath(t.worktreePath, p))
      return repos.find((r) => r.id === t.repoId);
    const w = t.extraWorkspaces.find((x) => samePath(x.worktreePath, p));
    if (w) return repos.find((r) => r.id === w.repoId);
  }
  return undefined;
}

/**
 * `.shellie.yml` at `p` with the overrides of the repo it belongs to on top; an unknown path gets the file only.
 * A repository whose page in the project has settings reads the page instead, and its file is not read at all:
 * per field the override, then the page, then the defaults.
 * A broken file, and a page that cannot be read (`PageSettingsUnread`), throw unless `lenient` (Settings), which gets
 * the defaults plus overrides and the error message.
 */
export async function loadEffectiveConfig(
  p: string,
  deps: EffectiveConfigDeps,
  opts: { lenient?: boolean } = {},
): Promise<EffectiveConfig> {
  const repo = repoFor(p, deps);
  const settings =
    repo && deps.pageSettings ? await deps.pageSettings(repo) : null;
  if (settings && isPageUnread(settings)) {
    if (!opts.lenient) throw new PageSettingsUnread(settings.unreadable);
    const { config, sources } = mergeConfig(await shellieDefaults(p, false), {
      overrides: repo?.overrides ?? {},
      repoBase: null,
      fileKeys: new Set(),
    });
    return {
      ...config,
      sources,
      file: {},
      fileError: settings.unreadable,
      pageUnread: true,
      fromPage: false,
      pageCommands: null,
      page: null,
    };
  }
  if (settings) {
    const { config: base, keys } = pageConfig(
      settings,
      await shellieDefaults(p, true),
    );
    const { config, sources } = mergeConfig(base, {
      overrides: repo?.overrides ?? {},
      repoBase: null,
      fileKeys: keys,
      from: 'page',
    });
    return {
      ...config,
      sources,
      file: {},
      fileError: null,
      pageUnread: false,
      fromPage: true,
      pageCommands: pageCommandsOf(settings),
      page: settings,
    };
  }
  const load = deps.load ?? loadShellieFile;
  let loaded: Awaited<ReturnType<typeof loadShellieFile>>;
  let fileError: string | null = null;
  try {
    loaded = await load(p);
  } catch (e) {
    if (!opts.lenient || !(e instanceof ShellieConfigError)) throw e;
    fileError = e.message;
    loaded = {
      config: await shellieDefaults(p, true),
      fileKeys: new Set(),
      file: {},
    };
  }
  const { config, sources } = mergeConfig(loaded.config, {
    overrides: repo?.overrides ?? {},
    // The stored base is refreshed only for repos without a file; with one, the live default branch stands.
    repoBase: loaded.config.found ? null : (repo?.baseBranch ?? null),
    fileKeys: loaded.fileKeys,
  });
  return {
    ...config,
    sources,
    file: loaded.file,
    fileError,
    pageUnread: false,
    fromPage: false,
    pageCommands: null,
    page: null,
  };
}

/**
 * The base branch a repository's settings name, for those that read nothing else (bots, dreams, a dream's pull
 * request). A broken `.shellie.yml` gives the default as before; a page that cannot be read is a failure, unless this
 * computer's own override says the base.
 */
export async function configBaseOf(
  load: (p: string, o: { lenient: true }) => Promise<EffectiveConfig>,
  p: string,
): Promise<string> {
  const c = await load(p, { lenient: true });
  if (c.pageUnread && c.sources.base !== 'override')
    throw new PageSettingsUnread(c.fileError ?? '');
  return c.base;
}

/** The branch work of a repository goes into, as a task's pull request resolves it from its base; for bots and dreams. */
export const targetOf =
  (d: {
    configBase: (repoPath: string) => Promise<string>;
    git: { remotes: (cwd: string) => Promise<string[]> };
  }) =>
  async (repo: { path: string }): Promise<string> =>
    targetBranch(
      await d.configBase(repo.path),
      await d.git.remotes(repo.path).catch(() => []),
    );

/**
 * Reads a repository's `copy:` list by its main folder. While its settings in the project cannot be read, the page's
 * list as this computer last saw it (`Repo.pageSettingsSeen`) stands in, with this computer's own override added, so
 * an agent is never kept from fewer files; a repository with no such list fails with the reason, whatever its
 * override says. A `.shellie.yml` that cannot be read gives no entries of its own, as before.
 */
export const copyLists =
  (
    load: (p: string, o: { lenient: true }) => Promise<EffectiveConfig>,
    repos: () => Repo[],
  ) =>
  async (p: string): Promise<string[]> => {
    const c = await load(p, { lenient: true }).catch(() => null);
    if (c && !c.pageUnread) return c.copy;
    const repo = repos().find((r) => samePath(r.path, p));
    if (repo?.pageSettingsSeen)
      return [
        ...new Set([
          ...repo.pageSettingsSeen.copy,
          ...(repo.overrides.copy ?? []),
        ]),
      ];
    if (c) throw new PageSettingsUnread(c.fileError ?? '');
    return [];
  };
