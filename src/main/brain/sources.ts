import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  AddSourceResult,
  BrainSourceRow,
  BrainState,
  SourceType,
} from '../../shared/brain';
import { isAzureFile } from '../../shared/brainAzure';
import { isWaysRecord } from '../../shared/ways';
import { errorMessage } from '../../shared/errors';
import { isFile } from '../fsRetry';
import type { GitClient } from '../services/GitClient';
import {
  ASSETS_PLACEHOLDER,
  NOT_A_MAIL_MESSAGE,
  convertFile,
  describeContents,
  type ConvertOptions,
  type ConvertedImage,
  type Converted,
  type ConvertedMail,
} from './convert';
import type { MailMessage } from './convert/mail';
import { fileCache, mapAtOnce } from './fileCache';
import { MAIL_ATTACHMENTS_MESSAGE } from './brainCommits';
import { withBrainGit } from './gitMutex';
import { absPath, relUnder } from './paths';
import { DROPPED_FILE, readDropped, writeDropped } from './pictures';
import { findSecrets, secretMessage } from './secrets';
import { tracked } from './scrub';
import { readState, writeState } from './state';
import {
  parseSourceFrontmatter,
  renderSource,
  type MailAttachmentNote,
  sha256,
  slugify,
  sourceFileName,
} from './sourceFile';

/** `note` is what the person adding the source says about it (context, weight, what is outdated); blank is dropped. */
export type AddFileInput = {
  file: string;
  note?: string;
  /** An attachment's source names the source of the mail it came with. */
  attachedTo?: string;
  /** A mail's attachments and what is done with each, written with the mail. */
  mailAttachments?: MailAttachmentNote[];
  /** False: the original file (.eml/.msg) is not written now (a mail's, written once its attachments are in). */
  keepOriginal?: boolean;
  /** A mail already read with `readMail`, and the file's bytes: neither is read again. */
  mail?: MailMessage;
  buf?: Buffer;
};
type AddSourceInput =
  | AddFileInput
  | { text: string; title: string; url?: string; note?: string };
export type { AddSourceResult };

type ConvertedDrop = Converted['dropped'][number];

type SourceEntry = {
  path: string;
  fm: NonNullable<ReturnType<typeof parseSourceFrontmatter>>;
};

/** Each source's frontmatter as last parsed, by its file: a source can be megabytes, and only its head is used. */
const sourceHeads = fileCache<ReturnType<typeof parseSourceFrontmatter>>();

