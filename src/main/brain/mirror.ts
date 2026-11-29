import fs from 'node:fs/promises';
import path from 'node:path';
import type { BrainWiki, RefreshResult } from '../../shared/brain';
import { errorMessage } from '../../shared/errors';
import { isFile } from '../fsRetry';
import type { GitClient } from '../services/GitClient';
import { withBrainGit } from './gitMutex';
import { PICTURE_FORMATS, VIEWABLE, imageExt } from './convert/types';
import {
  DROPPED_FILE,
  MIRROR_SOURCE,
  readDropped,
  writeDropped,
  type PictureDrop,
} from './pictures';
import { findSecrets } from './secrets';
import { parseSourceFrontmatter, renderSource, sha256 } from './sourceFile';
import { plural } from '../../shared/text';

/** Env for git (the auth header), built by the caller from the connection's PAT. */
export type MirrorAuth = () => Promise<Record<string, string>>;

export type { RefreshResult };

const WIKI_DIR = 'sources/wiki';
const ATTACHMENTS = '.attachments';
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

const segments = (posix: string) => posix.split('/').filter(Boolean);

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

/** Makes a decoded page name safe as one file or folder name on every platform. */
function safeSegment(name: string): string {
  const s = name
    // eslint-disable-next-line no-control-regex
    .replace(/[/\\\u0000-\u001f:?*"<>|]/g, '_')
    .replace(/[. ]+$/, '');
  return s === '' || s === '.' || s === '..' ? '_' : s;
}

/** Posix paths, relative to `dir`, of every .md file below it (not in .attachments or .git). */
async function walk(dir: string, rel = ''): Promise<string[]> {
  let entries;
  try {
    entries = await fs.readdir(path.join(dir, ...segments(rel)), {
      withFileTypes: true,
    });
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const e of entries) {
    const next = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) {
      if (e.name === '.attachments' || e.name === '.git') continue;
      out.push(...(await walk(dir, next)));
    } else if (e.name.toLowerCase().endsWith('.md')) out.push(next);
  }
  return out;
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

const formatOf = (name: string) => imageExt(name) || 'unknown';

/**
 * Writes the unviewable picture attachments (not a PDF or other document) as the mirror's drops in brain/pictures-dropped.json, keeping the acceptance of
 * those still linked (by file name) and dropping the key when there are none. Returns whether the file changed.
 */
async function recordDrops(
  brainDir: string,
  other: string[],
): Promise<boolean> {
  const before = (await readDropped(brainDir))[MIRROR_SOURCE];
  const accepted = new Map(
    (before?.dropped ?? []).map((d) => [d.where, d.accepted]),
  );
  const pictures = other.filter((n) => PICTURE_FORMATS.has(imageExt(n)));
  const dropped: PictureDrop[] = pictures.sort().map((name) => ({
    where: name,
    reason: `${formatOf(name).toUpperCase()} attachments cannot be viewed`,
    fix: 'Attach the picture to the wiki page as PNG',
    accepted: accepted.get(name) ?? null,
  }));
  const next = dropped.length ? { dropped, tiny: 0 } : undefined;
  if (JSON.stringify(before) === JSON.stringify(next)) return false;
  await writeDropped(brainDir, (f) => {
    const out = { ...f };
    if (next) out[MIRROR_SOURCE] = next;
    else delete out[MIRROR_SOURCE];
    return out;
  });
  return true;
}

/** A link destination that stays one link when the name has spaces or parentheses. */
const linkPath = (p: string) => (/[\s()]/.test(p) ? `<${p}>` : p);

/** Points a page's viewable attachment links at the copy in sources/wiki/.attachments, relative to the page. */
function relinkAttachments(text: string, depth: number): string {
  const up = '../'.repeat(depth);
  return text.replace(ATTACHMENT_LINK, (whole, raw: string) => {
    const name = attachmentName(raw);
    if (!name || !VIEWABLE.has(imageExt(name))) return whole;
    return `](${linkPath(`${up}${ATTACHMENTS}/${name}`)})`;
  });
}

async function pruneEmptyDirs(dir: string): Promise<void> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const sub = path.join(dir, e.name);
    await pruneEmptyDirs(sub);
    if ((await fs.readdir(sub)).length === 0) await fs.rmdir(sub);
  }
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

/** Copies the wanted attachments from the mirror into sources/wiki/.attachments and drops the rest. Returns how many files changed. */
async function syncAttachments(
  brainDir: string,
  wiki: BrainWiki,
  wanted: Set<string>,
  warnings: string[],
): Promise<number> {
  const target = path.join(brainDir, ...segments(WIKI_DIR), ATTACHMENTS);
  const mirrorAttachments = path.join(
    mirrorDir(brainDir),
    ...segments(joinPosix(wiki.mappedPath, ATTACHMENTS)),
  );
  const inside = (dir: string, file: string) =>
    path.resolve(file).startsWith(path.resolve(dir) + path.sep);
  let changes = 0;
  const missing: string[] = [];
  for (const name of wanted) {
    const src = path.join(mirrorAttachments, name);
    const dest = path.join(target, name);
    if (!inside(mirrorAttachments, src) || !inside(target, dest)) {
      missing.push(name);
      continue;
    }
    let data: Buffer;
    try {
      data = await fs.readFile(src);
    } catch {
      missing.push(name);
      continue;
    }
    const prev = await fs.readFile(dest).catch(() => null);
    if (prev && prev.equals(data)) continue;
    await fs.mkdir(target, { recursive: true });
    await fs.writeFile(dest, data);
    changes++;
  }
  let present: string[] = [];
  try {
    present = await fs.readdir(target);
  } catch {
    present = [];
  }
  for (const name of present) {
    if (wanted.has(name)) continue;
    await fs.rm(path.join(target, name), { recursive: true, force: true });
    changes++;
  }
  if (missing.length) {
    warnings.push(
      `${plural(missing.length, 'linked attachment')} not found in the wiki`,
    );
  }
  return changes;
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
    const found = (await walk(path.join(mirror, ...segments(folder)))).map(
      (r) => joinPosix(folder, r),
    );
    if (rootFile && (await isFile(path.join(mirror, ...segments(rootFile)))))
      found.push(rootFile);

    const wikiRoot = path.join(brainDir, ...segments(WIKI_DIR));
    const existing = new Map<string, string>(); // relative posix path -> sha256
    for (const rel of await walk(wikiRoot)) {
      const text = await fs.readFile(
        path.join(wikiRoot, ...segments(rel)),
        'utf8',
      );
      existing.set(rel, parseSourceFrontmatter(text)?.sha256 ?? '');
    }

    let added = 0;
    let changed = 0;
    const warnings: string[] = [];

    // The pictures the pages link: checked out on demand, copied beside the pages.
    const pages = new Map<string, string>(); // gitItemPath -> page text (LF)
    const wanted = new Set<string>(); // attachment file names
    const unviewable = new Set<string>(); // attachment file names
    for (const gitItemPath of found) {
      const text = toLf(
        await fs.readFile(path.join(mirror, ...segments(gitItemPath)), 'utf8'),
      );
      pages.set(gitItemPath, text);
      const linked = attachmentsOf(text);
      for (const name of linked.names) wanted.add(name);
      for (const name of linked.other) unviewable.add(name);
    }
    if (unviewable.size > 0) {
      const formats = new Set([...unviewable].map(formatOf));
      warnings.push(
        `Attachments in formats the agent cannot view are left as links (${[...formats].sort().join(', ')})`,
      );
    }
    if (wanted.size > 0) {
      try {
        await git.run(
          mirror,
          [
            ...MIRROR_GIT,
            'sparse-checkout',
            'add',
            ...[...wanted].map((n) =>
              joinPosix(wiki.mappedPath, ATTACHMENTS, n),
            ),
          ],
          { env: await auth() },
        );
      } catch (e) {
        warnings.push(`Attachments could not be fetched: ${errorMessage(e)}`);
      }
    }

    let skippedPages = 0;
    const kept = new Set<string>();
    for (const gitItemPath of found) {
      const relSegs =
        gitItemPath === rootFile
          ? [path.posix.basename(gitItemPath)]
          : segments(gitItemPath.slice(relBase.length));
      const rawNames = relSegs.map(decodeName);
      const decoded = rawNames.map(safeSegment);
      const rel = decoded.join('/');
      const target = path.join(wikiRoot, ...decoded);
      if (!path.resolve(target).startsWith(wikiRoot + path.sep)) {
        warnings.push(`Skipped ${gitItemPath}: unsafe page name`);
        skippedPages++;
        continue;
      }
      kept.add(rel);
      const text = relinkAttachments(
        pages.get(gitItemPath) ?? '',
        decoded.length - 1,
      );
      const hash = sha256(text);
      const prev = existing.get(rel);
      if (prev === hash) continue;
      // The customer's wiki is copied as it is; a credential in it is theirs to remove, but the owner should know.
      const secrets = findSecrets(text);
      if (secrets.length)
        warnings.push(
          `${rel} looks like it holds a ${secrets[0].kind} (line ${secrets[0].line})`,
        );
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(
        target,
        renderSource(
          {
            title: stripMd(rawNames[rawNames.length - 1]),
            source_url: pageUrl(gitItemPath),
            ingested_at: now().toISOString(),
            content_type: 'wiki-page',
            sha256: hash,
          },
          text,
        ),
      );
      if (prev === undefined) added++;
      else changed++;
    }

    let removed = 0;
    for (const rel of existing.keys()) {
      if (kept.has(rel)) continue;
      await fs.rm(path.join(wikiRoot, ...segments(rel)), { force: true });
      removed++;
    }
    const attachments = await syncAttachments(brainDir, wiki, wanted, warnings);
    await pruneEmptyDirs(wikiRoot);

    // Under the git queue: accepting a drop rewrites the same file.
    await withBrainGit(brainDir, async () => {
      const drops = await recordDrops(brainDir, [...unviewable]);
      if (added + changed + removed + attachments === 0 && !drops) return;
      const paths = drops ? [WIKI_DIR, DROPPED_FILE] : [WIKI_DIR];
      await git.run(brainDir, ['add', '-A', '--', ...paths]);
      const staged = await git.run(brainDir, [
        'diff',
        '--cached',
        '--name-only',
        '--',
        ...paths,
      ]);
      if (!staged.trim()) return;
      await git.run(brainDir, [
        'commit',
        '-q',
        '-m',
        `Brain: refresh wiki mirror (+${added} ~${changed} -${removed})`,
        '--',
        ...paths,
      ]);
    });
    return {
      ok: true,
      added,
      changed,
      removed,
      pages: found.length - skippedPages,
      attachments,
      ...(warnings.length ? { warnings } : {}),
    };
  } catch (e) {
    return { ok: false, message: errorMessage(e) };
  }
}
