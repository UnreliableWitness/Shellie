import { promises as fs, type Stats } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { zstdDecompress } from 'node:zlib';
import { z } from 'zod';
import type { BudgetRecord, BudgetTokens } from '../../shared/budget';
import { untoldUntil, type PlanSaid } from '../../shared/planLimit';
import { tick } from '../async';
import { samePath } from '../paths';
import { KINDS, sizeOf, type Sized } from '../pricing/requests';

const unzstd = promisify(zstdDecompress);

/** What a session file said so far: a request's own line leaves these out. */
const SaidSchema = z.object({
  /** The file's own session; a helper's file names the session that started it as `root`. */
  session: z.string(),
  root: z.string(),
  fork: z.boolean(),
  provider: z.string(),
  cwd: z.string().nullable(),
  model: z.string(),
  /** What was asked for: `priority` or `fast` (fast mode, dearer), `flex` (slower, half the price), or none. */
  tier: z.string(),
  /** A request was counted from this file. */
  counted: z.boolean(),
  /** When a Codex from before 0.153 last used tokens in it: those have no line per request. */
  uncountedAt: z.string().nullable(),
});
type Said = z.infer<typeof SaidSchema>;

export const CodexCursorSchema = z.object({
  /** Bytes of the text that were read, also when the file is compressed. */
  offset: z.number(),
  size: z.number(),
  mtimeMs: z.number(),
  ino: z.number(),
  zst: z.boolean(),
  /** Null for a file that was skipped as too old: it is read from the start once someone goes on with it. */
  said: SaidSchema.nullable(),
});
/** Where the reading of a session stands; its key is the file's name, which stays when Codex moves or compresses it. */
export type CodexCursor = z.infer<typeof CodexCursorSchema>;

export type CodexRead = {
  records: BudgetRecord[];
  cursors: Record<string, CodexCursor>;
  found: boolean;
  /** What it wrote last of the plan it runs on; none when it said nothing since the last read. */
  limits?: PlanSaid[];
  /** When each session with use that cannot be counted, or that cannot be read, last had some. */
  uncounted: string[];
};

/** Codex's own folder. */
export const codexHome = (
  env: Record<string, string | undefined>,
  home: string,
): string => env.CODEX_HOME || path.join(home, '.codex');

const nothingSaid = (): Said => ({
  session: '',
  root: '',
  fork: false,
  provider: 'openai',
  cwd: null,
  model: '',
  tier: '',
  counted: false,
  uncountedAt: null,
});

const n = (x: unknown) =>
  typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : 0;
const text = (x: unknown, or: string) => (typeof x === 'string' && x ? x : or);

/** The lines that matter; the others (messages, tool output) are most of a file and are not parsed. */
const MATTERS =
  /"(?:session_meta|turn_context|thread_settings_applied|token_usage_record|token_count|raw_response_completed)"/;

/**
 * What a `token_count` says of the person's plan: full when one of its windows is, or Codex says that it was stopped for
 * one, until that one resets. Stopped for something else (credits, a spend cap) it is full for a while. Codex can go on
 * with credits. Null when it says nothing, as with an API key, or speaks of a limit of its own for one model.
 */
function planSaid(line: string): PlanSaid | null {
  if (!line.includes('"rate_limits"')) return null;
  type Window = { used_percent?: unknown; resets_at?: unknown } | null;
  let d: {
    timestamp?: unknown;
    type?: unknown;
    payload?: {
      type?: unknown;
      rate_limits?: {
        limit_id?: unknown;
        rate_limit_reached_type?: unknown;
        primary?: Window;
        secondary?: Window;
        credits?: { has_credits?: unknown; unlimited?: unknown } | null;
      } | null;
    } | null;
  } | null;
  try {
    d = JSON.parse(line);
  } catch {
    return null;
  }
  const at = text(d?.timestamp, '');
  const r = d?.payload?.rate_limits;
  if (d?.type !== 'event_msg' || d.payload?.type !== 'token_count') return null;
  if (
    !r ||
    Number.isNaN(Date.parse(at)) ||
    text(r.limit_id, 'codex') !== 'codex'
  )
    return null;
  const windows = [r.primary, r.secondary].flatMap((w) => (w ? [w] : []));
  const stoppedBy = text(r.rate_limit_reached_type, '');
  if (windows.length === 0 && !stoppedBy) return null;
  const most = Math.max(...windows.map((w) => n(w.used_percent)));
  const from = stoppedBy === 'rate_limit_reached' ? Math.min(most, 100) : 100;
  const full = windows
    .filter((w) => n(w.used_percent) >= from)
    .map((w) => n(w.resets_at) * 1000)
    .filter((ms) => ms > 0 && ms < 8.64e15);
  const goesOn =
    r.credits?.has_credits === true || r.credits?.unlimited === true;
  const until =
    full.length > 0
      ? new Date(Math.max(...full)).toISOString()
      : stoppedBy
        ? untoldUntil(at)
        : null;
  return { agent: 'codex', model: null, at, until: goesOn ? null : until };
}

