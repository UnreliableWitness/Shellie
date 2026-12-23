import fs from 'node:fs/promises';
import path from 'node:path';
import type { BrainWiki, RefreshResult } from '../../shared/brain';
import { errorMessage } from '../../shared/errors';
import { isFile } from '../fsRetry';
import type { GitClient } from '../services/GitClient';
import { VIEWABLE, imageExt } from './convert/types';
import {
  ATTACHMENTS,
  formatOf,
  isInside,
  relativePicture,
  segments,
  walk,
  writeWikiCopy,
  type WikiRead,
} from './wikiCopy';

/** Env for git (the auth header), built by the caller from the connection's PAT. */
export type MirrorAuth = () => Promise<Record<string, string>>;

export type { RefreshResult };

/**
 * Config for every git call on the wiki checkout: it keeps LF whatever the machine's git says (Windows runners set
 * core.autocrlf=true), and deep wiki pages may go past Windows' 260-character path limit.
 */
const MIRROR_GIT = ['-c', 'core.autocrlf=false', '-c', 'core.longpaths=true'];

/** Sources are our files: LF everywhere, so a page hashes the same on every platform. */
export const toLf = (text: string) => text.replace(/\r\n/g, '\n');

function mirrorDir(brainDir: string): string {
  return path.join(brainDir, '.mirror');
}

/** '/' + the segments of the parts, no trailing or double slashes; '' for nothing. */
function joinPosix(...parts: string[]): string {
  const segs = parts.flatMap(segments);
  return segs.length ? '/' + segs.join('/') : '';
}

const stripMd = (p: string) => p.replace(/\.md$/i, '');

/** `rootGitItemPath` is the root page's file path from the pages list; unused for rootPath '/'. */
export function sparsePatterns(
  wiki: BrainWiki,
  rootGitItemPath = '',
): string[] {
  if (wiki.rootPath === '/') return [joinPosix(wiki.mappedPath, '**')];
  return [
    joinPosix(wiki.mappedPath, rootGitItemPath),
    joinPosix(wiki.mappedPath, stripMd(rootGitItemPath), '**'),
  ];
}

/** Wiki file or folder name to page name: '-' is a space, then percent-decoding. */
export function decodeName(name: string): string {
  try {
    return decodeURIComponent(name.replace(/-/g, ' '));
  } catch {
    return name;
  }
}

/**
 * Attachment links as Azure DevOps writes them: `](/.attachments/name.png)` (also without the leading slash,
 * and with the `=WxH` size suffix). Group 1 is the file name.
 */
const ATTACHMENT_LINK =
  /\]\(\/?\.attachments\/((?:[^()\s]|\([^()\s]*\))+)(?:\s+=\d*x\d*)?\)/g;

/** A decoded attachment file name that stays inside the folder on every platform, or null. */
function attachmentName(raw: string): string | null {
  let name: string;
  try {
    name = decodeURIComponent(raw);
  } catch {
    name = raw;
  }
  // eslint-disable-next-line no-control-regex
  if (/[/\\\u0000-\u001f]/.test(name) || name === '.' || name === '..')
    return null;
  return name;
}

/** The attachments a page links by file name: the viewable ones, and the others. */
function attachmentsOf(text: string): { names: string[]; other: string[] } {
  const names = new Set<string>();
  const other = new Set<string>();
  for (const m of text.matchAll(ATTACHMENT_LINK)) {
    const name = attachmentName(m[1]);
    if (!name) continue;
    if (VIEWABLE.has(imageExt(name))) names.add(name);
    else other.add(name);
  }
  return { names: [...names], other: [...other] };
}

/** Points a page's viewable attachment links at the copy in sources/wiki/.attachments, relative to the page. */
function relinkAttachments(text: string, depth: number): string {
  return text.replace(ATTACHMENT_LINK, (whole, raw: string) => {
    const name = attachmentName(raw);
    if (!name || !VIEWABLE.has(imageExt(name))) return whole;
    return `](${relativePicture(name, depth)})`;
  });
}

