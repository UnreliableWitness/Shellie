/**
 * Counts how much a task's agent used the brain, from the task's Claude Code transcripts. A long transcript passes
 * 100 MB, nearly all of it tool output, so lines are streamed and only the ones that can matter are parsed: a tool
 * call that names the brain's folder or the brain agent, and the result of such a call.
 */
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { BRAIN_AGENT, CLAUDE_BRAIN_AGENT } from '../../shared/brainAgent';
import { NO_BRAIN_USE, USE_FILES, type BrainUse } from '../../shared/brainUse';

type Part = {
  type?: unknown;
  name?: unknown;
  id?: unknown;
  input?: Record<string, unknown>;
  tool_use_id?: unknown;
  content?: unknown;
};
type Line = {
  type?: unknown;
  isSidechain?: unknown;
  message?: { content?: unknown };
};

/** The count while transcripts are read: the files seen, and the calls whose results are still to come. */
export type UseCount = {
  use: BrainUse;
  seen: Set<string>;
  waiting: Set<string>;
};

export const newCount = (): UseCount => ({
  use: { ...NO_BRAIN_USE, files: [] },
  seen: new Set(),
  waiting: new Set(),
});

/** A path as JSON writes it inside a line (backslashes doubled), to look for before parsing. */
const inJson = (p: string) => JSON.stringify(p).slice(1, -1);

/** The path from the brain's folder, forward slashes; null when it is not inside it. */
function inBrain(brainDir: string, p: unknown): string | null {
  // A relative path is from the session's own folder, which is not the brain's.
  if (typeof p !== 'string' || !path.isAbsolute(p)) return null;
  const rel = path.relative(brainDir, path.resolve(brainDir, p));
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return rel.split(path.sep).join('/');
}

const textLength = (content: unknown): number => {
  if (typeof content === 'string') return content.length;
  if (!Array.isArray(content)) return 0;
  let n = 0;
  for (const c of content as { type?: unknown; text?: unknown }[])
    if (c && c.type === 'text' && typeof c.text === 'string')
      n += c.text.length;
  return n;
};

/**
 * Adds one transcript line to the count. `needles` are what a line must hold to be parsed at all (lineNeedles):
 * most lines are tool output that has nothing to do with the brain.
 */
export function countLine(
  raw: string,
  brainDir: string,
  needles: readonly string[],
  count: UseCount,
): void {
  const result = raw.includes('"type":"tool_result"');
  if (result) {
    // Only the result of a call that was counted.
    if (count.waiting.size === 0) return;
    let wanted = false;
    for (const id of count.waiting)
      if (raw.includes(id)) {
        wanted = true;
        break;
      }
    if (!wanted) return;
  } else {
    if (!raw.includes('"type":"tool_use"')) return;
    // Tool calls are short lines. Lower case: Windows writes one folder with either case of its drive letter.
    const lower = raw.toLowerCase();
    if (!needles.some((n) => lower.includes(n))) return;
  }
  let l: Line;
  try {
    l = JSON.parse(raw) as Line;
  } catch {
    return;
  }
  // A helper's own steps are not the task's conversation.
  if (!l || l.isSidechain === true || !Array.isArray(l.message?.content))
    return;
  for (const part of l.message.content as Part[]) {
    if (!part || typeof part !== 'object') continue;
    if (part.type === 'tool_result') {
      if (typeof part.tool_use_id !== 'string') continue;
      if (!count.waiting.delete(part.tool_use_id)) continue;
      count.use.chars += textLength(part.content);
      continue;
    }
    if (part.type !== 'tool_use' || typeof part.id !== 'string') continue;
    const input = part.input ?? {};
    if (part.name === 'Read') {
      const rel = inBrain(brainDir, input.file_path);
      if (rel === null || rel === '') continue;
      count.use.reads++;
      if (!count.seen.has(rel)) {
        count.seen.add(rel);
        if (count.use.files.length < USE_FILES) count.use.files.push(rel);
      }
      count.use.fileCount = count.seen.size;
    } else if (part.name === 'Grep' || part.name === 'Glob') {
      if (inBrain(brainDir, input.path) === null) continue;
      count.use.searches++;
    } else if (part.name === 'Agent' || part.name === 'Task') {
      const type = input.subagent_type;
      if (type !== CLAUDE_BRAIN_AGENT && type !== BRAIN_AGENT) continue;
      count.use.asks++;
    } else continue;
    count.waiting.add(part.id);
  }
}

/**
 * What a line must hold to be about the brain, in lower case: its folder as JSON writes it, with the separators as
 * they are and as forward slashes (Windows tools write either), or the brain agent's name.
 */
export const lineNeedles = (brainDir: string): string[] => [
  ...new Set([
    inJson(brainDir).toLowerCase(),
    inJson(brainDir.replace(/\\/g, '/')).toLowerCase(),
  ]),
  `"${CLAUDE_BRAIN_AGENT}"`,
  `"${BRAIN_AGENT}"`,
];

/** The brain use in the given transcripts (a task's Claude Code sessions). A file that cannot be read counts for nothing. */
export async function claudeBrainUse(
  files: readonly string[],
  brainDir: string,
): Promise<BrainUse> {
  const count = newCount();
  const needles = lineNeedles(brainDir);
  for (const file of files) {
    // Results are matched within one session.
    count.waiting.clear();
    try {
      const lines = createInterface({
        input: createReadStream(file),
        crlfDelay: Infinity,
      });
      for await (const line of lines) countLine(line, brainDir, needles, count);
      count.use.sessions++;
    } catch {
      /* a session that was never saved, or is gone */
    }
  }
  return count.use;
}