async function readSources(brainDir: string): Promise<SourceEntry[]> {
  const root = path.join(brainDir, 'sources');
  const found: string[] = [];
  const walk = async (rel: string): Promise<void> => {
    let entries;
    try {
      entries = await fs.readdir(path.join(root, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const next = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) await walk(next);
      else if (e.isFile() && e.name.endsWith('.md')) found.push(next);
    }
  };
  await walk('');
  const heads = await mapAtOnce(found, (next) =>
    sourceHeads.read(path.join(root, next), parseSourceFrontmatter),
  );
  return found.flatMap((next, i) => {
    const fm = heads[i];
    return fm ? [{ path: `sources/${next}`, fm: { ...fm } }] : [];
  });
}

export async function addSource(
  git: GitClient,
  brainDir: string,
  input: AddSourceInput,
  type: SourceType,
  now: () => Date = () => new Date(),
  convert: ConvertOptions = {},
): Promise<AddSourceResult> {
  let title: string;
  let sourceUrl: string;
  let body: string;
  let hash: string;
  let slugBase: string;
  let original: { buf: Buffer; ext: string } | null = null;
  let images: ConvertedImage[] = [];
  let warnings: string[] = [];
  let dropped: ConvertedDrop[] = [];
  let tiny = 0;
  let contents: string;
  let mail: ConvertedMail | undefined;
  let attachedTo: string | undefined;
  let mailAttachments: MailAttachmentNote[] = [];
  const note = input.note?.trim() || undefined;

  if ('file' in input) {
    const base = path.basename(input.file);
    const ext = path.extname(base);
    let converted;
    try {
      converted = await convertFile(input.file, convert, input.mail);
    } catch (e) {
      return {
        ok: false,
        reason: 'error',
        message: errorMessage(e),
      };
    }
    if (converted === 'unsupported') {
      return {
        ok: false,
        reason: 'unsupported',
        message: `Unsupported file type: ${ext || base}`,
      };
    }
    if (converted === 'not-a-mail') {
      return { ok: false, reason: 'unsupported', message: NOT_A_MAIL_MESSAGE };
    }
    if (converted.empty) {
      return {
        ok: false,
        reason: 'needs-ocr',
        message: converted.mail
          ? EMPTY_MAIL_MESSAGE
          : 'No text layer and no images; needs OCR',
      };
    }
    const buf = input.buf ?? (await fs.readFile(input.file));
    hash = sha256(buf);
    title = converted.title ?? path.basename(base, ext);
    sourceUrl = base;
    slugBase = base;
    body = converted.markdown.trimEnd() + '\n';
    for (const w of converted.warnings) body += `\n> Note: ${w}\n`;
    if (
      !['.md', '.txt'].includes(ext.toLowerCase()) &&
      input.keepOriginal !== false
    )
      original = { buf, ext };
    images = converted.images;
    warnings = converted.warnings;
    dropped = converted.dropped;
    tiny = converted.tiny;
    mail = converted.mail;
    attachedTo = input.attachedTo;
    mailAttachments = input.mailAttachments ?? [];
    contents = describeContents(
      converted.markdown,
      images.length,
      ext.replace(/^\./, ''),
    );
  } else {
    title = input.title;
    sourceUrl = input.url ?? input.title;
    slugBase = input.title;
    hash = sha256(input.text);
    body = input.text.trimEnd() + '\n';
    contents = describeContents(body, 0, 'txt');
  }

  // A credential never lands in the brain: git would keep it for good. The note is scanned on its own, so a line
  // number always counts the file's text.
  const file =
    'file' in input
      ? {
          name: path.basename(input.file),
          converted: !/\.(md|txt)$/i.test(input.file),
        }
      : undefined;
  const inNote = note ? findSecrets(note) : [];
  if (inNote.length)
    return {
      ok: false,
      reason: 'secret',
      message: `${file ? `${file.name}: ` : ''}the note looks like it holds a ${inNote[0].kind}; remove it and add it again`,
    };
  const secrets = findSecrets(body);
  if (secrets.length)
    return {
      ok: false,
      reason: 'secret',
      message: secretMessage(secrets, file),
    };

  // Duplicate check, name choice and commit in one go per brain: concurrent adds never take the same name.
  return withBrainGit(brainDir, () =>
    writeSource(git, brainDir, type, now, {
      title,
      sourceUrl,
      body,
      hash,
      slugBase,
      original,
      images,
      warnings,
      dropped,
      tiny,
      contents,
      note,
      mail,
      attachedTo,
      mailAttachments,
    }),
  );
}

/** What the person is told when a mail has no words and nothing attached. */
export const EMPTY_MAIL_MESSAGE = 'This mail has no text.';

/** A Message-ID as compared: no blanks, no angle brackets, lower case. Null when there is none. */
export function normalMessageId(id: string | null | undefined): string | null {
  const v = id?.trim().replace(/^<|>$/g, '').trim().toLowerCase();
  return v || null;
}

/** The front matter fields of a mail; none for any other source. */
function mailFields(
  mail: ConvertedMail | undefined,
): Partial<Parameters<typeof renderSource>[0]> {
  if (!mail) return {};
  return {
    from: mail.from ?? undefined,
    to: mail.to,
    cc: mail.cc,
    sent: mail.sent ?? undefined,
    subject: mail.subject,
    message_id: mail.messageId ?? undefined,
    in_reply_to: mail.inReplyTo ?? undefined,
  };
}

const GITATTRIBUTES = '.gitattributes';
const MAIL_ATTRIBUTES = ['*.eml -text', '*.msg binary'];

/** A mail original's extension (.eml/.msg): the files whose bytes git must never rewrite (core.autocrlf on Windows). */
function isMailOriginal(ext: string | undefined): boolean {
  return /^\.(eml|msg)$/i.test(ext ?? '');
}

/**
 * Makes sure the brain's own .gitattributes holds the lines that keep mail originals byte for byte, keeping any other
 * line. Returns what was there before (null: no file), so a rollback can put it back; the caller stages and commits it
 * with the original, before that is added.
 */
async function ensureMailAttributes(brainDir: string): Promise<string | null> {
  const file = absPath(brainDir, GITATTRIBUTES);
  const before = await fs.readFile(file, 'utf8').catch(() => null);
  const have = new Set((before ?? '').split(/\r?\n/).map((l) => l.trim()));
  const missing = MAIL_ATTRIBUTES.filter((l) => !have.has(l));
  if (missing.length) {
    const head =
      before === null || before === '' ? '' : before.replace(/\r?\n?$/, '\n');
    await fs.writeFile(file, `${head}${missing.join('\n')}\n`);
  }
  return before;
}

async function restoreAttributes(
  brainDir: string,
  before: string | null,
): Promise<void> {
  const file = absPath(brainDir, GITATTRIBUTES);
  if (before === null) await fs.rm(file, { force: true });
  else await fs.writeFile(file, before);
}

async function writeSource(
  git: GitClient,
  brainDir: string,
  type: SourceType,
  now: () => Date,
  src: {
    title: string;
    sourceUrl: string;
    body: string;
    hash: string;
    slugBase: string;
    original: { buf: Buffer; ext: string } | null;
    images: ConvertedImage[];
    warnings: string[];
    dropped: ConvertedDrop[];
    tiny: number;
    contents: string;
    note?: string;
    mail?: ConvertedMail;
    attachedTo?: string;
    mailAttachments: MailAttachmentNote[];
  },
): Promise<AddSourceResult> {
  const { title, sourceUrl, hash, slugBase, original, images, warnings } = src;
  const { dropped, tiny } = src;
  const existing = await readSources(brainDir);
  const dup = existing.find((s) => s.fm.sha256 === hash);
  if (dup) {
    return {
      ok: false,
      reason: 'duplicate',
      message: `Already in the brain as ${dup.path}`,
      existing: dup.path,
    };
  }

  // The same mail dropped again, from the same or another file format, is told apart by its id.
  const mailId = normalMessageId(src.mail?.messageId);
  const sameMail = mailId
    ? existing.find((s) => normalMessageId(s.fm.message_id) === mailId)
    : undefined;
  if (sameMail) {
    return {
      ok: false,
      reason: 'duplicate',
      message: `Already in the brain as ${sameMail.path}`,
      existing: sameMail.path,
    };
  }

  // Files and folders written: removed again if anything below fails.
  const written: string[] = [];
  // Repo-relative paths of what is written: the only paths staged and committed.
  const rels: string[] = [];
  let staged = false;
  let before: string | null = null;
  let droppedWritten = false;
  let attrsBefore: string | null | undefined;
  try {
    const sourcesDir = path.join(brainDir, 'sources');
    await fs.mkdir(sourcesDir, { recursive: true });
    const taken = new Set(await fs.readdir(sourcesDir));
    const date = now();
    const slug = slugify(slugBase) || 'source';
    const name = sourceFileName(date, slug, taken);
    const stem = name.replace(/\.md$/, '');
    const assetsDir = `${stem}-assets`;
    // Only converter output with pictures carries the placeholder; other sources keep their text as is.
    const body = images.length
      ? src.body.split(`${ASSETS_PLACEHOLDER}/`).join(`${assetsDir}/`)
      : src.body;
    if (images.length) {
      written.push(path.join(sourcesDir, assetsDir));
      await fs.mkdir(written[0], { recursive: true });
      for (const img of images) {
        const rel = `sources/${assetsDir}/${img.name}`;
        rels.push(rel);
        await fs.writeFile(path.join(brainDir, rel), img.data);
      }
    }
    written.push(path.join(sourcesDir, name));
    rels.push(`sources/${name}`);
    await fs.writeFile(
      path.join(sourcesDir, name),
      renderSource(
        {
          title,
          source_url: sourceUrl,
          ingested_at: date.toISOString(),
          content_type: type,
          sha256: hash,
          contents: src.contents,
          note: src.note,
          ...mailFields(src.mail),
          ...(src.mail && src.mailAttachments.length
            ? { attachments: src.mailAttachments }
            : {}),
          ...(src.attachedTo ? { attached_to: src.attachedTo } : {}),
        },
        body,
      ),
    );
    if (original) {
      if (isMailOriginal(original.ext)) {
        attrsBefore = await ensureMailAttributes(brainDir);
        rels.push(GITATTRIBUTES);
      }
      const copyName = name.replace(/\.md$/, original.ext.toLowerCase());
      written.push(path.join(sourcesDir, copyName));
      rels.push(`sources/${copyName}`);
      await fs.writeFile(path.join(sourcesDir, copyName), original.buf);
    }
    if (dropped.length || tiny) {
      // Kept so a rollback can put back what was there.
      before = await fs
        .readFile(absPath(brainDir, DROPPED_FILE), 'utf8')
        .catch(() => null);
      droppedWritten = true;
      rels.push(DROPPED_FILE);
      await writeDropped(brainDir, (f) => ({
        ...f,
        [`sources/${name}`]: {
          dropped: dropped.map((d) => ({ ...d, accepted: null })),
          tiny,
        },
      }));
    }
    staged = true;
    await git.run(brainDir, ['add', '--', ...rels]);
    await git.run(brainDir, [
      'commit',
      '-q',
      '-m',
      `Brain: add source ${name}`,
      '--',
      ...rels,
    ]);
    return {
      ok: true,
      path: `sources/${name}`,
      images: images.length,
      dropped: dropped.length,
      warnings,
      contents: src.contents,
    };
  } catch (e) {
    for (const f of written) await fs.rm(f, { recursive: true, force: true });
    if (attrsBefore !== undefined)
      await restoreAttributes(brainDir, attrsBefore);
    if (droppedWritten) {
      const file = absPath(brainDir, DROPPED_FILE);
      if (before === null) await fs.rm(file, { force: true });
      else await fs.writeFile(file, before);
    }
    if (staged && rels.length) {
      await git.run(brainDir, ['reset', '-q', '--', ...rels]).catch(() => '');
    }
    return {
      ok: false,
      reason: 'error',
      message: errorMessage(e),
    };
  }
}

/**
 * After a mail's attachments went in: its front matter names what became of each (the source it is, or why it stayed
 * out), and the mail's own file (.eml/.msg) goes in only when every offered attachment did, since it carries them all
 * (a refused secret, a file the person did not tick). One commit, `MAIL_ATTACHMENTS_MESSAGE`: no job, no hand edit.
 * Throws when the mail's source is gone or the commit fails (nothing is left staged).
 */
export async function noteMailAttachments(
  git: GitClient,
  brainDir: string,
  mailPath: string,
  notes: MailAttachmentNote[],
  original: { buf: Buffer; ext: string },
): Promise<{ originalKept: boolean }> {
  const keep = notes.every((n) => n.added);
  return withBrainGit(brainDir, async () => {
    const file = absPath(brainDir, mailPath);
    const text = await fs.readFile(file, 'utf8');
    const fm = parseSourceFrontmatter(text);
    if (!fm) throw new Error(`${mailPath} has no front matter`);
    const body = text.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)\r?\n?/, '');
    const rels = [mailPath];
    const copy = mailPath.replace(/\.md$/, original.ext.toLowerCase());
    const before = text;
    await fs.writeFile(
      file,
      renderSource(
        {
          ...fm,
          ...(notes.length ? { attachments: notes } : {}),
          ...(keep ? {} : { original_kept: false }),
        },
        body,
      ),
    );
    let attrsBefore: string | null | undefined;
    if (keep) {
      if (isMailOriginal(original.ext)) {
        attrsBefore = await ensureMailAttributes(brainDir);
        rels.push(GITATTRIBUTES);
      }
      rels.push(copy);
      await fs.writeFile(absPath(brainDir, copy), original.buf);
    }
    try {
      await git.run(brainDir, ['add', '--', ...rels]);
      await git.run(brainDir, [
        'commit',
        '-q',
        '-m',
        MAIL_ATTACHMENTS_MESSAGE,
        '--',
        ...rels,
      ]);
    } catch (e) {
      await fs.writeFile(file, before);
      if (keep) await fs.rm(absPath(brainDir, copy), { force: true });
      if (attrsBefore !== undefined)
        await restoreAttributes(brainDir, attrsBefore);
      await git.run(brainDir, ['reset', '-q', '--', ...rels]).catch(() => '');
      throw e;
    }
    return { originalKept: keep };
  });
}

