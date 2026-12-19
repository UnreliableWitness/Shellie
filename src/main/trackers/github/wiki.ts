import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { BotWikiPage } from '../../../shared/botTracker';
import { isGitAuthFailure } from '../../../shared/gitAuth';
import { pathExists, removeTree } from '../../fsRetry';
import { extraHeaderEnv } from '../../services/gitAuth';
import {
  GitError,
  GitTimeoutError,
  type GitClient,
} from '../../services/GitClient';
import type { TrackerWiki, WikiPart } from '../Tracker';
import { TrackerError, TrackerNoWikiPages } from '../TrackerError';
import type { GitHubClient } from './GitHubClient';
import type { GitHubScope } from './items';
import { BOT_TAGGER_EMAIL } from './refs';

/**
 * The wiki part for GitHub. A GitHub wiki has no API: it is a git repository beside the repository it belongs to
 * (`<repo>.wiki.git`). Shellie keeps a clone of each under its data folder, brings it to the remote's state before
 * it reads or saves, and saves by commit and push. A push the remote rejects is a conflict, as an old ETag is.
 * A wiki's id is its repository's name.
 *
 * Pages are read from, and written to, git's objects and not the checked out files: what is read is what the remote
 * has, byte for byte, whatever the machine's line endings and file names do.
 */

/** Where the clones are and how git signs in. */
export type WikiClones = {
  git: Pick<GitClient, 'run'>;
  /** The folder the clones go in: `<dir>/<owner>/<repo>`. */
  dir: string;
  token: () => Promise<string>;
  /** For tests: the wiki's remote, by repository name. */
  remoteUrl?: (repo: string) => string;
  now?: () => number;
};

/**
 * Reads this soon after a fetch use what it brought: a run reads every page in one go, a request each. A save
 * always fetches first.
 */
const FRESH_MS = 10_000;
/** A hung network ends here; a wiki is small. */
const REMOTE_TIMEOUT_MS = 120_000;

/** A page's file in the clone. */
type PageFile = { path: string; file: string; blob: string };
/** The wiki as the remote had it at the last fetch: its pages by `keyOf` their path. */
type Fetched = { at: number; pages: Map<string, PageFile> };

const EXT = /\.(?:md|markdown)$/i;

/** `Folder/My-Page.md` → `/Folder/My Page`: GitHub shows a name's hyphens as spaces. Folders stay as they are. */
export function pagePathOf(file: string): string {
  const { dir, base } = path.posix.parse(file);
  const name = base.replace(EXT, '').replaceAll('-', ' ');
  return dir ? `/${dir}/${name}` : `/${name}`;
}

/** The file a new page goes in: `/Folder/My Page` → `Folder/My-Page.md`. */
export function pageFileOf(pagePath: string): string {
  const { dir, base } = path.posix.parse(pagePath.replace(/^\/+/, ''));
  const file = `${base.replaceAll(' ', '-')}.md`;
  return dir ? `${dir}/${file}` : file;
}

/**
 * What makes two page paths the same page: GitHub does not tell a space from a hyphen, and names that differ in
 * case or Unicode form alone cannot both be checked out on Windows and macOS.
 */
const keyOf = (pagePath: string): string =>
  pageFileOf(pagePath).normalize('NFC').toLowerCase();

/** One clone, for every tracker that uses it: its queue, and what its last fetch brought. */
type Clone = { tail: Promise<unknown>; fetched: Fetched | null };
const clones = new Map<string, Clone>();

/** Runs `fn` after every earlier call on the same clone has settled: a save and a fetch never meet in one folder. */
function inTurn<T>(dir: string, fn: (clone: Clone) => Promise<T>): Promise<T> {
  const key = path.resolve(dir).toLowerCase();
  let clone = clones.get(key);
  if (!clone) {
    clone = { tail: Promise.resolve(), fetched: null };
    clones.set(key, clone);
  }
  const mine = clone;
  const run = mine.tail.then(() => fn(mine));
  mine.tail = run.catch(() => undefined);
  return run;
}

const NOT_FOUND =
  /repository not found|repository '[^']*' (?:not found|does not exist)/i;
const NO_PERMISSION = /permission to .* denied|write access .* not granted/i;
const NETWORK =
  /could not resolve|unable to access 'https?:|connection (?:timed out|refused|reset)|failed to connect|early eof|rpc failed|hung up unexpectedly/i;
/** The remote moved since the fetch. Not `[remote rejected]`: a push the remote never takes is no conflict. */
const PUSH_LOST =
  /! \[rejected\]|non-fast-forward|fetch first|cannot lock ref/i;

/** Whether git failed because of the remote, or could not run at all: a new clone would not help. */
const isOutside = (e: unknown): boolean =>
  e instanceof GitTimeoutError ||
  (e instanceof GitError &&
    (e.code === null ||
      isGitAuthFailure(e.stderr) ||
      [NOT_FOUND, NO_PERMISSION, NETWORK].some((re) => re.test(e.stderr))));