/** Takes one line in: remembers what it says, and returns the request it is, if it is one. */
function take(line: string, said: Said): BudgetRecord | null {
  if (!MATTERS.test(line)) return null;
  let d: { timestamp?: unknown; type?: unknown; payload?: unknown } | null;
  try {
    d = JSON.parse(line);
  } catch {
    return null;
  }
  const p = d?.payload as Record<string, unknown> | null | undefined;
  if (!d || !p || typeof p !== 'object') return null;
  const at = text(d.timestamp, '');
  if (d.type === 'session_meta') {
    // A fork copies its parent's lines, this one too: only the first is the file's own.
    if (said.session) return null;
    said.session = text(p.id, '');
    said.root = text(p.session_id, said.session);
    said.fork = typeof p.forked_from_id === 'string';
    said.provider = text(p.model_provider, 'openai');
    said.cwd = text(p.cwd, '') || null;
  } else if (d.type === 'turn_context') {
    said.cwd = text(p.cwd, '') || said.cwd;
    said.model = text(p.model, said.model);
  } else if (d.type === 'event_msg' && p.type === 'thread_settings_applied') {
    const s = p.thread_settings as { service_tier?: unknown } | undefined;
    said.tier = text(s?.service_tier, '');
  } else if (d.type === 'event_msg' && p.type === 'token_count') {
    // A Codex that counts writes the request's own line first.
    if (!said.counted && !said.fork && at && p.info) said.uncountedAt = at;
  } else if (d.type === 'event_msg' && p.type === 'raw_response_completed') {
    // Codex had a model check an approval: it says so in the file of the session that asked.
    const g = p.guardian as { model?: unknown } | null | undefined;
    if (!g) return null;
    return request(p, p.token_usage, text(g.model, said.model), '', at, said);
  } else if (d.type === 'token_usage_record') {
    const model = text(p.model, said.model);
    const r = request(p, p.usage, model, said.tier, at, said);
    if (r) said.counted = true;
    return r;
  }
  return null;
}

function request(
  p: Record<string, unknown>,
  usage: unknown,
  model: string,
  tier: string,
  at: string,
  said: Said,
): BudgetRecord | null {
  const u = usage as Record<string, unknown> | null | undefined;
  const id = text(p.response_id, '');
  if (!u || !id || !at) return null;
  // A fork copies its parent's requests: those stay with the session that made them.
  const session = text(p.thread_id, said.session);
  const root =
    session === said.session ? said.root : text(p.session_id, session);
  const cached = n(u.cached_input_tokens);
  const written = n(u.cache_write_input_tokens);
  return {
    id: `cx:${id}`,
    tool: 'codex',
    sessionId: session,
    ...(root !== session ? { parentSessionId: root } : {}),
    // Flex has its own prices, so it is a model of its own.
    model: tier === 'flex' ? `${model}-flex` : model,
    provider: said.provider,
    at,
    cwd: said.cwd,
    fast: tier === 'priority' || tier === 'fast',
    // The input holds the cached and the written tokens; reasoning is in the output.
    inputTokens: Math.max(0, n(u.input_tokens) - cached - written),
    cacheReadTokens: cached,
    cacheWrite5mTokens: written,
    cacheWrite1hTokens: 0,
    outputTokens: n(u.output_tokens),
  };
}

type Listed = { file: string; st: Stats; zst: boolean };