/** How many sources the brain has: the rows `listSources` would list, without their state or originals. */
export async function countSources(brainDir: string): Promise<number> {
  return (await readSources(brainDir)).length;
}

export async function listSources(
  brainDir: string,
  state: BrainState | null,
): Promise<BrainSourceRow[]> {
  const rows: BrainSourceRow[] = [];
  // Each folder is listed once, not once per source in it: its files that are no `.md`, the first by name without extension.
  const listed = new Map<string, Promise<Map<string, string>>>();
  const originalsIn = (dir: string) => {
    let originals = listed.get(dir);
    if (!originals)
      listed.set(
        dir,
        (originals = fs.readdir(dir).then((names) => {
          const byStem = new Map<string, string>();
          for (const n of names) {
            const ext = path.extname(n);
            if (!ext || ext.toLowerCase() === '.md') continue;
            const stem = n.slice(0, -ext.length);
            if (!byStem.has(stem)) byStem.set(stem, n);
          }
          return byStem;
        })),
      );
    return originals;
  };
  for (const s of await readSources(brainDir)) {
    const stem = s.path.replace(/\.md$/, '');
    const dir = path.dirname(path.join(brainDir, s.path));
    const sibling = (await originalsIn(dir)).get(path.basename(stem));
    rows.push({
      path: s.path,
      type: s.fm.content_type,
      ingestedAt: s.fm.ingested_at,
      captured: state?.captured[s.path] != null,
      original: sibling ? `${path.posix.dirname(s.path)}/${sibling}` : null,
      contents: s.fm.contents ?? null,
      note: s.fm.note ?? null,
      ...(s.fm.from ? { from: s.fm.from } : {}),
      ...(s.fm.subject ? { subject: s.fm.subject } : {}),
      ...(s.fm.attached_to ? { attachedTo: s.fm.attached_to } : {}),
    });
  }
  return rows.sort(
    (a, b) =>
      b.ingestedAt.localeCompare(a.ingestedAt) || a.path.localeCompare(b.path),
  );
}

