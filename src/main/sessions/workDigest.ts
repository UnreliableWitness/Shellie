/**
 * The digest of a piece of work for learning ways of working: what was typed, what the agent answered and what it
 * ran (a tool's name; a shell call's command, a fetch's address, a read's or search's path, see `ranText`), never a
 * tool's output. Masked, one numbered line per turn, bounded in size.
 */

import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { clip, oneLine, plural } from '../../shared/text';
import { tick } from '../async';
import { REDACTED, redact } from '../brain/scrub';
import { secretValues } from '../brain/secrets';
import { lineTurn } from '../brain/sessionDigest';
import type { LeakMatcher } from '../secrets/LeakMatcher';
import { LINE_MAX } from './claudeTranscript';

export type WorkTurn = {
  who: 'Developer' | 'Claude' | 'Agent' | 'Ran';
  text: string;
  at: number | null;
};

const TOOL_USE = '"type":"tool_use"';
const TOOL_RESULT = '"type":"tool_result"';
/** A tool call's name in a line not parsed; quotes inside typed or written text are escaped and so never match. */
const TOOL_NAME = /"type":"tool_use"[^{}]*?"name":"([^"\\]+)"/g;
const TIMESTAMP = /"timestamp":"([^"\\]+)"/g;
/** How many lines are read before the rest of the app gets a turn. */
const LINES_PER_TICK = 500;

type Line = {
  type?: string;
  cwd?: unknown;
  isMeta?: boolean;
  isCompactSummary?: boolean;
  isSidechain?: boolean;
  timestamp?: unknown;
  message?: { content?: unknown };
};
type ToolUse = {
  type?: unknown;
  name?: unknown;
  input?: unknown;
};

/** The tools that run a command in a shell. */
const SHELLS: Record<string, string> = {
  bash: 'Bash',
  powershell: 'PowerShell',
  pwsh: 'PowerShell',
};

/** The tools that read or search files, with the names their path goes by (Claude Code's, then OpenCode's). */
const PATH_TOOLS: Record<string, { label: string; keys: string[] }> = {
  read: { label: 'Read', keys: ['file_path', 'filePath'] },
  grep: { label: 'Grep', keys: ['path'] },
  glob: { label: 'Glob', keys: ['path'] },
};

/**
 * A web address without its query, fragment and sign-in; null for anything else, and for one whose path holds an `@`:
 * of a sign-in with a `/` in it, a part is read as the path.
 */
function address(url: string): string | null {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) && !/@|%40/i.test(u.pathname)
      ? `${u.origin}${u.pathname}`
      : null;
  } catch {
    return null;
  }
}

/** `file` relative to `cwd`; null when it is not below it, or is written with `..` or `~`. */
function inside(file: string, cwd: string): string | null {
  if (file.startsWith('~') || file.split(/[\\/]/).includes('..')) return null;
  const rel = path.relative(cwd, path.resolve(cwd, file));
  if (!rel || rel.split(path.sep)[0] === '..' || path.isAbsolute(rel))
    return null;
  return rel.split(path.sep).join('/');
}

/** A file Shellie wrote beside a task's brief, which can lie above the session's folder; null for any other. */
const ownFile = (file: string): string | null =>
  /[\\/](\.shellie[\\/]ways[\\/][a-z]+\.md)$/
    .exec(file)?.[1]
    .replace(/\\/g, '/') ?? null;

/**
 * How a tool call reads: `Bash: <command>` or `PowerShell: <command>`; `WebFetch: <address without query and fragment>`; a read or search inside
 * `cwd`: `Read: <path relative to cwd>`; anything else, a connected server's tool included: its name alone. Nothing
 * else of an input is ever kept.
 */
