import { promises as fs, type Stats } from 'node:fs';
import path from 'node:path';
import type { BudgetRecord } from '../../shared/budget';
import { claudeLimitModel, type PlanSaid } from '../../shared/planLimit';
import { tick } from '../async';

type Usage = {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_creation?: {
    ephemeral_5m_input_tokens?: number;
    ephemeral_1h_input_tokens?: number;
  };
  speed?: string;
};
const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : 0);

/** One Claude Code transcript line as a budget record; null for anything that is not a priced response. */
export function parseTranscriptLine(line: string): BudgetRecord | null {
  let d: {
    type?: string;
    timestamp?: string;
    sessionId?: string;
    cwd?: string;
    message?: { id?: string; model?: string; usage?: Usage };
  };
  try {
    d = JSON.parse(line);
  } catch {
    return null;
  }
  if (!d || typeof d !== 'object') return null;
  const m = d.message;
  if (
    d.type !== 'assistant' ||
    !m?.usage ||
    !m.id ||
    !m.model ||
    m.model === '<synthetic>' ||
    !d.timestamp
  )
    return null;
  const u = m.usage;
  const split = u.cache_creation;
  const w1h = n(split?.ephemeral_1h_input_tokens);
  const w5m = split
    ? n(split.ephemeral_5m_input_tokens)
    : n(u.cache_creation_input_tokens);
  return {
    id: `cc:${m.id}`,
    tool: 'claude-code',
    sessionId: d.sessionId ?? '',
    model: m.model,
    provider: 'anthropic',
    at: d.timestamp,
    cwd: d.cwd ?? null,
    fast: u.speed === 'fast',
    inputTokens: n(u.input_tokens),
    outputTokens: n(u.output_tokens),
    cacheReadTokens: n(u.cache_read_input_tokens),
    cacheWrite5mTokens: w5m,
    cacheWrite1hTokens: w1h,
  };
}

/** The limit of the person's plan in a line where Claude Code says that a request was refused for it; else null. */
export function parseLimitLine(line: string): PlanSaid | null {
  if (!line.includes('"quotaLimits"') || !line.includes('"rate_limit"'))
    return null;
  let d: {
    timestamp?: unknown;
    error?: unknown;
    isApiErrorMessage?: unknown;
    quotaLimits?: {
      status?: unknown;
      resetsAt?: unknown;
      rateLimitType?: unknown;
    } | null;
    message?: { content?: unknown };
  } | null;
  try {
    d = JSON.parse(line);
  } catch {
    return null;
  }
  const q = d?.quotaLimits;
  // What the agent wrote as it worked can hold these words too: only the program's own line counts.
  if (d?.isApiErrorMessage !== true || d.error !== 'rate_limit' || !q)
    return null;
  const reset = n(q.resetsAt) * 1000;
  if (
    q.status !== 'rejected' ||
    typeof d.timestamp !== 'string' ||
    reset <= 0 ||
    reset > 8.64e15
  )
    return null;
  const [first] = Array.isArray(d.message?.content) ? d.message.content : [];
  const says = (first as { text?: unknown } | undefined)?.text;
  return {
    agent: 'claude',
    model: claudeLimitModel(
      typeof q.rateLimitType === 'string' ? q.rateLimitType : '',
      typeof says === 'string' ? says : '',
    ),
    at: d.timestamp,
    until: new Date(reset).toISOString(),
  };
}

export type FileCursor = {
  offset: number;
  size: number;
  mtimeMs: number;
  ino: number;
};

async function* jsonlFiles(dir: string): AsyncGenerator<string> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* jsonlFiles(p);
    else if (e.isFile() && e.name.endsWith('.jsonl')) yield p;
  }
}

type Listed = { file: string; st: Stats };

/**
 * The transcripts directly under `<root>/<folder>/` with their size and time: a session each, without the subagents'
 * files in the folders below. None when `root` is not there.
 */
export async function listProjectTranscripts(root: string): Promise<Listed[]> {
  const entriesOf = (dir: string) =>
    fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  const out: Listed[] = [];
  for (const folder of await entriesOf(root)) {
    if (!folder.isDirectory()) continue;
    const dir = path.join(root, folder.name);
    for (const e of await entriesOf(dir)) {
      if (!e.isFile() || !e.name.endsWith('.jsonl')) continue;
      const file = path.join(dir, e.name);
      try {
        out.push({ file, st: await fs.stat(file) });
      } catch {
        // Gone since its folder was read.
      }
    }
  }
  return out;
}

