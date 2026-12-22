/**
 * A registered repository's page in its project's brain, matched by the remote identity of its folder: the page the
 * settings move writes to, and the settings every config load reads. Cheap: the remote comes through main's remote
 * cache (no git while the folder's git settings file is unchanged), the pages are plain file reads.
 */
import {
  isPageNameOf,
  mayHaveSettings,
  PROJECT_PAGE,
  readRepositoryPage,
  repositoryDisplayName,
  repositoryPageStem,
  type PageSettings,
  type RepositoryFacts,
} from '../../shared/projectPages';
import { remoteIdentity } from '../../shared/remoteIdentity';
import type { Repo } from '../../shared/types';
import {
  identityOfPageText,
  readShelliePages,
  type ShelliePages,
} from '../brain/project/pages';
import { sameName } from './projectTracker';
import {
  readRemote,
  REMOTE_LATE,
  REMOTE_UNREAD,
  type RemoteUrl,
} from './remotes';
import { sleep } from '../async';
import { pageIdentityOf } from './repoint';

/** How a brain folder's pages are read: `readShelliePages`, or a read several repositories share. */
export type ReadPages = (dir: string) => Promise<ShelliePages>;

/** How long `PagesShare` keeps a read: the asks of one moment. */
const PAGES_SHARED_MS = 250;

/**
 * One read of a brain's pages for the asks that come together (each repository card asks for itself). `clear` when the
 * brain changed: the next ask reads it as it is then. Only for what is shown, never for a write or an accept.
 */
export class PagesShare {
  private readonly kept = new Map<
    string,
    { at: number; pages: Promise<ShelliePages> }
  >();

  constructor(
    private readonly from: ReadPages = readShelliePages,
    private readonly now: () => number = Date.now,
  ) {}

  readonly read: ReadPages = (dir) => {
    const hit = this.kept.get(dir);
    if (hit && this.now() - hit.at < PAGES_SHARED_MS) return hit.pages;
    const entry = { at: this.now(), pages: this.from(dir) };
    this.kept.set(dir, entry);
    entry.pages.catch(() => {
      if (this.kept.get(dir) === entry) this.kept.delete(dir);
    });
    return entry.pages;
  };

  clear(): void {
    this.kept.clear();
  }
}

export type RepositoryPage = {
  /** `wiki/shellie-repo-<name>.md`. */
  rel: string;
  text: string;
  facts: RepositoryFacts;
};

/**
 * The page in the brain at `dir` whose address is the folder's remote (the first by path when several are); for a
 * fork the person confirmed (`acceptedRemote`), the page whose repository has its name. Null when the folder's remote
 * cannot be read or no page fits.
 */
export async function repositoryPageOf(
  repo: Repo,
  dir: string,
  remoteUrl: RemoteUrl,
  pages: ReadPages = readShelliePages,
): Promise<RepositoryPage | null> {
  const remote = await readRemote({ remoteUrl }, repo.path);
  if (!remote.ok) return null;
  const read = await pages(dir);
  const byIdentity = pagesByIdentity(read);
  const page = byIdentity.get(remote.identity);
  if (page) return page;
  if (repo.acceptedRemote !== remote.identity) return null;
  const named = pageIdentityOf(read.repositories.values(), repo.name);
  return named ? (byIdentity.get(named) ?? null) : null;
}

/** The pages read once, parsed once: a shared read (`PagesShare`) is asked by every repository card. */
const parsedPages = new WeakMap<ShelliePages, Map<string, RepositoryPage>>();

/** The readable repository pages by the identity of their address, the first by path when several have one. */
function pagesByIdentity(pages: ShelliePages): Map<string, RepositoryPage> {
  const kept = parsedPages.get(pages);
  if (kept) return kept;
  const byIdentity = new Map<string, RepositoryPage>();
  for (const [rel, text] of pages.repositories) {
    const read = readRepositoryPage(text);
    if (!read.ok) continue;
    const identity = remoteIdentity(read.facts.address);
    if (identity && !byIdentity.has(identity))
      byIdentity.set(identity, { rel, text, facts: read.facts });
  }
  parsedPages.set(pages, byIdentity);
  return byIdentity;
}