export function ranText(
  tool: string,
  input: unknown,
  cwd: string | null,
): string {
  if (!input || typeof input !== 'object') return tool;
  const given = input as Record<string, unknown>;
  const name = tool.toLowerCase();
  if (Object.hasOwn(SHELLS, name))
    return typeof given.command === 'string'
      ? `${SHELLS[name]}: ${given.command}`
      : tool;
  if (name === 'webfetch') {
    const url = typeof given.url === 'string' ? address(given.url) : null;
    return url ? `WebFetch: ${url}` : tool;
  }
  const reads = Object.hasOwn(PATH_TOOLS, name) ? PATH_TOOLS[name] : null;
  if (!reads || cwd === null) return tool;
  const file = reads.keys
    .map((k) => given[k])
    .find((v) => typeof v === 'string');
  const rel = file ? (inside(file, cwd) ?? ownFile(file)) : null;
  return rel ? `${reads.label}: ${rel}` : tool;
}

const timeOf = (timestamp: unknown): number | null => {
  const at = typeof timestamp === 'string' ? Date.parse(timestamp) : NaN;
  return Number.isFinite(at) ? at : null;
};

/** A line too long to parse: of the agent's tool calls, their names. */
function longLine(raw: string): WorkTurn[] {
  if (
    !raw.includes(TOOL_USE) ||
    !raw.includes('"type":"assistant"') ||
    /"is(Sidechain|Meta|CompactSummary)":true/.test(raw)
  )
    return [];
  const at = timeOf([...raw.matchAll(TIMESTAMP)].at(-1)?.[1]);
  return [...raw.matchAll(TOOL_NAME)].map((m) => ({
    who: 'Ran',
    text: m[1],
    at,
  }));
}

/** The folder a transcript line names, if it does. */
function folderOf(raw: string): string | null {
  if (raw.length > LINE_MAX || !raw.includes('"cwd":')) return null;
  try {
    const cwd = (JSON.parse(raw) as Line | null)?.cwd;
    return typeof cwd === 'string' && cwd ? cwd : null;
  } catch {
    return null;
  }
}

/** One line's turns: what was said, then what was called. `cwd` is the session's folder. */
function lineWork(raw: string, cwd: string | null): WorkTurn[] {
  if (raw.length > LINE_MAX) return longLine(raw);
  if (raw.includes(TOOL_RESULT)) return [];
  const said = lineTurn(raw);
  const out: WorkTurn[] = said ? [said] : [];
  if (!raw.includes(TOOL_USE)) return out;
  let l: Line;
  try {
    l = JSON.parse(raw) as Line;
  } catch {
    return out;
  }
  if (l?.type !== 'assistant' || l.isMeta || l.isSidechain) return out;
  if (l.isCompactSummary || !Array.isArray(l.message?.content)) return out;
  for (const p of l.message.content as (ToolUse | null)[])
    if (p?.type === 'tool_use' && typeof p.name === 'string')
      out.push({
        who: 'Ran',
        text: ranText(p.name, p.input, cwd),
        at: timeOf(l.timestamp),
      });
  return out;
}

/** One transcript's turns in order, a `Ran` turn per tool call. Streams; a missing file reads as none. */
export async function claudeWorkTurns(file: string): Promise<WorkTurn[]> {
  const turns: WorkTurn[] = [];
  try {
    // A file that is not there would fail the stream before anything listens.
    await stat(file);
    const lines = createInterface({
      input: createReadStream(file),
      crlfDelay: Infinity,
    });
    let n = 0;
    // Where the session began: a later line names where the agent's shell has moved to.
    let cwd: string | null = null;
    for await (const line of lines) {
      cwd ??= folderOf(line);
      turns.push(...lineWork(line, cwd));
      if (++n % LINES_PER_TICK === 0) await tick();
    }
  } catch {
    // A file that went away mid-read keeps what was read.
  }
  return turns;
}

export const WORK_DIGEST = {
  max: 60_000,
  developer: 2_000,
  agent: 500,
  ran: 200,
} as const;

/** A session with fewer typed turns than this says too little about how somebody works. */
export const MIN_TYPED = 3;
/** The least that is kept of a line that is cut. */
const CUT_MIN = 40;

/** `gap`: 0 for a line that is kept; else, at both ends of a dropped stretch, how many lines the stretch has. */
type Entry = { who: WorkTurn['who']; line: string; gap: number };

/** How many turns are masked before the rest of the app gets a turn. */
const TURNS_PER_TICK = 200;
/** Stands where a line was cut to keep the digest within its size. */
const CUT = ' […]';