/** How long a running listing can be joined: the budget and the ledger start their passes in the same moment. */
const JOIN_MS = 100;
const listings = new Map<string, { at: number; files: Promise<Listed[]> }>();

/**
 * Every transcript under `root` with its size and time. The budget and the ledger each follow all of them, and
 * asking for thousands of files is most of a pass that finds nothing new, so two passes that start together share one
 * listing. What is written after it is read by the next pass.
 */
function listTranscripts(root: string): Promise<Listed[]> {
  const known = listings.get(root);
  if (known && performance.now() - known.at < JOIN_MS) return known.files;
  const files = (async () => {
    const out: Listed[] = [];
    for await (const file of jsonlFiles(root)) {
      try {
        out.push({ file, st: await fs.stat(file) });
      } catch {
        // Gone since its folder was read.
      }
    }
    return out;
  })();
  const entry = { at: performance.now(), files };
  listings.set(root, entry);
  // Never kept once made: the next pass has to see what was written since.
  void files
    .finally(() => {
      if (listings.get(root) === entry) listings.delete(root);
    })
    .catch(() => undefined);
  return files;
}

/** Follows every Claude Code transcript under `root`, reading only bytes appended since the last pass. */
export class ClaudeTranscriptReader {
  private readonly chunkBytes: number;
  constructor(
    private readonly root: string,
    private readonly opts: { since?: number; chunkBytes?: number } = {},
  ) {
    this.chunkBytes = opts.chunkBytes ?? 1024 * 1024;
  }

  async read(cursors: Record<string, FileCursor>): Promise<{
    records: BudgetRecord[];
    cursors: Record<string, FileCursor>;
    /** The limits of the person's plan that were reached since the last read. */
    limits?: PlanSaid[];
    found: boolean;
  }> {
    try {
      await fs.access(this.root);
    } catch {
      return {
        records: [] as BudgetRecord[],
        cursors: {} as Record<string, FileCursor>,
        limits: [] as PlanSaid[],
        found: false,
      };
    }
    const next: Record<string, FileCursor> = {};
    const records: BudgetRecord[] = [];
    const limits: PlanSaid[] = [];
    for (const { file, st } of await listTranscripts(this.root)) {
      const prev = cursors[file];
      if (
        !prev &&
        this.opts.since !== undefined &&
        st.mtimeMs < this.opts.since
      ) {
        next[file] = {
          offset: st.size,
          size: st.size,
          mtimeMs: st.mtimeMs,
          ino: st.ino,
        };
        continue;
      }
      const reset = !prev || st.size < prev.offset || st.ino !== prev.ino;
      const from = reset ? 0 : prev.offset;
      if (!reset && st.size === prev.size && st.mtimeMs === prev.mtimeMs) {
        next[file] = prev;
        continue;
      }
      // A file can vanish or become unreadable between listing and reading: skip it, keep its cursor.
      const mine: BudgetRecord[] = [];
      let fh;
      try {
        fh = await fs.open(file, 'r');
      } catch (err) {
        console.warn('[budget] skipping unreadable transcript', file, err);
        if (prev) next[file] = prev;
        continue;
      }
      try {
        const chunk = Buffer.alloc(this.chunkBytes);
        let pos = from;
        let carry = Buffer.alloc(0);
        while (pos < st.size) {
          const { bytesRead } = await fh.read(
            chunk,
            0,
            Math.min(chunk.length, st.size - pos),
            pos,
          );
          if (bytesRead === 0) break;
          pos += bytesRead;
          const data = carry.length
            ? Buffer.concat([carry, chunk.subarray(0, bytesRead)])
            : chunk.subarray(0, bytesRead);
          const end = data.lastIndexOf(0x0a);
          if (end >= 0) {
            for (const l of data
              .subarray(0, end)
              .toString('utf8')
              .split('\n')) {
              const r = l && parseTranscriptLine(l);
              if (r) mine.push(r);
              else {
                const limit = l && parseLimitLine(l);
                if (limit) limits.push(limit);
              }
            }
          }
          carry = Buffer.from(data.subarray(end + 1));
          await tick();
        }
        next[file] = {
          offset: pos - carry.length,
          size: st.size,
          mtimeMs: st.mtimeMs,
          ino: st.ino,
        };
        for (const r of mine) records.push(r);
      } catch (err) {
        console.warn('[budget] skipping unreadable transcript', file, err);
        if (prev) next[file] = prev;
        else delete next[file];
      } finally {
        await fh.close().catch(() => undefined);
      }
      await tick();
    }
    return { records, cursors: next, limits, found: true };
  }
}
