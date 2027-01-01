/**
 * The copy of a wiki in a brain: `sources/wiki/` with its pictures in `.attachments/`. A reader (`mirror.ts` for Azure
 * DevOps) says what the wiki holds; everything here is the same whichever wiki it came from.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { RefreshResult } from '../../shared/brain';
import { sameName } from '../../shared/claudeProtected';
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
import { JOB_NEVER_WRITES } from './templates';
import { findSecrets } from '../secrets/findSecrets';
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

/** The names that an agent takes as its own or as instructions; of `.config/git` the folder. */
const AGENT_NAMES = new Set(
  JOB_NEVER_WRITES.map((n) => sameName(n.split('/')[0]!)),
);

/** What is copied is material for an agent, so a page or a folder gets another name than one of those. */
function plainName(name: string): string {
  if (!AGENT_NAMES.has(sameName(name))) return name;
  return /\.md$/i.test(name)
    ? name.replace(/\.md$/i, '.page$&')
    : `_${name.replace(/^\./, '')}`;
}

/**
 * The files for a copy of these, in the same order: a path without the names of `AGENT_NAMES`, and a name that is
 * changed is like no other. All of a copy are to be given at once. A path that is fine stays as it is.
 */
export function copyNames(rels: string[]): string[] {
  const out = rels.map((rel) => rel.split('/').map(plainName).join('/'));
  const isOther = (i: number) => out[i] !== rels[i];
  const taken = new Set(out.filter((_, i) => !isOther(i)).map(onDisk));
  // By name: the order in which a reader gives them may differ each time.
  const others = [...rels.keys()]
    .filter(isOther)
    .sort((a, b) => (rels[a]! < rels[b]! ? -1 : 1));
  for (const i of others) {
    const name = out[i]!;
    for (let n = 2; taken.has(onDisk(out[i]!)); n++)
      out[i] = name.replace(/\.[^./]*$/, `-${n}$&`);
    taken.add(onDisk(out[i]!));
  }
  return out;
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

/** Deep pages may go past Windows' 260-character path limit. */
const COPY_GIT = ['-c', 'core.longpaths=true'];

/** Commits what changed at these paths, if anything did. Call it under the brain's git queue. */
async function commitPaths(
  git: GitClient,
  brainDir: string,
  paths: string[],
  message: string,
): Promise<void> {
  const run = (...args: string[]) => git.run(brainDir, [...COPY_GIT, ...args]);
  await run('add', '-A', '--', ...paths);
  const staged = await run('diff', '--cached', '--name-only', '--', ...paths);
  if (!staged.trim()) return;
  await run('commit', '-q', '-m', message, '--', ...paths);
}

/** A path as a disk that ignores capitals (Windows, macOS) compares it. */
const onDisk = (rel: string) => rel.normalize('NFC').toLowerCase();

/**
 * Takes away files whose new path differs only in capitals. On most disks both names are one file, so writing the new
 * one and then removing the old one would lose it; and git cannot take both in one commit there. Returns the old paths.
 */
async function clearRenamed(
  git: GitClient,
  brainDir: string,
  wikiRoot: string,
  present: string[],
  next: Set<string>,
): Promise<string[]> {
  const spelled = new Set([...next].map(onDisk));
  const old = present.filter(
    (rel) => !next.has(rel) && spelled.has(onDisk(rel)),
  );
  if (old.length === 0) return old;
  for (const rel of old) await fs.rm(absPath(wikiRoot, rel), { force: true });
  await pruneEmptyDirs(wikiRoot);
  await withBrainGit(brainDir, () =>
    commitPaths(
      git,
      brainDir,
      [MIRROR_SOURCE],
      'Brain: make way for wiki files renamed in capitals',
    ),
  );
  return old;
}

const DAY_MS = 24 * 3600_000;

/**
 * Whether a file was taken out of the copy less than a day ago. When it is there again, a colleague's older Shellie put
 * it back, and will do so each time: then once a day is enough to put it right.
 */
async function wasTakenOutToday(
  git: GitClient,
  brainDir: string,
  rel: string,
  now: Date,
): Promise<boolean> {
  const at = await git.run(brainDir, [
    ...COPY_GIT,
    'log',
    '-1',
    '--full-history',
    '--no-renames',
    '--diff-filter=D',
    '--format=%ct',
    '--',
    `:(literal)${MIRROR_SOURCE}/${rel}`,
  ]);
  return at.trim() !== '' && now.getTime() - Number(at) * 1000 < DAY_MS;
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
  const present = await fs.readdir(target).catch((): string[] => []);
  for (const name of present) {
    if (wanted.has(name)) continue;
    await fs.rm(path.join(target, name), { recursive: true, force: true });
    changes++;
  }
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
  // relative posix path -> what the copy says about itself
  const existing = new Map(
    await mapLimit(await walk(wikiRoot), PAGE_READS, async (rel) => {
      const text = await fs.readFile(absPath(wikiRoot, rel), 'utf8');
      return [rel, parseSourceFrontmatter(text)] as const;
    }),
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
  const targets: { page: WikiPage; rel: string; target: string }[] = [];
  const asRead = read.pages.map((p) => p.path.map(safeSegment).join('/'));
  const names = copyNames(asRead);
  for (const [i, page] of read.pages.entries()) {
    const old = asRead[i]!;
    let rel = names[i]!;
    if (
      rel !== old &&
      !existing.has(rel) &&
      existing.get(old)?.sha256 === sha256(page.text) &&
      (await wasTakenOutToday(git, brainDir, old, now()))
    )
      rel = old;
    const target = absPath(wikiRoot, rel);
    if (!isBelow(wikiRoot, target)) {
      warnings.push(`Skipped ${page.label}: unsafe page name`);
      skippedPages++;
      continue;
    }
    kept.add(rel);
    targets.push({ page, rel, target });
  }

  let removed = 0;
  const pictures = await fs
    .readdir(path.join(wikiRoot, ATTACHMENTS))
    .catch((): string[] => []);
  const inPictures = (name: string) => `${ATTACHMENTS}/${name}`;
  const cleared = await clearRenamed(
    git,
    brainDir,
    wikiRoot,
    [...existing.keys(), ...pictures.map(inPictures)],
    new Set([...kept, ...[...read.wanted].map(inPictures)]),
  );
  for (const rel of cleared) if (existing.delete(rel)) removed++;
  for (const { page, rel, target } of targets) {
    const hash = sha256(page.text);
    const prev = existing.get(rel);
    // A reader that gives titles can put another page in the same file, with the same text.
    const samePage =
      page.title === undefined ||
      (prev?.title === page.title && prev.source_url === page.sourceUrl);
    if (prev?.sha256 === hash && samePage) continue;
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
    await commitPaths(
      git,
      brainDir,
      paths,
      `Brain: refresh wiki mirror (+${added} ~${changed} -${removed})`,
    );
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
