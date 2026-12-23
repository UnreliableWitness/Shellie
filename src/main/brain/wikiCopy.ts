/**
 * The copy of a wiki in a brain: `sources/wiki/` with its pictures in `.attachments/`. A reader (`mirror.ts` for Azure
 * DevOps) says what the wiki holds; everything here is the same whichever wiki it came from.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { RefreshResult } from '../../shared/brain';
import { plural } from '../../shared/text';
import { mapLimit } from '../async';
import type { GitClient } from '../services/GitClient';
import { PICTURE_FORMATS, imageExt } from './convert/types';
import { withBrainGit } from './gitMutex';
import { absPath } from './paths';
import {
  DROPPED_FILE,
  MIRROR_SOURCE,
  readDropped,
  writeDropped,
  type PictureDrop,
} from './pictures';
import { findSecrets } from './secrets';
import { parseSourceFrontmatter, renderSource, sha256 } from './sourceFile';

const ATTACHMENTS = '.attachments';

/**
 * How many pages a refresh reads at once: quicker than one by one, and one of Node's four file threads stays free for
 * the rest of the app.
 */
export const PAGE_READS = 3;

/** One page as a reader gives it. */
export type WikiPage = {
  /** Folder names and the file name (ending in .md) as people read them; the writer makes them safe. */
  path: string[];
  /** The page's title when the file name does not say it exactly. */
  title?: string;
  /** What a warning calls the page when its path cannot be used. */
  label: string;
  sourceUrl: string;
  /** Final Markdown with LF; picture links already point at `.attachments/`, relative to the page. */
  text: string;
};

/** What a reader found: the whole chosen part of the wiki, as a page left out here is removed from the copy. */
export type WikiRead = {
  pages: WikiPage[];
  /** File names of the pictures the pages link. */
  wanted: Set<string>;
  /** File names of linked attachments the agent cannot view. */
  unviewable: Set<string>;
  /** A wanted picture's bytes; null when the wiki does not have it. Never asked for a name that leaves the folder. */
  picture: (name: string) => Promise<Buffer | null>;
  warnings: string[];
  /** How many pages were left out because only some people may view them, for a wiki that knows. */
  leftOut?: number;
};

/** Whether a file is below a folder (not the folder itself) once both are resolved. */
const isBelow = (dir: string, file: string): boolean =>
  path.resolve(file).startsWith(path.resolve(dir) + path.sep);