/** The settings may be on a page Shellie could not read: a plain sentence that names the repository and says why. */
export type PageUnread = { unreadable: string };

/** What the project says of a repository's settings: the settings, none (null), or that they could not be read. */
export type PageSettingsRead = PageSettings | null | PageUnread;

export const isPageUnread = (r: PageSettingsRead): r is PageUnread =>
  r !== null && 'unreadable' in r;

/** A page that has settings, or that may have them and could not be read (`why`, a sentence). */
type Candidate = {
  rel: string;
  /** Null when the page's address cannot be read. */
  identity: string | null;
  settings: PageSettings | null;
  why: string | null;
};

/** The identity of a page's address, also from the text of a page whose front matter is broken. */
function identityOfBroken(text: string): string | null {
  const read = identityOfPageText(text);
  if (read) return read;
  const line = /^address:[ \t]*["']?([^\s"']+)/m.exec(text)?.[1];
  return line ? remoteIdentity(line) : null;
}

const parsedCandidates = new WeakMap<ShelliePages, Candidate[]>();

/** Every repository page, in path order, with its settings or why they cannot be read; parsed once per read. */
function candidatesOf(pages: ShelliePages): Candidate[] {
  const kept = parsedCandidates.get(pages);
  if (kept) return kept;
  const out = parseCandidates(pages);
  parsedCandidates.set(pages, out);
  return out;
}

function parseCandidates(pages: ShelliePages): Candidate[] {
  const out: Candidate[] = [];
  for (const [rel, text] of pages.repositories) {
    const read = readRepositoryPage(text);
    if (read.ok)
      out.push({
        rel,
        identity: remoteIdentity(read.facts.address),
        settings: read.facts.settings,
        why: null,
      });
    else
      out.push({
        rel,
        identity: identityOfBroken(text),
        settings: null,
        why: mayHaveSettings(text)
          ? (read.problems[0]?.message ?? 'Its page cannot be read.')
          : null,
      });
  }
  for (const rel of pages.unread ?? [])
    if (rel !== PROJECT_PAGE)
      out.push({
        rel,
        identity: null,
        settings: null,
        why: 'Its page could not be opened.',
      });
  return out.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
}

/**
 * `EffectiveConfigDeps.pageSettings`: the settings on the repository's page in the brain of its connection; null for
 * a repository with no project, a project with no brain here, or no page with settings. When the repository's page
 * does not fit its form or cannot be opened, that is said (`PageUnread`): its `.shellie.yml` must not take over then.
 * When it cannot be told whether it has a page (the brain's folder or the repository's remote cannot be read), it is
 * said only for a repository this computer saw with settings (`Repo.pageSettingsSeen`); any other reads its file as
 * before. The pages are read first: without settings on any of them no git runs.
 */
export function pageSettingsOf(d: {
  brainDirOf: (connectionId: string) => string | null;
  remoteUrl: RemoteUrl;
  pages?: ReadPages;
  /** How long a remote may take (`readRemote`). */
  timeoutMs?: number;
  /** The remotes earlier reads found; shared by the readers of one app, so what one learned helps the others. */
  known?: KnownRemotes;
  /** `RepoRegistry.setPageSeen`: the page's `copy` list when it has settings, null when it is sure there are none. */
  seen?: (repo: Repo, copy: string[] | null) => Promise<unknown>;
  /** How long to wait before reading the pages once more when a page that had settings is gone (`AGAIN_MS`). */
  againMs?: number;
}): (repo: Repo) => Promise<PageSettingsRead> {
  const known = d.known ?? new KnownRemotes();
  const againMs = d.againMs ?? AGAIN_MS;
  return async (repo) => {
    const first = await readOnce(repo, false);
    if (first !== AGAIN) return first;
    // git may be replacing the page in a sync: one more read after a moment, past `PagesShare`'s shared read.
    await sleep(againMs);
    const last = await readOnce(repo, true);
    return last === AGAIN ? null : last;
  };
  /** One read; `AGAIN` instead of none for a repository that had settings, unless `last`. */
  async function readOnce(
    repo: Repo,
    last: boolean,
  ): Promise<PageSettingsRead | typeof AGAIN> {
    const dir = repo.connectionId ? d.brainDirOf(repo.connectionId) : null;
    if (!dir) return null;
    const unread = (why: string): PageUnread => ({
      unreadable: `Shellie could not read ${repo.name}'s settings in the project. ${why}`,
    });
    const marked = repo.pageSettingsSeen !== undefined;
    /** Told apart from a page only when this computer knows it had settings. */
    const unsure = (why: string) => (marked ? unread(why) : null);
    // A record that cannot be written now is written by a next read.
    const remember = async (copy: string[] | null) => {
      if (copy !== null || marked)
        await d.seen?.(repo, copy).catch(() => undefined);
    };
    const pages = await (d.pages ?? readShelliePages)(dir).catch(() => null);
    if (!pages || pages.folderUnread)
      return unsure("The brain's pages could not be opened.");
    const all = candidatesOf(pages);
    if (!all.some((c) => c.settings || c.why)) {
      if (marked && !last) return AGAIN;
      await remember(null);
      return null;
    }

    const remote = await readRemote(
      { remoteUrl: d.remoteUrl, timeoutMs: d.timeoutMs },
      repo.path,
    );
    if (remote.ok) known.identities.set(keyOf(repo), remote.identity);
    // The folder has no remote, or one no page can have: no page is its. Only a read that failed leaves it open.
    else if (remote.reason !== REMOTE_UNREAD && remote.reason !== REMOTE_LATE) {
      await remember(null);
      return null;
    }
    const identity = remote.ok
      ? remote.identity
      : (known.identities.get(keyOf(repo)) ?? repo.acceptedRemote ?? null);
    if (identity === null) return unsure(remote.ok ? '' : remote.reason);

    const answer = async (c: Candidate): Promise<PageSettingsRead> => {
      if (c.why) return unread(c.why);
      if (c.settings) await remember(c.settings.copyFiles ?? []);
      else if (remote.ok) await remember(null);
      return c.settings;
    };
    const own = all.find((c) => c.identity === identity);
    if (own) return answer(own);
    if (repo.acceptedRemote === identity) {
      const named = all.filter(
        (c) =>
          c.identity !== null &&
          sameName(repositoryDisplayName(c.identity), repo.name),
      );
      if (new Set(named.map((c) => c.identity)).size === 1)
        return answer(named[0]);
    }
    // A page whose address cannot be read: this repository's when it has its name, or when it had settings and no
    // other page is its.
    const lost = all.find(
      (c) =>
        c.why !== null &&
        c.identity === null &&
        (isPageNameOf(identity, c.rel) ||
          marked ||
          (repo.acceptedRemote === identity &&
            endsWithName(repositoryPageStem(c.rel), repo.name))),
    );
    if (lost?.why) return unread(lost.why);
    if (marked && !last) return AGAIN;
    if (remote.ok) await remember(null);
    return null;
  }
}

/** A read of a repository that had settings found none: read once more before believing it. */
const AGAIN = Symbol('again');
/** Longer than `PAGES_SHARED_MS`, so the second read is a new one. */
const AGAIN_MS = 300;

/** `acme-my-api` ends with the repository name `my-api`. */
const endsWithName = (stem: string, name: string) =>
  `-${stem}`.toLowerCase().endsWith(`-${name}`.toLowerCase());

const keyOf = (repo: Repo) => `${repo.id}\0${repo.path}`;

/** The last good remote of each repository, kept in memory. */
export class KnownRemotes {
  readonly identities = new Map<string, string>();
}
