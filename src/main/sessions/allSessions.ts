/**
 * Every agent session on this computer and which of them are Shellie's own runs. Of a session only its folder, branch,
 * times and how often a person typed are kept, never what was said.
 */

import { createReadStream } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { BOT_JOB_TITLE } from '../../shared/bots';
import { BRAIN_JOB_TITLE } from '../../shared/brain';
import { DREAM_JOB_TITLE } from '../../shared/dreams';
import { PR_JOB_TITLE } from '../../shared/prDraft';
import { tick } from '../async';
import { lineTurn, type Turn } from '../brain/sessionDigest';
import { listProjectTranscripts } from '../budget/claudeTranscripts';
import { isInside } from '../paths';
import { withoutPrRequests } from '../prDraft/protocol';
import { LINE_MAX } from './claudeTranscript';
import { realFolders } from './realFolders';

export type FoundSession = {
  agent: 'claude' | 'opencode';
  id: string;
  /** Where it was started; it may be gone. */
  folder: string;
  /** The branch it ended on; null when it had none, or the agent does not say (OpenCode). */
  branch: string | null;
  /** Epoch ms. */
  first: number;
  last: number;
  /** How many messages a person typed, Shellie's own requests left out. */
  typed: number;
  /** OpenCode's; null for Claude Code. */
  title: string | null;
};

/**
 * What was found in each transcript, by its path, as long as its size, time and inode are the same; `session` is null
 * for a file that is not a session.
 */
export type SessionCache = Map<
  string,
  { size: number; mtimeMs: number; ino: number; session: FoundSession | null }
>;

/** How many lines are read before the rest of the app gets a turn. */
const LINES_PER_TICK = 500;
const TOOL_RESULT = '"type":"tool_result"';

type Line = { cwd?: unknown; gitBranch?: unknown; timestamp?: unknown };

/** One transcript; null when no line names a folder. Throws when the file cannot be read to its end. */
async function readSession(
  file: string,
  mtimeMs: number,
): Promise<FoundSession | null> {
  let folder: string | null = null;
  let branch: string | null = null;
  let first: number | null = null;
  let last: number | null = null;
  const typed: Turn[] = [];
  const lines = createInterface({
    input: createReadStream(file),
    crlfDelay: Infinity,
  });
  let n = 0;
  for await (const raw of lines) {
    if (++n % LINES_PER_TICK === 0) await tick();
    // Longer lines are tool output; the lines around them say the same folder and branch.
    if (raw.length > LINE_MAX) continue;
    let l: Line | null;
    try {
      l = JSON.parse(raw) as Line | null;
    } catch {
      continue;
    }
    if (!l || typeof l !== 'object') continue;
    if (folder === null && typeof l.cwd === 'string' && l.cwd) folder = l.cwd;
    // Claude Code writes HEAD for a commit checked out without a branch.
    if (typeof l.gitBranch === 'string' && l.gitBranch)
      branch = l.gitBranch === 'HEAD' ? null : l.gitBranch;
    const at = typeof l.timestamp === 'string' ? Date.parse(l.timestamp) : NaN;
    if (Number.isFinite(at)) {
      first = Math.min(first ?? at, at);
      last = Math.max(last ?? at, at);
    }
    // The same lines count as in `claudeWorkTurns`, without keeping what the agent said.
    if (!raw.includes('"type":"user"') || raw.includes(TOOL_RESULT)) continue;
    const turn = lineTurn(raw);
    if (turn?.who === 'Developer') typed.push(turn);
  }
  if (folder === null) return null;
  return {
    agent: 'claude',
    id: path.basename(file, '.jsonl'),
    folder,
    branch,
    first: first ?? mtimeMs,
    last: last ?? mtimeMs,
    typed: withoutPrRequests(typed).length,
    title: null,
  };
}

/** Claude: files directly under projects/<folder>/ only (never subagents/). Cached by size, mtime and inode. */
export async function listClaudeSessions(
  projectsDir: string,
  cache: SessionCache,
): Promise<FoundSession[]> {
  const out: FoundSession[] = [];
  const listed = await listProjectTranscripts(projectsDir);
  for (const { file, st } of listed) {
    let known = cache.get(file);
    if (
      known?.size !== st.size ||
      known.mtimeMs !== st.mtimeMs ||
      known.ino !== st.ino
    ) {
      try {
        const session = await readSession(file, st.mtimeMs);
        const { size, mtimeMs, ino } = st;
        known = { size, mtimeMs, ino, session };
        cache.set(file, known);
      } catch {
        // Gone or unreadable since it was listed: looked at again the next time.
        cache.delete(file);
        continue;
      }
    }
    if (known.session) out.push(known.session);
  }
  const there = new Set(listed.map((l) => l.file));
  for (const file of cache.keys()) if (!there.has(file)) cache.delete(file);
  return out;
}

/** How Shellie's own runs are told apart: where they run, their ids, and how their OpenCode titles start. */
export type OwnRuns = {
  folders: string[];
  sessionIds: ReadonlySet<string>;
  titles: readonly string[];
};

/**
 * `folders`: only those in which nobody but Shellie runs an agent (bots, builds, dreams). Never a brain's: its
 * terminal is a person's, so Shellie's runs there are told by their ids.
 */
export async function ownRunsOf(
  folders: readonly string[],
  sessionIds: readonly Iterable<string>[],
): Promise<OwnRuns> {
  const real = realFolders();
  // OpenCode stores a folder's real path.
  const spellings = await Promise.all(
    folders.map(async (f) => [f, (await real(f)).real]),
  );
  return {
    folders: [...new Set(spellings.flat())],
    sessionIds: new Set(sessionIds.flatMap((ids) => [...ids])),
    titles: [BRAIN_JOB_TITLE, BOT_JOB_TITLE, DREAM_JOB_TITLE, PR_JOB_TITLE],
  };
}

/** Whether Shellie ran this session itself, for a bot, a build, a dream or a brain. */
export const isOwnRun = (
  s: FoundSession,
  own: OwnRuns,
  p: typeof path = path,
): boolean =>
  own.sessionIds.has(s.id) ||
  own.titles.some((t) => s.title?.startsWith(t)) ||
  own.folders.some((f) => isInside(f, s.folder, p));