/** Makes a decoded page name safe as one file or folder name on every platform. */
export function safeSegment(name: string): string {
  const s = name
    // eslint-disable-next-line no-control-regex
    .replace(/[/\\\u0000-\u001f:?*"<>|]/g, '_')
    .replace(/[. ]+$/, '');
  return s === '' || s === '.' || s === '..' ? '_' : s;
}

/** Posix paths, relative to `dir`, of every .md file below it (not in .attachments or .git). */
export async function walk(dir: string, rel = ''): Promise<string[]> {
  let entries;
  try {
    entries = await fs.readdir(absPath(dir, rel), {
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

/** A file's format as a warning names it. */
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

/** The path from a page `depth` folders down to a picture's copy. */
export const picturePath = (name: string, depth: number): string =>
  `${'../'.repeat(depth)}${ATTACHMENTS}/${name}`;

/** The same as a link destination. */
export const relativePicture = (name: string, depth: number): string =>
  linkPath(picturePath(name, depth));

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

/** Copies the wanted pictures into sources/wiki/.attachments and drops the rest. Returns how many files changed. */
async function writePictures(
  brainDir: string,
  { wanted, picture }: Pick<WikiRead, 'wanted' | 'picture'>,
  warnings: string[],
): Promise<number> {
  const target = absPath(brainDir, `${MIRROR_SOURCE}/${ATTACHMENTS}`);
  let changes = 0;
  let missing = 0;
  for (const name of wanted) {
    const dest = path.join(target, name);
    const data = isBelow(target, dest) ? await picture(name) : null;
    if (!data) {
      missing++;
      continue;
    }
    const prev = await fs.readFile(dest).catch(() => null);
    if (prev && prev.equals(data)) continue;
    await fs.mkdir(target, { recursive: true });
    await fs.writeFile(dest, data);
    changes++;
  }
  const present = await fs.readdir(target).catch((): string[] => []);
  for (const name of present) {
    if (wanted.has(name)) continue;
    await fs.rm(path.join(target, name), { recursive: true, force: true });
    changes++;
  }
  if (missing) {
    warnings.push(
      `${plural(missing, 'linked attachment')} not found in the wiki`,
    );
  }
  return changes;
}

/** Brings sources/wiki/ in line with what a reader found and commits what changed. Throws when it cannot. */
export async function writeWikiCopy(
  git: GitClient,
  brainDir: string,
  read: WikiRead,
  now: () => Date,
): Promise<Extract<RefreshResult, { ok: true }>> {
  const wikiRoot = absPath(brainDir, MIRROR_SOURCE);
  // relative posix path -> sha256
  const existing = new Map(
    await mapLimit(
      await walk(wikiRoot),
      PAGE_READS,
      async (rel): Promise<[string, string]> => {
        const text = await fs.readFile(absPath(wikiRoot, rel), 'utf8');
        return [rel, parseSourceFrontmatter(text)?.sha256 ?? ''];
      },
    ),
  );

  let added = 0;
  let changed = 0;
  let skippedPages = 0;
  const warnings: string[] = [];
  if (read.unviewable.size > 0) {
    const formats = new Set([...read.unviewable].map(formatOf));
    warnings.push(
      `Attachments in formats the agent cannot view are left as links (${[...formats].sort().join(', ')})`,
    );
  }
  warnings.push(...read.warnings);
  const kept = new Set<string>();
  for (const page of read.pages) {
    const safe = page.path.map(safeSegment);
    const rel = safe.join('/');
    const target = path.join(wikiRoot, ...safe);
    if (!isBelow(wikiRoot, target)) {
      warnings.push(`Skipped ${page.label}: unsafe page name`);
      skippedPages++;
      continue;
    }
    kept.add(rel);
    const hash = sha256(page.text);
    const prev = existing.get(rel);
    if (prev === hash) continue;
    // The customer's wiki is copied as it is; a credential in it is theirs to remove, but the owner should know.
    const secrets = findSecrets(page.text);
    if (secrets.length)
      warnings.push(
        `${rel} looks like it holds a ${secrets[0].kind} (line ${secrets[0].line})`,
      );
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(
      target,
      renderSource(
        {
          title:
            page.title ?? page.path[page.path.length - 1].replace(/\.md$/i, ''),
          source_url: page.sourceUrl,
          ingested_at: now().toISOString(),
          content_type: 'wiki-page',
          sha256: hash,
        },
        page.text,
      ),
    );
    if (prev === undefined) added++;
    else changed++;
  }

  let removed = 0;
  for (const rel of existing.keys()) {
    if (kept.has(rel)) continue;
    await fs.rm(absPath(wikiRoot, rel), { force: true });
    removed++;
  }
  const attachments = await writePictures(brainDir, read, warnings);
  await pruneEmptyDirs(wikiRoot);

  // Under the git queue: accepting a drop rewrites the same file.
  await withBrainGit(brainDir, async () => {
    const drops = await recordDrops(brainDir, [...read.unviewable]);
    if (added + changed + removed + attachments === 0 && !drops) return;
    const paths = drops ? [MIRROR_SOURCE, DROPPED_FILE] : [MIRROR_SOURCE];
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
    pages: read.pages.length - skippedPages,
    attachments,
    ...(warnings.length ? { warnings } : {}),
    ...(read.leftOut === undefined ? {} : { leftOut: read.leftOut }),
  };
}