async function syncMirror(
  git: GitClient,
  brainDir: string,
  wiki: BrainWiki,
  rootGitItemPath: string,
  env: Record<string, string>,
): Promise<void> {
  const mirror = mirrorDir(brainDir);
  const cloned = await fs.stat(path.join(mirror, '.git')).then(
    () => true,
    () => false,
  );
  let sameRemote = false;
  if (cloned) {
    try {
      sameRemote =
        (
          await git.run(mirror, [...MIRROR_GIT, 'remote', 'get-url', 'origin'])
        ).trim() === wiki.gitUrl;
    } catch {
      sameRemote = false;
    }
  }
  if (cloned && sameRemote) {
    await git.run(
      mirror,
      [...MIRROR_GIT, 'fetch', '-q', 'origin', wiki.version],
      {
        env,
      },
    );
    await git.run(
      mirror,
      [...MIRROR_GIT, 'reset', '-q', '--hard', `origin/${wiki.version}`],
      {
        env,
      },
    );
    // The root page or mapped path may have changed since the last refresh.
    await git.run(
      mirror,
      [
        ...MIRROR_GIT,
        'sparse-checkout',
        'set',
        '--no-cone',
        ...sparsePatterns(wiki, rootGitItemPath),
      ],
      { env },
    );
    return;
  }
  await fs.rm(mirror, { recursive: true, force: true });
  try {
    await git.run(
      brainDir,
      [
        ...MIRROR_GIT,
        'clone',
        '-q',
        '--filter=blob:none',
        '--no-checkout',
        '--branch',
        wiki.version,
        wiki.gitUrl,
        '.mirror',
      ],
      { env },
    );
    await git.run(
      mirror,
      [
        ...MIRROR_GIT,
        'sparse-checkout',
        'set',
        '--no-cone',
        ...sparsePatterns(wiki, rootGitItemPath),
      ],
      { env },
    );
    await git.run(mirror, [...MIRROR_GIT, 'checkout', '-q', wiki.version], {
      env,
    });
  } catch (e) {
    await fs.rm(mirror, { recursive: true, force: true });
    throw e;
  }
}

/**
 * Reads the chosen subtree of an Azure DevOps wiki from its git repository, brought up to date in `.mirror`. Nothing
 * in the brain's own files changes here.
 */
async function readAzureWiki(
  git: GitClient,
  brainDir: string,
  wiki: BrainWiki,
  rootGitItemPath: string,
  auth: MirrorAuth,
  pageUrl: (gitItemPath: string) => string,
): Promise<WikiRead> {
  await syncMirror(git, brainDir, wiki, rootGitItemPath, await auth());

  const mirror = mirrorDir(brainDir);
  const wholeWiki = wiki.rootPath === '/';
  const folder = joinPosix(
    wiki.mappedPath,
    wholeWiki ? '' : stripMd(rootGitItemPath),
  );
  // Children keep the root page's folder name: Second-brain/Kick.md -> "Second brain/Kick.md".
  const relBase = wholeWiki ? folder : path.posix.dirname(folder);
  const rootFile = wholeWiki
    ? null
    : joinPosix(wiki.mappedPath, rootGitItemPath);

  // Repo-relative posix paths ('/'-prefixed) of every page in the subtree.
  const found = (await walk(path.join(mirror, ...segments(folder)))).map((r) =>
    joinPosix(folder, r),
  );
  if (rootFile && (await isFile(path.join(mirror, ...segments(rootFile)))))
    found.push(rootFile);

  const warnings: string[] = [];
  const wanted = new Set<string>();
  const unviewable = new Set<string>();
  const pages: WikiRead['pages'] = [];
  for (const gitItemPath of found) {
    const text = toLf(
      await fs.readFile(path.join(mirror, ...segments(gitItemPath)), 'utf8'),
    );
    const linked = attachmentsOf(text);
    for (const name of linked.names) wanted.add(name);
    for (const name of linked.other) unviewable.add(name);
    const names = (
      gitItemPath === rootFile
        ? [path.posix.basename(gitItemPath)]
        : segments(gitItemPath.slice(relBase.length))
    ).map(decodeName);
    pages.push({
      path: names,
      label: gitItemPath,
      sourceUrl: pageUrl(gitItemPath),
      text: relinkAttachments(text, names.length - 1),
    });
  }
  if (unviewable.size > 0) {
    const formats = new Set([...unviewable].map(formatOf));
    warnings.push(
      `Attachments in formats the agent cannot view are left as links (${[...formats].sort().join(', ')})`,
    );
  }
  // The pictures the pages link are checked out on demand.
  if (wanted.size > 0) {
    try {
      await git.run(
        mirror,
        [
          ...MIRROR_GIT,
          'sparse-checkout',
          'add',
          ...[...wanted].map((n) => joinPosix(wiki.mappedPath, ATTACHMENTS, n)),
        ],
        { env: await auth() },
      );
    } catch (e) {
      warnings.push(`Attachments could not be fetched: ${errorMessage(e)}`);
    }
  }

  const pictures = path.join(
    mirror,
    ...segments(joinPosix(wiki.mappedPath, ATTACHMENTS)),
  );
  return {
    pages,
    wanted,
    unviewable,
    warnings,
    picture: async (name) => {
      const file = path.join(pictures, name);
      return isInside(pictures, file)
        ? fs.readFile(file).catch(() => null)
        : null;
    },
  };
}

/** Mirrors the chosen wiki subtree into sources/wiki/ and commits what changed. Never throws. */
export async function refreshMirror(
  git: GitClient,
  brainDir: string,
  wiki: BrainWiki,
  rootGitItemPath: string,
  auth: MirrorAuth,
  pageUrl: (gitItemPath: string) => string,
  now: () => Date = () => new Date(),
): Promise<RefreshResult> {
  try {
    const read = await readAzureWiki(
      git,
      brainDir,
      wiki,
      rootGitItemPath,
      auth,
      pageUrl,
    );
    return await writeWikiCopy(git, brainDir, read, now);
  } catch (e) {
    return { ok: false, message: errorMessage(e) };
  }
}