export function githubWiki(
  client: GitHubClient,
  scope: Pick<GitHubScope, 'owner' | 'repos'>,
  me: () => Promise<string>,
  clonesAt: WikiClones,
): WikiPart {
  const { owner } = scope;
  const now = clonesAt.now ?? Date.now;
  const remoteUrl =
    clonesAt.remoteUrl ??
    ((repo: string) => `https://github.com/${owner}/${repo}.wiki.git`);

  const hasWiki = async (repo: string): Promise<boolean> =>
    (
      await client.rest<{ has_wiki?: boolean }>(
        'GET',
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
      )
    ).has_wiki === true;

  const pageUrl = (repo: string, file: string): string =>
    `https://github.com/${owner}/${repo}/wiki/${encodeURIComponent(
      path.posix.basename(file).replace(EXT, '').replaceAll(' ', '-'),
    )}`;

  /** A wiki's clone folder; a name that is no repository's never becomes a path. */
  const dirOf = (repo: string): string => {
    if (!/^[\w.-]+$/.test(repo) || /^\.+$/.test(repo))
      throw new TrackerError('not-found', 'GitHub has no such wiki.');
    return path.join(clonesAt.dir, owner, repo);
  };

  /** GitHub answers for a wiki without pages as for one that is not there: the API tells them apart. */
  const missing = async (repo: string): Promise<TrackerError> =>
    (await hasWiki(repo))
      ? new TrackerNoWikiPages("This repository's wiki has no pages yet.")
      : new TrackerNoWikiPages("This repository's wiki is switched off.");

  /** A failed git command as the tracker says it. */
  const explain = async (repo: string, e: unknown): Promise<unknown> => {
    if (e instanceof GitTimeoutError)
      return new TrackerError(
        'unreachable',
        'GitHub did not answer in time. Try again.',
      );
    if (!(e instanceof GitError)) return e;
    if (NOT_FOUND.test(e.stderr)) return missing(repo);
    // Not a bad token: the connection keeps its status, as for a 403 from the API.
    if (NO_PERMISSION.test(e.stderr))
      return new TrackerError(
        'http',
        "This GitHub sign-in may not change the repository's wiki.",
        403,
      );
    if (isGitAuthFailure(e.stderr))
      return new TrackerError(
        'unauthorized',
        'GitHub rejected the token. Sign in again.',
      );
    if (NETWORK.test(e.stderr))
      return new TrackerError(
        'unreachable',
        'Could not reach GitHub. Check your connection and try again.',
      );
    return new TrackerError(
      'http',
      `Git could not use the repository's wiki: ${e.stderr.trim()}`,
    );
  };

  /** Git in the clone itself. The folders are named, so a broken clone never leads git to a repository around it. */
  const inClone = (
    dir: string,
    args: string[],
    o: { input?: string; env?: Record<string, string> } = {},
  ) =>
    clonesAt.git.run(dir, args, {
      ...(o.input !== undefined && { input: o.input }),
      env: {
        ...o.env,
        LC_ALL: 'C',
        GIT_DIR: path.join(dir, '.git'),
        GIT_WORK_TREE: dir,
      },
    });

  /** Git that talks to the remote: with the connection's token and no other sign-in, and never a question. */
  const remote = async (
    cwd: string,
    args: string[],
    env: Record<string, string> = {},
  ) =>
    clonesAt.git.run(cwd, ['-c', 'credential.helper=', ...args], {
      timeoutMs: REMOTE_TIMEOUT_MS,
      env: {
        ...extraHeaderEnv(
          `https://github.com/${owner}/`,
          await clonesAt.token(),
          undefined,
          'x-access-token',
        ),
        ...env,
        LC_ALL: 'C',
        GCM_INTERACTIVE: 'never',
      },
    });
  const remoteInClone = (dir: string, args: string[]) =>
    remote(dir, args, {
      GIT_DIR: path.join(dir, '.git'),
      GIT_WORK_TREE: dir,
    });

  const HEAD = 'refs/remotes/origin/HEAD';

  const readPages = async (dir: string): Promise<Fetched['pages']> => {
    const out = await inClone(dir, ['ls-tree', '-r', '-z', HEAD]);
    const pages: Fetched['pages'] = new Map();
    for (const line of out.split('\0')) {
      // A link or a submodule is no page.
      const m = /^100\d{3} blob ([0-9a-f]+)\t([\s\S]+)$/.exec(line);
      if (!m || !EXT.test(m[2])) continue;
      const pagePath = pagePathOf(m[2]);
      const key = keyOf(pagePath);
      // Two files GitHub shows as one page: the first is the page, for a read and a save alike.
      if (!pages.has(key))
        pages.set(key, { path: pagePath, file: m[2], blob: m[1] });
    }
    return pages;
  };

  /** Brings the clone to what the remote has, whatever state it was in; makes it when there is none. */
  const sync = async (
    clone: Clone,
    repo: string,
    dir: string,
  ): Promise<Fetched> => {
    clone.fetched = null;
    const at = now();
    if (await pathExists(path.join(dir, '.git'))) {
      try {
        await remoteInClone(dir, ['fetch', '--quiet', '--prune', 'origin']);
        await inClone(dir, ['reset', '--quiet', '--hard', HEAD]);
        return (clone.fetched = { at, pages: await readPages(dir) });
      } catch (e) {
        if (!(e instanceof GitError) || isOutside(e))
          throw await explain(repo, e);
        // The clone is broken: it holds nothing of its own, so it is made again.
      }
    }
    await removeTree(dir);
    const parent = path.dirname(dir);
    await fs.mkdir(parent, { recursive: true });
    try {
      await remote(parent, [
        'clone',
        '--quiet',
        '-c',
        'core.autocrlf=false',
        '-c',
        'core.longpaths=true',
        // A link in the wiki is a small file here, never a way out of the folder.
        '-c',
        'core.symlinks=false',
        remoteUrl(repo),
        dir,
      ]);
    } catch (e) {
      throw await explain(repo, e);
    }
    // A remote without a single commit can be cloned; it has no pages either.
    const some = await inClone(dir, [
      'rev-parse',
      '--verify',
      '--quiet',
      `${HEAD}^{commit}`,
    ]).catch(() => null);
    if (some === null) throw await missing(repo);
    return (clone.fetched = { at, pages: await readPages(dir) });
  };

  /** The wiki for a read: as the last fetch left it when that was just now, else fetched. */
  const pagesNow = async (clone: Clone, repo: string, dir: string) => {
    const f = clone.fetched;
    const age = f ? now() - f.at : Infinity;
    return (f && age >= 0 && age < FRESH_MS ? f : await sync(clone, repo, dir))
      .pages;
  };

  return {
    async wikis() {
      const found = await Promise.all(
        (await scope.repos()).map(async (repo): Promise<TrackerWiki | null> => {
          try {
            if (!(await hasWiki(repo))) return null;
          } catch (e) {
            // A repository that is gone takes no other's wiki away.
            if (e instanceof TrackerError && e.kind === 'not-found')
              return null;
            throw e;
          }
          return {
            id: repo,
            name: `${repo} wiki`,
            type: 'codeWiki',
            repositoryId: repo,
            version: 'master',
            mappedPath: '/',
            gitUrl: remoteUrl(repo),
          };
        }),
      );
      return found.filter((w) => w !== null);
    },

    async wikiPages(_place, repo) {
      const dir = dirOf(repo);
      const pages = await inTurn(dir, (c) => pagesNow(c, repo, dir));
      return [...pages.values()].map((p) => ({
        path: p.path,
        gitItemPath: `/${p.file}`,
        isParent: false,
      }));
    },

    async wikiPage(_place, repo, pagePath): Promise<BotWikiPage | null> {
      const dir = dirOf(repo);
      return inTurn(dir, async (clone) => {
        const page = (await pagesNow(clone, repo, dir)).get(keyOf(pagePath));
        if (!page) return null;
        return {
          path: page.path,
          content: await inClone(dir, ['cat-file', 'blob', page.blob]),
          etag: page.blob,
          url: pageUrl(repo, page.file),
        };
      });
    },

    async saveWikiPage(_place, repo, pagePath, content, o) {
      const dir = dirOf(repo);
      if (!path.posix.basename(pagePath))
        throw new TrackerError('http', 'A wiki page needs a name.');
      const person = await me();
      return inTurn(dir, async (clone) => {
        const there = (await sync(clone, repo, dir)).pages.get(keyOf(pagePath));
        if ((there?.blob ?? null) !== o.etag) return { saved: false };
        const file = there?.file ?? pageFileOf(pagePath);
        const url = pageUrl(repo, file);
        try {
          const blob = (
            await inClone(dir, ['hash-object', '-w', '--stdin'], {
              input: content,
            })
          ).trim();
          // The page says this already: there is nothing to commit.
          if (blob === there?.blob) return { saved: true, url };
          await inClone(dir, ['update-index', '-z', '--index-info'], {
            input: `100644 ${blob}\t${file}\0`,
          });
          await inClone(
            dir,
            [
              'commit',
              '--quiet',
              '--no-verify',
              '--no-gpg-sign',
              '-m',
              o.comment,
            ],
            {
              env: {
                GIT_AUTHOR_NAME: person,
                GIT_AUTHOR_EMAIL: BOT_TAGGER_EMAIL,
                GIT_COMMITTER_NAME: person,
                GIT_COMMITTER_EMAIL: BOT_TAGGER_EMAIL,
              },
            },
          );
          const branch = (await inClone(dir, ['symbolic-ref', HEAD]))
            .trim()
            .replace(/^refs\/remotes\/origin\//, '');
          await remoteInClone(dir, [
            'push',
            '--quiet',
            '--no-verify',
            'origin',
            `HEAD:refs/heads/${branch}`,
          ]);
        } catch (e) {
          if (e instanceof GitError && PUSH_LOST.test(e.stderr)) {
            await sync(clone, repo, dir);
            return { saved: false };
          }
          throw await explain(repo, e);
        } finally {
          // The next read fetches: it sees the save, and what others saved around it.
          clone.fetched = null;
        }
        return { saved: true, url };
      });
    },
  };
}