const AZURE_NOT_REMOVED =
  "A file of Shellie's Azure read cannot be removed here; the Azure section of the brain's settings decides what is read";
const WAYS_NOT_REMOVED =
  'Shellie keeps this record of ways of working itself; it cannot be removed here';

/**
 * Deletes a source with its original and its assets folder, forgets its capture, and commits only those paths as
 * `Brain: remove source <path>`. Not a wiki mirror page (the next refresh would bring it back), nor a file of the Azure
 * read or the record of ways (Shellie keeps those itself). The file stays in the brain's git history; the caller queues
 * `/retract` to take its claims out of the pages.
 */
export async function removeSource(
  git: GitClient,
  brainDir: string,
  source: string,
): Promise<void> {
  const rel = relUnder(source, 'sources');
  if (
    rel === null ||
    !/^sources\/.+\.md$/.test(rel) ||
    rel.startsWith('sources/wiki/')
  )
    throw new Error('Only a source outside the wiki mirror can be removed');
  // Shellie writes and removes these by itself on each read; the environment is what a person removes.
  if (isAzureFile(rel)) throw new Error(AZURE_NOT_REMOVED);
  if (isWaysRecord(rel)) throw new Error(WAYS_NOT_REMOVED);
  if (!(await isFile(absPath(brainDir, rel))))
    throw new Error(`No source ${rel}`);
  const dir = path.posix.dirname(rel);
  const base = path.posix.basename(rel, '.md');
  const names = await fs.readdir(absPath(brainDir, dir));
  const paths = [rel];
  for (const n of names) {
    if (n === `${base}-assets`) paths.push(`${dir}/${n}`);
    else if (
      n !== `${base}.md` &&
      n.startsWith(`${base}.`) &&
      path.extname(n) === n.slice(base.length)
    )
      paths.push(`${dir}/${n}`);
  }
  await withBrainGit(brainDir, async () => {
    // The state must be writable before anything is deleted: a broken state.json stops the removal, not halfway.
    const { error } = await readState(brainDir);
    if (error && !error.includes('ENOENT')) throw new Error(error);
    // Only paths git tracks can be staged as deletions; a file never committed just goes.
    const trackedFiles = await tracked(git, brainDir, paths);
    for (const p of paths)
      await fs.rm(absPath(brainDir, p), {
        recursive: true,
        force: true,
      });
    await writeState(brainDir, (s) => {
      const { [rel]: _gone, ...captured } = s.captured;
      return { ...s, captured };
    });
    // The record of dropped pictures goes in the same commit; a brain without one for this source is left alone.
    const hadDrops = rel in (await readDropped(brainDir));
    if (hadDrops)
      await writeDropped(brainDir, (f) => {
        const { [rel]: _gone, ...rest } = f;
        return rest;
      });
    const staged = [
      ...trackedFiles,
      'brain/state.json',
      ...(hadDrops ? [DROPPED_FILE] : []),
    ];
    await git.run(brainDir, [
      '--literal-pathspecs',
      'add',
      '-A',
      '--',
      ...staged,
    ]);
    await git.run(brainDir, [
      '--literal-pathspecs',
      'commit',
      '-q',
      '-m',
      `Brain: remove source ${rel}`,
      '--',
      ...staged,
    ]);
  });
}
