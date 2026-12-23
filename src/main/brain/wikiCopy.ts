/**
 * The copy of a wiki in a brain: `sources/wiki/` with its pictures in `.attachments/`. A reader (`mirror.ts` for Azure
 * DevOps) says what the wiki holds; everything here is the same whichever wiki it came from.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { RefreshResult } from '../../shared/brain';
import { plural } from '../../shared/text';
import type { GitClient } from '../services/GitClient';
import { PICTURE_FORMATS, imageExt } from './convert/types';
import { withBrainGit } from './gitMutex';
import {
  DROPPED_FILE,
  MIRROR_SOURCE,
  readDropped,
  writeDropped,
  type PictureDrop,
} from './pictures';
import { findSecrets } from './secrets';
import { parseSourceFrontmatter, renderSource, sha256 } from './sourceFile';

const WIKI_DIR = 'sources/wiki';
export const ATTACHMENTS = '.attachments';

/** One page as a reader gives it. */
export type WikiPage = {
  /** Folder names and the file name (ending in .md) as people read them; the writer makes them safe. */
  path: string[];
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
  /** A wanted picture's bytes; null when the wiki does not have it. */
  picture: (name: string) => Promise<Buffer | null>;
  warnings: string[];
};

/** The parts of a path written with '/'. */
export const segments = (posix: string) => posix.split('/').filter(Boolean);

/** Whether a file is below a folder once both are resolved. */
export const isInside = (dir: string, file: string): boolean =>
  path.resolve(file).startsWith(path.resolve(dir) + path.sep);

/** Makes a decoded page name safe as one file or folder name on every platform. */
function safeSegment(name: string): string {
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

/** A file's format as a warning names it. */
export const formatOf = (name: string) => imageExt(name) || 'unknown';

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

/** The link from a page `depth` folders down to a picture's copy. */
export const relativePicture = (name: string, depth: number): string =>
  linkPath(`${'../'.repeat(depth)}${ATTACHMENTS}/${name}`);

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
  const target = path.join(brainDir, ...segments(WIKI_DIR), ATTACHMENTS);
  let changes = 0;
  let missing = 0;
  for (const name of wanted) {
    const dest = path.join(target, name);
    const data = isInside(target, dest) ? await picture(name) : null;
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
  let skippedPages = 0;
  const warnings = [...read.warnings];
  const kept = new Set<string>();
  for (const page of read.pages) {
    const safe = page.path.map(safeSegment);
    const rel = safe.join('/');
    const target = path.join(wikiRoot, ...safe);
    if (!isInside(wikiRoot, target)) {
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
          title: page.path[page.path.length - 1].replace(/\.md$/i, ''),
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
    await fs.rm(path.join(wikiRoot, ...segments(rel)), { force: true });
    removed++;
  }
  const attachments = await writePictures(brainDir, read, warnings);
  await pruneEmptyDirs(wikiRoot);

  // Under the git queue: accepting a drop rewrites the same file.
  await withBrainGit(brainDir, async () => {
    const drops = await recordDrops(brainDir, [...read.unviewable]);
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
    pages: read.pages.length - skippedPages,
    attachments,
    ...(warnings.length ? { warnings } : {}),
  };
}