/** Every session under `dir` by its name, or `only` that one; a plain file goes before its compressed twin. */
async function list(
  dir: string,
  into: Map<string, Listed>,
  only?: string,
  failed?: (e: unknown) => void,
): Promise<void> {
  const entries = await fs
    .readdir(dir, { withFileTypes: true })
    .catch((e: unknown) => {
      failed?.(e);
      return [];
    });
  for (const e of entries) {
    const file = path.join(dir, e.name);
    if (e.isDirectory()) await list(file, into, only, failed);
    const name = /^(.+\.jsonl)(\.zst)?$/.exec(e.name);
    if (!e.isFile() || !name || (name[2] && into.get(name[1]!)?.zst === false))
      continue;
    if (only !== undefined && !name[1]!.endsWith(`-${only}.jsonl`)) continue;
    try {
      into.set(name[1]!, { file, st: await fs.stat(file), zst: !!name[2] });
    } catch (e) {
      // Gone since its folder was read, or not to be read now.
      failed?.(e);
    }
  }
}

const CHUNK = 1024 * 1024;

/** Calls `line` for each whole line from byte `from` on, and returns the byte after the last one. */
async function lines(
  f: Listed,
  from: number,
  line: (text: string, start: number) => void,
): Promise<number> {
  const each = (data: Buffer, at: number) => {
    let start = 0;
    for (;;) {
      const end = data.indexOf(0x0a, start);
      if (end < 0) return start;
      if (end > start) line(data.toString('utf8', start, end), at + start);
      start = end + 1;
    }
  };
  if (f.zst) {
    const all = await unzstd(await fs.readFile(f.file));
    return from + each(all.subarray(from), from);
  }
  const fh = await fs.open(f.file, 'r');
  try {
    let done = from;
    let carry: Buffer = Buffer.alloc(0);
    for (let pos = from; pos < f.st.size;) {
      const chunk = Buffer.alloc(Math.min(CHUNK, f.st.size - pos));
      const { bytesRead } = await fh.read(chunk, 0, chunk.length, pos);
      if (bytesRead === 0) break;
      pos += bytesRead;
      const data = Buffer.concat([carry, chunk.subarray(0, bytesRead)]);
      const used = each(data, done);
      done += used;
      carry = data.subarray(used);
      await tick();
    }
    return done;
  } finally {
    await fh.close().catch(() => undefined);
  }
}

const HEAD = 1024 * 1024;

/** The first line of a session's file: whose it is and where it ran. */
async function headOf(f: Listed): Promise<Record<string, unknown> | null> {
  let head: Buffer;
  if (f.zst) head = await unzstd(await fs.readFile(f.file));
  else {
    const fh = await fs.open(f.file, 'r');
    try {
      const b = Buffer.alloc(Math.min(HEAD, f.st.size));
      head = b.subarray(0, (await fh.read(b, 0, b.length, 0)).bytesRead);
    } finally {
      await fh.close().catch(() => undefined);
    }
  }
  const end = head.indexOf(0x0a);
  const d = JSON.parse(head.toString('utf8', 0, end < 0 ? undefined : end));
  return d?.type === 'session_meta' && d.payload ? d.payload : null;
}

/** The id of a session that a person can go on with: not a helper's own, nor one that a script ran (`codex exec`). */
function conversationOf(p: Record<string, unknown> | null): string | null {
  const id = text(p?.id, '');
  return id && text(p?.session_id, id) === id && p?.source !== 'exec'
    ? id
    : null;
}

/** What the disk itself refused for a moment, unlike what is not there or cannot be understood. */
function isUnread(e: unknown): boolean {
  const err = e as NodeJS.ErrnoException | null;
  return typeof err?.syscall === 'string' && err.code !== 'ENOENT';
}

/**
 * Whether Codex has this session of one of `folders`, and a person can go on with it. Null when that cannot be read
 * now.
 */
export async function isCodexConversation(
  home: string,
  id: string,
  folders: readonly string[],
): Promise<boolean | null> {
  const files = new Map<string, Listed>();
  let unread = false;
  const failed = (e: unknown) => {
    unread ||= isUnread(e);
    return null;
  };
  await list(path.join(home, 'sessions'), files, id, failed);
  for (const f of files.values()) {
    const p = await headOf(f).catch(failed);
    const cwd = text(p?.cwd, '');
    if (conversationOf(p) === id && folders.some((x) => samePath(x, cwd)))
      return true;
  }
  return unread ? null : false;
}

