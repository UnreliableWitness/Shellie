/**
 * A repository's `.shellie.yml` settings on its page in the project: the move (the file's fields written to the page
 * once) and the card's save of them. Both are the page's own save (one commit, made as the person), and both accept
 * the commands they wrote on this computer: the person saw them.
 */
import { errorMessage } from '../../../shared/errors';
import { fieldOf } from './pages';
import type { RepositorySettings } from '../../../shared/commandsReview';
import { SETTINGS_KEYS, type PageSettings } from '../../../shared/projectPages';
import {
  PAGE_FIELD,
  pageCommandsOf,
  type OverrideKey,
  type PageCommands,
} from '../../../shared/repoConfig';
import type { Repo, RepoOverrides } from '../../../shared/types';
import type { GitClient } from '../../services/GitClient';
import {
  loadShellieFile,
  ShellieConfigError,
} from '../../services/ShellieConfig';
import {
  repositoryPageOf,
  type RepositoryPage,
} from '../../projects/pageSettings';
import type { RemoteUrl } from '../../projects/remotes';
import { PageSettingsSchema, sameExact, saveProjectPages } from './accept';

export type SettingsDeps = {
  repo: (id: string) => Repo | undefined;
  /** The connection's brain (the one its tasks use); `ready`: its skills can describe the project. Null: none here. */
  brainOf: (
    connectionId: string,
  ) => { id: string; path: string; name: string; ready: boolean } | null;
  git: Pick<GitClient, 'run'>;
  /** Main's cached remote reads. */
  remoteUrl: RemoteUrl;
  load?: typeof loadShellieFile;
  /** `RepoRegistry.acceptCommands`. */
  accept: (repoId: string, commands: PageCommands) => Promise<unknown>;
  /** The brain changed (`brain:changed`). */
  saved?: (brainId: string) => void;
  now?: () => Date;
};

export type SettingsResult = { ok: true } | { ok: false; reason: string };

/** The page fields for the keys `.shellie.yml` sets (`fileKeys`), with the values it gives (`file`); never defaults. */
export function settingsFromFile(
  fileKeys: ReadonlySet<OverrideKey>,
  file: Partial<RepoOverrides>,
): PageSettings {
  const out: Record<string, unknown> = {};
  for (const k of fileKeys)
    if (file[k] !== undefined && file[k] !== 'auto')
      out[PAGE_FIELD[k]] = file[k];
  return out as PageSettings;
}

type Target = {
  repo: Repo;
  brain: NonNullable<ReturnType<SettingsDeps['brainOf']>>;
  page: RepositoryPage;
};

/** The repository, its project's brain and its page there, or why there is none to write to. */
async function targetOf(
  d: SettingsDeps,
  connectionId: unknown,
  repoId: unknown,
): Promise<Target | string> {
  const repo = typeof repoId === 'string' ? d.repo(repoId) : undefined;
  if (!repo) return 'This repository is no longer in Shellie.';
  if (repo.connectionId === null || repo.connectionId !== connectionId)
    return `${repo.name} belongs to another project on this computer.`;
  const brain = d.brainOf(repo.connectionId);
  if (!brain) return 'This project has no brain on this computer.';
  if (!brain.ready)
    return 'Update skills to describe the project in this brain.';
  const page = await repositoryPageOf(repo, brain.path, d.remoteUrl);
  if (!page) return `${repo.name} has no page in the project’s brain.`;
  return { repo, brain, page };
}

/** The page's save with these settings: the other fields as the page has them now, the settings merged from `base`. */
async function write(
  d: SettingsDeps,
  t: Target,
  base: PageSettings | null,
  next: PageSettings | null,
): Promise<SettingsResult> {
  const summary = fieldOf(t.page.text, 'summary');
  try {
    await saveProjectPages(
      t.brain.path,
      d.git,
      t.brain.name,
      {
        repositories: [
          {
            name: fieldOf(t.page.text, 'title') || t.repo.name,
            label: t.repo.name,
            path: t.page.rel,
            summary,
            summaryBase: summary,
            facts: { ...t.page.facts, settings: next },
            base: { ...t.page.facts, settings: base },
          },
        ],
      },
      (d.now ?? (() => new Date()))(),
    );
  } catch (e) {
    return { ok: false, reason: errorMessage(e) };
  }
  try {
    // What this person wrote; a colleague's field kept by the merge is theirs to accept. Before the brain is said to
    // have changed, so that no screen asks for a yes in between.
    await d.accept(t.repo.id, pageCommandsOf(next ?? {}));
  } finally {
    d.saved?.(t.brain.id);
  }
  return { ok: true };
}

