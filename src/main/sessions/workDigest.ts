/**
 * The digest of a piece of work for learning ways of working: what was typed, what the agent answered and what it
 * ran (a tool's name, a shell call's command), never a tool's output. Masked, one line per turn, bounded in size.
 */

import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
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
  isMeta?: boolean;
  isCompactSummary?: boolean;
  isSidechain?: boolean;
  timestamp?: unknown;
  message?: { content?: unknown };
};
type ToolUse = {
  type?: unknown;
  name?: unknown;
  input?: { command?: unknown };
};

/** How a tool call reads: a shell call with its command, any other by its name alone, never its input. */
export const ranText = (tool: string, command: unknown): string =>
  tool.toLowerCase() === 'bash' && typeof command === 'string'
    ? `Bash: ${command}`
    : tool;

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

/** One line's turns: what was said, then what was called. */
function lineWork(raw: string): WorkTurn[] {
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
        text: ranText(p.name, p.input?.command),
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
    for await (const line of lines) {
      turns.push(...lineWork(line));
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
/** Room a "left out" line takes, at most. */
const GAP = 40;

type Entry = { who: WorkTurn['who']; line: string; dropped: boolean };

/** Marks entries dropped, oldest first, the agent's before the `Ran` lines, until the whole fits. */
function fit(sessions: Entry[][], size: number): void {
  for (const kind of [['Claude', 'Agent'], ['Ran']])
    for (const entries of sessions)
      for (const [i, e] of entries.entries()) {
        if (size <= WORK_DIGEST.max) return;
        if (!kind.includes(e.who)) continue;
        e.dropped = true;
        size -= e.line.length + 1;
        // A new stretch adds its "left out" line; one that joins two stretches saves one.
        const before = entries[i - 1]?.dropped;
        const after = entries[i + 1]?.dropped;
        if (!before && !after) size += GAP;
        else if (before && after) size -= GAP;
      }
}

/** A session's lines, each dropped stretch as one line saying how long it was. */
function lines(entries: Entry[]): string[] {
  const out: string[] = [];
  let gap = 0;
  const close = () => {
    if (gap) out.push(`_(left out: ${plural(gap, 'turn')})_`);
    gap = 0;
  };
  for (const e of entries) {
    if (e.dropped) {
      gap++;
      continue;
    }
    close();
    out.push(e.line);
  }
  close();
  return out;
}

/** Null when no session has 3 Developer turns. `mask` is applied to the whole text last. */
export function workDigest(
  title: string,
  sessions: readonly (readonly WorkTurn[])[],
  mask: (text: string) => string,
): string | null {
  const used = sessions
    .filter(
      (turns) => turns.filter((t) => t.who === 'Developer').length >= MIN_TYPED,
    )
    .map((turns) =>
      turns.map(({ who, text }): Entry => {
        const max =
          who === 'Developer'
            ? WORK_DIGEST.developer
            : who === 'Ran'
              ? WORK_DIGEST.ran
              : WORK_DIGEST.agent;
        // Masked before it is cut or put on one line: half a key, or a value of two lines, would not be found after.
        return {
          who,
          line: `**${who}:** ${clip(oneLine(mask(text)), max)}`,
          dropped: false,
        };
      }),
    );
  if (used.length === 0) return null;
  const head = `# Work: ${oneLine(mask(title))}`;
  const heading = (i: number) =>
    used.length > 1 ? [`## Session ${i + 1}`] : [];
  const size = [
    head,
    ...used.flatMap((s, i) => [...heading(i), ...s.map((e) => e.line)]),
  ].reduce((sum, line) => sum + line.length + 1, 0);
  fit(used, size);
  return mask(
    [head, ...used.flatMap((s, i) => [...heading(i), ...lines(s)])].join('\n'),
  );
}

/**
 * A `-----BEGIN …-----` with no END of its kind, up to the end of its turn; in the finished digest, where a clipped
 * turn may have lost its END, up to the next turn's line.
 */
const CUT_BLOCK =
  /-----BEGIN ([^-\r\n]*)-----(?![\s\S]*?-----END \1-----)[\s\S]*?(?=\n(?:\*\*(?:Developer|Claude|Agent|Ran):\*\* |## Session |_\(left out)|$)/g;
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