const leftOut = (n: number, what: 'turn' | 'session') =>
  `_(left out: ${plural(n, what)})_`;
/** What that line takes with its line break; nothing when none were left out. */
const leftOutSize = (n: number, what: 'turn' | 'session') =>
  n > 0 ? leftOut(n, what).length + 1 : 0;

const headingOf = (session: number) => `## Session ${session + 1}`;

/**
 * Marks entries dropped, oldest first, until the whole fits: the agent's, then the `Ran` lines, and last what was
 * typed, but the newest line. Of the sessions with nothing left then, the first ones go whole; returns how many.
 * `size` is the whole's exact length, and is kept so: nothing goes from a digest that fits already.
 */
function fit(sessions: Entry[][], size: number): number {
  const drop = (entries: Entry[], i: number) => {
    // It joins the stretches beside it, each of which has a line of its own.
    const before = entries[i - 1]?.gap ?? 0;
    const after = entries[i + 1]?.gap ?? 0;
    const gap = before + 1 + after;
    for (const at of [i - before, i, i + after]) entries[at].gap = gap;
    size +=
      leftOutSize(gap, 'turn') -
      leftOutSize(before, 'turn') -
      leftOutSize(after, 'turn') -
      (entries[i].line.length + 1);
  };
  for (const kind of [['Claude', 'Agent'], ['Ran']])
    for (const entries of sessions)
      for (const [i, e] of entries.entries()) {
        if (size <= WORK_DIGEST.max) return 0;
        if (kind.includes(e.who)) drop(entries, i);
      }
  for (const [n, entries] of sessions.entries()) {
    const isLast = n === sessions.length - 1;
    const newest = isLast ? entries.findLastIndex((e) => !e.gap) : -1;
    for (const [i, e] of entries.entries()) {
      if (size <= WORK_DIGEST.max) return n;
      if (!e.gap && i !== newest) drop(entries, i);
    }
    if (isLast || size <= WORK_DIGEST.max) return n;
    // One line says how many sessions went, in place of a heading and a line for each.
    size +=
      leftOutSize(n + 1, 'session') -
      leftOutSize(n, 'session') -
      leftOutSize(entries.length, 'turn') -
      (headingOf(n).length + 1);
  }
  return 0;
}

/** The text within the digest's size: its longest lines cut, when nothing more could be left out. */
function cutToFit(text: string): string {
  let over = text.length - WORK_DIGEST.max;
  if (over <= 0) return text;
  const lines = text.split('\n');
  while (over > 0) {
    const at = lines.reduce(
      (longest, l, i) => (l.length > lines[longest].length ? i : longest),
      0,
    );
    const line = lines[at];
    const room = Math.max(line.length - over - CUT.length, CUT_MIN);
    // Nothing but short lines.
    if (room + CUT.length >= line.length) break;
    lines[at] = `${clip(line, room).replace(/…$/, '').trimEnd()}${CUT}`;
    over -= line.length - lines[at].length;
  }
  return lines.join('\n');
}

/** A session's lines, each dropped stretch as one line saying how long it was. */
function shown(entries: Entry[]): string[] {
  const out: string[] = [];
  let gap = 0;
  const close = () => {
    if (gap) out.push(leftOut(gap, 'turn'));
    gap = 0;
  };
  for (const e of entries) {
    if (e.gap) {
      gap++;
      continue;
    }
    close();
    out.push(e.line);
  }
  close();
  return out;
}

/** A kept line of the digest, or a reviewer's comment numbered like one; `text` as masked and clipped in it. */
export type DigestLine = {
  n: number;
  who: WorkTurn['who'] | 'Reviewer';
  text: string;
  /** Not all of what ran is in `text`: it was cut, or had several lines, whose ends do not show in one. */
  partial?: true;
};

const DIGEST_LINE = /^\[(\d+)\] \*\*(Developer|Claude|Agent|Ran):\*\* (.*)$/gm;

