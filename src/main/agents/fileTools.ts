import { randomUUID } from 'node:crypto';
import { promises as fs, type Stats } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { serial, tick } from '../async';
import { renameWithRetry } from '../fsRetry';
import { isInside, pathKey, toRel } from '../paths';
import { judge, realDisk, type Disk, type FolderRules } from './folderRules';

export type ToolAnswer =
  | { text: string; isError?: true }
  | { image: { data: string; mimeType: string } };
export type Tool = {
  name: string;
  description: string;
  inputSchema: object;
  /** `signal` aborts when nobody may wait for the answer any more: then nothing may be started that changes. */
  call: (args: unknown, signal?: AbortSignal) => Promise<ToolAnswer>;
};

const MB = 1024 * 1024;
const LINES_MAX = 2000;
const CHARS_MAX = 200_000;
const FILES_MAX = 1000;
const HITS_MAX = 200;
const HIT_CHARS_MAX = 400;
/** A picture, and a file that is searched or edited: these are held in memory whole. */
const WHOLE_MAX = 5 * MB;
/** What one call may carry. JSON can take 6 bytes for a character, and a request to the tool server is 8 MB at most. */
const WRITE_MAX = 1_000_000;
const EDIT_MAX = 500_000;
/** How much of a file is gone through to find and count its lines. */
const SCAN_MAX = 256 * MB;
/** An agent waits about a minute for a tool, so a walk through a very large folder ends before that. */
const WALK_MS = 30_000;
const GLOB_CHARS_MAX = 300;
const GLOB_CHOICES_MAX = 32;

/** What went wrong, in words the model can act on. */
class Refused extends Error {}

/** What the system said, without its text: that names real paths. */
const REASONS: Record<string, string> = {
  ENOENT: 'There is no such file or folder.',
  ENOTDIR: 'A part of that path is a file, not a folder.',
  EEXIST: 'A part of that path is a file, not a folder.',
  EISDIR: 'That is a folder, not a file.',
  ENAMETOOLONG: 'That name is too long.',
  ENOSPC: 'The disk is full.',
  EACCES: 'The system does not allow that, or another program holds the file.',
  EPERM: 'The system does not allow that, or another program holds the file.',
  EBUSY: 'Another program holds the file.',
};

function stopIf(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new Refused('Stopped before it was done.');
}

/**
 * Finds `wanted` in a text in one pass (Knuth, Morris and Pratt). The built-in `indexOf` can take the length of both
 * multiplied: seconds for a few megabytes, in which Shellie stands still, and both texts come from a model.
 */
function finder(wanted: string): (text: string, from?: number) => number {
  const size = wanted.length;
  /** How much of the start of `wanted` still fits when the letter after this one does not. */
  const back = new Int32Array(size);
  const step = (fits: number, letter: number): number => {
    while (fits > 0 && wanted.charCodeAt(fits) !== letter)
      fits = back[fits - 1]!;
    return wanted.charCodeAt(fits) === letter ? fits + 1 : fits;
  };
  for (let i = 1, fits = 0; i < size; i++)
    back[i] = fits = step(fits, wanted.charCodeAt(i));
  return (text, from = 0) => {
    for (let i = from, fits = 0; i < text.length; i++) {
      fits = step(fits, text.charCodeAt(i));
      if (fits === size) return i - size + 1;
    }
    return -1;
  };
}

/** Matches `items` against a pattern with stars. It only ever goes back to the last star, so it cannot run away. */
function matches<P, T>(
  pattern: ArrayLike<P>,
  items: ArrayLike<T>,
  isStar: (p: P) => boolean,
  isSame: (p: P, item: T) => boolean,
): boolean {
  let p = 0;
  let i = 0;
  let star = -1;
  let from = 0;
  while (i < items.length) {
    if (p < pattern.length && isStar(pattern[p]!)) {
      star = p++;
      from = i;
    } else if (p < pattern.length && isSame(pattern[p]!, items[i]!)) {
      p++;
      i++;
    } else if (star >= 0) {
      p = star + 1;
      i = ++from;
    } else return false;
  }
  while (p < pattern.length && isStar(pattern[p]!)) p++;
  return p === pattern.length;
}

/**
 * A test for paths with `/`: `*` and `?` within a name, `**` for any folders, `{a,b}` for a choice. Null when the
 * pattern has too many choices. Not Node's own `path.matchesGlob`: `{1..3000000}` keeps that busy for ten seconds
 * (measured 2026-12-31), and the pattern comes from a model.
 */