/**
 * "Move .shellie.yml into the project": the fields the repository's `.shellie.yml` sets (not the defaults) on its
 * page. Refused when the page has settings already, the file is missing, does not parse (its error) or sets nothing,
 * or no longer sets what the person saw (`seen`, the preview's fields).
 */
export async function moveSettings(
  d: SettingsDeps,
  connectionId: unknown,
  repoId: unknown,
  seen?: unknown,
): Promise<SettingsResult> {
  const t = await targetOf(d, connectionId, repoId);
  if (typeof t === 'string') return { ok: false, reason: t };
  const name = t.repo.name;
  if (t.page.facts.settings !== null)
    return {
      ok: false,
      reason: `${name}'s page in the project has settings already.`,
    };
  let loaded: Awaited<ReturnType<typeof loadShellieFile>>;
  try {
    loaded = await (d.load ?? loadShellieFile)(t.repo.path);
  } catch (e) {
    if (e instanceof ShellieConfigError)
      return { ok: false, reason: e.message };
    return { ok: false, reason: errorMessage(e) };
  }
  if (!loaded.config.found)
    return { ok: false, reason: `${name} has no .shellie.yml to move.` };
  const settings = settingsFromFile(loaded.fileKeys, loaded.file);
  if (Object.keys(settings).length === 0)
    return {
      ok: false,
      reason: `${name}’s .shellie.yml sets nothing to move.`,
    };
  if (seen !== undefined && !sameExact(settings, seen))
    return {
      ok: false,
      reason: `${name}'s .shellie.yml changed. Look again.`,
    };
  return write(d, t, null, settings);
}

/**
 * What a repository's card shows of its settings: the page's, what its `.shellie.yml` sets, and where the two differ.
 * Null when there is no page to keep them on, or `brainId` is not the brain this computer reads them from.
 */
export async function repositorySettings(
  d: SettingsDeps,
  connectionId: unknown,
  repoId: unknown,
  brainId: unknown,
): Promise<RepositorySettings | null> {
  const t = await targetOf(d, connectionId, repoId);
  if (typeof t === 'string' || t.brain.id !== brainId) return null;
  const page = t.page.facts.settings;
  let file: RepositorySettings['file'];
  try {
    const loaded = await (d.load ?? loadShellieFile)(t.repo.path);
    file = loaded.config.found
      ? {
          state: 'found',
          settings: settingsFromFile(loaded.fileKeys, loaded.file),
        }
      : { state: 'none' };
  } catch (e) {
    file = { state: 'broken', error: errorMessage(e) };
  }
  return {
    page,
    file,
    differs:
      page && file.state === 'found'
        ? SETTINGS_KEYS.filter((k) => !sameExact(page[k], file.settings[k]))
        : [],
  };
}

/**
 * The card's save of a repository's settings: `base` as the card showed them, `next` as the person left them. Merged
 * per field with what the page has now (run commands per run); a field both changed differently refuses.
 */
export async function saveSettings(
  d: SettingsDeps,
  connectionId: unknown,
  repoId: unknown,
  base: unknown,
  next: unknown,
): Promise<SettingsResult> {
  const b = PageSettingsSchema.nullable().safeParse(base);
  const n = PageSettingsSchema.safeParse(next);
  if (!b.success || !n.success)
    return { ok: false, reason: 'The settings to save could not be read.' };
  const t = await targetOf(d, connectionId, repoId);
  if (typeof t === 'string') return { ok: false, reason: t };
  const empty = (s: PageSettings | null) =>
    s === null || Object.keys(s).length === 0 ? null : s;
  return write(d, t, empty(b.data), empty(n.data));
}