/**
 * Null when no session has `typed` Developer turns (`MIN_TYPED`); `bot`: when none has a turn, for nobody types in a bot's. `mask` is applied to the whole text last. Each turn's line starts
 * `[n] `, counted across sessions before any is left out for size. The text is never longer than `WORK_DIGEST.max`.
 */
export async function workDigest(
  title: string,
  sessions: readonly (readonly WorkTurn[])[],
  mask: (text: string) => string,
  o: { bot?: boolean; typed?: number } = {},
): Promise<{ text: string; lines: DigestLine[] } | null> {
  let n = 0;
  const partial = new Set<number>();
  const used: Entry[][] = [];
  for (const turns of sessions) {
    const isUsed = o.bot
      ? turns.length > 0
      : turns.filter((t) => t.who === 'Developer').length >=
        (o.typed ?? MIN_TYPED);
    if (!isUsed) continue;
    const entries: Entry[] = [];
    for (const { who, text } of turns) {
      const max =
        who === 'Developer'
          ? WORK_DIGEST.developer
          : who === 'Ran'
            ? WORK_DIGEST.ran
            : WORK_DIGEST.agent;
      // Masked before it is cut or put on one line: half a key, or a value of two lines, would not be found after.
      const line = oneLine(mask(text));
      entries.push({
        who,
        line: `[${++n}] **${who}:** ${clip(line, max)}`,
        gap: 0,
      });
      if (who === 'Ran' && (line.length > max || /[\r\n]/.test(text.trim())))
        partial.add(n);
      if (n % TURNS_PER_TICK === 0) await tick();
    }
    used.push(entries);
  }
  if (used.length === 0) return null;
  const head = `# Work: ${oneLine(mask(title))}`;
  const heading = (i: number) => (used.length > 1 ? [headingOf(i)] : []);
  const size = [
    head,
    ...used.flatMap((s, i) => [...heading(i), ...s.map((e) => e.line)]),
  ].reduce((sum, line) => sum + line.length + 1, -1);
  const gone = fit(used, size);
  const text = cutToFit(
    mask(
      [
        head,
        ...(gone ? [leftOut(gone, 'session')] : []),
        ...used.flatMap((s, i) =>
          i < gone ? [] : [...heading(i), ...shown(s)],
        ),
      ].join('\n'),
    ),
  );
  // Read back from the masked text, so a line never says more than the digest does.
  return {
    text,
    lines: [...text.matchAll(DIGEST_LINE)].map((m) => ({
      n: Number(m[1]),
      who: m[2] as WorkTurn['who'],
      text: m[3],
      ...(partial.has(Number(m[1])) || m[3].endsWith(CUT)
        ? { partial: true as const }
        : {}),
    })),
  };
}

/**
 * A `-----BEGIN …-----` with no END of its kind, up to the end of its turn; in the finished digest, where a clipped
 * turn may have lost its END, up to the next turn's line.
 */
const CUT_BLOCK =
  /-----BEGIN ([^-\r\n]*)-----(?![\s\S]*?-----END \1-----)[\s\S]*?(?=\n(?:(?:\[\d+\] )?\*\*(?:Developer|Claude|Agent|Ran):\*\* |## Session |_\(left out)|$)/g;
/**
 * Three or more lines of nothing but base64, and the shorter last one: the rest of a key that began in another turn.
 */
const BASE64_LINES =
  /^[ \t]*[A-Za-z0-9+/=]{40,}[ \t\r]*(?:\n[ \t]*[A-Za-z0-9+/=]{40,}[ \t\r]*){2,}(?:\n[ \t]*[A-Za-z0-9+/=]+[ \t\r]*$)?$/gm;

/**
 * Takes secrets out of a text: the stored values first (when a matcher is given), then key material that is cut off,
 * then what looks like a secret. Wants the text's line breaks, so it goes before a turn is put on one line.
 */
export function maskFor(stored: LeakMatcher | null): (text: string) => string {
  return (text) => {
    const masked = (stored ? stored.mask(text, '', true).text : text)
      .replace(CUT_BLOCK, REDACTED)
      .replace(BASE64_LINES, REDACTED);
    return redact(masked, secretValues(masked));
  };
}