/** The session last used in one of `folders` since then, to go on with. Null without. */
export async function latestCodexSession(
  home: string,
  folders: readonly string[],
  since: number,
): Promise<string | null> {
  const files = new Map<string, Listed>();
  await list(path.join(home, 'sessions'), files);
  const recent = [...files.values()]
    .filter((f) => f.st.mtimeMs >= since)
    .sort((a, b) => b.st.mtimeMs - a.st.mtimeMs);
  for (const f of recent) {
    const p = await headOf(f).catch(() => null);
    const cwd = text(p?.cwd, '');
    const id = conversationOf(p);
    if (id && cwd && folders.some((x) => samePath(x, cwd))) return id;
  }
  return null;
}

/**
 * Follows every Codex session on this computer, reading only what was added since the last pass. A session read again
 * (Codex compresses, archives and forks them) gives the same record ids, so nothing is counted twice.
 */
export class CodexSessionReader {
  constructor(
    private readonly home: string,
    private readonly opts: {
      since?: number;
      /** The id of the one session to follow. */
      only?: string;
    } = {},
  ) {}

  async read(cursors: Record<string, CodexCursor>): Promise<CodexRead> {
    const out: CodexRead & { limits: PlanSaid[] } = {
      records: [],
      cursors: {},
      found: false,
      limits: [],
      uncounted: [],
    };
    const files = new Map<string, Listed>();
    for (const dir of ['sessions', 'archived_sessions'])
      await list(path.join(this.home, dir), files, this.opts.only);
    out.found = files.size > 0;
    for (const [name, f] of files) {
      const prev = cursors[name];
      const next = await this.one(f, prev, out).catch((err) => {
        console.warn('[codex] skipping unreadable session', f.file, err);
        out.uncounted.push(f.st.mtime.toISOString());
        return prev;
      });
      if (!next) continue;
      out.cursors[name] = next;
      if (next.said?.uncountedAt) out.uncounted.push(next.said.uncountedAt);
    }
    return out;
  }

  private async one(
    f: Listed,
    prev: CodexCursor | undefined,
    out: { records: BudgetRecord[]; limits: PlanSaid[] },
  ): Promise<CodexCursor> {
    const { size, mtimeMs, ino } = f.st;
    const now = { size, mtimeMs, ino, zst: f.zst };
    if (!prev && this.opts.since !== undefined && mtimeMs < this.opts.since)
      return { ...now, offset: f.zst ? 0 : size, said: null };
    if (
      prev &&
      prev.zst === f.zst &&
      prev.size === size &&
      prev.mtimeMs === mtimeMs
    )
      return prev;
    // Written anew rather than added to: read it whole.
    const anew =
      !prev ||
      (!f.zst && size < prev.offset) ||
      (!f.zst && !prev.zst && ino !== prev.ino);
    const said = anew || !prev.said ? nothingSaid() : { ...prev.said };
    const known = anew ? 0 : prev.offset;
    const mine: BudgetRecord[] = [];
    let plan: PlanSaid | null = null;
    const offset = await lines(f, anew || !prev.said ? 0 : known, (l, at) => {
      const r = take(l, said);
      if (r && at >= known) mine.push(r);
      const now = at >= known ? planSaid(l) : null;
      // A fork copies what its parent said of a plan that had room then.
      if (now && (now.until !== null || !said.fork)) plan = now;
    });
    for (const r of mine) out.records.push(r);
    if (plan) out.limits.push(plan);
    return { ...now, offset, said };
  }
}

/** Follows what one session used: each call gives all its requests so far, and reads only what was added. */
export function sessionMeter(
  home: string,
  sessionId: string,
): () => Promise<Sized[]> {
  const reader = new CodexSessionReader(home, { only: sessionId });
  // By id: a file that was written anew is read whole again.
  const requests = new Map<string, Sized>();
  let cursors: Record<string, CodexCursor> = {};
  const read = async () => {
    const r = await reader.read(cursors);
    cursors = r.cursors;
    for (const record of r.records) {
      const t = Object.fromEntries(
        KINDS.map((k) => [k, record[k]]),
      ) as BudgetTokens;
      requests.set(record.id, {
        model: record.model,
        t,
        size: sizeOf(t),
        ...(record.fast ? { fast: true } : {}),
      });
    }
    return [...requests.values()];
  };
  // One at a time, so that nothing is counted twice.
  let last = Promise.resolve<Sized[]>([]);
  return () => (last = last.then(read, read));
}

/** What one session used, each request as it is priced. */
export const sessionRequests = (
  home: string,
  sessionId: string,
): Promise<Sized[]> => sessionMeter(home, sessionId)();