export function globMatcher(
  pattern: string,
): ((file: string) => boolean) | null {
  const plain: string[] = [];
  const open = [pathKey(pattern).replace(/^\.\//, '')];
  while (open.length > 0) {
    if (open.length + plain.length > GLOB_CHOICES_MAX) return null;
    const one = open.pop()!;
    const choice = /\{([^{}]*,[^{}]*)\}/.exec(one);
    if (!choice) plain.push(one);
    else
      for (const c of choice[1]!.split(','))
        open.push(
          one.slice(0, choice.index) +
            c +
            one.slice(choice.index + choice[0].length),
        );
  }
  const patterns = plain.map((p) => p.split('/'));
  const isName = (pattern: string, name: string) =>
    matches(
      pattern,
      name,
      (c) => c === '*',
      (c, d) => c === '?' || c === d,
    );
  return (file) => {
    const names = pathKey(file).split('/');
    return patterns.some((p) => matches(p, names, (s) => s === '**', isName));
  };
}

function matcherOf(pattern: string | undefined): (file: string) => boolean {
  if (pattern === undefined) return () => true;
  const slashed = path.sep === '\\' ? pattern.replaceAll('\\', '/') : pattern;
  const matcher = globMatcher(slashed);
  if (!matcher)
    throw new Refused('The pattern has too many choices between { and }.');
  return matcher;
}

/** Only an ordinary file is opened: a pipe or a device would keep the read waiting. */
async function statFile(file: string): Promise<Stats> {
  const st = await fs.stat(file);
  if (st.isDirectory()) throw new Refused('That is a folder, not a file.');
  if (!st.isFile()) throw new Refused('That is not an ordinary file.');
  return st;
}

/** The kind of a picture by its first bytes, whatever its name says. */
function pictureType(head: Buffer): string | null {
  const at = (from: number, to: number) => head.toString('latin1', from, to);
  if (at(0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png';
  if (at(0, 3) === '\xff\xd8\xff') return 'image/jpeg';
  if (/^GIF8[79]a$/.test(at(0, 6))) return 'image/gif';
  if (at(0, 4) === 'RIFF' && at(8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/** Joins lines up to the size of an answer. */
function joined(lines: string[]): { text: string; shown: number } {
  let shown = 0;
  let chars = 0;
  while (shown < lines.length) {
    chars += lines[shown]!.length + 1;
    if (chars > CHARS_MAX) break;
    shown++;
  }
  return { text: lines.slice(0, shown).join('\n'), shown };
}

async function readFile(
  file: string,
  from: number,
  count: number,
): Promise<ToolAnswer> {
  const { size } = await statFile(file);
  const kept: Buffer[] = [];
  let keptBytes = 0;
  let line = 1;
  let scanned = 0;
  let isEnd = false;
  let endsLine = true;
  const handle = await fs.open(file, 'r');
  try {
    const buffer = Buffer.allocUnsafe(MB);
    while (scanned < SCAN_MAX) {
      const { bytesRead } = await handle.read(buffer, 0, MB, scanned);
      if (bytesRead === 0) {
        isEnd = true;
        break;
      }
      const chunk = buffer.subarray(0, bytesRead);
      const mimeType = scanned === 0 ? pictureType(chunk) : null;
      if (mimeType) {
        if (size > WHOLE_MAX)
          throw new Refused('That picture is larger than 5 MB.');
        const data = (await fs.readFile(file)).toString('base64');
        return { image: { data, mimeType } };
      }
      if (chunk.includes(0)) throw new Refused('That file is not text.');
      let start = 0;
      const keep = (end: number) => {
        // A character takes at most 3 bytes, so this is always enough to fill an answer.
        if (line < from || line >= from + count || keptBytes > 3 * CHARS_MAX)
          return;
        kept.push(Buffer.from(chunk.subarray(start, end)));
        keptBytes += end - start;
      };
      for (let i = 0; i < bytesRead; i++)
        if (chunk[i] === 10) {
          keep(i + 1);
          start = i + 1;
          line++;
        }
      keep(bytesRead);
      endsLine = chunk[bytesRead - 1] === 10;
      scanned += bytesRead;
    }
  } finally {
    await handle.close();
  }

  const total = endsLine ? line - 1 : line;
  if (total === 0) return { text: 'The file is empty.' };
  if (from > total)
    throw new Refused(
      isEnd
        ? `The file has ${total} lines.`
        : 'The file is too large to read that far.',
    );
  const body = Buffer.concat(kept).toString('utf8');
  const lines = body.split('\n');
  if (body.endsWith('\n')) lines.pop();
  const { text: whole, shown } = joined(lines);
  const isCut = shown === 0;
  if (isEnd && from === 1 && shown === total) return { text: body };
  const text = isCut ? lines[0]!.slice(0, CHARS_MAX) : whole;
  const to = isCut ? from : from + shown - 1;
  return {
    text: `${text}\n\nLines ${from} to ${to} of ${isEnd ? '' : 'more than '}${total}.${
      isCut ? ` Line ${from} is cut at ${CHARS_MAX} characters.` : ''
    }`,
  };
}

/**
 * The files below a folder in a fixed order, without `.git`. A link to a folder is not followed: it can lead out or
 * round in a circle, and what it holds inside the run's folders is found at its own place.
 */
async function* filesBelow(
  rules: FolderRules,
  root: string,
  until: number,
  disk: Disk,
  signal: AbortSignal | undefined,
): AsyncGenerator<string, void> {
  const open: { at: string; isFolder: boolean }[] = [
    { at: root, isFolder: true },
  ];
  while (open.length > 0 && Date.now() < until) {
    await tick();
    stopIf(signal);
    const { at, isFolder } = open.pop()!;
    if (!isFolder) {
      yield at;
      continue;
    }
    const isRoot = at === root;
    const j = await judge(rules, 'read', at, disk);
    if (!j.ok) {
      if (isRoot) throw new Refused(j.why);
      continue;
    }
    // A folder further down that cannot be opened is left out, not the end of the whole walk.
    const entries = await fs
      .readdir(at, { withFileTypes: true })
      .catch((e: unknown) => {
        if (isRoot) throw e;
        return [];
      });
    entries.sort((a, b) => (a.name < b.name ? 1 : -1));
    for (const e of entries) {
      // Each link asks the disk, and one folder may hold very many.
      if (Date.now() >= until || signal?.aborted) break;
      if (e.name.toLowerCase() === '.git') continue;
      const p = path.join(at, e.name);
      if (e.isDirectory()) open.push({ at: p, isFolder: true });
      else if (
        e.isFile() ||
        (e.isSymbolicLink() && (await isFileLink(rules, p, disk)))
      )
        open.push({ at: p, isFolder: false });
    }
  }
  // The last folder may have been left halfway.
  stopIf(signal);
}

/** A link to a file inside the folders of the run. */
async function isFileLink(
  rules: FolderRules,
  link: string,
  disk: Disk,
): Promise<boolean> {
  const j = await judge(rules, 'read', link, disk);
  if (!j.ok) return false;
  return fs.stat(j.file).then(
    (st) => st.isFile(),
    () => false,
  );
}

async function writeText(
  file: string,
  text: string,
  signal: AbortSignal | undefined,
): Promise<void> {
  const old = await statFile(file).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return null;
    throw e;
  });
  // The last moment to stop: from here on the file changes.
  stopIf(signal);
  await fs.mkdir(path.dirname(file), { recursive: true });
  // A name nobody can foresee, so nothing can be waiting there.
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temp, text);
    // It takes the place of the old file; a script has to stay one that can be started.
    if (old) await fs.chmod(temp, old.mode);
    await renameWithRetry(temp, file);
  } catch (e) {
    // Windows does not remove a file that may only be read, and it may have those rights by now.
    await fs.chmod(temp, 0o600).catch(() => undefined);
    await fs.rm(temp, { force: true }).catch(() => undefined);
    throw e;
  }
}

async function editText(
  file: string,
  oldText: string,
  newText: string,
  signal: AbortSignal | undefined,
): Promise<void> {
  if ((await statFile(file)).size > WHOLE_MAX)
    throw new Refused('That file is larger than 5 MB and cannot be edited.');
  const bytes = await fs.readFile(file);
  let text: string;
  try {
    // Strict, and with its byte order mark: what is not changed is written back as it was.
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      bytes,
    );
  } catch {
    throw new Refused('That file is not UTF-8 text.');
  }
  // A model writes plain line ends; in a file that has only CRLF they mean CRLF.
  const isCrlf = text.includes('\r\n') && !/(?<!\r)\n/.test(text);
  const ends = (t: string) => (isCrlf ? t.replace(/\r?\n/g, '\r\n') : t);
  const old = ends(oldText);
  const find = finder(old);
  const at = find(text);
  if (at < 0)
    throw new Refused(
      'old_text is not in the file. Read the file and copy it exactly.',
    );
  if (find(text, at + 1) >= 0)
    throw new Refused(
      'old_text is in the file more than once. Give more of the text around it.',
    );
  await writeText(
    file,
    text.slice(0, at) + ends(newText) + text.slice(at + old.length),
    signal,
  );
}

function tool<S extends z.ZodType>(
  name: string,
  description: string,
  schema: S,
  run: (args: z.output<S>, signal?: AbortSignal) => Promise<ToolAnswer>,
): Tool {
  const { $schema: _, ...inputSchema } = z.toJSONSchema(schema);
  return {
    name,
    description,
    inputSchema,
    call: async (args, signal) => {
      const asked = schema.safeParse(args);
      if (!asked.success) {
        const why = asked.error.issues
          .map((i) => [...i.path, i.message].join(': '))
          .join('; ');
        return {
          text: `The arguments do not fit. ${why.slice(0, 500)}`,
          isError: true,
        };
      }
      try {
        return await run(asked.data, signal);
      } catch (e) {
        const text =
          e instanceof Refused
            ? e.message
            : (REASONS[(e as NodeJS.ErrnoException).code ?? ''] ??
              'That did not work.');
        return { text, isError: true };
      }
    },
  };
}

const PathArg = z
  .string()
  .describe('Relative to the start folder, or an absolute path.');
const FolderArg = z
  .string()
  .describe(
    'Where to look and where the pattern starts; the start folder when left out.',
  );
const PatternArg = z
  .string()
  .min(1)
  .max(GLOB_CHARS_MAX)
  .describe(
    '* and ? within a name, ** for any folders, {a,b} for a choice; all else is literal. "*.ts" is one folder, "**/*.ts" all below it too.',
  );

/**
 * The file tools of one run, held to its folders. The run has no other way to a file, and all it asks may come from
 * hostile text it has read: every path goes through `judge`, and only what `judge` gives back is used.
 */
export function fileTools(rules: FolderRules, disk: Disk = realDisk): Tool[] {
  const allowed = async (use: 'read' | 'write', asked: string) => {
    const j = await judge(rules, use, asked, disk);
    if (!j.ok) throw new Refused(j.why);
    return j.file;
  };
  /** The folder to look in, and how a file found there is named so the model can ask for it again. */
  const lookIn = async (folder = '.') => {
    const root = await allowed('read', folder);
    if (!(await fs.stat(root)).isDirectory())
      throw new Refused('That is a file, not a folder.');
    const base = await fs.realpath(rules.base);
    return {
      root,
      nameOf: (file: string) =>
        isInside(base, file)
          ? toRel(base, file)
          : file.split(path.sep).join('/'),
    };
  };
  /** One change at a time: two edits of one file asked at once would lose one. */
  const inTurn = serial();
  /** A change that waits for its turn; a run that has stopped meanwhile gets none. */
  const change = (signal: AbortSignal | undefined, job: () => Promise<void>) =>
    inTurn(async () => {
      stopIf(signal);
      await job();
    });

  const reading = [
    tool(
      'read_file',
      `Reads a text file, at most ${LINES_MAX} lines and ${CHARS_MAX} characters at a time; it says so when there is more. A png, jpg, gif or webp of at most 5 MB comes as a picture.`,
      z.strictObject({
        path: PathArg,
        from_line: z
          .int()
          .min(1)
          .optional()
          .describe('The first line to give; 1 when left out.'),
        lines: z
          .int()
          .min(1)
          .max(LINES_MAX)
          .optional()
          .describe(`How many lines; ${LINES_MAX} when left out.`),
      }),
      async (a) =>
        readFile(
          await allowed('read', a.path),
          a.from_line ?? 1,
          a.lines ?? LINES_MAX,
        ),
    ),
    tool(
      'list_files',
      `Lists the files in a folder and below it, sorted, at most ${FILES_MAX}. Leaves out .git and does not go into linked folders.`,
      z.strictObject({
        pattern: PatternArg.optional(),
        folder: FolderArg.optional(),
      }),
      async (a, signal) => {
        const isMatch = matcherOf(a.pattern);
        const { root, nameOf } = await lookIn(a.folder);
        const until = Date.now() + WALK_MS;
        const found: string[] = [];
        for await (const file of filesBelow(rules, root, until, disk, signal))
          if (isMatch(toRel(root, file))) found.push(nameOf(file));
        const isStopped = Date.now() >= until;
        found.sort();
        const list = joined(found.slice(0, FILES_MAX));
        const notes = [
          ...(list.shown < found.length
            ? [
                `The first ${list.shown} of ${found.length} files. Ask with a narrower pattern or folder.`,
              ]
            : []),
          ...(isStopped
            ? [
                'Stopped after 30 seconds: there may be more. Ask for a smaller folder.',
              ]
            : []),
        ];
        return {
          text: [list.text || 'No files.', notes.join(' ')]
            .filter(Boolean)
            .join('\n\n'),
        };
      },
    ),
    tool(
      'search_files',
      `Finds a plain text in the files of a folder and below it. Gives "path:line: the line", at most ${HITS_MAX} lines, each cut at ${HIT_CHARS_MAX} characters. Leaves out .git, linked folders, files over 5 MB and files that are not text.`,
      z.strictObject({
        text: z
          .string()
          .min(1)
          .max(1000)
          .regex(/^[^\r\n]*$/, 'has to be within one line')
          .describe('The exact text, within one line. Not a pattern.'),
        pattern: PatternArg.optional(),
        folder: FolderArg.optional(),
        ignore_case: z.boolean().optional(),
      }),
      async (a, signal) => {
        const isMatch = matcherOf(a.pattern);
        const { root, nameOf } = await lookIn(a.folder);
        const fold = (t: string) => (a.ignore_case ? t.toLowerCase() : t);
        const find = finder(fold(a.text));
        const until = Date.now() + WALK_MS;
        const hits: string[] = [];
        let tooLarge = 0;
        for await (const found of filesBelow(
          rules,
          root,
          until,
          disk,
          signal,
        )) {
          if (!isMatch(toRel(root, found))) continue;
          const j = await judge(rules, 'read', found, disk);
          if (!j.ok) continue;
          // One file that cannot be read is no reason to give nothing.
          const st = await statFile(j.file).catch(() => null);
          if (!st) continue;
          if (st.size > WHOLE_MAX) {
            tooLarge++;
            continue;
          }
          const bytes = await fs.readFile(j.file).catch(() => null);
          if (!bytes || bytes.includes(0)) continue;
          const text = bytes.toString('utf8');
          if (find(fold(text)) < 0) continue;
          const name = nameOf(found);
          for (const [i, line] of text.split(/\r?\n/).entries()) {
            if (find(fold(line)) < 0) continue;
            if (hits.length > HITS_MAX) break;
            hits.push(
              `${name}:${i + 1}: ${
                line.length > HIT_CHARS_MAX
                  ? `${line.slice(0, HIT_CHARS_MAX)}…`
                  : line
              }`,
            );
          }
          if (hits.length > HITS_MAX) break;
        }
        const isStopped = Date.now() >= until;
        const list = joined(hits.slice(0, HITS_MAX));
        const notes = [
          ...(list.shown < hits.length
            ? [
                `Only the first ${list.shown} lines. Ask with a longer text or a narrower pattern.`,
              ]
            : []),
          ...(tooLarge > 0
            ? [`Not searched, larger than 5 MB: ${tooLarge}.`]
            : []),
          ...(isStopped
            ? ['Stopped after 30 seconds: there may be more.']
            : []),
        ];
        return {
          text: [list.text || 'Nothing found.', notes.join(' ')]
            .filter(Boolean)
            .join('\n\n'),
        };
      },
    ),
  ];
  if (rules.write.length === 0) return reading;

  return [
    ...reading,
    tool(
      'write_file',
      'Writes a whole text file of at most 1,000,000 characters, and makes its folders. What was in the file is gone.',
      z.strictObject({
        path: PathArg,
        content: z
          .string()
          .max(WRITE_MAX, 'may be at most 1,000,000 characters'),
      }),
      async (a, signal) => {
        await change(signal, async () =>
          writeText(await allowed('write', a.path), a.content, signal),
        );
        return { text: 'Written.' };
      },
    ),
    tool(
      'edit_file',
      'Replaces one text in a UTF-8 file of at most 5 MB. old_text has to be in the file exactly once. old_text and new_text are at most 500,000 characters each.',
      z.strictObject({
        path: PathArg,
        old_text: z
          .string()
          .min(1)
          .max(EDIT_MAX, 'may be at most 500,000 characters'),
        new_text: z.string().max(EDIT_MAX, 'may be at most 500,000 characters'),
      }),
      async (a, signal) => {
        await change(signal, async () =>
          editText(
            await allowed('write', a.path),
            a.old_text,
            a.new_text,
            signal,
          ),
        );
        return { text: 'Changed.' };
      },
    ),
  ];
}
